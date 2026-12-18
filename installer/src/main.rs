#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
// Instalador/desinstalador de PlvsVltra: ventana propia (webview) con la UI de la app.
// El mismo exe, copiado como uninstall.exe, hace de desinstalador (se detecta por el nombre).
use std::{
    fs,
    io::Read,
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::Command,
    thread,
};
use tao::{
    dpi::{LogicalSize, PhysicalPosition},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::WindowBuilder,
};
use wry::{WebContext, WebViewBuilder};

const PAYLOAD: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/payload.gz"));
const LOGO: &[u8] = include_bytes!("../../src-tauri/icons/128x128@2x.png");
const UI: &str = include_str!("../ui.html");
const VERSION: &str = env!("CARGO_PKG_VERSION");
const UNINSTALL_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\PlvsVltra";
const NO_WINDOW: u32 = 0x0800_0000;

enum Ev {
    Js(String),
    Drag,
    Min,
    Close,
}

fn b64(data: &[u8]) -> String {
    const T: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::new();
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= c.len() {
                s.push(T[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                s.push('=');
            }
        }
    }
    s
}

fn js_str(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', " "))
}

fn quiet(program: &str) -> Command {
    let mut c = Command::new(program);
    c.creation_flags(NO_WINDOW);
    c
}

fn ps(script: &str) -> Result<String, String> {
    let o = quiet("powershell")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script])
        .output()
        .map_err(|e| e.to_string())?;
    if o.status.success() {
        Ok(String::from_utf8_lossy(&o.stdout).trim().to_string())
    } else {
        Err(String::from_utf8_lossy(&o.stderr).trim().to_string())
    }
}

fn reg_set(name: &str, value: &str) {
    let _ = quiet("reg").args(["add", UNINSTALL_KEY, "/v", name, "/d", value, "/f"]).status();
}

fn unpack() -> Result<Vec<(String, Vec<u8>)>, String> {
    let mut raw = Vec::new();
    flate2::read::GzDecoder::new(PAYLOAD).read_to_end(&mut raw).map_err(|e| e.to_string())?;
    let (mut pos, mut out) = (4, Vec::new());
    let n = u32::from_le_bytes(raw[..4].try_into().unwrap());
    for _ in 0..n {
        let l = u16::from_le_bytes(raw[pos..pos + 2].try_into().unwrap()) as usize;
        let name = String::from_utf8_lossy(&raw[pos + 2..pos + 2 + l]).to_string();
        pos += 2 + l;
        let len = u64::from_le_bytes(raw[pos..pos + 8].try_into().unwrap()) as usize;
        out.push((name, raw[pos + 8..pos + 8 + len].to_vec()));
        pos += 8 + len;
    }
    Ok(out)
}

fn shortcut_script(dir: &Path, desktop: bool) -> String {
    let exe = dir.join("plvsvltra.exe");
    let mut s = format!(
        "$w=New-Object -ComObject WScript.Shell;$t='{}';$d='{}';$p=Join-Path ([Environment]::GetFolderPath('Programs')) 'PlvsVltra.lnk';",
        exe.display(),
        dir.display()
    );
    s += "$l=$w.CreateShortcut($p);$l.TargetPath=$t;$l.WorkingDirectory=$d;$l.Save();";
    if desktop {
        s += "$l=$w.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'PlvsVltra.lnk'));$l.TargetPath=$t;$l.WorkingDirectory=$d;$l.Save();";
    }
    s
}

fn install(dir: &Path, desktop: bool, say: &dyn Fn(u32, &str)) -> Result<(), String> {
    say(2, "Preparando archivos…");
    let files = unpack()?;
    let total = files.len();
    fs::create_dir_all(dir).map_err(|e| format!("No se puede crear {}: {e}", dir.display()))?;
    for (i, (name, data)) in files.iter().enumerate() {
        let dest = dir.join(name);
        if let Some(p) = dest.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        fs::write(&dest, data)
            .map_err(|e| format!("No se puede escribir {name}: {e}. ¿Está PlvsVltra abierto? Ciérralo y reintenta."))?;
        say(5 + (80 * (i + 1) / total) as u32, name);
    }
    say(88, "Creando desinstalador…");
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    let un = dir.join("uninstall.exe");
    if me != un {
        fs::copy(&me, &un).map_err(|e| e.to_string())?;
    }
    say(92, "Creando accesos directos…");
    ps(&shortcut_script(dir, desktop)).map_err(|e| format!("Accesos directos: {e}"))?;
    say(97, "Registrando en Windows…");
    reg_set("DisplayName", "PlvsVltra");
    reg_set("DisplayVersion", VERSION);
    reg_set("Publisher", "ballestitaa");
    reg_set("InstallLocation", &dir.display().to_string());
    reg_set("DisplayIcon", &dir.join("plvsvltra.exe").display().to_string());
    reg_set("UninstallString", &format!("\"{}\" --uninstall", un.display()));
    say(100, "Listo");
    Ok(())
}

fn uninstall(dir: &Path, say: &dyn Fn(u32, &str)) -> Result<(), String> {
    say(10, "Borrando accesos directos…");
    let _ = ps("Remove-Item -Force -ErrorAction SilentlyContinue (Join-Path ([Environment]::GetFolderPath('Programs')) 'PlvsVltra.lnk'),(Join-Path ([Environment]::GetFolderPath('Desktop')) 'PlvsVltra.lnk')");
    say(40, "Borrando archivos…");
    let web = dir.join("web");
    if web.exists() {
        fs::remove_dir_all(&web).map_err(|e| format!("{e}. ¿Está PlvsVltra abierto? Ciérralo y reintenta."))?;
    }
    let exe = dir.join("plvsvltra.exe");
    if exe.exists() {
        fs::remove_file(&exe).map_err(|e| format!("{e}. ¿Está PlvsVltra abierto? Ciérralo y reintenta."))?;
    }
    say(85, "Limpiando el registro…");
    let _ = quiet("reg").args(["delete", UNINSTALL_KEY, "/f"]).status();
    say(100, "Listo");
    Ok(())
}

// uninstall.exe no puede borrarse mientras corre: un cmd en segundo plano lo hace al salir.
fn cleanup_self(dir: &Path) {
    let _ = quiet("cmd")
        .raw_arg(format!("/C ping -n 3 127.0.0.1 >nul & rmdir /s /q \"{}\"", dir.display()))
        .spawn();
}

fn main() {
    let me = std::env::current_exe().unwrap();
    let un_mode = std::env::args().any(|a| a == "--uninstall")
        || me.file_stem().is_some_and(|s| s.eq_ignore_ascii_case("uninstall"));
    let default_dir: PathBuf = if un_mode {
        me.parent().unwrap().to_path_buf()
    } else {
        PathBuf::from(std::env::var("LOCALAPPDATA").unwrap_or_else(|_| "C:\\".into())).join("PlvsVltra")
    };

    let event_loop = EventLoopBuilder::<Ev>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let window = WindowBuilder::new()
        .with_title(if un_mode { "Desinstalar PlvsVltra" } else { "Instalar PlvsVltra" })
        .with_decorations(false)
        .with_resizable(false)
        .with_inner_size(LogicalSize::new(760.0, 460.0))
        .build(&event_loop)
        .unwrap();
    if let Some(m) = window.current_monitor() {
        let (s, w) = (m.size(), window.outer_size());
        window.set_outer_position(PhysicalPosition::new(
            m.position().x + (s.width as i32 - w.width as i32) / 2,
            m.position().y + (s.height as i32 - w.height as i32) / 2,
        ));
    }

    let init = format!(
        "window.__INIT={{mode:{},dir:{},ver:{},logo:{}}};",
        js_str(if un_mode { "uninstall" } else { "install" }),
        js_str(&default_dir.display().to_string()),
        js_str(VERSION),
        js_str(&b64(LOGO))
    );
    let mut ctx = WebContext::new(Some(std::env::temp_dir().join("plvsvltra-setup-webview")));
    let launch_dir = std::sync::Arc::new(std::sync::Mutex::new(default_dir.clone()));
    let ipc_dir = launch_dir.clone();
    let ipc_proxy: EventLoopProxy<Ev> = proxy.clone();
    let webview = WebViewBuilder::new_with_web_context(&mut ctx)
        .with_background_color((9, 9, 11, 255))
        .with_html(UI.replace("/*INIT*/", &init))
        .with_ipc_handler(move |req| {
            let msg = req.body().as_str();
            let p = &ipc_proxy;
            match msg.split('|').next().unwrap_or("") {
                "drag" => drop(p.send_event(Ev::Drag)),
                "min" => drop(p.send_event(Ev::Min)),
                "close" => drop(p.send_event(Ev::Close)),
                "launch" => {
                    let exe = ipc_dir.lock().unwrap().join("plvsvltra.exe");
                    let _ = Command::new(exe).spawn();
                    let _ = p.send_event(Ev::Close);
                }
                "browse" => {
                    let p = p.clone();
                    thread::spawn(move || {
                        let s = "Add-Type -AssemblyName System.Windows.Forms;$d=New-Object System.Windows.Forms.FolderBrowserDialog;if($d.ShowDialog() -eq 'OK'){$d.SelectedPath}";
                        if let Ok(path) = ps(s) {
                            if !path.is_empty() {
                                let path = Path::new(&path).join("PlvsVltra");
                                let _ = p.send_event(Ev::Js(format!("setDir({})", js_str(&path.display().to_string()))));
                            }
                        }
                    });
                }
                "go" => {
                    let parts: Vec<&str> = msg.splitn(3, '|').collect();
                    let dir = PathBuf::from(parts.get(1).unwrap_or(&"").trim());
                    let desktop = parts.get(2) == Some(&"1");
                    *ipc_dir.lock().unwrap() = dir.clone();
                    let p = p.clone();
                    thread::spawn(move || {
                        let say = |pct: u32, t: &str| {
                            let _ = p.send_event(Ev::Js(format!("progress({pct},{})", js_str(t))));
                        };
                        let r = if un_mode { uninstall(&dir, &say) } else { install(&dir, desktop, &say) };
                        let _ = p.send_event(Ev::Js(match r {
                            Ok(()) => "done()".into(),
                            Err(e) => format!("fail({})", js_str(&e)),
                        }));
                    });
                }
                _ => {}
            }
        })
        .build(&window)
        .expect("no se pudo crear el webview (¿falta WebView2?)");

    event_loop.run(move |event, _, flow| {
        *flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(Ev::Js(s)) => {
                let _ = webview.evaluate_script(&s);
            }
            Event::UserEvent(Ev::Drag) => {
                let _ = window.drag_window();
            }
            Event::UserEvent(Ev::Min) => window.set_minimized(true),
            Event::UserEvent(Ev::Close)
            | Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                if un_mode {
                    cleanup_self(&launch_dir.lock().unwrap());
                }
                *flow = ControlFlow::Exit;
            }
            _ => {}
        }
    });
}
