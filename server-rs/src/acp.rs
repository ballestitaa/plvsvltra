//! `agy acp` (Agent Client Protocol por stdio): permite preguntar permisos al usuario (port de acpRunner.ts).
//! El flujo initialize → session/new → [set_model] → session/prompt es una máquina de estados dentro del
//! mismo bucle que lee la salida del proceso. No se leen credenciales: agy usa la sesión ya iniciada.
use serde_json::{json, Map, Value};
use std::{
    collections::HashSet,
    path::PathBuf,
    sync::{atomic::{AtomicBool, Ordering}, Arc},
    time::Duration,
};
use tokio::{sync::mpsc, task::JoinHandle, time::Instant};

use crate::{
    parser::summarize_tool_input,
    permissions::{Broker, Decision, Emit},
    runner::{guarded_emit, initial_signal, tail, Action, OnEvent, RunControl, RunResult},
    runproc::{kill_tree, spawn, Sig, StdinMsg, Utf8Decoder},
};

/// Tiempo máximo para que `agy acp` conteste a cada paso de arranque.
const SETUP_TIMEOUT: Duration = Duration::from_secs(30);

pub struct AcpOptions {
    pub binary: String,
    pub prompt: String,
    /// Id de modelo de agy (p. ej. "gemini-4-neon-high"), o None para el predeterminado.
    pub model: Option<String>,
    pub cwd: PathBuf,
    pub timeout: Duration,
    /// `permissionPolicy: "auto"`: agy aprueba todo sin preguntar (--dangerously-skip-permissions).
    pub auto_approve: bool,
    pub kill_grace: Duration,
}

#[derive(Clone, Copy, PartialEq)]
enum Step {
    Initialize,
    NewSession,
    SetModel,
    Prompt,
}

struct Pending {
    id: u64,
    step: Step,
    /// Plazo de respuesta (el prompt no tiene: manda el timeout global).
    deadline: Option<Instant>,
    what: &'static str,
}

fn id_str(id: &Value) -> String {
    id.as_str().map(String::from).unwrap_or_else(|| id.to_string())
}

fn num(o: &Map<String, Value>, k: &str) -> i64 {
    o.get(k).and_then(Value::as_f64).filter(|n| n.is_finite()).map(|n| n as i64).unwrap_or(0)
}

fn usage_of(u: &Map<String, Value>) -> (i64, i64, i64) {
    (num(u, "inputTokens") + num(u, "cachedReadTokens"), num(u, "outputTokens") + num(u, "thoughtTokens"), num(u, "totalTokens"))
}

fn rpc(msg: Value) -> StdinMsg {
    let mut m = Map::new();
    m.insert("jsonrpc".into(), json!("2.0"));
    if let Value::Object(o) = msg {
        m.extend(o);
    }
    StdinMsg::Write(format!("{}\n", Value::Object(m)))
}

/// Estado del protocolo: no toca el proceso, solo decide qué enviar y qué emitir.
struct Acp {
    prompt: String,
    model: Option<String>,
    cwd: String,
    emit: Emit,
    broker: Arc<Broker>,
    stdin: mpsc::UnboundedSender<StdinMsg>,
    next_id: u64,
    pending: Option<Pending>,
    text: String,
    last_message_id: Option<String>,
    session_id: Option<String>,
    usage: (i64, i64, i64),
    failure: Option<String>,
    stop_reason: Option<String>,
    tools_open: HashSet<String>,
    tools_closed: HashSet<String>,
    cancel_requested: bool,
    timed_out: bool,
    /// El turno terminó (bien o mal): el bucle cierra stdin y el proceso.
    want_end: bool,
}

impl Acp {
    fn call(&mut self, method: &str, params: Value, step: Step, what: &'static str, timeout: Option<Duration>) {
        let id = self.next_id;
        self.next_id += 1;
        let _ = self.stdin.send(rpc(json!({"id": id, "method": method, "params": params})));
        self.pending = Some(Pending { id, step, deadline: timeout.map(|t| Instant::now() + t), what });
    }

    fn fail(&mut self, msg: String) {
        if !self.cancel_requested && !self.timed_out {
            self.failure = Some(if msg.to_lowercase().contains("auth") {
                "agy no tiene la sesión iniciada. Ejecuta `agy login` en una terminal.".to_string()
            } else {
                msg
            });
        }
        self.pending = None;
        self.want_end = true;
    }

    fn send_prompt(&mut self) {
        if self.cancel_requested {
            return self.fail("cancelado".into());
        }
        let sid = self.session_id.clone().unwrap_or_default();
        let params = json!({"sessionId": sid, "prompt": [{"type": "text", "text": self.prompt}]});
        self.call("session/prompt", params, Step::Prompt, "", None);
    }

    fn emit_text(&mut self, chunk: &str, message_id: Option<String>) {
        if chunk.is_empty() {
            return;
        }
        let new_message = !self.text.is_empty() && message_id.is_some() && self.last_message_id.is_some() && message_id != self.last_message_id;
        let sep = if new_message { "\n\n" } else { "" };
        if message_id.is_some() {
            self.last_message_id = message_id;
        }
        self.text.push_str(sep);
        self.text.push_str(chunk);
        (self.emit)(json!({"type": "text", "text": format!("{sep}{chunk}")}));
    }

    fn on_update(&mut self, update: &Map<String, Value>) {
        match update.get("sessionUpdate").and_then(Value::as_str) {
            Some("agent_message_chunk") => {
                let chunk = update.get("content").and_then(Value::as_object).and_then(|c| c.get("text")).and_then(Value::as_str).unwrap_or("");
                let mid = update.get("messageId").and_then(Value::as_str).map(String::from);
                self.emit_text(chunk, mid);
            }
            Some("tool_call") => {
                if let Some(id) = update.get("toolCallId").and_then(Value::as_str) {
                    if self.tools_open.insert(id.to_string()) {
                        let name = update.get("title").and_then(Value::as_str).or_else(|| update.get("name").and_then(Value::as_str)).unwrap_or("herramienta");
                        let input = update.get("rawInput").or_else(|| update.get("args")).cloned().unwrap_or(Value::Null);
                        (self.emit)(json!({"type": "tool", "id": id, "name": name, "summary": summarize_tool_input(&input)}));
                    }
                }
            }
            Some("tool_call_update") => {
                let status = update.get("status").and_then(Value::as_str);
                if let (Some(id), Some(st)) = (update.get("toolCallId").and_then(Value::as_str), status) {
                    if (st == "completed" || st == "failed") && self.tools_closed.insert(id.to_string()) {
                        (self.emit)(json!({"type": "tool_result", "id": id, "ok": st == "completed", "summary": ""}));
                    }
                }
            }
            Some("usage_update") => {
                let turn = update
                    .get("_meta")
                    .and_then(Value::as_object)
                    .and_then(|m| m.get("antigravity"))
                    .and_then(Value::as_object)
                    .and_then(|a| a.get("turnUsage"))
                    .and_then(Value::as_object);
                if let Some(t) = turn {
                    self.usage = usage_of(t);
                }
            }
            _ => {} // available_commands_update, agent_thought_chunk...: no se reenvían.
        }
    }

    fn on_request(&mut self, id: &Value, method: &str, params: &Map<String, Value>) {
        if method != "session/request_permission" {
            // Capacidades que no anunciamos (fs, terminal): error estándar de JSON-RPC.
            let _ = self.stdin.send(rpc(json!({"id": id, "error": {"code": -32601, "message": format!("Método no soportado: {method}")}})));
            return;
        }
        let call = params.get("toolCall").and_then(Value::as_object).cloned().unwrap_or_default();
        let options: Vec<&Map<String, Value>> = params.get("options").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_object).collect()).unwrap_or_default();
        let pick = |kind: &str| {
            options.iter().find(|o| o.get("kind").and_then(Value::as_str) == Some(kind)).and_then(|o| o.get("optionId").and_then(Value::as_str)).map(String::from)
        };
        let allow = pick("allow_once").or_else(|| pick("allow_always"));
        let deny = pick("reject_once").or_else(|| pick("reject_always"));
        let tool_id = call.get("toolCallId").and_then(Value::as_str).map(String::from).unwrap_or_else(|| format!("perm-{}", id_str(id)));
        let (tx, rid) = (self.stdin.clone(), id.clone());
        let raw_input = call.get("rawInput").or_else(|| call.get("args")).cloned().unwrap_or(Value::Null);
        let kind = call.get("kind").and_then(Value::as_str);
        self.broker.request(
            &format!("{tool_id}:{}", id_str(id)),
            call.get("title").and_then(Value::as_str).or_else(|| call.get("name").and_then(Value::as_str)).unwrap_or("herramienta"),
            &summarize_tool_input(&raw_input),
            kind,
            Box::new(move |d| {
                let option = if d == Decision::Allow { allow } else { deny };
                let outcome = match option {
                    Some(o) => json!({"outcome": "selected", "optionId": o}),
                    None => json!({"outcome": "cancelled"}),
                };
                let _ = tx.send(rpc(json!({"id": rid, "result": {"outcome": outcome}})));
            }),
        );
    }

    fn on_response(&mut self, step: Step, msg: &Map<String, Value>) {
        if let Some(err) = msg.get("error").and_then(Value::as_object) {
            return self.fail(err.get("message").and_then(Value::as_str).unwrap_or("error de agy").to_string());
        }
        let result = msg.get("result").cloned().unwrap_or(Value::Null);
        match step {
            Step::Initialize => {
                let params = json!({"cwd": self.cwd, "mcpServers": []});
                self.call("session/new", params, Step::NewSession, "crear la sesión", Some(SETUP_TIMEOUT));
            }
            Step::NewSession => {
                self.session_id = result.get("sessionId").and_then(Value::as_str).map(String::from);
                let Some(sid) = self.session_id.clone() else { return self.fail("agy no devolvió una sesión.".into()) };
                match self.model.clone() {
                    Some(model) => {
                        (self.emit)(json!({"type": "meta", "model": model}));
                        self.call("session/set_model", json!({"sessionId": sid, "modelId": model}), Step::SetModel, "elegir el modelo", Some(SETUP_TIMEOUT));
                    }
                    None => self.send_prompt(),
                }
            }
            Step::SetModel => self.send_prompt(),
            Step::Prompt => {
                self.stop_reason = Some(result.get("stopReason").and_then(Value::as_str).unwrap_or("end_turn").to_string());
                if let Some(u) = result.get("usage").and_then(Value::as_object) {
                    self.usage = usage_of(u);
                }
                self.want_end = true;
            }
        }
    }

    fn on_line(&mut self, line: &str) {
        let Ok(Value::Object(msg)) = serde_json::from_str::<Value>(line) else { return };
        let method = msg.get("method").and_then(Value::as_str);
        let params = msg.get("params").and_then(Value::as_object).cloned().unwrap_or_default();
        if let (Some(method), Some(id)) = (method, msg.get("id")) {
            return self.on_request(id, method, &params);
        }
        if method == Some("session/update") {
            if let Some(update) = params.get("update").and_then(Value::as_object) {
                self.on_update(update);
            }
            return;
        }
        if let (Some(rid), Some(p)) = (msg.get("id").and_then(Value::as_u64), self.pending.as_ref()) {
            if rid == p.id {
                let step = p.step;
                self.pending = None;
                self.on_response(step, &msg);
            }
        }
    }
}

pub fn start_acp_run(opts: AcpOptions, on_event: OnEvent) -> (RunControl, JoinHandle<RunResult>) {
    let finished = Arc::new(AtomicBool::new(false));
    let emit = guarded_emit(&on_event, &finished);
    let broker = Broker::new(emit.clone());
    let (cancel_tx, cancel_rx) = mpsc::unbounded_channel();
    let control = RunControl { cancel_tx, broker: broker.clone() };
    (control, tokio::spawn(acp_task(opts, on_event, emit, finished, broker, cancel_rx)))
}

async fn acp_task(
    opts: AcpOptions,
    on_event: OnEvent,
    emit: Emit,
    finished: Arc<AtomicBool>,
    broker: Arc<Broker>,
    mut cancel_rx: mpsc::UnboundedReceiver<()>,
) -> RunResult {
    let started = Instant::now();
    let (mut dec_out, mut dec_err) = (Utf8Decoder::default(), Utf8Decoder::default());
    let (mut first_byte_ms, mut stdout_bytes, mut stderr_bytes) = (None::<i64>, 0i64, 0i64);
    let mut stderr_tail = String::new();
    let mut spawn_error: Option<String> = None;
    let (mut exit_code, mut signal) = (None::<i32>, None::<String>);
    let mut acp: Option<Acp> = None;
    let mut cancel_requested = false;
    let mut timed_out = false;

    let args: Vec<String> = ["acp"].into_iter().map(String::from).chain(opts.auto_approve.then(|| "--dangerously-skip-permissions".to_string())).collect();
    match spawn(&opts.binary, &args, &opts.cwd) {
        Err(e) => spawn_error = Some(format!("No se pudo lanzar agy: {e}")),
        Ok(mut sp) => {
            emit(json!({"type": "start", "agent": "agy", "model": opts.model, "pid": sp.pid}));
            let pid = sp.pid;
            let mut a = Acp {
                prompt: opts.prompt.clone(),
                model: opts.model.clone(),
                cwd: opts.cwd.to_string_lossy().to_string(),
                emit: emit.clone(),
                broker: broker.clone(),
                stdin: sp.stdin.clone(),
                next_id: 1,
                pending: None,
                text: String::new(),
                last_message_id: None,
                session_id: None,
                usage: (0, 0, 0),
                failure: None,
                stop_reason: None,
                tools_open: HashSet::new(),
                tools_closed: HashSet::new(),
                cancel_requested: false,
                timed_out: false,
                want_end: false,
            };
            a.call("initialize", json!({"protocolVersion": 1, "clientCapabilities": {}}), Step::Initialize, "iniciar", Some(SETUP_TIMEOUT));
            let mut buffer = String::new();
            let mut ended = false;
            let mut deadlines: Vec<(Instant, Action)> = vec![(Instant::now() + opts.timeout, Action::Timeout)];
            let (mut out_open, mut err_open, mut cancel_open, mut exited) = (true, true, true, false);

            loop {
                let mut next = deadlines.iter().map(|d| d.0).min().unwrap_or_else(|| Instant::now() + Duration::from_secs(3600));
                if let Some(at) = a.pending.as_ref().and_then(|p| p.deadline) {
                    next = next.min(at);
                }
                tokio::select! {
                    c = sp.out.recv(), if out_open => match c {
                        None => out_open = false,
                        Some(bytes) => {
                            stdout_bytes += bytes.len() as i64;
                            first_byte_ms.get_or_insert(started.elapsed().as_millis() as i64);
                            buffer.push_str(&dec_out.write(&bytes));
                            while let Some(i) = buffer.find('\n') {
                                let rest = buffer.split_off(i + 1);
                                let mut line = std::mem::replace(&mut buffer, rest);
                                line.pop();
                                if line.ends_with('\r') { line.pop(); }
                                if !line.trim().is_empty() { a.on_line(&line); }
                            }
                        }
                    },
                    c = sp.err.recv(), if err_open => match c {
                        None => err_open = false,
                        Some(bytes) => {
                            stderr_bytes += bytes.len() as i64;
                            let t = dec_err.write(&bytes);
                            if !t.is_empty() {
                                tail(&mut stderr_tail, &t);
                                emit(json!({"type": "stderr", "text": t}));
                            }
                        }
                    },
                    r = &mut sp.exit, if !exited => {
                        exited = true;
                        (exit_code, signal) = r.unwrap_or((None, None));
                        // Si el proceso muere con una petición en vuelo, se abandona: el cierre resuelve el resultado.
                        a.pending = None;
                    },
                    m = cancel_rx.recv(), if cancel_open => match m {
                        None => cancel_open = false,
                        Some(()) => if !cancel_requested {
                            cancel_requested = true;
                            a.cancel_requested = true;
                            broker.cancel_all();
                            if let Some(sid) = &a.session_id { let _ = sp.stdin.send(rpc(json!({"method": "session/cancel", "params": {"sessionId": sid}}))); }
                            if !exited { if let Some(p) = pid { kill_tree(p, initial_signal()); } }
                            deadlines.push((Instant::now() + opts.kill_grace, Action::Kill(Sig::Term)));
                            deadlines.push((Instant::now() + opts.kill_grace * 2, Action::Kill(Sig::Kill)));
                        },
                    },
                    _ = tokio::time::sleep_until(next) => {
                        let now = Instant::now();
                        if let Some((at, what)) = a.pending.as_ref().and_then(|p| p.deadline.map(|d| (d, p.what))) {
                            if at <= now {
                                a.fail(format!("agy no respondió al {what} en {} s.", SETUP_TIMEOUT.as_secs()));
                            }
                        }
                        let (due, rest): (Vec<_>, Vec<_>) = deadlines.into_iter().partition(|d| d.0 <= now);
                        deadlines = rest;
                        for (_, action) in due {
                            match action {
                                Action::Timeout => {
                                    timed_out = true;
                                    a.timed_out = true;
                                    broker.cancel_all();
                                    if !exited { if let Some(p) = pid { kill_tree(p, initial_signal()); } }
                                    deadlines.push((Instant::now() + opts.kill_grace, Action::Kill(Sig::Term)));
                                    deadlines.push((Instant::now() + opts.kill_grace * 2, Action::Kill(Sig::Kill)));
                                }
                                Action::Kill(sig) => if !exited { if let Some(p) = pid { kill_tree(p, sig); } },
                            }
                        }
                    }
                }
                // El turno terminó (bien o mal): se cierra el servidor ACP y el cierre del proceso resuelve el resultado.
                if a.want_end && !ended {
                    ended = true;
                    let _ = sp.stdin.send(StdinMsg::Close);
                    if !exited { if let Some(p) = pid { kill_tree(p, initial_signal()); } }
                    deadlines.push((Instant::now() + opts.kill_grace, Action::Kill(Sig::Term)));
                    deadlines.push((Instant::now() + opts.kill_grace * 2, Action::Kill(Sig::Kill)));
                }
                if exited && !out_open && !err_open {
                    break;
                }
            }
            acp = Some(a);
        }
    }

    broker.cancel_all();
    let rest = dec_err.end();
    if !rest.is_empty() {
        tail(&mut stderr_tail, &rest);
    }
    let (text, usage, failure, stop_reason) = match acp {
        Some(a) => (a.text, a.usage, a.failure, a.stop_reason),
        None => (String::new(), (0, 0, 0), None, None),
    };
    let (status, error): (&'static str, Option<String>) = if cancel_requested || stop_reason.as_deref() == Some("cancelled") {
        ("cancelled", None)
    } else if timed_out {
        ("timeout", Some(format!("Tiempo límite de {} s superado.", opts.timeout.as_secs_f64().round() as i64)))
    } else if let Some(e) = spawn_error {
        ("error", Some(e))
    } else if let Some(f) = failure {
        ("error", Some(f))
    } else if stop_reason.is_none() {
        let fallback = if stderr_tail.trim().is_empty() {
            format!("agy cerró la conexión antes de responder (código {}).", exit_code.map(|c| c.to_string()).unwrap_or_else(|| "desconocido".into()))
        } else {
            stderr_tail.trim().to_string()
        };
        ("error", Some(fallback))
    } else if text.trim().is_empty() {
        ("error", Some("agy terminó sin devolver texto.".into()))
    } else {
        ("done", None)
    };
    let total_ms = started.elapsed().as_millis() as i64;
    on_event(json!({"type": "done", "status": status, "content": text, "error": error, "exitCode": exit_code, "signal": signal, "totalMs": total_ms}));
    finished.store(true, Ordering::SeqCst);
    RunResult {
        status,
        content: text,
        error,
        exit_code,
        signal,
        first_byte_ms,
        total_ms,
        stdout_bytes,
        stderr_bytes,
        cost_usd: None,
        input_tokens: usage.0,
        output_tokens: usage.1,
        total_tokens: if usage.2 != 0 { usage.2 } else { usage.0 + usage.1 },
    }
}
