//! git sin shell y con argumentos en array. Nunca lanza: devuelve ok=false.
use serde::Serialize;
use std::{path::Path, process::Command, time::Duration};

use crate::proc::run_capture;

pub struct GitResult {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
}

pub fn git(cwd: &Path, args: &[&str], timeout_ms: u64) -> GitResult {
    let mut cmd = Command::new("git");
    cmd.args(["-c", "core.quotepath=false"]).args(args).current_dir(cwd);
    let r = run_capture(cmd, Duration::from_millis(timeout_ms), None);
    GitResult { ok: r.exit_code == Some(0), stdout: r.stdout, stderr: r.stderr }
}

pub fn is_git_repo(cwd: &Path) -> bool {
    let r = git(cwd, &["rev-parse", "--is-inside-work-tree"], 15_000);
    r.ok && r.stdout.trim() == "true"
}

pub fn has_commits(cwd: &Path) -> bool {
    git(cwd, &["rev-parse", "--verify", "HEAD"], 15_000).ok
}

pub fn current_branch(cwd: &Path) -> Option<String> {
    let r = git(cwd, &["rev-parse", "--abbrev-ref", "HEAD"], 15_000);
    Some(r.stdout.trim().to_string()).filter(|_| r.ok).filter(|s| !s.is_empty())
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ChangedFile {
    /// Código de dos letras de `git status --porcelain` (p. ej. " M", "??", "A ").
    pub status: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitSnapshot {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub files: Vec<ChangedFile>,
    pub diff_stat: String,
}

/// Parsea `git status --porcelain=v1 -z`.
pub fn parse_porcelain_z(output: &str) -> Vec<ChangedFile> {
    let entries: Vec<&str> = output.split('\0').collect();
    let mut files = Vec::new();
    let mut i = 0;
    while i < entries.len() {
        let entry = entries[i];
        i += 1;
        if entry.chars().count() < 4 {
            continue;
        }
        let status: String = entry.chars().take(2).collect();
        let path: String = entry.chars().skip(3).collect();
        // En renombrados/copias, el siguiente campo es la ruta de origen: se descarta.
        if status.contains('R') || status.contains('C') {
            i += 1;
        }
        files.push(ChangedFile { status, path });
    }
    files
}

pub fn snapshot(cwd: &Path) -> GitSnapshot {
    if !is_git_repo(cwd) {
        return GitSnapshot { is_repo: false, branch: None, files: vec![], diff_stat: String::new() };
    }
    let status = git(cwd, &["status", "--porcelain=v1", "-z", "--untracked-files=all"], 15_000);
    let committed = has_commits(cwd);
    let stat = git(cwd, if committed { &["diff", "--stat", "HEAD"] } else { &["diff", "--stat"] }, 15_000);
    GitSnapshot {
        is_repo: true,
        branch: current_branch(cwd),
        files: if status.ok { parse_porcelain_z(&status.stdout) } else { vec![] },
        diff_stat: if stat.ok { stat.stdout.trim_end().to_string() } else { String::new() },
    }
}

/// Añade el patrón a `.git/info/exclude` (local, no toca el .gitignore del usuario).
pub fn exclude_locally(repo: &Path, pattern: &str) {
    let r = git(repo, &["rev-parse", "--git-path", "info/exclude"], 15_000);
    if !r.ok {
        return;
    }
    let p = r.stdout.trim();
    let path = if Path::new(p).is_absolute() { Path::new(p).to_path_buf() } else { repo.join(p) };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let current = std::fs::read_to_string(&path).unwrap_or_default();
    if current.lines().any(|l| l == pattern) {
        return;
    }
    let sep = if current.is_empty() || current.ends_with('\n') { "" } else { "\n" };
    let _ = std::fs::write(&path, format!("{current}{sep}{pattern}\n"));
}

pub fn add_worktree(repo: &Path, path: &Path, branch: &str) -> Result<(), String> {
    if !has_commits(repo) {
        return Err("El repositorio no tiene commits; git worktree necesita al menos uno.".into());
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let r = git(repo, &["worktree", "add", "-b", branch, &path.to_string_lossy()], 60_000);
    if r.ok { Ok(()) } else { Err(format!("git worktree add falló: {}", r.stderr.trim())) }
}

pub fn remove_worktree(repo: &Path, path: &str, force: bool) -> Result<(), String> {
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.push(path);
    let r = git(repo, &args, 60_000);
    if r.ok { Ok(()) } else { Err(format!("git worktree remove falló: {}", r.stderr.trim())) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_porcelain() {
        let f = parse_porcelain_z(" M a.txt\0R  new.txt\0old.txt\0?? b.txt\0");
        assert_eq!(f.len(), 3);
        assert_eq!(f[1], ChangedFile { status: "R ".into(), path: "new.txt".into() });
        assert_eq!(f[2].path, "b.txt");
    }
}
