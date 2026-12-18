//! Normalizador único de `--output-format stream-json` para `claude` y `agy` (port de parser.ts).
//! Convierte los dos dialectos (y texto plano) a la misma secuencia de eventos del SSE.
use regex::Regex;
use serde_json::{json, Map, Value};
use std::sync::OnceLock;

type Obj = Map<String, Value>;

const SUMMARY_MAX: usize = 160;
const INPUT_KEYS: [&str; 12] =
    ["command", "CommandLine", "file_path", "Path", "TargetFile", "AbsolutePath", "path", "pattern", "url", "query", "description", "prompt"];

fn as_str<'a>(v: &'a Value) -> Option<&'a str> {
    v.as_str()
}

fn get_str<'a>(o: &'a Obj, k: &str) -> Option<&'a str> {
    o.get(k).and_then(as_str)
}

fn get_num(o: &Obj, k: &str) -> Option<f64> {
    o.get(k).and_then(Value::as_f64).filter(|n| n.is_finite())
}

fn get_obj<'a>(o: &'a Obj, k: &str) -> Option<&'a Obj> {
    o.get(k).and_then(Value::as_object)
}

pub fn truncate(text: &str, max: usize) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() > max {
        format!("{}…", flat.chars().take(max - 1).collect::<String>())
    } else {
        flat
    }
}

pub fn summarize_tool_input(input: &Value) -> String {
    match input {
        Value::String(s) => truncate(s, SUMMARY_MAX),
        Value::Object(o) => {
            for key in INPUT_KEYS {
                if let Some(v) = get_str(o, key).filter(|v| !v.is_empty()) {
                    return truncate(v, SUMMARY_MAX);
                }
            }
            truncate(&input.to_string(), SUMMARY_MAX)
        }
        _ => String::new(),
    }
}

fn block_text(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(a) => a
            .iter()
            .map(|b| match b {
                Value::Object(o) => get_str(o, "text").unwrap_or("").to_string(),
                Value::String(s) => s.clone(),
                _ => String::new(),
            })
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// Número como lo imprime JS (`3` y no `3.0`).
fn num_str(n: f64) -> String {
    if n.fract() == 0.0 { format!("{}", n as i64) } else { n.to_string() }
}

#[derive(Debug, Clone, Default)]
pub struct ResultInfo {
    pub is_error: bool,
    pub text: Option<String>,
    pub duration_ms: Option<i64>,
    pub cost_usd: Option<f64>,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub total_tokens: i64,
}

/// Petición de permiso de Claude (`control_request` / `can_use_tool`) pendiente de respuesta.
pub struct ControlPermission {
    pub request_id: String,
    pub tool: String,
    pub input: Value,
    pub summary: String,
}

#[derive(Default)]
pub struct Normalizer {
    buffer: String,
    emitted: String,
    saw_delta: bool,
    break_pending: bool,
    tool_counter: u32,
    result: Option<ResultInfo>,
    error_message: Option<String>,
    /// Líneas JSON válidas con un formato que no se supo interpretar.
    pub unrecognized: u32,
    pub unrecognized_sample: Option<String>,
    /// Hechos pendientes de recoger por el runner (permisos).
    pub permissions: Vec<ControlPermission>,
    pub cancelled_permissions: Vec<String>,
}

fn re_jetski() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"(?i)^\s*jetski:").unwrap())
}

fn re_ignored() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^(rate_limit|hook|status|log|debug|ping|heartbeat|progress|usage|session)").unwrap())
}

impl Normalizer {
    pub fn new() -> Self {
        Self::default()
    }

    /// Todo el texto emitido hasta ahora.
    pub fn text(&self) -> &str {
        &self.emitted
    }

    pub fn result_info(&self) -> Option<&ResultInfo> {
        self.result.as_ref()
    }

    /// Mensaje de un evento `error` del CLI, si lo hubo.
    pub fn reported_error(&self) -> Option<&str> {
        self.error_message.as_deref()
    }

    pub fn push(&mut self, chunk: &str) -> Vec<Value> {
        self.buffer.push_str(chunk);
        let mut out = Vec::new();
        while let Some(i) = self.buffer.find('\n') {
            let rest = self.buffer.split_off(i + 1);
            let mut line = std::mem::replace(&mut self.buffer, rest);
            line.pop();
            if line.ends_with('\r') {
                line.pop();
            }
            self.line(&line, &mut out);
        }
        out
    }

    pub fn flush(&mut self) -> Vec<Value> {
        let mut out = Vec::new();
        let rest = std::mem::take(&mut self.buffer);
        if !rest.trim().is_empty() {
            self.line(rest.strip_suffix('\r').unwrap_or(&rest), &mut out);
        }
        out
    }

    fn line(&mut self, line: &str, out: &mut Vec<Value>) {
        if line.trim().is_empty() {
            return;
        }
        let parsed = if line.trim_start().starts_with('{') { serde_json::from_str::<Value>(line).ok() } else { None };
        if let Some(Value::Object(o)) = parsed {
            self.handle(&o, line, out);
        } else if re_jetski().is_match(line) {
            // agy avisa así por stdout de cosas como permisos denegados en modo headless: es aviso, no respuesta.
            out.push(json!({"type": "stderr", "text": format!("{line}\n")}));
        } else {
            self.emit_text(&format!("{line}\n"), out, false);
        }
    }

    fn emit_text(&mut self, text: &str, out: &mut Vec<Value>, allow_break: bool) {
        if text.is_empty() {
            return;
        }
        let mut value = text.to_string();
        if allow_break && self.break_pending && !self.emitted.is_empty() {
            value = format!("\n\n{value}");
        }
        self.break_pending = false;
        self.emitted.push_str(&value);
        out.push(json!({"type": "text", "text": value}));
    }

    fn unknown(&mut self, line: &str) {
        self.unrecognized += 1;
        if self.unrecognized_sample.is_none() {
            self.unrecognized_sample = Some(truncate(line, 200));
        }
    }

    fn handle(&mut self, o: &Obj, raw: &str, out: &mut Vec<Value>) {
        // agy (stream-json) usa `event` en vez de `type`: {"event":"init","init":{"model":...}}.
        let ty = get_str(o, "type").or_else(|| get_str(o, "event"));
        match ty {
            Some("init") => {
                if let Some(model) = get_obj(o, "init").and_then(|i| get_str(i, "model")) {
                    out.push(json!({"type": "meta", "model": model}));
                }
            }
            Some("step_update") => {
                // agy: el texto de `agent_response` es contenido; los pasos `tool` son herramientas con su resultado.
                let empty = Obj::new();
                let step = get_obj(o, "step_update").unwrap_or(&empty);
                let delta = get_str(step, "text_delta").filter(|d| !d.is_empty());
                if let (Some("agent_response"), Some(d)) = (get_str(step, "step_type"), delta) {
                    self.saw_delta = true;
                    self.emit_text(d, out, true);
                } else if get_str(step, "step_type") == Some("tool") {
                    self.emit_agy_tool(step, out);
                }
            }
            Some("control_request") => {
                // Claude pide permiso para usar una herramienta; la respuesta la envía el runner por stdin.
                let empty = Obj::new();
                let request = get_obj(o, "request").unwrap_or(&empty);
                if let (Some("can_use_tool"), Some(id)) = (get_str(request, "subtype"), get_str(o, "request_id")) {
                    let tool = get_str(request, "display_name").or_else(|| get_str(request, "tool_name")).unwrap_or("herramienta");
                    let input = request.get("input").cloned().unwrap_or(Value::Null);
                    let mut summary = summarize_tool_input(&input);
                    if summary.is_empty() {
                        summary = get_str(request, "description").unwrap_or("").to_string();
                    }
                    self.permissions.push(ControlPermission { request_id: id.into(), tool: tool.into(), input, summary });
                }
            }
            Some("control_cancel_request") => {
                if let Some(id) = get_str(o, "request_id") {
                    self.cancelled_permissions.push(id.into());
                }
            }
            Some("control_response") => {}
            Some("system") => {
                if let Some(model) = get_str(o, "model") {
                    out.push(json!({"type": "meta", "model": model}));
                }
            }
            Some("stream_event") => self.handle_stream_event(o.get("event"), out),
            Some("assistant") | Some("model") => {
                let msg = get_obj(o, "message").unwrap_or(o);
                self.handle_message(msg, out);
            }
            Some("message") => {
                if o.get("role").and_then(as_str) == Some("user") {
                    return;
                }
                let msg = get_obj(o, "message").unwrap_or(o);
                self.handle_message(msg, out);
            }
            Some("user") => {
                let msg = get_obj(o, "message").unwrap_or(o);
                if let Some(Value::Array(content)) = msg.get("content") {
                    for b in content {
                        if let Value::Object(bo) = b {
                            if get_str(bo, "type") == Some("tool_result") {
                                self.emit_tool_result(bo, out);
                            }
                        }
                    }
                }
            }
            Some("tool_use") | Some("tool_call") | Some("tool") => self.emit_tool(o, out),
            Some("tool_result") => self.emit_tool_result(o, out),
            Some("result") | Some("final") | Some("done") => self.handle_result(o, out),
            Some("error") => {
                let message = get_str(o, "message")
                    .or_else(|| get_str(o, "error"))
                    .or_else(|| get_obj(o, "error").and_then(|e| get_str(e, "message")));
                self.error_message = Some(message.unwrap_or("El CLI reportó un error.").to_string());
            }
            Some("text") | Some("content") | Some("token") | Some("delta") | Some("message_delta") | Some("content_block_delta") => {
                let text = get_str(o, "text")
                    .or_else(|| get_str(o, "content"))
                    .or_else(|| o.get("delta").and_then(as_str))
                    .or_else(|| get_obj(o, "delta").and_then(|d| get_str(d, "text")));
                match text {
                    Some(t) => {
                        self.saw_delta = true;
                        self.emit_text(t, out, true);
                    }
                    None => self.unknown(raw),
                }
            }
            None => match get_str(o, "text") {
                Some(t) => self.emit_text(t, out, true),
                None => self.unknown(raw),
            },
            Some(other) => {
                // Tipos informativos conocidos (rate_limit_event, hooks...) se ignoran sin contarlos.
                if !re_ignored().is_match(other) {
                    self.unknown(raw);
                }
            }
        }
    }

    fn handle_stream_event(&mut self, event: Option<&Value>, out: &mut Vec<Value>) {
        let Some(Value::Object(e)) = event else { return };
        if get_str(e, "type") == Some("message_start") {
            self.saw_delta = false;
            return;
        }
        if get_str(e, "type") == Some("content_block_delta") {
            if let Some(d) = get_obj(e, "delta").filter(|d| get_str(d, "type") == Some("text_delta")) {
                if let Some(text) = get_str(d, "text").filter(|t| !t.is_empty()) {
                    self.saw_delta = true;
                    self.emit_text(text, out, true);
                }
            }
        }
    }

    fn handle_message(&mut self, message: &Obj, out: &mut Vec<Value>) {
        let content = message.get("content").or_else(|| message.get("text")).or_else(|| message.get("parts"));
        let mut had = false;
        match content {
            Some(Value::String(s)) => {
                if !self.saw_delta {
                    self.emit_text(s, out, true);
                }
                had = !s.is_empty();
            }
            Some(Value::Array(blocks)) => {
                for block in blocks {
                    match block {
                        Value::String(s) => {
                            if !self.saw_delta {
                                self.emit_text(s, out, true);
                            }
                            had = true;
                        }
                        Value::Object(b) => match get_str(b, "type") {
                            Some("tool_use") | Some("tool_call") => {
                                self.emit_tool(b, out);
                                had = true;
                            }
                            Some("text") | None => {
                                if let Some(t) = get_str(b, "text") {
                                    if !self.saw_delta {
                                        self.emit_text(t, out, true);
                                    }
                                    had = true;
                                }
                            }
                            _ => {} // `thinking` y otros bloques internos no se reenvían.
                        },
                        _ => {}
                    }
                }
            }
            _ => {}
        }
        self.saw_delta = false;
        if had {
            self.break_pending = true;
        }
    }

    fn emit_tool(&mut self, o: &Obj, out: &mut Vec<Value>) {
        let id = get_str(o, "id").or_else(|| get_str(o, "tool_use_id")).or_else(|| get_str(o, "call_id")).map(String::from).unwrap_or_else(|| {
            self.tool_counter += 1;
            format!("tool-{}", self.tool_counter)
        });
        let name = get_str(o, "name").or_else(|| get_str(o, "tool")).unwrap_or("tool");
        let input = ["input", "args", "arguments", "parameters"].iter().find_map(|k| o.get(*k)).cloned().unwrap_or(Value::Null);
        out.push(json!({"type": "tool", "id": id, "name": name, "summary": summarize_tool_input(&input)}));
        self.break_pending = true;
    }

    fn emit_tool_result(&mut self, o: &Obj, out: &mut Vec<Value>) {
        let id = get_str(o, "tool_use_id")
            .or_else(|| get_str(o, "id"))
            .or_else(|| get_str(o, "call_id"))
            .map(String::from)
            .unwrap_or_else(|| format!("tool-{}", self.tool_counter));
        let ok = !(o.get("is_error") == Some(&Value::Bool(true)) || o.contains_key("error"));
        let content = ["content", "output", "result", "error"].iter().find_map(|k| o.get(*k)).cloned().unwrap_or(Value::Null);
        out.push(json!({"type": "tool_result", "id": id, "ok": ok, "summary": truncate(&block_text(&content), SUMMARY_MAX)}));
    }

    /// Paso de herramienta de agy: ACTIVE abre la herramienta; DONE/ERROR cierran su resultado.
    fn emit_agy_tool(&mut self, step: &Obj, out: &mut Vec<Value>) {
        let id = get_num(step, "step_index").map(num_str).unwrap_or_default();
        let state = get_str(step, "state");
        let name = get_str(step, "tool_name").unwrap_or("herramienta");
        let empty = Obj::new();
        let info = get_obj(step, "tool_info").unwrap_or(&empty);
        if state == Some("ACTIVE") {
            let params = info.get("parameters").filter(|p| p.is_object()).cloned().unwrap_or(Value::Null);
            out.push(json!({"type": "tool", "id": id, "name": name, "summary": summarize_tool_input(&params)}));
        } else if matches!(state, Some("DONE") | Some("ERROR")) {
            let err = get_obj(info, "error").and_then(|e| get_str(e, "message"));
            out.push(json!({"type": "tool_result", "id": id, "ok": state == Some("DONE") && err.is_none(), "summary": truncate(err.unwrap_or(""), SUMMARY_MAX)}));
        }
    }

    fn handle_result(&mut self, outer: &Obj, out: &mut Vec<Value>) {
        // agy envuelve el resultado: {"event":"result","result":{"status":"SUCCESS","response":...}}.
        let o = get_obj(outer, "result").unwrap_or(outer);
        // agy en modo headless: si una acción se denegó, la respuesta llega vacía; se avisa en vez de quedar en silencio.
        let denied = o.get("denied_actions").and_then(Value::as_array).cloned().unwrap_or_default();
        if !denied.is_empty() && self.emitted.is_empty() && self.error_message.is_none() {
            let names = denied
                .iter()
                .map(|d| d.as_object().map(|d| get_str(d, "display_name").or_else(|| get_str(d, "action")).unwrap_or("acción")).unwrap_or("acción"))
                .collect::<Vec<_>>()
                .join(", ");
            self.error_message = Some(format!("agy no pudo ejecutar {names}: permiso denegado en modo headless. Añade una regla allow en la configuración de agy."));
        }
        let text = ["result", "text", "response", "output"].iter().find_map(|k| get_str(o, k)).map(String::from);
        let subtype = get_str(o, "subtype");
        let status = get_str(o, "status");
        let is_error = o.get("is_error") == Some(&Value::Bool(true))
            || subtype.is_some_and(|s| s.starts_with("error"))
            || status.is_some_and(|s| s.to_uppercase() != "SUCCESS");
        if !is_error && self.emitted.is_empty() {
            if let Some(t) = text.as_deref().filter(|t| !t.is_empty()) {
                self.emit_text(t, out, false);
            }
        }
        let duration_ms = get_num(o, "duration_ms").or_else(|| get_num(o, "duration_seconds").map(|s| (s * 1000.0).round())).map(|d| d as i64);
        let cost_usd = get_num(o, "total_cost_usd").or_else(|| get_num(o, "cost_usd"));

        let (mut input, mut output, mut total) = (0i64, 0i64, 0i64);
        if let Some(u) = get_obj(o, "usage") {
            let n = |k: &str| get_num(u, k).unwrap_or(0.0);
            let cache_read = get_num(u, "cache_read_input_tokens").or_else(|| get_num(u, "cache_read_tokens")).unwrap_or(0.0);
            input = (n("input_tokens") + cache_read + n("cache_creation_input_tokens")).round().max(0.0) as i64;
            output = (n("output_tokens") + n("thinking_tokens")).round().max(0.0) as i64;
            total = get_num(u, "total_tokens").map(|t| t.round().max(0.0) as i64).unwrap_or(input + output);
        }
        self.result = Some(ResultInfo { is_error, text: text.clone(), duration_ms, cost_usd, input_tokens: input, output_tokens: output, total_tokens: total });
        if is_error && self.error_message.is_none() {
            self.error_message = Some(text.or_else(|| subtype.map(String::from)).unwrap_or_else(|| "El CLI terminó con error.".into()));
        }
        out.push(json!({"type": "usage", "durationMs": duration_ms, "costUsd": cost_usd}));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(lines: &[&str]) -> (Normalizer, Vec<Value>) {
        let mut n = Normalizer::new();
        let mut all = n.push(&lines.iter().map(|l| format!("{l}\n")).collect::<String>());
        all.extend(n.flush());
        (n, all)
    }

    #[test]
    fn claude_stream_with_partials() {
        let (n, ev) = run(&[
            r#"{"type":"system","model":"claude-x"}"#,
            r#"{"type":"stream_event","event":{"type":"message_start"}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Ho"}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"la"}}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Hola"}]}}"#,
            r#"{"type":"result","result":"Hola","total_cost_usd":0.01,"usage":{"input_tokens":3,"output_tokens":2}}"#,
        ]);
        assert_eq!(n.text(), "Hola");
        assert_eq!(ev[0]["type"], "meta");
        assert_eq!(n.result_info().unwrap().total_tokens, 5);
    }

    #[test]
    fn agy_dialect_and_plain_text() {
        let (n, _) = run(&[
            r#"{"event":"init","init":{"model":"g"}}"#,
            r#"{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"abc"}}"#,
            "texto suelto",
            "jetski: aviso",
        ]);
        assert_eq!(n.text(), "abctexto suelto\n");
    }

    #[test]
    fn tool_blocks_break_paragraphs_and_unknown_is_counted() {
        let (n, ev) = run(&[
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"a"},{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}}]}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"b"}]}}"#,
            r#"{"type":"zzz"}"#,
        ]);
        assert_eq!(n.text(), "a\n\nb");
        assert!(ev.iter().any(|e| e["type"] == "tool" && e["summary"] == "ls"));
        assert_eq!(n.unrecognized, 1);
    }

    #[test]
    fn permission_request_is_surfaced() {
        let (n, _) = run(&[r#"{"type":"control_request","request_id":"r1","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"rm x"}}}"#]);
        assert_eq!(n.permissions.len(), 1);
        assert_eq!(n.permissions[0].summary, "rm x");
    }
}
