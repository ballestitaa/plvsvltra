// En Windows release no se abre consola.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{net::TcpListener, path::PathBuf, sync::Arc, time::Duration};

use plvsvltra_server::{
    app::{self, Options},
    db::Store,
    turns::TurnManager,
};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

/// El gestor de turnos del servidor embebido: al salir se cancela el turno activo (y su proceso).
struct Turns(Arc<TurnManager>);

/// Quita el prefijo `\\?\` de las rutas de Windows.
fn plain(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\") {
        Some(rest) => PathBuf::from(rest),
        None => path,
    }
}

/// Puerto fijo de la app: el origen de la web (`http://127.0.0.1:<puerto>`) no cambia entre arranques,
/// así `localStorage` (tema, fondo ASCII, barra lateral) se conserva. Si está ocupado se usa uno libre.
const DESKTOP_PORT: u16 = 47831;

/// Reserva el puerto y devuelve el socket ya enlazado (sin ventana de carrera entre elegirlo y usarlo).
fn bind_port() -> std::io::Result<TcpListener> {
    TcpListener::bind(("127.0.0.1", DESKTOP_PORT)).or_else(|_| TcpListener::bind("127.0.0.1:0"))
}

/// Carpeta con la web compilada (`index.html`).
fn web_dir(app: &AppHandle) -> Option<PathBuf> {
    let res = plain(app.path().resource_dir().ok()?);
    [res.join("web"), res.join("resources").join("web")].into_iter().find(|p| p.join("index.html").exists())
}

/// Token aleatorio por arranque (128 bits del RandomState de std, sembrado por el SO).
/// Lo exige la API y solo lo recibe la ventana de la app: otros procesos locales no pueden llamar a la API.
fn new_token() -> String {
    use std::hash::{BuildHasher, Hasher};
    (0..4)
        .map(|_| format!("{:016x}", std::collections::hash_map::RandomState::new().build_hasher().finish()))
        .collect()
}

/// Arranca la API en el mismo proceso. Devuelve el puerto y el gestor de turnos.
fn start_server(app: &AppHandle, token: &str) -> Result<(u16, Arc<TurnManager>), Box<dyn std::error::Error>> {
    let web = web_dir(app).ok_or("no se encontró la web empaquetada (resources/web)")?;
    let data_dir = plain(app.path().app_data_dir()?);
    std::fs::create_dir_all(&data_dir)?;
    let store = Store::open(&data_dir.join("plvsvltra.db"))?;
    if let Ok(n) = store.recover_stale() {
        if n > 0 {
            eprintln!("{n} mensaje(s) quedaron en curso por un cierre previo y se marcaron como error.");
        }
    }
    let listener = bind_port()?;
    listener.set_nonblocking(true)?;
    let port = listener.local_addr()?.port();
    let built = app::build(
        Arc::new(store),
        Options { port, web_port: 5173, data_dir, web_dist: Some(web), api_token: Some(token.to_string()), resolve_binary: None, kill_grace_ms: None },
    );
    let turns = built.turns.clone();
    tauri::async_runtime::spawn(async move {
        match tokio::net::TcpListener::from_std(listener) {
            Ok(l) => {
                if let Err(e) = axum::serve(l, built.router).await {
                    eprintln!("el servidor se detuvo: {e}");
                }
            }
            Err(e) => eprintln!("no se pudo abrir el socket: {e}"),
        }
    });
    Ok((port, turns))
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            let token = new_token();
            let (port, turns) = start_server(app.handle(), &token)?;
            app.manage(Turns(turns));

            let url = format!("http://127.0.0.1:{port}/").parse()?;
            // Con escalado de Windows (125-150 %) una pantalla 1080p tiene menos píxeles lógicos que 1360x860:
            // la ventana se salía y tapaba los botones de la derecha. Se ajusta al 90 % del monitor.
            let (mut w, mut h) = (1360.0_f64, 860.0_f64);
            if let Ok(Some(m)) = app.primary_monitor() {
                let s = m.scale_factor();
                w = w.min(m.size().width as f64 / s * 0.9);
                h = h.min(m.size().height as f64 / s * 0.9);
            }
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("PlvsVltra")
                .initialization_script(format!("window.__PLVSVLTRA_TOKEN__ = '{token}';"))
                // Sin marco: la barra superior de la web lleva los botones de ventana. Solo con el puerto
                // fijo, porque los permisos de ventana de la web dependen de ese origen.
                .decorations(port != DESKTOP_PORT)
                .shadow(true)
                .inner_size(w, h)
                .min_inner_size(w.min(960.0), h.min(600.0))
                .center()
                .build()?;
            // Zoom = 1 / escala de Windows: con 125 % la UI se vería un 25 % más grande que a 100 %.
            let scale = window.scale_factor().unwrap_or(1.0);
            if scale > 1.0 {
                let _ = window.set_zoom(1.0 / scale);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("no se pudo iniciar la aplicación");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(t) = handle.try_state::<Turns>() {
                // Cancela el turno activo y espera (con tope) a que muera su proceso.
                let turns = t.0.clone();
                let _ = tauri::async_runtime::block_on(tokio::time::timeout(Duration::from_secs(9), turns.shutdown()));
            }
        }
    });
}
