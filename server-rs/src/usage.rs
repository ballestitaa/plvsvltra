//! Cuota en vivo de los CLI, bajo demanda y sin polling (port de usage.ts).
//! Claude: `/usage` en una PTY breve (0 tokens). agy: `agy usage --json`.
use chrono::{DateTime, Local};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::{
    io::{Read, Write},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use crate::{
    db::{now_ms, Store},
    proc::{build_command, hide, run_capture, ResolveBinary},
};

const RAW_OUTPUT_MAX: usize = 3200;

/// Cuota vacía de un agente (mismos campos que ProviderQuota en TS).
pub fn empty_quota(agent: &str) -> Map<String, Value> {
    json!({
        "agent": agent, "available": false, "ok": false, "stale": false, "planOrModel": null, "remainingPercent": null,
        "sessionUsedPercent": null, "sessionRemainingPercent": null, "sessionResetText": null,
        "weeklyUsedPercent": null, "weeklyRemainingPercent": null, "weeklyResetText": null, "resetText": null,
        "buckets": [], "groups": [], "rawOutput": "", "error": null, "checkedAt": null
    })
    .as_object()
    .unwrap()
    .clone()
}

fn clamp(n: f64) -> i64 {
    n.round().clamp(0.0, 100.0) as i64
}

fn re(p: &str) -> Regex {
    Regex::new(p).unwrap()
}

fn head(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// Limpia secuencias ANSI (CSI, OSC, modos privados) y caracteres de control de terminal.
pub fn strip_ansi(input: &str) -> String {
    let s = re(r"\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)").replace_all(input, "");
    let s = re(r"\x1B\[[0-9;?]*[A-Za-z]").replace_all(&s, "");
    let s = re(r"\x1B[@-_]").replace_all(&s, "");
    let s = s.replace("\r\n", "\n").replace('\r', "\n");
    re(r"[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]").replace_all(&s, "").to_string()
}

fn clean_claude_raw(clean: &str) -> String {
    let start = re(r"(?i)Current session|Session limit|Not logged in|API usage billing").find(clean).map(|m| m.start()).unwrap_or(0);
    let mut slice = &clean[start..];
    if let Some(m) = re(r"(?i)What's contributing to your usage\?|Approximate · sessions|←/→ to switch · f to fix").find(slice) {
        if m.start() > 0 {
            slice = &slice[..m.start()];
        }
    }
    let s = re(r"(?i)←/→ to switch[^\n]*").replace_all(slice, "");
    head(re(r"\n{3,}").replace_all(&s, "\n\n").trim(), RAW_OUTPUT_MAX)
}

fn bucket(id: String, label: &str, window: &str, used: i64, remaining: i64, reset: Option<String>) -> Value {
    json!({"id": id, "label": label, "window": window, "usedPercent": used, "remainingPercent": remaining, "resetText": reset})
}

fn fail(plan: Option<String>, raw: String, error: String) -> Map<String, Value> {
    let mut q = empty_quota("");
    q.remove("agent");
    q.remove("available");
    q.remove("stale");
    q.remove("checkedAt");
    q.insert("planOrModel".into(), json!(plan));
    q.insert("rawOutput".into(), json!(raw));
    q.insert("error".into(), json!(error));
    q
}

/// Campos derivados de una lista de buckets (los de la ventana principal).
fn summarize(plan: Option<String>, buckets: Vec<Value>, groups: Vec<Value>, raw: String) -> Map<String, Value> {
    let find = |w: &str| buckets.iter().find(|b| b["window"] == w).cloned();
    let (session, weekly) = (find("session"), find("weekly"));
    let rem = |b: &Value| b["remainingPercent"].as_i64().unwrap_or(100);
    let mut most = &buckets[0];
    for b in &buckets {
        if rem(b) < rem(most) {
            most = b;
        }
    }
    let f = |b: &Option<Value>, k: &str| b.as_ref().map(|b| b[k].clone()).unwrap_or(Value::Null);
    let reset = [most["resetText"].clone(), f(&session, "resetText"), f(&weekly, "resetText")].into_iter().find(|v| !v.is_null()).unwrap_or(Value::Null);
    let mut q = Map::new();
    q.insert("ok".into(), json!(true));
    q.insert("planOrModel".into(), json!(plan));
    q.insert("remainingPercent".into(), most["remainingPercent"].clone());
    q.insert("sessionUsedPercent".into(), f(&session, "usedPercent"));
    q.insert("sessionRemainingPercent".into(), f(&session, "remainingPercent"));
    q.insert("sessionResetText".into(), f(&session, "resetText"));
    q.insert("weeklyUsedPercent".into(), f(&weekly, "usedPercent"));
    q.insert("weeklyRemainingPercent".into(), f(&weekly, "remainingPercent"));
    q.insert("weeklyResetText".into(), f(&weekly, "resetText"));
    q.insert("resetText".into(), reset);
    q.insert("buckets".into(), json!(buckets));
    q.insert("groups".into(), json!(groups));
    q.insert("rawOutput".into(), json!(raw));
    q.insert("error".into(), Value::Null);
    q
}

/// Parsea la salida de `/usage` de Claude Code (modo screen-reader o TUI estándar).
pub fn parse_claude_usage(raw_input: &str) -> Map<String, Value> {
    let base = re(r"[█▓▒░▌▐▏▎▍▋▊▉]+").replace_all(&strip_ansi(raw_input), " ").to_string();
    // Ink en modo screen-reader a veces concatena "Esc to closeCurrent session" sin salto de línea.
    let normalized = re(r"(?i)([^\n])(Current session|Current week(?:\s*\([^)]*\))?|Extra usage|What's contributing|Usage credits|←/→ to switch)").replace_all(&base, "${1}\n${2}").to_string();

    let plan = re(r"(?i)·\s*(Claude\s+(?:Pro|Max(?:\s+\d+x)?|Team|Enterprise|API|Code)[A-Za-z0-9 +]*)")
        .captures(&normalized)
        .or_else(|| re(r"(?i)\b(Claude\s+(?:Pro|Max(?:\s+\d+x)?|Team|Enterprise))\b").captures(&normalized))
        .map(|c| c[1].trim().to_string());

    let heading = re(r"(?i)Current session|Current week(?:\s*\([^)]*\))?|Session limit|Weekly limit");
    let stop = re(r"(?i)Current session|Current week|Session limit|Weekly limit|Extra usage|What's contributing|Usage credits|←/→ to switch");
    let (pct_re, reset_re, sub_re) = (re(r"(?i)(\d+(?:\.\d+)?)\s*%\s*(used|left|remaining)?"), re(r"(?i)Resets?\s+([^\n]+)"), re(r"\(([^)]+)\)"));
    let mut buckets: Vec<Value> = Vec::new();
    let mut pos = 0;
    while let Some(h) = heading.find_at(&normalized, pos) {
        let rest = &normalized[h.end()..];
        let body_end = stop.find(rest).map(|m| m.start()).unwrap_or(rest.len());
        let body = rest[..body_end].trim();
        pos = h.end() + body_end;
        let Some(p) = pct_re.captures(body) else { continue };
        let Ok(value) = p[1].parse::<f64>() else { continue };
        let mode = p.get(2).map(|m| m.as_str().to_lowercase()).unwrap_or_else(|| "used".into());
        let used = if mode == "left" || mode == "remaining" { clamp(100.0 - value) } else { clamp(value) };
        let remaining = clamp(100.0 - used as f64);
        let reset = reset_re.captures(body).map(|c| re(r"(?i)←/→.*$").replace(&c[1], "").trim().to_string());
        let h_text = h.as_str().trim();
        let (is_session, is_weekly) = (re(r"(?i)session").is_match(h_text), re(r"(?i)week").is_match(h_text));
        let sub = sub_re.captures(h_text).map(|c| c[1].trim().to_string());
        let label = if is_session {
            "Sesión actual (5h)".to_string()
        } else if is_weekly {
            match &sub {
                Some(s) if !s.is_empty() && !re(r"(?i)all models").is_match(s) => format!("Semanal ({s})"),
                _ => "Semanal (todos)".to_string(),
            }
        } else {
            h_text.to_string()
        };
        let window = if is_session { "session" } else if is_weekly { "weekly" } else { "other" };
        buckets.push(bucket(format!("claude-{}", buckets.len() + 1), &label, window, used, remaining, reset));
    }

    let raw = clean_claude_raw(&normalized);
    if buckets.is_empty() {
        let error = if re(r"(?i)not logged in|please run /login|claude auth login").is_match(&normalized) {
            "Sesión no iniciada en Claude Code. Ejecuta `claude auth login`."
        } else if re(r"(?i)api key|usage billing|console\.anthropic").is_match(&normalized) {
            "Cuenta por API Key: `/usage` por porcentaje solo aplica a planes con cuota (Pro/Max/Team)."
        } else {
            "No se pudo extraer la cuota de `claude` (`/usage`)."
        };
        return fail(plan, raw, error.into());
    }
    let most = buckets.iter().min_by_key(|b| b["remainingPercent"].as_i64().unwrap_or(100)).unwrap().clone();
    // reduce() de TS se queda con el primero ante empate; min_by_key también.
    let group = json!({"name": plan.clone().unwrap_or_else(|| "Claude Code".into()), "modelsLabel": null, "remainingPercent": most["remainingPercent"], "buckets": buckets});
    summarize(plan, buckets, vec![group], raw)
}

fn time_hm(dt: &DateTime<chrono::FixedOffset>) -> String {
    dt.with_timezone(&Local).format("%H:%M").to_string()
}

fn format_agy_reset(reset_iso: Option<&str>, description: Option<&str>) -> Option<String> {
    let parsed = reset_iso.and_then(|s| DateTime::parse_from_rfc3339(s).ok());
    if let Some(rel) = description.and_then(|d| re(r"(?i)refresh in\s+([^.]+)\.?").captures(d)) {
        let mut c = rel[1].trim().to_string();
        for (pat, to) in [(r"(?i)\bdays?\b", "d"), (r"(?i)\bhours?\b", "h"), (r"(?i)\bminutes?\b", "m")] {
            c = re(pat).replace_all(&c, to).to_string();
        }
        let c = re(r"\s+").replace_all(&re(r",\s*").replace_all(&c, " "), " ").to_string();
        return Some(match parsed {
            Some(dt) => format!("en {c} ({})", time_hm(&dt)),
            None => format!("en {c}"),
        });
    }
    let iso = reset_iso?;
    let Some(dt) = parsed else { return Some(iso.to_string()) };
    let hm = time_hm(&dt);
    let diff_ms = dt.timestamp_millis() - now_ms();
    if diff_ms <= 0 {
        return Some(hm);
    }
    let mins = (diff_ms as f64 / 60_000.0).round() as i64;
    if mins < 60 {
        return Some(format!("en {mins}m ({hm})"));
    }
    let (hours, rem) = (mins / 60, mins % 60);
    if hours < 24 {
        return Some(format!("en {hours}h {rem}m ({hm})"));
    }
    Some(format!("en {}d {}h ({hm})", hours / 24, hours % 24))
}

fn classify_agy_window(window: &str, name: &str) -> (&'static str, String) {
    let (w, n) = (window.to_lowercase(), name.to_lowercase());
    if w == "5h" || re(r"(?i)five hour|5[- ]?hour|5h|session").is_match(&n) {
        return ("session", "Ventana 5h".into());
    }
    if w == "weekly" || n.contains("week") {
        return ("weekly", "Semanal".into());
    }
    ("other", if name.trim().is_empty() { "Cuota".into() } else { name.trim().to_string() })
}

fn group_value(name: &str, models: Option<String>, buckets: Vec<Value>) -> Value {
    let min = buckets.iter().map(|b| b["remainingPercent"].as_i64().unwrap_or(100)).min().unwrap_or(100);
    json!({"name": name, "modelsLabel": models, "remainingPercent": min, "buckets": buckets})
}

/// Parsea `agy usage --json` (o el texto TSV de `agy usage` como respaldo).
pub fn parse_agy_usage(stdout: &str, configured_model: Option<&str>) -> Map<String, Value> {
    let trimmed = strip_ansi(stdout).trim().to_string();
    let mut groups: Vec<Value> = Vec::new();
    let mut raw = head(&trimmed, RAW_OUTPUT_MAX);

    if trimmed.starts_with('{') {
        if let Ok(parsed) = serde_json::from_str::<Value>(&trimmed) {
            if let Some(r) = parsed["response"].as_str().filter(|r| !r.trim().is_empty()) {
                raw = head(r.trim(), RAW_OUTPUT_MAX);
            }
            if let Some(gs) = parsed["command"]["data"]["groups"].as_array() {
                for g in gs {
                    let g_name = g["name"].as_str().unwrap_or("Modelos").trim().to_string();
                    let models = g["description"].as_str().map(|d| re(r"(?i)^Models within this group:\s*").replace(d, "").trim().to_string()).filter(|s| !s.is_empty());
                    let mut buckets: Vec<Value> = Vec::new();
                    for b in g["buckets"].as_array().into_iter().flatten() {
                        let Some(frac) = b["remaining_fraction"].as_f64().filter(|f| f.is_finite()) else { continue };
                        let remaining = clamp(frac * 100.0);
                        let (window, label) = classify_agy_window(b["window"].as_str().unwrap_or(""), b["name"].as_str().unwrap_or(""));
                        let id = b["id"].as_str().map(String::from).unwrap_or_else(|| format!("{g_name}-{}", buckets.len() + 1));
                        buckets.push(bucket(id, &label, window, clamp(100.0 - remaining as f64), remaining, format_agy_reset(b["reset_time"].as_str(), b["description"].as_str())));
                    }
                    if !buckets.is_empty() {
                        groups.push(group_value(&g_name, models, buckets));
                    }
                }
            }
        }
    }

    // Respaldo TSV (`Gemini Models\tWeekly Limit Remaining\t83%\t2026-12-15T23:34:48Z`).
    if groups.is_empty() && !trimmed.is_empty() {
        let mut by_group: Vec<(String, Vec<Value>)> = Vec::new();
        for line in trimmed.lines().filter(|l| !l.trim().is_empty()) {
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() < 3 {
                continue;
            }
            let g_name = parts[0].trim();
            let Some(p) = re(r"(\d+(?:\.\d+)?)\s*%").captures(parts[2]) else { continue };
            if g_name.is_empty() {
                continue;
            }
            let remaining = clamp(p[1].parse().unwrap_or(0.0));
            let reset = parts.get(3).map(|s| s.trim()).filter(|s| !s.is_empty());
            let (window, label) = classify_agy_window("", parts[1].trim());
            let idx = match by_group.iter().position(|(n, _)| n == g_name) {
                Some(i) => i,
                None => {
                    by_group.push((g_name.to_string(), vec![]));
                    by_group.len() - 1
                }
            };
            let list = &mut by_group[idx].1;
            let id = format!("{g_name}-{}", list.len() + 1);
            list.push(bucket(id, &label, window, clamp(100.0 - remaining as f64), remaining, format_agy_reset(reset, None)));
        }
        for (name, buckets) in by_group {
            groups.push(group_value(&name, None, buckets));
        }
    }

    if groups.is_empty() {
        let error = if re(r"(?i)login|sign in|unauthenticated|not logged").is_match(&trimmed) {
            "Sesión no iniciada en Antigravity. Ejecuta `agy login`."
        } else {
            "No se pudo interpretar la salida de `agy usage`."
        };
        return fail(configured_model.filter(|m| !m.is_empty()).map(String::from), raw, error.into());
    }
    let primary = groups.iter().find(|g| re(r"(?i)gemini").is_match(g["name"].as_str().unwrap_or(""))).unwrap_or(&groups[0]).clone();
    let name = primary["name"].as_str().unwrap_or("").to_string();
    let plan = match configured_model.filter(|m| !m.is_empty()) {
        Some(m) => format!("{name} · {m}"),
        None => name,
    };
    let buckets = primary["buckets"].as_array().cloned().unwrap_or_default();
    summarize(Some(plan), buckets, groups, raw)
}

fn with_meta(mut q: Map<String, Value>, agent: &str, available: bool, checked_at: i64) -> Value {
    q.insert("agent".into(), json!(agent));
    q.insert("available".into(), json!(available));
    q.insert("stale".into(), json!(false));
    q.insert("checkedAt".into(), json!(checked_at));
    let mut base = empty_quota(agent);
    base.extend(q);
    Value::Object(base)
}

fn error_quota(agent: &str, plan: Option<&str>, raw: Option<String>, error: String) -> Value {
    let mut q = Map::new();
    q.insert("planOrModel".into(), json!(plan));
    q.insert("error".into(), json!(error));
    if let Some(r) = raw {
        q.insert("rawOutput".into(), json!(r));
    }
    with_meta(q, agent, true, now_ms())
}

/// `agy usage --json` (con respaldo a `agy usage`). Bloqueante.
pub fn query_agy_usage(binary: &str, configured_model: Option<&str>, timeout: Duration) -> Value {
    let run = |args: &[&str]| build_command(binary, args).map(|c| run_capture(c, timeout, None));
    let mut r = match run(&["usage", "--json"]) {
        Ok(r) => r,
        Err(e) => return error_quota("agy", configured_model, None, e),
    };
    if !r.timed_out && r.exit_code != Some(0) && re(r"(?i)unknown flag|flag provided but not defined|--json").is_match(&r.stderr) {
        if let Ok(second) = run(&["usage"]) {
            r = second;
        }
    }
    if r.timed_out {
        return error_quota("agy", configured_model, None, "Tiempo agotado ejecutando `agy usage`.".into());
    }
    if r.exit_code != Some(0) && r.stdout.trim().is_empty() {
        let err = strip_ansi(&r.stderr);
        let err = err.trim();
        let line = err.lines().last().filter(|l| !l.is_empty()).unwrap_or("`agy usage` terminó con error.").to_string();
        return error_quota("agy", configured_model, Some(head(err, RAW_OUTPUT_MAX)), line);
    }
    with_meta(parse_agy_usage(&r.stdout, configured_model), "agy", true, now_ms())
}

fn kill_tree(pid: Option<u32>) {
    if let (true, Some(pid)) = (cfg!(windows), pid) {
        let mut c = std::process::Command::new("taskkill");
        c.args(["/PID", &pid.to_string(), "/T", "/F"]);
        let _ = hide(&mut c).output();
    }
}

/// Lanza `claude` en una PTY breve, envía `/usage` (0 tokens de inferencia) y cierra. Bloqueante.
pub fn query_claude_usage(binary: &str, timeout: Duration) -> Value {
    use portable_pty::{native_pty_system, CommandBuilder, PtySize};
    let fail_open = |e: String| error_quota("claude", None, None, format!("No se pudo abrir PTY para `claude`: {e}"));
    let pair = match native_pty_system().openpty(PtySize { rows: 40, cols: 120, pixel_width: 0, pixel_height: 0 }) {
        Ok(p) => p,
        Err(e) => return fail_open(e.to_string()),
    };
    let mut cmd = CommandBuilder::new(binary);
    cmd.args(["--ax-screen-reader", "--safe-mode"]);
    cmd.env("NO_COLOR", "1");
    cmd.env("TERM", "xterm-256color");
    if let Ok(d) = std::env::current_dir() {
        cmd.cwd(d);
    }
    let mut child = match pair.slave.spawn_command(cmd) {
        Ok(c) => c,
        Err(e) => return fail_open(e.to_string()),
    };
    drop(pair.slave);
    let pid = child.process_id();
    let (mut reader, mut writer) = match (pair.master.try_clone_reader(), pair.master.take_writer()) {
        (Ok(r), Ok(w)) => (r, w),
        (Err(e), _) | (_, Err(e)) => {
            kill_tree(pid);
            let _ = child.kill();
            return fail_open(e.to_string());
        }
    };
    let buffer = Arc::new(Mutex::new(Vec::<u8>::new()));
    let b2 = buffer.clone();
    std::thread::spawn(move || {
        let mut chunk = [0u8; 4096];
        while let Ok(n) = reader.read(&mut chunk) {
            if n == 0 {
                break;
            }
            b2.lock().unwrap().extend_from_slice(&chunk[..n]);
        }
    });

    let (ready_re, trust_re) = (re(r"(?i)Claude Code|Welcome|trust this folder|Yes, I trust|>"), re(r"(?i)trust this folder|Yes, I trust"));
    let full_re = re(r"(?is)Current session.*?\d+%\s*(?:used|left|remaining).*?Current week.*?\d+%\s*(?:used|left|remaining).*?Resets?\s+[^\n]+\n");
    let partial_re = re(r"(?is)Current session.*?\d+%\s*(?:used|left|remaining).*?Resets?\s+[^\n]+\n");
    let partial_err_re = re(r"(?i)not logged in|please run /login|API usage billing");

    let started = Instant::now();
    let (mut usage_check_at, mut usage_send_at, mut finalize_at): (Option<Instant>, Option<Instant>, Option<Instant>) = (None, None, None);
    let mut timed_out = false;
    loop {
        std::thread::sleep(Duration::from_millis(30));
        let now = Instant::now();
        let text = String::from_utf8_lossy(&buffer.lock().unwrap()).to_string();
        let clean = strip_ansi(&text);

        if usage_check_at.is_none() && usage_send_at.is_none() && ready_re.is_match(&clean) {
            usage_check_at = Some(now + Duration::from_millis(320));
        }
        if usage_check_at.is_some_and(|t| now >= t) {
            usage_check_at = None;
            if trust_re.is_match(&clean) {
                let _ = writer.write_all(b"\r");
                usage_send_at = Some(now + Duration::from_millis(480));
            } else {
                let _ = writer.write_all(b"/usage\r");
                usage_send_at = Some(now + Duration::from_secs(3600));
            }
        }
        if usage_send_at.is_some_and(|t| now >= t) {
            let _ = writer.write_all(b"/usage\r");
            usage_send_at = Some(now + Duration::from_secs(3600));
        }
        let wanted = if full_re.is_match(&clean) {
            Some(Duration::from_millis(140))
        } else if partial_re.is_match(&clean) || partial_err_re.is_match(&clean) {
            Some(Duration::from_millis(650))
        } else {
            None
        };
        if let Some(d) = wanted {
            // Gana el plazo más corto, como los temporizadores sueltos del original.
            finalize_at = Some(finalize_at.map_or(now + d, |f| f.min(now + d)));
        }
        if finalize_at.is_some_and(|t| now >= t) || matches!(child.try_wait(), Ok(Some(_))) {
            break;
        }
        if now.duration_since(started) >= timeout {
            timed_out = true;
            break;
        }
    }
    // Se parsea lo leído antes de cerrar: el eco de `/exit` no es parte de la salida.
    let text = String::from_utf8_lossy(&buffer.lock().unwrap()).to_string();
    let _ = writer.write_all(b"\x1b");
    let _ = writer.write_all(b"/exit\r");
    kill_tree(pid);
    let _ = child.kill();
    // Se suelta el master: cierra la PTY y desbloquea el hilo lector.
    drop(writer);
    drop(pair.master);

    let mut parsed = parse_claude_usage(&text);
    if parsed.get("ok") != Some(&json!(true)) && timed_out {
        parsed.insert("error".into(), json!("Tiempo agotado consultando `/usage` en Claude Code."));
    }
    with_meta(parsed, "claude", true, now_ms())
}

pub type ProbeClaude = Arc<dyn Fn(String) -> Value + Send + Sync>;
pub type ProbeAgy = Arc<dyn Fn(String, Option<String>) -> Value + Send + Sync>;

/// Consulta de cuota bajo demanda. Conserva la última lectura válida (memoria + SQLite).
pub struct UsageService {
    store: Arc<Store>,
    resolve: ResolveBinary,
    cached: Mutex<Option<Value>>,
    /// Coalesce de refrescos: quien llega mientras otro corre espera y reutiliza su resultado.
    refresh_lock: tokio::sync::Mutex<()>,
    done: std::sync::atomic::AtomicU64,
    claude_timeout: Duration,
}

impl UsageService {
    pub fn new(store: Arc<Store>, resolve: ResolveBinary) -> Arc<Self> {
        let cached = store.get_usage_cache();
        Arc::new(UsageService { store, resolve, cached: Mutex::new(cached), refresh_lock: tokio::sync::Mutex::new(()), done: Default::default(), claude_timeout: Duration::from_secs(12) })
    }

    pub fn get_cached(&self) -> Value {
        let runs = self.store.run_usage_totals().unwrap_or(Value::Null);
        match self.cached.lock().unwrap().as_ref() {
            Some(c) => json!({"claude": c["claude"], "agy": c["agy"], "runs": runs, "checkedAt": c["checkedAt"]}),
            None => {
                let avail = |a: &str| (self.resolve)(a).is_some();
                let mut claude = empty_quota("claude");
                claude.insert("available".into(), json!(avail("claude")));
                let mut agy = empty_quota("agy");
                agy.insert("available".into(), json!(avail("agy")));
                json!({"claude": claude, "agy": agy, "runs": runs, "checkedAt": null})
            }
        }
    }

    pub async fn refresh(self: &Arc<Self>) -> Value {
        use std::sync::atomic::Ordering::SeqCst;
        let seen = self.done.load(SeqCst);
        let _guard = self.refresh_lock.lock().await;
        if self.done.load(SeqCst) != seen {
            return self.get_cached();
        }
        let me = self.clone();
        let fresh = tokio::task::spawn_blocking(move || me.do_refresh()).await;
        self.done.fetch_add(1, SeqCst);
        fresh.unwrap_or_else(|_| self.get_cached())
    }

    fn do_refresh(&self) -> Value {
        let now = now_ms();
        let (claude_bin, agy_bin) = ((self.resolve)("claude"), (self.resolve)("agy"));
        let timeout = self.claude_timeout;
        let agy_t = std::thread::scope(|s| {
            let c = s.spawn(|| match &claude_bin {
                Some(b) => query_claude_usage(b, timeout),
                None => unavailable("claude", "`claude` no está instalado en el PATH.", now),
            });
            let a = s.spawn(|| match &agy_bin {
                Some(b) => query_agy_usage(b, None, Duration::from_secs(12)),
                None => unavailable("agy", "`agy` no está instalado en el PATH.", now),
            });
            (c.join().unwrap_or(Value::Null), a.join().unwrap_or(Value::Null))
        });
        let prev = self.cached.lock().unwrap().clone();
        let claude = merge_with_previous(agy_t.0, prev.as_ref().map(|p| &p["claude"]));
        let agy = merge_with_previous(agy_t.1, prev.as_ref().map(|p| &p["agy"]));
        let snapshot = json!({"claude": claude, "agy": agy, "checkedAt": now_ms()});
        let _ = self.store.save_usage_cache(&snapshot);
        *self.cached.lock().unwrap() = Some(snapshot.clone());
        json!({"claude": snapshot["claude"], "agy": snapshot["agy"], "runs": self.store.run_usage_totals().unwrap_or(Value::Null), "checkedAt": snapshot["checkedAt"]})
    }
}

fn unavailable(agent: &str, error: &str, now: i64) -> Value {
    let mut q = empty_quota(agent);
    q.insert("error".into(), json!(error));
    q.insert("checkedAt".into(), json!(now));
    Value::Object(q)
}

/// Si una actualización falla pero había una lectura válida previa, conserva los porcentajes como `stale`.
fn merge_with_previous(fresh: Value, prev: Option<&Value>) -> Value {
    let Some(prev) = prev.filter(|p| fresh["ok"] != json!(true) && !p["remainingPercent"].is_null()) else { return fresh };
    let mut m = prev.as_object().cloned().unwrap_or_default();
    m.insert("available".into(), fresh["available"].clone());
    m.insert("ok".into(), json!(false));
    m.insert("stale".into(), json!(true));
    m.insert("error".into(), fresh["error"].clone());
    let raw = fresh["rawOutput"].as_str().filter(|r| !r.is_empty()).map(String::from).or_else(|| prev["rawOutput"].as_str().map(String::from));
    m.insert("rawOutput".into(), json!(raw.unwrap_or_default()));
    Value::Object(m)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_claude_usage_screen() {
        let q = parse_claude_usage("Claude Code · Claude Max 5x\nCurrent session\n█████ 40% used\nResets 3pm\nCurrent week (all models)\n10% left\nResets Mon 9am\n");
        assert_eq!(q["ok"], true);
        assert_eq!(q["planOrModel"], "Claude Max 5x");
        assert_eq!(q["sessionUsedPercent"], 40);
        assert_eq!(q["weeklyUsedPercent"], 90);
        assert_eq!(q["weeklyRemainingPercent"], 10);
        assert_eq!(q["remainingPercent"], 10);
        assert_eq!(q["buckets"][1]["label"], "Semanal (todos)");
        assert_eq!(q["sessionResetText"], "3pm");
        let bad = parse_claude_usage("Not logged in");
        assert_eq!(bad["ok"], false);
        assert!(bad["error"].as_str().unwrap().contains("claude auth login"));
    }

    #[test]
    fn parses_agy_json_and_tsv() {
        let j = r#"{"command":{"data":{"groups":[{"name":"Gemini Models","description":"Models within this group: A, B","buckets":[{"id":"b1","name":"Five Hour","window":"5h","remaining_fraction":0.5,"description":"will refresh in 2 hours, 30 minutes."},{"window":"weekly","remaining_fraction":0.83}]}]}}}"#;
        let q = parse_agy_usage(j, None);
        assert_eq!((q["ok"].clone(), q["planOrModel"].clone(), q["sessionRemainingPercent"].clone(), q["weeklyUsedPercent"].clone()), (json!(true), json!("Gemini Models"), json!(50), json!(17)));
        assert!(q["sessionResetText"].as_str().unwrap().starts_with("en 2 h 30 m"));
        assert_eq!(q["groups"][0]["modelsLabel"], "A, B");
        let t = parse_agy_usage("Gemini Models\tWeekly Limit Remaining\t83%\t", Some("m"));
        assert_eq!((t["planOrModel"].clone(), t["weeklyRemainingPercent"].clone()), (json!("Gemini Models · m"), json!(83)));
        assert_eq!(parse_agy_usage("please login", None)["error"], "Sesión no iniciada en Antigravity. Ejecuta `agy login`.");
    }
}
