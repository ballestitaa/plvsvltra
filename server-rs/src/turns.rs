//! Orquesta un turno: router → ContextBridge → runner → persistencia → actualización de memoria
//! (port de turns.ts). Solo hay un turno activo a la vez y cada uno nace de una petición explícita.
use serde_json::{json, Map, Value};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::{broadcast, watch};

use crate::{
    acp::{start_acp_run, AcpOptions},
    bridge::{self, AfterTurnInput},
    commands::build_agent_command,
    db::{MessageRow, Store},
    errors::{ApiError, ApiResult},
    memory::{AfterTurn, MemoryService},
    permissions::Decision,
    proc::ResolveBinary,
    router::Router,
    runner::{start_run, OnEvent, RunControl, RunOptions, RunResult},
};

pub const MAX_PROMPT_CHARS: usize = 20_000;
/// Últimos 2 intercambios (usuario + agente).
const HISTORY_MESSAGES: usize = 4;
const RETAIN_FINISHED: Duration = Duration::from_secs(10 * 60);

pub type Seq = (u64, Value);

struct Log {
    events: Vec<Seq>,
    finished: bool,
}

pub struct Turn {
    pub id: String,
    pub thread_id: String,
    log: Mutex<Log>,
    tx: broadcast::Sender<Seq>,
    cancel_tx: watch::Sender<bool>,
    control: Mutex<Option<RunControl>>,
}

impl Turn {
    fn new(id: String, thread_id: String) -> Arc<Self> {
        Arc::new(Turn {
            id,
            thread_id,
            log: Mutex::new(Log { events: vec![], finished: false }),
            tx: broadcast::channel(4096).0,
            cancel_tx: watch::channel(false).0,
            control: Mutex::new(None),
        })
    }

    pub fn emit(&self, event: Value) {
        let mut log = self.log.lock().unwrap();
        let id = log.events.len() as u64 + 1;
        if event["type"] == "done" {
            log.finished = true;
        }
        log.events.push((id, event.clone()));
        let _ = self.tx.send((id, event));
    }

    pub fn is_finished(&self) -> bool {
        self.log.lock().unwrap().finished
    }

    fn is_cancelled(&self) -> bool {
        *self.cancel_tx.borrow()
    }

    fn cancel(&self) {
        let _ = self.cancel_tx.send(true);
        if let Some(c) = self.control.lock().unwrap().as_ref() {
            c.cancel();
        }
    }

    /// Eventos con id > `after`.
    pub fn events_after(&self, after: u64) -> Vec<Seq> {
        self.log.lock().unwrap().events.iter().filter(|(id, _)| *id > after).cloned().collect()
    }
}

pub struct Subscription {
    pub turn: Arc<Turn>,
    /// Eventos ya emitidos con id > afterId, para reproducir.
    pub replay: Vec<Seq>,
    /// Eventos futuros (None si el turno ya terminó).
    pub rx: Option<broadcast::Receiver<Seq>>,
}

struct Context {
    thread_id: String,
    project_path: PathBuf,
    project_name: String,
    cwd: PathBuf,
    mode: String,
    /// Modelo elegido a mano para el agente forzado; None = el que decide el router/ajustes.
    direct_model: Option<String>,
    prompt: String,
    user_message: MessageRow,
    assistant_message: MessageRow,
}

pub struct TurnManager {
    pub store: Arc<Store>,
    pub router: Arc<Router>,
    pub memory: Arc<MemoryService>,
    pub resolve: ResolveBinary,
    pub kill_grace: Duration,
    turns: Arc<Mutex<HashMap<String, Arc<Turn>>>>,
    active_id: Mutex<Option<String>>,
}

fn title_from(prompt: &str) -> String {
    let line = prompt.lines().find(|l| !l.trim().is_empty()).unwrap_or(prompt);
    let flat = line.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() > 60 { format!("{}…", flat.chars().take(59).collect::<String>()) } else { flat }
}

fn str_of<'a>(m: &'a Map<String, Value>, k: &str) -> &'a str {
    m.get(k).and_then(Value::as_str).unwrap_or("")
}

impl TurnManager {
    pub fn new(store: Arc<Store>, router: Arc<Router>, memory: Arc<MemoryService>, resolve: ResolveBinary, kill_grace: Duration) -> Arc<Self> {
        Arc::new(TurnManager { store, router, memory, resolve, kill_grace, turns: Arc::new(Mutex::new(HashMap::new())), active_id: Mutex::new(None) })
    }

    /// `{turnId, threadId}` del turno en curso, o None.
    pub fn active(&self) -> Option<(String, String)> {
        let id = self.active_id.lock().unwrap().clone()?;
        let turn = self.turns.lock().unwrap().get(&id).cloned()?;
        (!turn.is_finished()).then(|| (turn.id.clone(), turn.thread_id.clone()))
    }

    /// Valida, reserva el hueco de turno activo y lanza la ejecución. Sin esperas entre la comprobación
    /// y la reserva: dos POST simultáneos no pueden arrancar dos agentes.
    pub fn start(self: &Arc<Self>, thread_id: &str, prompt: &str, mode: Option<&str>, model: Option<&str>) -> ApiResult<Value> {
        let busy = || ApiError::new(409, "Ya hay una ejecución en curso. Detenla o espera a que termine.");
        let prompt = prompt.trim().to_string();
        if prompt.is_empty() {
            return Err(ApiError::new(400, "El prompt está vacío."));
        }
        if prompt.chars().count() > MAX_PROMPT_CHARS {
            return Err(ApiError::with(400, "El prompt supera {max} caracteres.", &[("max", json!(MAX_PROMPT_CHARS))]));
        }
        let db = |e: rusqlite::Error| ApiError::internal(e);
        let thread = self.store.get_thread(thread_id).map_err(db)?.ok_or_else(|| ApiError::new(404, "Hilo no encontrado."))?;
        let project = self.store.get_project(&thread.project_id).map_err(db)?.ok_or_else(|| ApiError::new(404, "Proyecto no encontrado."))?;
        let cwd = if thread.isolation == "worktree" { thread.worktree_path.clone() } else { Some(project.path.clone()) };
        let cwd_ok = cwd.as_ref().filter(|c| Path::new(c).is_dir());
        let Some(cwd) = cwd_ok else {
            let shown = match &cwd {
                Some(c) => json!(c),
                None => json!({"key": "(sin worktree)"}),
            };
            return Err(ApiError::with(409, "La carpeta de trabajo no existe: {cwd}.", &[("cwd", shown)]));
        };

        // Sección crítica: comprobar y reservar el turno activo.
        let mut active = self.active_id.lock().unwrap();
        if active.as_ref().and_then(|id| self.turns.lock().unwrap().get(id).cloned()).is_some_and(|t| !t.is_finished()) {
            return Err(busy());
        }
        let mode = mode.map(String::from).unwrap_or_else(|| thread.mode.clone());
        if mode != thread.mode {
            self.store.update_thread(&thread.id, None, Some(&mode)).map_err(db)?;
        }
        if thread.title == "Nuevo hilo" {
            self.store.update_thread(&thread.id, Some(&title_from(&prompt)), None).map_err(db)?;
        }
        let user_message = self.store.insert_user_message(&thread.id, &prompt).map_err(db)?;
        let assistant_message = self.store.insert_assistant_placeholder(&thread.id).map_err(db)?;
        self.store.touch_thread(&thread.id).map_err(db)?;
        self.store.touch_project(&project.id).map_err(db)?;

        let turn = Turn::new(crate::db::new_id(), thread.id.clone());
        self.turns.lock().unwrap().insert(turn.id.clone(), turn.clone());
        *active = Some(turn.id.clone());
        drop(active);

        let ctx = Context {
            thread_id: thread.id.clone(),
            project_path: PathBuf::from(&project.path),
            project_name: project.name.clone(),
            cwd: PathBuf::from(cwd),
            mode,
            direct_model: model.filter(|m| !m.is_empty()).map(String::from),
            prompt,
            user_message: user_message.clone(),
            assistant_message: assistant_message.clone(),
        };
        let me = self.clone();
        let t = turn.clone();
        tokio::spawn(async move { me.execute(t, ctx).await });
        Ok(json!({"turnId": turn.id, "threadId": thread.id, "userMessage": user_message, "assistantMessage": assistant_message}))
    }

    /// Reproduce los eventos con id > afterId y deja el receptor suscrito hasta que termine el turno.
    pub fn subscribe(&self, turn_id: &str, after_id: u64) -> Option<Subscription> {
        let turn = self.turns.lock().unwrap().get(turn_id).cloned()?;
        // Bajo el mismo cerrojo que `emit`: no se pierde ni se duplica ningún evento.
        let log = turn.log.lock().unwrap();
        let replay = log.events.iter().filter(|(id, _)| *id > after_id).cloned().collect();
        let rx = (!log.finished).then(|| turn.tx.subscribe());
        drop(log);
        Some(Subscription { turn, replay, rx })
    }

    pub fn has(&self, turn_id: &str) -> bool {
        self.turns.lock().unwrap().contains_key(turn_id)
    }

    /// Respuesta del usuario a una tarjeta de permiso. false si el turno o la petición ya no existen.
    pub fn respond_permission(&self, turn_id: &str, permission_id: &str, decision: Decision) -> bool {
        let Some(turn) = self.turns.lock().unwrap().get(turn_id).cloned() else { return false };
        if turn.is_finished() {
            return false;
        }
        let control = turn.control.lock().unwrap().clone();
        control.is_some_and(|c| c.respond_permission(permission_id, decision))
    }

    pub fn cancel(&self, turn_id: &str) -> bool {
        let Some(turn) = self.turns.lock().unwrap().get(turn_id).cloned() else { return false };
        if turn.is_finished() {
            return false;
        }
        turn.cancel();
        true
    }

    /// Cancela el turno activo y espera (con tope) a que el proceso termine.
    pub async fn shutdown(&self) {
        let Some(turn) = self.active_id.lock().unwrap().clone().and_then(|id| self.turns.lock().unwrap().get(&id).cloned()) else { return };
        if turn.is_finished() {
            return;
        }
        turn.cancel();
        for _ in 0..160 {
            if turn.is_finished() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    async fn execute(self: Arc<Self>, turn: Arc<Turn>, ctx: Context) {
        let mut run_id: Option<String> = None;
        let (mut agent, mut model): (Option<String>, Option<String>) = (None, None);
        let outcome = self.run_turn(&turn, &ctx, &mut run_id, &mut agent, &mut model).await;
        let result = match outcome {
            Ok(r) => r,
            Err(msg) => {
                if turn.is_cancelled() { RunResult::bare("cancelled", None) } else { RunResult::bare("error", Some(msg)) }
            }
        };
        self.finalize(&turn, &ctx, result, run_id, agent, model).await;
    }

    async fn run_turn(&self, turn: &Arc<Turn>, ctx: &Context, run_id: &mut Option<String>, agent: &mut Option<String>, model: &mut Option<String>) -> Result<RunResult, String> {
        let db = |e: rusqlite::Error| e.to_string();
        turn.emit(json!({"type": "routing"}));
        let settings = self.store.get_settings().map_err(db)?;
        let mut cancel_rx = turn.cancel_tx.subscribe();
        let Ok(decision) = self.router.decide(&ctx.prompt, &ctx.mode, &settings, &mut cancel_rx).await else {
            return Ok(RunResult::bare("cancelled", None));
        };
        if turn.is_cancelled() {
            return Ok(RunResult::bare("cancelled", None));
        }

        *agent = Some(decision.target.clone());
        // Modelo elegido a mano en la barra: solo aplica si el agente forzado coincide con el modelo.
        let direct = ctx.direct_model.clone().filter(|_| ctx.mode == decision.target);
        *model = direct.or_else(|| decision.model.clone());
        self.store.set_message_route(&ctx.assistant_message.id, &decision.target, model.as_deref(), decision.source, &decision.reason).map_err(db)?;
        turn.emit(json!({
            "type": "route", "agent": decision.target, "modelHint": decision.model_hint, "model": model,
            "source": decision.source, "reason": decision.reason, "routerMs": decision.router_ms, "effort": decision.effort
        }));

        let Some(binary) = (self.resolve)(&decision.target) else {
            return Ok(RunResult::bare("error", Some(format!("`{}` no está en el PATH del sistema.", decision.target))));
        };

        let (store, memory, c) = (self.store.clone(), self.memory.clone(), (ctx.project_path.clone(), ctx.project_name.clone()));
        let (thread_id, exclude) = (ctx.thread_id.clone(), [ctx.user_message.id.clone(), ctx.assistant_message.id.clone()]);
        let (summary, history, mem) = tokio::task::spawn_blocking(move || {
            let _ = bridge::ensure(&c.0, &c.1);
            let summary = bridge::read_summary(&c.0);
            let history = store.recent_turns(&thread_id, HISTORY_MESSAGES, &[&exclude[0], &exclude[1]]).unwrap_or_default();
            (summary, history, memory.assemble(&c.0).unwrap_or_default())
        })
        .await
        .map_err(|e| e.to_string())?;
        let prompt = bridge::build_prompt(&summary, str_of(&settings, "userMemory"), &mem, &history, &ctx.prompt);

        *run_id = Some(self.store.insert_run(&ctx.assistant_message.id, &ctx.thread_id, &decision.target, model.as_deref(), decision.router_ms).map_err(db)?);
        if turn.is_cancelled() {
            return Ok(RunResult::bare("cancelled", None));
        }

        // El `done` lo emite finalize() cuando la base de datos y la memoria ya están actualizadas.
        let t = turn.clone();
        let on_event: OnEvent = Arc::new(move |e| {
            if e["type"] != "done" {
                t.emit(e)
            }
        });
        let timeout = Duration::from_secs(settings.get("runTimeoutSec").and_then(Value::as_u64).unwrap_or(600));
        let (control, handle) = if decision.target == "agy" {
            // agy va por ACP: así puede preguntar permisos y la UI responde con una tarjeta.
            start_acp_run(
                AcpOptions {
                    binary,
                    prompt,
                    model: model.clone(),
                    cwd: ctx.cwd.clone(),
                    timeout,
                    auto_approve: str_of(&settings, "permissionPolicy") == "auto",
                    kill_grace: self.kill_grace,
                },
                on_event,
            )
        } else {
            let command = build_agent_command(&decision.target, &prompt, model.as_deref(), &settings, decision.effort.as_deref())?;
            start_run(
                RunOptions {
                    agent: decision.target.clone(),
                    binary,
                    args: command.args,
                    stdin: command.stdin,
                    interactive: command.interactive,
                    model: command.model,
                    cwd: ctx.cwd.clone(),
                    timeout,
                    kill_grace: self.kill_grace,
                },
                on_event,
            )
        };
        *turn.control.lock().unwrap() = Some(control.clone());
        // Si se canceló justo antes de registrar el control, se cancela ahora.
        if turn.is_cancelled() {
            control.cancel();
        }
        handle.await.map_err(|e| e.to_string())
    }

    async fn finalize(&self, turn: &Arc<Turn>, ctx: &Context, result: RunResult, run_id: Option<String>, agent: Option<String>, model: Option<String>) {
        if turn.is_finished() {
            return;
        }
        let total_ms = result.total_ms;
        let save = || -> rusqlite::Result<()> {
            self.store.finish_message(&ctx.assistant_message.id, result.status, &result.content, result.error.as_deref())?;
            if let Some(id) = &run_id {
                self.store.finish_run(id, &result)?;
            }
            self.store.touch_thread(&ctx.thread_id)
        };
        if let Err(e) = save() {
            eprintln!("No se pudo guardar el turno: {e}");
        }

        if let Some(agent) = agent.clone() {
            let (pp, pn, cwd, tid, st, pr, ans) = (
                ctx.project_path.clone(), ctx.project_name.clone(), ctx.cwd.clone(), ctx.thread_id.clone(),
                result.status, ctx.prompt.clone(), result.content.clone(),
            );
            let m = model.clone();
            let r = tokio::task::spawn_blocking(move || {
                bridge::after_turn(&AfterTurnInput {
                    project_path: &pp, project_name: &pn, cwd: &cwd, thread_id: &tid, agent: &agent,
                    model: m.as_deref(), status: st, prompt: &pr, answer: &ans, duration_ms: total_ms,
                })
            })
            .await;
            match r {
                Ok(Ok(())) => {}
                Ok(Err(e)) => eprintln!("No se pudo actualizar la memoria compartida: {e}"),
                Err(e) => eprintln!("No se pudo actualizar la memoria compartida: {e}"),
            }
        }

        turn.emit(json!({
            "type": "done", "status": result.status, "content": result.content, "error": result.error,
            "exitCode": result.exit_code, "signal": result.signal, "totalMs": total_ms
        }));
        // En segundo plano: la extracción llama a un modelo y no debe retrasar el cierre del turno.
        if agent.is_some() {
            let memory = self.memory.clone();
            let input = AfterTurn { project_path: ctx.project_path.clone(), prompt: ctx.prompt.clone(), answer: result.content.clone(), status: result.status.to_string() };
            tokio::spawn(async move {
                if let Err(e) = memory.after_turn(input).await {
                    eprintln!("No se pudo actualizar la memoria: {e}");
                }
            });
        }
        let mut active = self.active_id.lock().unwrap();
        if active.as_deref() == Some(turn.id.as_str()) {
            *active = None;
        }
        drop(active);
        let (id, map) = (turn.id.clone(), self.turns.clone());
        tokio::spawn(async move {
            tokio::time::sleep(RETAIN_FINISHED).await;
            map.lock().unwrap().remove(&id);
        });
    }
}
