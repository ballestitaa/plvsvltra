//! Subprocesos cortos: sin consola en Windows, con timeout y sin shell salvo los shims `.cmd`.
use std::{
    env,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

/// Resuelve el binario de un agente en el PATH (inyectable en pruebas).
pub type ResolveBinary = std::sync::Arc<dyn Fn(&str) -> Option<String> + Send + Sync>;

#[derive(Debug, Default, Clone)]
pub struct Capture {
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

/// CREATE_NO_WINDOW: ningún subproceso abre una consola.
pub fn hide(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);
    cmd
}

/// Argumentos que pueden pasar por cmd.exe sin riesgo de inyección.
fn safe_shell_arg(arg: &str) -> bool {
    !arg.is_empty() && arg.chars().all(|c| c.is_ascii_alphanumeric() || "._:=/@+-".contains(c))
}

/// Prepara el spawn de un binario resuelto en el PATH. Los `.cmd`/`.bat` (shims de npm) pasan por cmd.exe
/// y solo admiten argumentos alfanuméricos conocidos: el texto del usuario va siempre por stdin.
pub fn build_command(binary: &str, args: &[&str]) -> Result<Command, String> {
    let lower = binary.to_ascii_lowercase();
    if cfg!(windows) && (lower.ends_with(".cmd") || lower.ends_with(".bat")) {
        if let Some(bad) = args.iter().find(|a| !safe_shell_arg(a)) {
            let shown: String = bad.chars().take(40).collect();
            return Err(format!("Argumento no permitido para un shim .cmd: \"{shown}\". Este binario debe recibir el prompt por stdin."));
        }
        let mut cmd = Command::new(env::var("ComSpec").unwrap_or_else(|_| "cmd.exe".into()));
        cmd.args(["/d", "/s", "/c"]);
        #[cfg(windows)]
        cmd.raw_arg(format!("\"\"{binary}\" {}\"", args.join(" ")));
        return Ok(cmd);
    }
    let mut cmd = Command::new(binary);
    cmd.args(args);
    Ok(cmd)
}

/// Ejecuta un comando y captura su salida. Con timeout; al vencer se mata el proceso.
pub fn run_capture(mut cmd: Command, timeout: Duration, input: Option<&str>) -> Capture {
    cmd.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide(&mut cmd);
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return Capture { stderr: e.to_string(), ..Default::default() },
    };
    let mut out = child.stdout.take().expect("stdout");
    let mut err = child.stderr.take().expect("stderr");
    let t_out = thread::spawn(move || {
        let mut b = Vec::new();
        let _ = out.read_to_end(&mut b);
        b
    });
    let t_err = thread::spawn(move || {
        let mut b = Vec::new();
        let _ = err.read_to_end(&mut b);
        b
    });
    if let (Some(text), Some(mut stdin)) = (input, child.stdin.take()) {
        let _ = stdin.write_all(text.as_bytes());
    }
    let start = Instant::now();
    let mut timed_out = false;
    let exit_code = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.code(),
            Ok(None) if start.elapsed() > timeout => {
                timed_out = true;
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
            Ok(None) => thread::sleep(Duration::from_millis(15)),
            Err(_) => break None,
        }
    };
    Capture {
        exit_code,
        stdout: String::from_utf8_lossy(&t_out.join().unwrap_or_default()).into_owned(),
        stderr: String::from_utf8_lossy(&t_err.join().unwrap_or_default()).into_owned(),
        timed_out,
    }
}

/// Busca un binario en el PATH del sistema. No se aceptan rutas personalizadas.
pub fn resolve_on_path(name: &str) -> Option<PathBuf> {
    let exts: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ".bat", ".com"] } else { &[""] };
    let path = env::var_os("PATH").or_else(|| env::var_os("Path"))?;
    for dir in env::split_paths(&path).filter(|d| !d.as_os_str().is_empty()) {
        for ext in exts {
            let candidate = dir.join(format!("{name}{ext}"));
            if !is_file(&candidate) {
                continue;
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                if candidate.metadata().map(|m| m.permissions().mode() & 0o111 == 0).unwrap_or(true) {
                    continue;
                }
            }
            return Some(candidate);
        }
    }
    None
}

fn is_file(p: &Path) -> bool {
    p.metadata().map(|m| m.is_file()).unwrap_or(false)
}
