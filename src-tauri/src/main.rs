// En Windows release no se abre consola.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    fs::{self, File},
    net::{SocketAddr, TcpListener, TcpStream},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
    time::{Duration, Instant},
};

use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// CREATE_NO_WINDOW: ningún subproceso abre una consola.
#[cfg(windows)]
const NO_WINDOW: u32 = 0x0800_0000;

/// El servidor Node (sidecar). Se cierra al salir de la app.
struct ServerProcess(Mutex<Option<Child>>);

/// Quita el prefijo `\\?\` de las rutas de Windows: Node no lo acepta en el script principal.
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

fn pick_port() -> std::io::Result<u16> {
    if TcpListener::bind(("127.0.0.1", DESKTOP_PORT)).is_ok() {
        return Ok(DESKTOP_PORT);
    }
    Ok(TcpListener::bind("127.0.0.1:0")?.local_addr()?.port())
}

/// Carpeta con `dist/index.js` del servidor empaquetado.
fn server_dir(app: &AppHandle) -> Option<PathBuf> {
    let res = plain(app.path().resource_dir().ok()?);
    [res.join("server"), res.join("resources").join("server")]
        .into_iter()
        .find(|p| p.join("dist").join("index.js").exists())
}

/// El sidecar `node` queda junto al ejecutable de la app.
fn node_binary() -> std::io::Result<PathBuf> {
    let dir = plain(std::env::current_exe()?)
        .parent()
        .map(|p| p.to_path_buf())
        .ok_or_else(|| std::io::Error::other("sin carpeta del ejecutable"))?;
    Ok(dir.join(if cfg!(windows) { "node.exe" } else { "node" }))
}

fn wait_until_ready(port: u16, child: &mut Child, timeout: Duration) -> Result<(), String> {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let start = Instant::now();
    while start.elapsed() < timeout {
        if let Ok(Some(status)) = child.try_wait() {
            return Err(format!("el servidor terminó antes de arrancar ({status}). Revisa server.log en la carpeta de datos."));
        }
        if TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err("el servidor no respondió a tiempo. Revisa server.log en la carpeta de datos.".into())
}

/// Token aleatorio por arranque (128 bits del RandomState de std, sembrado por el SO).
/// Lo exige la API y solo lo recibe la ventana de la app: otros procesos locales no pueden llamar a la API.
fn new_token() -> String {
    use std::hash::{BuildHasher, Hasher};
    (0..4)
        .map(|_| format!("{:016x}", std::collections::hash_map::RandomState::new().build_hasher().finish()))
        .collect()
}

fn start_server(app: &AppHandle, port: u16, token: &str) -> Result<Child, Box<dyn std::error::Error>> {
    let dir = server_dir(app).ok_or("no se encontró el servidor empaquetado (resources/server)")?;
    let data_dir = plain(app.path().app_data_dir()?);
    fs::create_dir_all(&data_dir)?;
    let log = File::create(data_dir.join("server.log"))?;
    let log_err = log.try_clone()?;

    let mut cmd = Command::new(node_binary()?);
    cmd.arg(dir.join("dist").join("index.js"))
        .current_dir(&dir)
        .env("PLVSVLTRA_PORT", port.to_string())
        .env("PLVSVLTRA_DATA_DIR", &data_dir)
        .env("PLVSVLTRA_WEB_DIST", dir.join("web"))
        .env("PLVSVLTRA_API_TOKEN", token)
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err));
    #[cfg(windows)]
    cmd.creation_flags(NO_WINDOW);
    Ok(cmd.spawn()?)
}

/// Cierra el servidor y todo lo que haya lanzado (claude, agy...).
fn stop_server(app: &AppHandle) {
    let Some(state) = app.try_state::<ServerProcess>() else { return };
    let Some(mut child) = state.0.lock().ok().and_then(|mut g| g.take()) else { return };
    #[cfg(windows)]
    {
        let _ = Command::new("taskkill")
            .args(["/PID", &child.id().to_string(), "/T", "/F"])
            .creation_flags(NO_WINDOW)
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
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
            let handle = app.handle().clone();
            let port = pick_port()?;
            let token = new_token();
            let mut child = start_server(&handle, port, &token)?;
            wait_until_ready(port, &mut child, Duration::from_secs(30))?;
            app.manage(ServerProcess(Mutex::new(Some(child))));

            let url = format!("http://127.0.0.1:{port}/").parse()?;
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
                .title("PlvsVltra")
                .initialization_script(format!("window.__PLVSVLTRA_TOKEN__ = '{token}';"))
                // Sin marco: la barra superior de la web lleva los botones de ventana. Solo con el puerto
                // fijo, porque los permisos de ventana de la web dependen de ese origen.
                .decorations(port != DESKTOP_PORT)
                .shadow(true)
                .inner_size(1360.0, 860.0)
                .min_inner_size(960.0, 600.0)
                .build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("no se pudo iniciar la aplicación");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            stop_server(handle);
        }
    });
}
