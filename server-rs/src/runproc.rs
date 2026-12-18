//! Subproceso de larga duración (claude / agy) con E/S asíncrona: canales de stdout, stderr y stdin.
use std::{path::Path, process::Command as StdCommand};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    process::Command,
    sync::{mpsc, oneshot},
};

use crate::proc::{build_command, hide};

pub enum StdinMsg {
    /// Texto tal cual (el llamador pone sus saltos de línea).
    Write(String),
    Close,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sig {
    Int,
    Term,
    Kill,
}

pub struct Spawned {
    pub pid: Option<u32>,
    pub out: mpsc::UnboundedReceiver<Vec<u8>>,
    pub err: mpsc::UnboundedReceiver<Vec<u8>>,
    pub stdin: mpsc::UnboundedSender<StdinMsg>,
    pub exit: oneshot::Receiver<(Option<i32>, Option<String>)>,
}

pub fn spawn(binary: &str, args: &[String], cwd: &Path) -> Result<Spawned, String> {
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let mut std_cmd: StdCommand = build_command(binary, &refs)?;
    hide(&mut std_cmd);
    std_cmd.current_dir(cwd);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        std_cmd.process_group(0);
    }
    let mut cmd = Command::from(std_cmd);
    cmd.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| e.to_string())?;
    let pid = child.id();

    let (out_tx, out) = mpsc::unbounded_channel();
    let (err_tx, err) = mpsc::unbounded_channel();
    let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<StdinMsg>();
    let (exit_tx, exit) = oneshot::channel();

    let mut so = child.stdout.take().expect("stdout");
    tokio::spawn(async move {
        let mut buf = vec![0u8; 16 * 1024];
        while let Ok(n) = so.read(&mut buf).await {
            if n == 0 || out_tx.send(buf[..n].to_vec()).is_err() {
                break;
            }
        }
    });
    let mut se = child.stderr.take().expect("stderr");
    tokio::spawn(async move {
        let mut buf = vec![0u8; 16 * 1024];
        while let Ok(n) = se.read(&mut buf).await {
            if n == 0 || err_tx.send(buf[..n].to_vec()).is_err() {
                break;
            }
        }
    });
    let mut si = child.stdin.take().expect("stdin");
    tokio::spawn(async move {
        // Si el CLI cierra stdin antes de leerlo (EPIPE), no debe tumbar el servidor: se ignora el error.
        while let Some(StdinMsg::Write(text)) = stdin_rx.recv().await {
            if si.write_all(text.as_bytes()).await.is_err() || si.flush().await.is_err() {
                break;
            }
        }
        drop(si);
    });
    tokio::spawn(async move {
        let status = child.wait().await.ok();
        let code = status.as_ref().and_then(|s| s.code());
        #[cfg(unix)]
        let signal = status.as_ref().and_then(|s| std::os::unix::process::ExitStatusExt::signal(s)).map(|n| n.to_string());
        #[cfg(not(unix))]
        let signal: Option<String> = None;
        let _ = exit_tx.send((code, signal));
    });
    Ok(Spawned { pid, out, err, stdin: stdin_tx, exit })
}

/// Termina el árbol de procesos (en Windows `taskkill /T`, porque matar solo el padre deja a los nietos).
pub fn kill_tree(pid: u32, sig: Sig) {
    let mut cmd;
    if cfg!(windows) {
        cmd = StdCommand::new("taskkill");
        cmd.args(["/PID", &pid.to_string(), "/T"]);
        if sig == Sig::Kill {
            cmd.arg("/F");
        }
    } else {
        cmd = StdCommand::new("kill");
        let name = match sig {
            Sig::Int => "-INT",
            Sig::Term => "-TERM",
            Sig::Kill => "-KILL",
        };
        cmd.args([name, "--", &format!("-{pid}")]);
    }
    hide(&mut cmd);
    let _ = cmd.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn().map(|mut c| {
        std::thread::spawn(move || {
            let _ = c.wait();
        });
    });
}

/// Decodificador UTF-8 incremental: un carácter partido entre dos lecturas no se corrompe.
#[derive(Default)]
pub struct Utf8Decoder {
    pending: Vec<u8>,
}

impl Utf8Decoder {
    pub fn write(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let mut out = String::new();
        loop {
            match std::str::from_utf8(&self.pending) {
                Ok(s) => {
                    out.push_str(s);
                    self.pending.clear();
                    return out;
                }
                Err(e) => {
                    let valid = e.valid_up_to();
                    out.push_str(std::str::from_utf8(&self.pending[..valid]).unwrap_or(""));
                    match e.error_len() {
                        None => {
                            self.pending.drain(..valid);
                            return out;
                        }
                        Some(n) => {
                            out.push('\u{FFFD}');
                            self.pending.drain(..valid + n);
                        }
                    }
                }
            }
        }
    }

    pub fn end(&mut self) -> String {
        if self.pending.is_empty() { String::new() } else { self.pending.clear(); "\u{FFFD}".into() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decoder_handles_split_codepoints() {
        let mut d = Utf8Decoder::default();
        let bytes = "añ€".as_bytes();
        let mut s = d.write(&bytes[..2]);
        s += &d.write(&bytes[2..4]);
        s += &d.write(&bytes[4..]);
        assert_eq!(s, "añ€");
    }
}
