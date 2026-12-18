//! Lanza `claude -p` (o cualquier CLI de stream-json) como subproceso local y emite eventos normalizados
//! (port de cliRunner.ts). Solo se ejecuta cuando el usuario lo pide; no reintenta ni encola.
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{atomic::{AtomicBool, Ordering}, Arc},
    time::Duration,
};
use tokio::{sync::mpsc, task::JoinHandle, time::Instant};

use crate::{
    parser::Normalizer,
    permissions::{Broker, Decision, Emit},
    runproc::{kill_tree, spawn, Sig, StdinMsg, Utf8Decoder},
};

pub type OnEvent = Arc<dyn Fn(Value) + Send + Sync>;

const STDERR_TAIL_MAX: usize = 4000;

pub struct RunOptions {
    pub agent: String,
    pub binary: String,
    pub args: Vec<String>,
    pub stdin: Option<String>,
    /// Claude con permisos interactivos: stdin queda abierto para responder y se cierra al llegar el resultado.
    pub interactive: bool,
    pub model: Option<String>,
    pub cwd: PathBuf,
    pub timeout: Duration,
    /// Retardo antes de escalar a un cierre forzoso tras cancelar/expirar.
    pub kill_grace: Duration,
}

#[derive(Debug, Clone)]
pub struct RunResult {
    pub status: &'static str,
    pub content: String,
    pub error: Option<String>,
    pub exit_code: Option<i32>,
    pub signal: Option<String>,
    pub first_byte_ms: Option<i64>,
    pub total_ms: i64,
    pub stdout_bytes: i64,
    pub stderr_bytes: i64,
    pub cost_usd: Option<f64>,
    pub input_tokens: i64,
    pub output_tokens: i64,
    pub total_tokens: i64,
}

impl RunResult {
    /// Resultado sin ejecución (cancelado antes de lanzar, error previo...).
    pub fn bare(status: &'static str, error: Option<String>) -> Self {
        RunResult {
            status,
            content: String::new(),
            error,
            exit_code: None,
            signal: None,
            first_byte_ms: None,
            total_ms: 0,
            stdout_bytes: 0,
            stderr_bytes: 0,
            cost_usd: None,
            input_tokens: 0,
            output_tokens: 0,
            total_tokens: 0,
        }
    }
}

#[derive(Clone)]
pub struct RunControl {
    pub(crate) cancel_tx: mpsc::UnboundedSender<()>,
    pub(crate) broker: Arc<Broker>,
}

impl RunControl {
    /// Pide un cierre limpio y escala a forzoso si hace falta.
    pub fn cancel(&self) {
        let _ = self.cancel_tx.send(());
    }

    /// Responde a una tarjeta de permiso. false si la petición ya no existe.
    pub fn respond_permission(&self, id: &str, decision: Decision) -> bool {
        self.broker.resolve(id, decision)
    }
}

pub(crate) enum Action {
    Timeout,
    Kill(Sig),
}

pub(crate) fn initial_signal() -> Sig {
    if cfg!(windows) { Sig::Term } else { Sig::Int }
}

pub(crate) fn guarded_emit(on_event: &OnEvent, finished: &Arc<AtomicBool>) -> Emit {
    let (oe, f) = (on_event.clone(), finished.clone());
    Arc::new(move |e| {
        if !f.load(Ordering::SeqCst) {
            oe(e)
        }
    })
}

pub(crate) fn tail(existing: &mut String, more: &str) {
    existing.push_str(more);
    let n = existing.chars().count();
    if n > STDERR_TAIL_MAX {
        *existing = existing.chars().skip(n - STDERR_TAIL_MAX).collect();
    }
}

pub fn start_run(opts: RunOptions, on_event: OnEvent) -> (RunControl, JoinHandle<RunResult>) {
    let finished = Arc::new(AtomicBool::new(false));
    let emit = guarded_emit(&on_event, &finished);
    let broker = Broker::new(emit.clone());
    let (cancel_tx, cancel_rx) = mpsc::unbounded_channel();
    let control = RunControl { cancel_tx, broker: broker.clone() };
    (control, tokio::spawn(run_task(opts, on_event, emit, finished, broker, cancel_rx)))
}

fn control_response(request_id: &str, input: &Value, decision: Decision) -> String {
    let response = match decision {
        Decision::Allow => json!({"behavior": "allow", "updatedInput": input}),
        Decision::Deny => json!({"behavior": "deny", "message": "El usuario denegó el permiso en PlvsVltra."}),
    };
    format!("{}\n", json!({"type": "control_response", "response": {"subtype": "success", "request_id": request_id, "response": response}}))
}

async fn run_task(
    opts: RunOptions,
    on_event: OnEvent,
    emit: Emit,
    finished: Arc<AtomicBool>,
    broker: Arc<Broker>,
    mut cancel_rx: mpsc::UnboundedReceiver<()>,
) -> RunResult {
    let started = Instant::now();
    let mut norm = Normalizer::new();
    let (mut dec_out, mut dec_err) = (Utf8Decoder::default(), Utf8Decoder::default());
    let (mut cancel_requested, mut timed_out) = (false, false);
    let (mut first_byte_ms, mut stdout_bytes, mut stderr_bytes) = (None::<i64>, 0i64, 0i64);
    let mut stderr_tail = String::new();
    let mut spawn_error: Option<String> = None;
    let (mut exit_code, mut signal) = (None::<i32>, None::<String>);

    match spawn(&opts.binary, &opts.args, &opts.cwd) {
        Err(e) => spawn_error = Some(format!("No se pudo lanzar {}: {e}", opts.agent)),
        Ok(mut sp) => {
            emit(json!({"type": "start", "agent": opts.agent, "model": opts.model, "pid": sp.pid}));
            if let Some(text) = &opts.stdin {
                let _ = sp.stdin.send(StdinMsg::Write(text.clone()));
            }
            if !opts.interactive {
                let _ = sp.stdin.send(StdinMsg::Close);
            }
            let mut deadlines: Vec<(Instant, Action)> = vec![(Instant::now() + opts.timeout, Action::Timeout)];
            let (mut out_open, mut err_open, mut cancel_open) = (true, true, true);
            let mut exited = false;
            let pid = sp.pid;
            loop {
                let next = deadlines.iter().map(|d| d.0).min().unwrap_or_else(|| Instant::now() + Duration::from_secs(3600));
                tokio::select! {
                    c = sp.out.recv(), if out_open => match c {
                        Some(bytes) => {
                            stdout_bytes += bytes.len() as i64;
                            first_byte_ms.get_or_insert(started.elapsed().as_millis() as i64);
                            let text = dec_out.write(&bytes);
                            for e in norm.push(&text) { emit(e); }
                            for p in norm.permissions.drain(..) {
                                let (tx, rid, input) = (sp.stdin.clone(), p.request_id.clone(), p.input.clone());
                                broker.request(&p.request_id, &p.tool, &p.summary, None, Box::new(move |d| {
                                    let _ = tx.send(StdinMsg::Write(control_response(&rid, &input, d)));
                                }));
                            }
                            for id in norm.cancelled_permissions.drain(..) { broker.withdraw(&id); }
                            // Con stdin abierto, el CLI no termina solo: al llegar el resultado se cierra para que salga.
                            if opts.interactive && norm.result_info().is_some() { let _ = sp.stdin.send(StdinMsg::Close); }
                        }
                        None => out_open = false,
                    },
                    c = sp.err.recv(), if err_open => match c {
                        Some(bytes) => {
                            stderr_bytes += bytes.len() as i64;
                            let text = dec_err.write(&bytes);
                            if !text.is_empty() {
                                tail(&mut stderr_tail, &text);
                                emit(json!({"type": "stderr", "text": text}));
                            }
                        }
                        None => err_open = false,
                    },
                    r = &mut sp.exit, if !exited => {
                        exited = true;
                        (exit_code, signal) = r.unwrap_or((None, None));
                    },
                    m = cancel_rx.recv(), if cancel_open => match m {
                        Some(()) => if !cancel_requested {
                            cancel_requested = true;
                            broker.cancel_all();
                            if !exited { if let Some(p) = pid { kill_tree(p, initial_signal()); } }
                            deadlines.push((Instant::now() + opts.kill_grace, Action::Kill(Sig::Term)));
                            deadlines.push((Instant::now() + opts.kill_grace * 2, Action::Kill(Sig::Kill)));
                        },
                        None => cancel_open = false,
                    },
                    _ = tokio::time::sleep_until(next) => {
                        let now = Instant::now();
                        let (due, rest): (Vec<_>, Vec<_>) = deadlines.into_iter().partition(|d| d.0 <= now);
                        deadlines = rest;
                        for (_, action) in due {
                            match action {
                                Action::Timeout => {
                                    timed_out = true;
                                    if !exited { if let Some(p) = pid { kill_tree(p, initial_signal()); } }
                                    deadlines.push((Instant::now() + opts.kill_grace, Action::Kill(Sig::Term)));
                                    deadlines.push((Instant::now() + opts.kill_grace * 2, Action::Kill(Sig::Kill)));
                                }
                                Action::Kill(sig) => if !exited { if let Some(p) = pid { kill_tree(p, sig); } },
                            }
                        }
                    }
                }
                if exited && !out_open && !err_open {
                    break;
                }
            }
        }
    }

    for e in norm.push(&dec_out.end()) {
        emit(e);
    }
    broker.cancel_all();
    for e in norm.flush() {
        emit(e);
    }
    let rest = dec_err.end();
    if !rest.is_empty() {
        tail(&mut stderr_tail, &rest);
    }

    let info = norm.result_info().cloned();
    let (status, error): (&'static str, Option<String>) = if cancel_requested {
        ("cancelled", None)
    } else if timed_out {
        ("timeout", Some(format!("Tiempo límite de {} s superado.", opts.timeout.as_secs_f64().round() as i64)))
    } else if let Some(e) = spawn_error {
        ("error", Some(e))
    } else if exit_code != Some(0) {
        let fallback = if stderr_tail.trim().is_empty() {
            format!("El proceso terminó con código {}.", exit_code.map(|c| c.to_string()).unwrap_or_else(|| "desconocido".into()))
        } else {
            stderr_tail.trim().to_string()
        };
        ("error", Some(norm.reported_error().map(String::from).unwrap_or(fallback)))
    } else if info.as_ref().is_some_and(|i| i.is_error) || norm.reported_error().is_some() {
        ("error", Some(norm.reported_error().unwrap_or("El CLI terminó con error.").to_string()))
    } else if norm.text().trim().is_empty() {
        let msg = if norm.unrecognized > 0 {
            format!(
                "El CLI no devolvió texto reconocible ({} líneas con formato desconocido, p. ej. {}).",
                norm.unrecognized,
                norm.unrecognized_sample.clone().unwrap_or_default()
            )
        } else {
            "El CLI terminó sin devolver texto.".into()
        };
        ("error", Some(msg))
    } else {
        ("done", None)
    };

    let total_ms = started.elapsed().as_millis() as i64;
    let content = norm.text().to_string();
    // El evento `done` es siempre el último: se emite antes de cerrar el canal.
    on_event(json!({"type": "done", "status": status, "content": content, "error": error, "exitCode": exit_code, "signal": signal, "totalMs": total_ms}));
    finished.store(true, Ordering::SeqCst);
    RunResult {
        status,
        content,
        error,
        exit_code,
        signal,
        first_byte_ms,
        total_ms,
        stdout_bytes,
        stderr_bytes,
        cost_usd: info.as_ref().and_then(|i| i.cost_usd),
        input_tokens: info.as_ref().map(|i| i.input_tokens).unwrap_or(0),
        output_tokens: info.as_ref().map(|i| i.output_tokens).unwrap_or(0),
        total_tokens: info.as_ref().map(|i| i.total_tokens).unwrap_or(0),
    }
}
