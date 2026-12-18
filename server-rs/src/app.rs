//! Rutas HTTP y seguridad (port de server/src/app.ts). Fase 1: sin turnos, cuota ni catálogo de modelos.
use axum::{
    body::{Body, Bytes},
    extract::{Path as UrlPath, Query, Request, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{sse::{Event, KeepAlive, Sse}, IntoResponse, Response},
    routing::{any, delete, get, patch, post, put},
    Json, Router,
};
use regex::Regex;
use serde_json::{json, Map, Value};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tower_http::services::{ServeDir, ServeFile};

use crate::{
    bridge,
    catalog::Catalog,
    db::{new_id, NewThread, Store},
    errors::{ApiError, ApiResult},
    git, health,
    memory::MemoryService,
    permissions::Decision,
    proc::{resolve_on_path, ResolveBinary},
    router::{Classifier, Router as AgentRouter},
    settings,
    turns::TurnManager,
    usage::UsageService,
};

const WEB_CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const HEALTH_TTL: Duration = Duration::from_secs(10);
const MODES: [&str; 3] = ["auto", "claude", "agy"];
const OPENABLE_EXT: &str = r"(?i)\.(md|markdown|txt|log|csv|tsv|json|ya?ml|toml|pdf|png|jpe?g|gif|webp|bmp|ico|mp3|wav|ogg|mp4|webm|mov|docx|xlsx|pptx|odt|ods|odp|rtf)$";

pub struct Options {
    pub port: u16,
    pub web_port: u16,
    pub data_dir: PathBuf,
    /// Si se indica, el servidor sirve la web compilada en `/` (modo escritorio).
    pub web_dist: Option<PathBuf>,
    /// Si se indica, toda petición a `/api/*` debe llevar este token.
    pub api_token: Option<String>,
    /// Resuelve `claude`/`agy`/`ollama` en el PATH; las pruebas lo sustituyen por binarios falsos.
    pub resolve_binary: Option<ResolveBinary>,
    /// Espera antes de escalar un cierre forzoso (por defecto 2500 ms).
    pub kill_grace_ms: Option<u64>,
}

/// El router HTTP y el gestor de turnos (para cerrarlo ordenadamente al salir).
pub struct App {
    pub router: Router,
    pub turns: Arc<TurnManager>,
}

pub struct AppState {
    usage: Arc<UsageService>,
    turns: Arc<TurnManager>,
    catalog: Arc<Catalog>,
    store: Arc<Store>,
    opts: Options,
    hosts: HashSet<String>,
    origins: HashSet<String>,
    health: Mutex<Option<(Instant, Value)>>,
    openable: Regex,
}

type S = State<Arc<AppState>>;

pub fn build(store: Arc<Store>, opts: Options) -> App {
    let hosts: HashSet<String> = [opts.port, opts.web_port]
        .iter()
        .flat_map(|p| [format!("127.0.0.1:{p}"), format!("localhost:{p}")])
        .collect();
    let origins = hosts.iter().map(|h| format!("http://{h}")).collect();
    let web_dist = opts.web_dist.clone();
    let resolve: ResolveBinary = opts.resolve_binary.clone().unwrap_or_else(|| Arc::new(|n: &str| resolve_on_path(n).map(|p| p.to_string_lossy().to_string())));
    let catalog = Catalog::new(resolve.clone());
    let classifier = Classifier::new(resolve.clone());
    let router = Arc::new(AgentRouter { catalog: catalog.clone(), classifier: classifier.clone() });
    let memory = MemoryService::new(opts.data_dir.clone(), Some(classifier));
    let grace = std::time::Duration::from_millis(opts.kill_grace_ms.unwrap_or(2500));
    let turns = TurnManager::new(store.clone(), router, memory, resolve, grace);
    let usage = UsageService::new(store.clone(), turns.resolve.clone());
    let state = Arc::new(AppState { usage, turns: turns.clone(), catalog, store, opts, hosts, origins, health: Mutex::new(None), openable: Regex::new(OPENABLE_EXT).unwrap() });

    let api = Router::new()
        .route("/health", get(get_health))
        .route("/settings", get(get_settings).put(put_settings))
        .route("/metrics", get(metrics))
        .route("/projects", get(list_projects).post(add_project))
        .route("/projects/{id}", delete(delete_project))
        .route("/projects/{id}/threads", get(list_threads).post(create_thread))
        .route("/threads/{id}", patch(patch_thread).delete(delete_thread))
        .route("/threads/{id}/messages", get(list_messages))
        .route("/projects/{id}/context", get(get_context))
        .route("/projects/{id}/summary", put(put_summary))
        .route("/projects/{id}/state", patch(patch_state))
        .route("/threads/{id}/git", get(thread_git))
        .route("/projects/{id}/git", get(project_git))
        .route("/threads/{id}/open-file", post(open_file))
        .route("/claude/models", get(|st: S, q: Query<HashMap<String, String>>| agent_models(st, "claude", q)))
        .route("/agy/models", get(|st: S, q: Query<HashMap<String, String>>| agent_models(st, "agy", q)))
        .route("/usage", get(|State(st): S| async move { Json(st.usage.get_cached()) }))
        .route("/usage/refresh", post(|State(st): S| async move { Json(st.usage.refresh().await) }))
        .route("/system/install-ollama", post(setup_ollama))
        .route("/system/setup-ollama", post(setup_ollama))
        .route("/threads/{id}/turns", post(start_turn))
        .route("/turns/active", get(active_turn))
        .route("/turns/{id}/cancel", post(cancel_turn))
        .route("/turns/{id}/permissions/{permission_id}", post(respond_permission))
        .route("/turns/{id}/events", get(turn_events))
        .fallback(any(not_ported));

    let mut app = Router::new().nest("/api", api);
    if let Some(root) = web_dist {
        app = app.fallback_service(ServeDir::new(&root).fallback(ServeFile::new(root.join("index.html"))));
    }
    let router = app.layer(middleware::from_fn_with_state(state.clone(), security)).layer(axum::extract::DefaultBodyLimit::max(1024 * 1024)).with_state(state);
    App { router, turns }
}

async fn not_ported(req: Request) -> ApiError {
    let _ = req;
    ApiError::new(501, "Esta ruta todavía no está portada a Rust.")
}

fn token_ok(headers: &HeaderMap, token: &str) -> bool {
    let from_cookie = headers
        .get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|c| c.split(';').map(str::trim).find_map(|p| p.strip_prefix("pv_token=")));
    let given = headers.get("x-plvsvltra-token").and_then(|v| v.to_str().ok()).or(from_cookie).unwrap_or("");
    // Comparación en tiempo constante.
    given.len() == token.len() && given.bytes().zip(token.bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}

/// Solo la propia UI local puede hablar con el servidor: Host, Origin y token por arranque.
async fn security(State(st): S, req: Request, next: Next) -> Response {
    let host = req.headers().get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
    if !st.hosts.contains(host) {
        return ApiError::new(403, "Host no permitido.").into_response();
    }
    let origin = req.headers().get(header::ORIGIN).and_then(|v| v.to_str().ok()).map(String::from);
    if origin.as_ref().is_some_and(|o| !st.origins.contains(o)) {
        return ApiError::new(403, "Origen no permitido.").into_response();
    }
    let is_api = req.uri().path().starts_with("/api/");
    if let Some(token) = &st.opts.api_token {
        if is_api && !token_ok(req.headers(), token) {
            return ApiError::new(401, "Falta el token de la API.").into_response();
        }
    }
    let cors = |mut res: Response| {
        if let Some(o) = origin.as_deref().and_then(|o| HeaderValue::from_str(o).ok()) {
            res.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, o);
            res.headers_mut().insert(header::VARY, HeaderValue::from_static("Origin"));
        }
        res
    };
    if req.method() == Method::OPTIONS && origin.is_some() {
        let mut res = Response::new(Body::empty());
        *res.status_mut() = StatusCode::NO_CONTENT;
        let h = res.headers_mut();
        h.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static("GET, POST, PUT, PATCH, DELETE, OPTIONS"));
        h.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, HeaderValue::from_static("content-type, x-plvsvltra-token, last-event-id"));
        return cors(res);
    }
    let is_asset = req.uri().path().starts_with("/assets/");
    let mut res = next.run(req).await;
    // El index.html referencia bundles con hash: revalidar siempre evita servir una web vieja desde la caché del webview.
    if !is_api && !is_asset {
        res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    }
    // La web renderiza texto de modelos: sin scripts ajenos ni conexiones fuera del propio servidor.
    if !is_api && st.opts.web_dist.is_some() {
        res.headers_mut().insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(WEB_CSP));
    }
    cors(res)
}

// ---- helpers ----
fn db_err(e: rusqlite::Error) -> ApiError {
    ApiError::internal(e)
}

fn body_obj(bytes: &Bytes) -> ApiResult<Map<String, Value>> {
    if bytes.iter().all(u8::is_ascii_whitespace) {
        return Ok(Map::new());
    }
    match serde_json::from_slice::<Value>(bytes) {
        Ok(Value::Object(o)) => Ok(o),
        Ok(Value::Null) => Ok(Map::new()),
        _ => Err(ApiError::new(400, "Cuerpo JSON no válido.")),
    }
}

fn require_project(st: &AppState, id: &str) -> ApiResult<crate::db::ProjectRow> {
    st.store.get_project(id).map_err(db_err)?.ok_or_else(|| ApiError::new(404, "Proyecto no encontrado."))
}

fn require_thread(st: &AppState, id: &str) -> ApiResult<crate::db::ThreadRow> {
    st.store.get_thread(id).map_err(db_err)?.ok_or_else(|| ApiError::new(404, "Hilo no encontrado."))
}

/// Proyecto, hilo y carpeta de trabajo (el worktree del hilo si lo tiene).
fn thread_cwd(st: &AppState, id: &str) -> ApiResult<(crate::db::ThreadRow, crate::db::ProjectRow, PathBuf)> {
    let thread = require_thread(st, id)?;
    let project = require_project(st, &thread.project_id)?;
    let cwd = if thread.isolation == "worktree" { thread.worktree_path.clone().unwrap_or_else(|| project.path.clone()) } else { project.path.clone() };
    Ok((thread, project, PathBuf::from(cwd)))
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> ApiResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(ApiError::internal)
}

// ---- salud y ajustes ----
async fn get_health(State(st): S, Query(q): Query<HashMap<String, String>>) -> ApiResult<Json<Value>> {
    let refresh = q.get("refresh").is_some_and(|v| v == "1");
    if !refresh {
        if let Some((at, report)) = st.health.lock().unwrap().as_ref() {
            if at.elapsed() < HEALTH_TTL {
                return Ok(Json(report.clone()));
            }
        }
    }
    let s = st.store.get_settings().map_err(db_err)?;
    let (url, model) = (s["ollamaUrl"].as_str().unwrap_or_default().to_string(), s["ollamaModel"].as_str().unwrap_or_default().to_string());
    let report = blocking(move || health::run_healthcheck(&url, &model)).await?;
    *st.health.lock().unwrap() = Some((Instant::now(), report.clone()));
    Ok(Json(report))
}

async fn get_settings(State(st): S) -> ApiResult<Json<Map<String, Value>>> {
    Ok(Json(st.store.get_settings().map_err(db_err)?))
}

async fn put_settings(State(st): S, body: Bytes) -> ApiResult<Json<Map<String, Value>>> {
    let parsed: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    let patch = settings::validate_patch(&parsed)?;
    let saved = st.store.save_settings(&patch).map_err(db_err)?;
    *st.health.lock().unwrap() = None;
    Ok(Json(saved))
}

async fn metrics(State(st): S) -> ApiResult<Json<Vec<crate::db::MetricsRow>>> {
    Ok(Json(st.store.metrics().map_err(db_err)?))
}

// ---- proyectos ----
async fn list_projects(State(st): S) -> ApiResult<Json<Vec<crate::db::ProjectRow>>> {
    Ok(Json(st.store.list_projects().map_err(db_err)?))
}

async fn add_project(State(st): S, body: Bytes) -> ApiResult<Response> {
    let b = body_obj(&body)?;
    let path = b.get("path").and_then(Value::as_str).filter(|p| Path::new(p).is_absolute());
    let Some(path) = path else { return Err(ApiError::new(400, "Indica la ruta absoluta de una carpeta local.")) };
    let real = dunce::canonicalize(path).ok().filter(|p| p.is_dir());
    let Some(real) = real else { return Err(ApiError::new(400, "La ruta no existe o no es una carpeta.")) };
    let real_str = real.to_string_lossy().to_string();
    if let Some(existing) = st.store.get_project_by_path(&real_str).map_err(db_err)? {
        st.store.touch_project(&existing.id).map_err(db_err)?;
        return Ok(Json(existing).into_response());
    }
    let name = b
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(|n| n.chars().take(80).collect::<String>())
        .unwrap_or_else(|| real.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| real_str.clone()));
    let project = st.store.add_project(&name, &real_str).map_err(db_err)?;
    let (p, n) = (real.clone(), name.clone());
    if let Err(e) = blocking(move || bridge::ensure(&p, &n)).await? {
        eprintln!("ensure .plvsvltra falló: {e}");
    }
    Ok((StatusCode::CREATED, Json(project)).into_response())
}

async fn delete_project(State(st): S, UrlPath(id): UrlPath<String>) -> ApiResult<StatusCode> {
    let project = require_project(&st, &id)?;
    if st.turns.active().is_some() {
        return Err(ApiError::new(409, "Hay una ejecución en curso."));
    }
    st.store.delete_project(&project.id).map_err(db_err)?;
    Ok(StatusCode::NO_CONTENT)
}

// ---- hilos ----
async fn list_threads(State(st): S, UrlPath(id): UrlPath<String>) -> ApiResult<Json<Vec<crate::db::ThreadRow>>> {
    let p = require_project(&st, &id)?;
    Ok(Json(st.store.list_threads(&p.id).map_err(db_err)?))
}

async fn create_thread(State(st): S, UrlPath(pid): UrlPath<String>, body: Bytes) -> ApiResult<Response> {
    let project = require_project(&st, &pid)?;
    let b = body_obj(&body)?;
    let mode = b.get("mode").map(|m| m.as_str().unwrap_or("")).unwrap_or("auto").to_string();
    if !MODES.contains(&mode.as_str()) {
        return Err(ApiError::new(400, "Modo no válido."));
    }
    let isolation = match b.get("isolation") {
        None => "project",
        Some(v) if v == "project" => "project",
        Some(v) if v == "worktree" => "worktree",
        Some(_) => return Err(ApiError::new(400, "Aislamiento no válido.")),
    };
    let title = b
        .get("title")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(|t| t.chars().take(120).collect::<String>())
        .unwrap_or_else(|| "Nuevo hilo".into());
    let id = new_id();
    let (mut wt_path, mut wt_branch) = (None, None);
    if isolation == "worktree" {
        let repo = PathBuf::from(&project.path);
        let r = repo.clone();
        if !blocking(move || git::is_git_repo(&r)).await? {
            return Err(ApiError::new(400, "El proyecto no es un repositorio git."));
        }
        let path = st.opts.data_dir.join("worktrees").join(&project.id).join(&id);
        let branch = format!("plvsvltra/{}", &id[..8]);
        let (p, br) = (path.clone(), branch.clone());
        blocking(move || git::add_worktree(&repo, &p, &br)).await?.map_err(|e| ApiError::with(400, "{e}", &[("e", json!(e))]))?;
        wt_path = Some(path.to_string_lossy().to_string());
        wt_branch = Some(branch);
    }
    let thread = st
        .store
        .create_thread(NewThread { id, project_id: project.id, title, mode, isolation: isolation.into(), worktree_path: wt_path, worktree_branch: wt_branch })
        .map_err(db_err)?;
    Ok((StatusCode::CREATED, Json(thread)).into_response())
}

async fn patch_thread(State(st): S, UrlPath(id): UrlPath<String>, body: Bytes) -> ApiResult<Json<crate::db::ThreadRow>> {
    let thread = require_thread(&st, &id)?;
    let b = body_obj(&body)?;
    let title = match b.get("title") {
        None => None,
        Some(v) => match v.as_str().map(str::trim).filter(|t| !t.is_empty()) {
            Some(t) => Some(t.chars().take(120).collect::<String>()),
            None => return Err(ApiError::new(400, "Título no válido.")),
        },
    };
    let mode = match b.get("mode") {
        None => None,
        Some(v) => match v.as_str().filter(|m| MODES.contains(m)) {
            Some(m) => Some(m.to_string()),
            None => return Err(ApiError::new(400, "Modo no válido.")),
        },
    };
    st.store.update_thread(&thread.id, title.as_deref(), mode.as_deref()).map_err(db_err)?;
    Ok(Json(require_thread(&st, &thread.id)?))
}

/// Borra el hilo. Un worktree solo se elimina con ?removeWorktree=1, y si tiene cambios
/// sin confirmar hace falta además ?force=1: así nunca se pierde trabajo sin avisar.
async fn delete_thread(State(st): S, UrlPath(id): UrlPath<String>, Query(q): Query<HashMap<String, String>>) -> ApiResult<Json<Value>> {
    let thread = require_thread(&st, &id)?;
    if st.turns.active().is_some_and(|(_, t)| t == thread.id) {
        return Err(ApiError::new(409, "El hilo tiene una ejecución en curso."));
    }
    let mut kept: Option<String> = None;
    if let (true, Some(wt)) = (thread.isolation == "worktree", thread.worktree_path.clone()) {
        if q.get("removeWorktree").is_some_and(|v| v == "1") {
            let project = require_project(&st, &thread.project_id)?;
            let force = q.get("force").is_some_and(|v| v == "1");
            let (w, repo) = (wt.clone(), PathBuf::from(&project.path));
            let dirty = blocking({
                let w = w.clone();
                move || !git::snapshot(Path::new(&w)).files.is_empty()
            })
            .await?;
            if dirty && !force {
                return Err(ApiError::new(409, "El worktree tiene cambios sin confirmar. Repite con force=1 para descartarlos."));
            }
            blocking(move || git::remove_worktree(&repo, &w, force)).await?.map_err(|e| ApiError::with(500, "{e}", &[("e", json!(e))]))?;
        } else {
            kept = Some(wt);
        }
    }
    st.store.delete_thread(&thread.id).map_err(db_err)?;
    Ok(Json(json!({"deleted": true, "keptWorktree": kept})))
}

async fn list_messages(State(st): S, UrlPath(id): UrlPath<String>) -> ApiResult<Json<Vec<crate::db::MessageRow>>> {
    let t = require_thread(&st, &id)?;
    Ok(Json(st.store.list_messages(&t.id).map_err(db_err)?))
}

// ---- contexto compartido y git ----
async fn get_context(State(st): S, UrlPath(id): UrlPath<String>) -> ApiResult<Json<Value>> {
    let p = require_project(&st, &id)?;
    blocking(move || {
        let path = PathBuf::from(&p.path);
        let _ = bridge::ensure(&path, &p.name);
        json!({"summary": bridge::read_summary(&path), "state": bridge::read_state(&path)})
    })
    .await
    .map(Json)
}

async fn put_summary(State(st): S, UrlPath(id): UrlPath<String>, body: Bytes) -> ApiResult<Json<Value>> {
    let p = require_project(&st, &id)?;
    let content = body_obj(&body)?.get("content").and_then(Value::as_str).filter(|c| c.chars().count() <= 200_000).map(String::from);
    let Some(content) = content else { return Err(ApiError::new(400, "Contenido de SUMMARY.md no válido.")) };
    blocking(move || {
        let path = PathBuf::from(&p.path);
        bridge::ensure(&path, &p.name).and_then(|_| bridge::write_summary(&path, &content))
    })
    .await?
    .map_err(ApiError::internal)?;
    Ok(Json(json!({"ok": true})))
}

async fn patch_state(State(st): S, UrlPath(id): UrlPath<String>, body: Bytes) -> ApiResult<Json<bridge::BridgeState>> {
    let p = require_project(&st, &id)?;
    let b = body_obj(&body)?;
    let goal = match b.get("goal") {
        None => None,
        Some(v) => Some(v.as_str().ok_or_else(|| ApiError::new(400, "Objetivo no válido."))?.to_string()),
    };
    let decisions = match b.get("decisions") {
        None => None,
        Some(Value::Array(a)) if a.iter().all(Value::is_string) => Some(a.iter().map(|d| d.as_str().unwrap().to_string()).collect::<Vec<_>>()),
        Some(_) => return Err(ApiError::new(400, "Decisiones no válidas.")),
    };
    let state = blocking(move || {
        let path = PathBuf::from(&p.path);
        bridge::ensure(&path, &p.name).and_then(|_| bridge::patch_state(&path, goal.as_deref(), decisions.as_deref()))
    })
    .await?
    .map_err(ApiError::internal)?;
    Ok(Json(state))
}

async fn thread_git(State(st): S, UrlPath(id): UrlPath<String>) -> ApiResult<Json<git::GitSnapshot>> {
    let (_, _, cwd) = thread_cwd(&st, &id)?;
    blocking(move || git::snapshot(&cwd)).await.map(Json)
}

async fn project_git(State(st): S, UrlPath(id): UrlPath<String>) -> ApiResult<Json<git::GitSnapshot>> {
    let p = require_project(&st, &id)?;
    blocking(move || git::snapshot(Path::new(&p.path))).await.map(Json)
}

/// Abre un archivo con la app por defecto del sistema, o lo muestra en su carpeta, sin esperar.
fn open_with_system(file: &Path, reveal: bool) {
    use std::process::Command;
    let mut cmd;
    if cfg!(windows) {
        cmd = Command::new("explorer.exe");
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // `/select,"ruta"` va tal cual: explorer no entiende el escapado habitual.
            if reveal { cmd.raw_arg(format!("/select,\"{}\"", file.display())); } else { cmd.arg(file); }
        }
    } else if cfg!(target_os = "macos") {
        cmd = Command::new("open");
        if reveal { cmd.arg("-R"); }
        cmd.arg(file);
    } else {
        cmd = Command::new("xdg-open");
        cmd.arg(if reveal { file.parent().unwrap_or(file) } else { file });
    }
    crate::proc::hide(&mut cmd);
    let _ = cmd.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn();
}

async fn open_file(State(st): S, UrlPath(id): UrlPath<String>, body: Bytes) -> ApiResult<Json<Value>> {
    let (_, _, cwd) = thread_cwd(&st, &id)?;
    let rel_in = body_obj(&body)?.get("path").and_then(Value::as_str).filter(|p| !p.is_empty() && p.chars().count() <= 500).map(String::from);
    let Some(rel_in) = rel_in else { return Err(ApiError::new(400, "Ruta no válida.")) };
    let root = dunce::canonicalize(&cwd).map_err(ApiError::internal)?;
    let target = dunce::canonicalize(root.join(&rel_in)).map_err(|_| ApiError::with(404, "No existe: {path}", &[("path", json!(rel_in))]))?;
    let rel = target.strip_prefix(&root).ok().filter(|r| !r.as_os_str().is_empty());
    let Some(rel) = rel else { return Err(ApiError::new(403, "El archivo está fuera de la carpeta del proyecto.")) };
    if !target.is_file() {
        return Err(ApiError::new(400, "No es un archivo."));
    }
    let reveal = !st.openable.is_match(&target.to_string_lossy());
    open_with_system(&target, reveal);
    Ok(Json(json!({"opened": rel.to_string_lossy(), "revealed": reveal})))
}

// ---- catálogo de modelos de cada CLI ----
async fn agent_models(State(st): S, agent: &str, Query(q): Query<HashMap<String, String>>) -> ApiResult<Json<Value>> {
    let agent = agent.to_string();
    let refresh = q.get("refresh").is_some_and(|v| v == "1");
    if agent == "agy" && (st.turns.resolve)("agy").is_none() {
        return Err(ApiError::new(404, "`agy` no está en el PATH."));
    }
    let catalog = st.catalog.clone();
    let a = agent.clone();
    let families = blocking(move || catalog.families(&a, refresh)).await?.map_err(|e| ApiError::with(502, "{e}", &[("e", json!(e))]))?;
    let models: Vec<Value> = families.iter().flat_map(|f| f.variants.iter().map(|v| json!({"id": v.id, "name": v.name}))).collect();
    Ok(Json(json!({"families": families, "models": models})))
}

// ---- turnos: iniciar, transmitir por SSE, cancelar ----
async fn start_turn(State(st): S, UrlPath(id): UrlPath<String>, body: Bytes) -> ApiResult<Response> {
    let thread = require_thread(&st, &id)?;
    let b = body_obj(&body)?;
    let Some(prompt) = b.get("prompt").and_then(Value::as_str) else { return Err(ApiError::new(400, "Falta el prompt.")) };
    let mode = match b.get("mode") {
        None => None,
        Some(v) => Some(v.as_str().filter(|m| MODES.contains(m)).ok_or_else(|| ApiError::new(400, "Modo no válido."))?),
    };
    let model = match b.get("model") {
        None | Some(Value::Null) => None,
        Some(v) => Some(v.as_str().filter(|m| settings::is_model_id(m)).ok_or_else(|| ApiError::new(400, "Identificador de modelo no válido."))?),
    };
    let started = st.turns.start(&thread.id, prompt, mode, model)?;
    Ok((StatusCode::ACCEPTED, Json(started)).into_response())
}

async fn active_turn(State(st): S) -> Json<Value> {
    Json(st.turns.active().map(|(turn_id, thread_id)| json!({"turnId": turn_id, "threadId": thread_id})).unwrap_or(Value::Null))
}

async fn cancel_turn(State(st): S, UrlPath(id): UrlPath<String>) -> ApiResult<Json<Value>> {
    if !st.turns.cancel(&id) {
        return Err(ApiError::new(404, "No hay un turno activo con ese id."));
    }
    Ok(Json(json!({"cancelled": true})))
}

/// Respuesta del usuario a una tarjeta de permiso: allow | deny.
async fn respond_permission(State(st): S, UrlPath((id, permission_id)): UrlPath<(String, String)>, body: Bytes) -> ApiResult<Json<Value>> {
    let b = body_obj(&body)?;
    let decision = match b.get("decision").and_then(Value::as_str) {
        Some("allow") => Decision::Allow,
        Some("deny") => Decision::Deny,
        _ => return Err(ApiError::new(400, "decision debe ser \"allow\" o \"deny\".")),
    };
    if !st.turns.respond_permission(&id, &permission_id, decision) {
        return Err(ApiError::new(404, "Esa petición de permiso ya no está pendiente."));
    }
    Ok(Json(json!({"decision": b["decision"]})))
}

struct SseState {
    turn: Arc<crate::turns::Turn>,
    queue: std::collections::VecDeque<crate::turns::Seq>,
    rx: Option<tokio::sync::broadcast::Receiver<crate::turns::Seq>>,
    last: u64,
    retry_sent: bool,
    ended: bool,
}

async fn turn_events(State(st): S, UrlPath(id): UrlPath<String>, Query(q): Query<HashMap<String, String>>, headers: HeaderMap) -> ApiResult<Response> {
    if !st.turns.has(&id) {
        return Err(ApiError::new(404, "Turno no encontrado o caducado."));
    }
    let after = q
        .get("lastEventId")
        .map(String::as_str)
        .or_else(|| headers.get("last-event-id").and_then(|v| v.to_str().ok()))
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0);
    let Some(sub) = st.turns.subscribe(&id, after) else { return Err(ApiError::new(404, "Turno no encontrado o caducado.")) };
    let init = SseState { turn: sub.turn, queue: sub.replay.into(), rx: sub.rx, last: after, retry_sent: false, ended: false };
    let stream = futures_util::stream::unfold(init, |mut s| async move {
        if !s.retry_sent {
            s.retry_sent = true;
            return Some((Ok::<Event, std::convert::Infallible>(Event::default().retry(Duration::from_secs(2))), s));
        }
        loop {
            if s.ended {
                return None;
            }
            if let Some((id, ev)) = s.queue.pop_front() {
                s.last = id;
                let kind = ev["type"].as_str().unwrap_or("").to_string();
                if kind == "done" {
                    s.ended = true;
                }
                return Some((Ok(Event::default().id(id.to_string()).event(kind).data(ev.to_string())), s));
            }
            let Some(rx) = s.rx.as_mut() else { return None };
            match rx.recv().await {
                Ok((id, ev)) => {
                    if id > s.last {
                        s.queue.push_back((id, ev));
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => s.queue = s.turn.events_after(s.last).into(),
                Err(tokio::sync::broadcast::error::RecvError::Closed) => s.ended = true,
            }
        }
    });
    Ok(Sse::new(stream).keep_alive(KeepAlive::new().interval(Duration::from_secs(15)).text("ping")).into_response())
}

// ---- instalador de Ollama + modelo ligero (SSE sin ids: se cancela al cerrar la conexión) ----
async fn setup_ollama(State(st): S, body: Bytes) -> ApiResult<Response> {
    let b = body_obj(&body)?;
    let model = b.get("model").and_then(Value::as_str).map(str::trim).filter(|m| !m.is_empty()).unwrap_or("qwen3:4b").to_string();
    settings::validate_patch(&json!({"ollamaModel": model}))?;
    let current = st.store.get_settings().map_err(db_err)?;
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel::<Value>();
    let s2 = st.clone();
    tokio::spawn(async move {
        crate::ollama_setup::run_ollama_setup(model, current, tx, |m| {
            let saved = s2.store.save_settings(&Map::from_iter([("ollamaModel".to_string(), json!(m))])).map(Value::Object).unwrap_or(Value::Null);
            *s2.health.lock().unwrap() = None;
            saved
        })
        .await
    });
    let stream = futures_util::stream::unfold(rx, |mut rx| async move {
        let ev = rx.recv().await?;
        let kind = ev["type"].as_str().unwrap_or("").to_string();
        Some((Ok::<Event, std::convert::Infallible>(Event::default().event(kind).data(ev.to_string())), rx))
    });
    let mut res = Sse::new(stream).into_response();
    let h = res.headers_mut();
    h.insert("content-type", "text/event-stream; charset=utf-8".parse().unwrap());
    h.insert("cache-control", "no-cache, no-transform".parse().unwrap());
    h.insert("x-accel-buffering", "no".parse().unwrap());
    Ok(res)
}
