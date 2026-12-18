//! Instalador automático de Ollama + modelo ligero, con progreso por SSE (port de ollamaSetup.ts).
use regex::Regex;
use serde_json::{json, Map, Value};
use std::{path::PathBuf, process::Stdio, time::Duration};
use tokio::{io::AsyncReadExt, process::Command, sync::mpsc::UnboundedSender};

use crate::proc::resolve_on_path;

pub type Tx = UnboundedSender<Value>;

fn is_file(p: &str) -> bool {
    std::fs::metadata(p).map(|m| m.is_file()).unwrap_or(false)
}

pub fn find_ollama_binary() -> Option<String> {
    if let Some(p) = resolve_on_path("ollama") {
        return Some(p.to_string_lossy().to_string());
    }
    let candidates: Vec<String> = if cfg!(windows) {
        let var = |k: &str, rest: &[&str]| std::env::var_os(k).map(|b| rest.iter().fold(PathBuf::from(b), |p, s| p.join(s)).to_string_lossy().to_string());
        [var("LOCALAPPDATA", &["Programs", "Ollama", "ollama.exe"]), var("ProgramFiles", &["Ollama", "ollama.exe"])].into_iter().flatten().collect()
    } else {
        ["/usr/local/bin/ollama", "/opt/homebrew/bin/ollama", "/usr/bin/ollama"].map(String::from).to_vec()
    };
    candidates.into_iter().find(|c| is_file(c))
}

fn cmd(program: &str, args: &[&str]) -> Command {
    let mut c = Command::new(program);
    c.args(args).kill_on_drop(true);
    #[cfg(windows)]
    c.creation_flags(0x0800_0000);
    c
}

/// Ejecuta un comando enviando su salida (stdout+stderr) a `on_chunk`. Si el cliente se desconecta, lo mata.
async fn run_streaming(mut command: Command, tx: &Tx, mut on_chunk: impl FnMut(&str)) -> Result<Option<i32>, String> {
    let mut child = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let (ctx, mut crx) = tokio::sync::mpsc::unbounded_channel::<String>();
    for pipe in [child.stdout.take().map(|p| Box::pin(p) as std::pin::Pin<Box<dyn tokio::io::AsyncRead + Send>>), child.stderr.take().map(|p| Box::pin(p) as _)].into_iter().flatten() {
        let ctx = ctx.clone();
        tokio::spawn(async move {
            let mut pipe = pipe;
            let mut buf = [0u8; 4096];
            while let Ok(n) = pipe.read(&mut buf).await {
                if n == 0 || ctx.send(String::from_utf8_lossy(&buf[..n]).to_string()).is_err() {
                    break;
                }
            }
        });
    }
    drop(ctx);
    loop {
        tokio::select! {
            chunk = crx.recv() => match chunk { Some(c) => on_chunk(&c), None => break },
            _ = tx.closed() => { let _ = child.kill().await; return Err("Instalación cancelada.".into()); }
        }
    }
    child.wait().await.map(|s| s.code()).map_err(|e| e.to_string())
}

async fn reachable(url: String) -> bool {
    tokio::task::spawn_blocking(move || ureq::get(&format!("{url}/api/tags")).timeout(Duration::from_millis(1500)).call().is_ok()).await.unwrap_or(false)
}

fn code_text(code: Option<i32>) -> String {
    code.map(|c| c.to_string()).unwrap_or_else(|| "desconocido".into())
}

/// `on_success` guarda el modelo en los ajustes y devuelve los ajustes resultantes.
pub async fn run_ollama_setup(model: String, settings: Map<String, Value>, tx: Tx, on_success: impl FnOnce(&str) -> Value) {
    let emit = |v: Value| {
        let _ = tx.send(v);
    };
    let step = |s: &str, m: &str| emit(json!({"type": "step", "step": s, "message": m}));
    let log = |t: &str| emit(json!({"type": "log", "text": t}));
    let result: Result<Value, String> = async {
        step("check", "Comprobando binario de Ollama en el sistema…");
        let mut bin = find_ollama_binary();
        if bin.is_none() {
            step("install", "Ollama no detectado. Instalando automáticamente…");
            if cfg!(windows) {
                log("Ejecutando winget install Ollama.Ollama…\n");
                let winget = resolve_on_path("winget").map(|p| p.to_string_lossy().to_string()).unwrap_or_else(|| "winget".into());
                let args = ["install", "-e", "--id", "Ollama.Ollama", "--accept-package-agreements", "--accept-source-agreements"];
                let installed = match run_streaming(cmd(&winget, &args), &tx, |t| log(t)).await {
                    Ok(code) => code == Some(0),
                    Err(e) if e == "Instalación cancelada." => return Err(e),
                    Err(_) => false,
                };
                if !installed && !tx.is_closed() {
                    log("winget no disponible o falló. Descargando instalador oficial OllamaSetup.exe…\n");
                    let path = std::env::temp_dir().join(format!("OllamaSetup-{}.exe", crate::db::now_ms()));
                    let p2 = path.clone();
                    tokio::task::spawn_blocking(move || -> Result<(), String> {
                        let resp = ureq::get("https://ollama.com/download/OllamaSetup.exe").call().map_err(|e| match e {
                            ureq::Error::Status(c, _) => format!("No se pudo descargar OllamaSetup.exe (HTTP {c})."),
                            e => e.to_string(),
                        })?;
                        let mut f = std::fs::File::create(&p2).map_err(|e| e.to_string())?;
                        std::io::copy(&mut resp.into_reader(), &mut f).map_err(|e| e.to_string())?;
                        Ok(())
                    })
                    .await
                    .map_err(|e| e.to_string())??;
                    log("Ejecutando instalador silencioso de Ollama…\n");
                    let code = run_streaming(cmd(&path.to_string_lossy(), &["/VERYSILENT", "/NORESTART"]), &tx, |t| log(t)).await?;
                    if code != Some(0) {
                        return Err(format!("El instalador de Ollama terminó con código {}.", code_text(code)));
                    }
                }
            } else {
                log("Ejecutando instalador oficial de Ollama (ollama.com/install.sh)…\n");
                let code = run_streaming(cmd("sh", &["-c", "curl -fsSL https://ollama.com/install.sh | sh"]), &tx, |t| log(t)).await?;
                if code != Some(0) {
                    return Err(format!("El instalador de Ollama terminó con código {}.", code_text(code)));
                }
            }
            bin = find_ollama_binary();
            if bin.is_none() {
                return Err("Ollama se instaló pero aún no aparece en el PATH. Reinicia la terminal o PlvsVltra si persiste.".into());
            }
        }
        let bin = bin.unwrap();
        if tx.is_closed() {
            return Err("Instalación cancelada.".into());
        }

        step("serve", "Verificando servicio local de Ollama…");
        let url = settings.get("ollamaUrl").and_then(Value::as_str).unwrap_or("http://127.0.0.1:11434").to_string();
        if !reachable(url.clone()).await {
            log("Iniciando `ollama serve` en segundo plano…\n");
            // Sin kill_on_drop: el servicio debe sobrevivir al instalador.
            let mut serve = std::process::Command::new(&bin);
            serve.arg("serve").stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
            crate::proc::hide(&mut serve);
            serve.spawn().map_err(|e| e.to_string())?;
            let deadline = std::time::Instant::now() + Duration::from_secs(12);
            let mut ready = false;
            while std::time::Instant::now() < deadline && !tx.is_closed() {
                tokio::time::sleep(Duration::from_millis(500)).await;
                if reachable(url.clone()).await {
                    ready = true;
                    break;
                }
            }
            if !ready {
                return Err(format!("Ollama no respondió en {url} tras 12 s."));
            }
        }
        if tx.is_closed() {
            return Err("Instalación cancelada.".into());
        }

        step("pull", &format!("Descargando modelo {model}…"));
        emit(json!({"type": "progress", "percent": 0, "status": format!("Iniciando descarga de {model}…")}));
        let (ansi, pct_re) = (Regex::new(r"\x1B\[[0-9;?]*[A-Za-z]").unwrap(), Regex::new(r"(\d{1,3})%").unwrap());
        let code = run_streaming(cmd(&bin, &["pull", &model]), &tx, |raw| {
            let clean = ansi.replace_all(raw, "").replace('\r', "\n");
            if !clean.trim().is_empty() {
                log(&clean);
            }
            if let Some(p) = pct_re.captures(&clean).and_then(|c| c[1].parse::<u32>().ok()) {
                let pct = p.min(100);
                emit(json!({"type": "progress", "percent": pct, "status": format!("Descargando {model} ({pct}%)")}));
            }
        })
        .await?;
        if code != Some(0) {
            return Err(format!("`ollama pull {model}` falló con código {}.", code_text(code)));
        }
        emit(json!({"type": "progress", "percent": 100, "status": format!("{model} listo")}));
        step("configure", "Activando router automático con Ollama…");
        Ok(on_success(&model))
    }
    .await;
    match result {
        Ok(settings) => emit(json!({"type": "done", "ok": true, "error": null, "settings": settings})),
        Err(e) => emit(json!({"type": "done", "ok": false, "error": e})),
    }
}
