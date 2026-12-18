//! ContextBridge: memoria compartida entre `claude` y `agy` en `.plvsvltra/` de cada proyecto.
//! Solo se lee y escribe dentro de esa carpeta.
use serde::{Deserialize, Serialize};
use std::{fs, io, path::{Path, PathBuf}};

use crate::{db::now_ms, git::{self, GitSnapshot}};

pub const AUTO_START: &str = "<!-- plvsvltra:auto:start -->";
pub const AUTO_END: &str = "<!-- plvsvltra:auto:end -->";
const GOAL_MAX: usize = 240;
const MAX_DECISIONS: usize = 20;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct BridgeState {
    pub version: u32,
    pub goal: String,
    /// Si es true, el objetivo lo fijó el usuario a mano y no se sobrescribe con cada prompt.
    pub goal_pinned: bool,
    pub last_run: Option<serde_json::Value>,
    pub modified_files: Vec<String>,
    pub diff_stat: String,
    pub decisions: Vec<String>,
    pub updated_at: i64,
}

impl Default for BridgeState {
    fn default() -> Self {
        BridgeState {
            version: 1,
            goal: String::new(),
            goal_pinned: false,
            last_run: None,
            modified_files: vec![],
            diff_stat: String::new(),
            decisions: vec![],
            updated_at: now_ms(),
        }
    }
}

pub fn clip(text: &str, max: usize) -> String {
    let t = text.trim();
    if t.chars().count() > max {
        format!("{}…", t.chars().take(max - 1).collect::<String>())
    } else {
        t.to_string()
    }
}

fn dir(project: &Path) -> PathBuf {
    project.join(".plvsvltra")
}

fn atomic_write(path: &Path, content: &str) -> io::Result<()> {
    let tmp = path.with_extension(format!("{}.tmp", std::process::id()));
    fs::write(&tmp, content)?;
    fs::rename(&tmp, path)
}

fn create_if_missing(path: &Path, content: &str) -> io::Result<()> {
    match fs::OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(mut f) => io::Write::write_all(&mut f, content.as_bytes()),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(e),
    }
}

fn pretty(state: &BridgeState) -> String {
    format!("{}\n", serde_json::to_string_pretty(state).unwrap_or_default())
}

/// Crea `.plvsvltra/` con archivos iniciales si no existen.
pub fn ensure(project: &Path, name: &str) -> io::Result<()> {
    let d = dir(project);
    fs::create_dir_all(&d)?;
    create_if_missing(&d.join("state.json"), &pretty(&BridgeState::default()))?;
    create_if_missing(&d.join("SUMMARY.md"), &render_summary(name, &BridgeState::default()))?;
    git::exclude_locally(project, ".plvsvltra/");
    Ok(())
}

pub fn read_state(project: &Path) -> BridgeState {
    fs::read_to_string(dir(project).join("state.json"))
        .ok()
        .and_then(|raw| serde_json::from_str::<BridgeState>(&raw).ok())
        .map(|s| BridgeState { version: 1, ..s })
        .unwrap_or_default()
}

pub fn read_summary(project: &Path) -> String {
    fs::read_to_string(dir(project).join("SUMMARY.md")).unwrap_or_default()
}

/// Reemplaza SUMMARY.md completo (edición manual desde el panel de contexto).
pub fn write_summary(project: &Path, content: &str) -> io::Result<()> {
    fs::create_dir_all(dir(project))?;
    atomic_write(&dir(project).join("SUMMARY.md"), content)
}

/// Fija objetivo y/o decisiones a mano desde la UI.
pub fn patch_state(project: &Path, goal: Option<&str>, decisions: Option<&[String]>) -> io::Result<BridgeState> {
    fs::create_dir_all(dir(project))?;
    let mut state = read_state(project);
    if let Some(g) = goal {
        state.goal = clip(g, GOAL_MAX);
        state.goal_pinned = !state.goal.is_empty();
    }
    if let Some(ds) = decisions {
        let clipped: Vec<String> = ds.iter().map(|d| clip(d, 300)).filter(|d| !d.is_empty()).collect();
        let skip = clipped.len().saturating_sub(MAX_DECISIONS);
        state.decisions = clipped.into_iter().skip(skip).collect();
    }
    state.updated_at = now_ms();
    atomic_write(&dir(project).join("state.json"), &pretty(&state))?;
    Ok(state)
}

pub fn render_auto(project_name: &str, state: &BridgeState, git: &GitSnapshot, result_text: &str) -> String {
    let mut l: Vec<String> = vec!["## Estado".into()];
    l.push(format!("- Objetivo actual: {}", if state.goal.is_empty() { "(sin definir)" } else { &state.goal }));
    match &state.last_run {
        Some(r) => l.push(format!(
            "- Último agente: {}{}, estado {}, {}",
            r["agent"].as_str().unwrap_or(""),
            r["model"].as_str().map(|m| format!(" ({m})")).unwrap_or_default(),
            r["status"].as_str().unwrap_or(""),
            r["at"].as_i64().map(iso).unwrap_or_default()
        )),
        None => l.push("- Último agente: ninguno todavía".into()),
    }
    let branch = git.branch.as_deref().filter(|_| git.is_repo).map(|b| format!(", rama {b}")).unwrap_or_default();
    l.push(format!("- Proyecto: {project_name}{branch}"));
    l.push(String::new());
    l.push("## Archivos modificados".into());
    if !git.is_repo {
        l.push("(la carpeta no es un repositorio git; no se puede listar cambios)".into());
    } else if state.modified_files.is_empty() {
        l.push("(sin cambios)".into());
    } else {
        l.extend(state.modified_files.iter().map(|f| format!("- {f}")));
        if git.files.len() > 60 {
            l.push(format!("- … y {} más", git.files.len() - 60));
        }
        if !state.diff_stat.is_empty() {
            l.extend(["".into(), "```".into(), state.diff_stat.clone(), "```".into()]);
        }
    }
    l.push(String::new());
    l.push("## Decisiones técnicas clave".into());
    if state.decisions.is_empty() {
        l.push("(ninguna registrada)".into());
    } else {
        l.extend(state.decisions.iter().map(|d| format!("- {d}")));
    }
    if !result_text.is_empty() {
        l.extend(["".into(), "## Último resultado".into(), result_text.into()]);
    }
    l.join("\n")
}

/// Fecha ISO-8601 UTC en milisegundos (igual que `Date#toISOString`).
pub fn iso(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let (days, rem) = (secs.div_euclid(86400), secs.rem_euclid(86400));
    // Algoritmo civil de Howard Hinnant.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rem / 3600, rem % 3600 / 60, rem % 60, ms.rem_euclid(1000))
}

fn render_summary(name: &str, state: &BridgeState) -> String {
    let git = GitSnapshot { is_repo: true, branch: None, files: vec![], diff_stat: String::new() };
    merge_summary("", &render_auto(name, state, &git, ""), name)
}

/// Sustituye solo el bloque AUTO. Si no existe (el usuario reescribió el archivo), lo añade al final.
pub fn merge_summary(existing: &str, auto: &str, project_name: &str) -> String {
    let block = format!("{AUTO_START}\n{auto}\n{AUTO_END}");
    if existing.trim().is_empty() {
        return format!("# Resumen de {project_name}\n\n{block}\n\n## Notas manuales\n(Edita esta sección: PlvsVltra no la sobrescribe.)\n");
    }
    if let (Some(s), Some(e)) = (existing.find(AUTO_START), existing.find(AUTO_END)) {
        if e > s {
            return format!("{}{block}{}", &existing[..s], &existing[e + AUTO_END.len()..]);
        }
    }
    format!("{}\n\n{block}\n", existing.trim_end())
}

const SUMMARY_PROMPT_MAX: usize = 6000;
const TURN_MAX: usize = 3000;
const RESULT_MAX: usize = 600;
const MAX_FILES: usize = 60;

pub struct ChatTurn {
    pub role: String,
    pub agent: Option<String>,
    pub content: String,
}

/// Extrae líneas "Decisión: ..." de la respuesta del agente.
pub fn extract_decisions(answer: &str) -> Vec<String> {
    let re = regex::Regex::new(r"(?i)^\s*(?:[-*]\s*)?(?:\*\*)?decisi[oó]n(?: t[eé]cnica)?(?:\*\*)?\s*:\s*(.+)$").unwrap();
    answer
        .lines()
        .filter_map(|l| re.captures(l).map(|m| m[1].replace("**", "").trim().to_string()))
        .filter(|t| !t.is_empty())
        .map(|t| clip(&t, 300))
        .collect()
}

/// Arma el prompt que recibe el agente: memoria global + SUMMARY.md + últimos turnos + petición actual.
/// Es la única vía por la que `claude` y `agy` comparten memoria.
pub fn build_prompt(summary: &str, user_memory: &str, memory: &str, turns: &[ChatTurn], prompt: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    if !user_memory.trim().is_empty() {
        parts.extend(["[Memoria global del usuario (instrucciones permanentes)]".into(), clip(user_memory, 3000), String::new()]);
    }
    if !memory.trim().is_empty() {
        parts.extend([memory.trim().to_string(), String::new()]);
    }
    if !summary.trim().is_empty() {
        parts.extend(["[Contexto compartido del proyecto (SUMMARY.md, mantenido por PlvsVltra)]".into(), clip(summary, SUMMARY_PROMPT_MAX), String::new()]);
    }
    if !turns.is_empty() {
        parts.push("[Últimos turnos de la conversación]".into());
        for t in turns {
            let who = if t.role == "user" { "Usuario".to_string() } else { format!("Asistente ({})", t.agent.as_deref().unwrap_or("agente")) };
            parts.push(format!("{who}: {}", clip(&t.content, TURN_MAX)));
        }
        parts.push(String::new());
    }
    if !parts.is_empty() {
        parts.extend([
            "[Nota]".into(),
            "Eres uno de varios agentes que se turnan en este proyecto y comparten solo el contexto de arriba. Si tomas una decisión técnica clave, anótala en una línea que empiece por \"Decisión:\".".into(),
            String::new(),
            "[Petición actual]".into(),
        ]);
    }
    parts.push(prompt.to_string());
    parts.join("\n")
}

pub struct AfterTurnInput<'a> {
    pub project_path: &'a Path,
    pub project_name: &'a str,
    /// Directorio donde corrió el agente (proyecto o worktree).
    pub cwd: &'a Path,
    pub thread_id: &'a str,
    pub agent: &'a str,
    pub model: Option<&'a str>,
    pub status: &'a str,
    pub prompt: &'a str,
    pub answer: &'a str,
    pub duration_ms: i64,
}

/// Actualiza state.json y SUMMARY.md con el git diff real y un resumen breve del resultado.
pub fn after_turn(i: &AfterTurnInput) -> io::Result<()> {
    ensure(i.project_path, i.project_name)?;
    let mut state = read_state(i.project_path);
    let git = git::snapshot(i.cwd);
    let summary = read_summary(i.project_path);

    if !state.goal_pinned {
        state.goal = clip(i.prompt, GOAL_MAX);
    }
    state.last_run = Some(serde_json::json!({
        "agent": i.agent, "model": i.model, "status": i.status, "threadId": i.thread_id, "durationMs": i.duration_ms, "at": now_ms()
    }));
    state.modified_files = git
        .files
        .iter()
        .take(MAX_FILES)
        .map(|f| format!("{} {}", if f.status.trim().is_empty() { "?" } else { f.status.trim() }, f.path))
        .collect();
    state.diff_stat = git.diff_stat.clone();
    if i.status == "done" {
        for d in extract_decisions(i.answer) {
            if !state.decisions.contains(&d) {
                state.decisions.push(d);
            }
        }
        let skip = state.decisions.len().saturating_sub(MAX_DECISIONS);
        state.decisions.drain(..skip);
    }
    state.updated_at = now_ms();

    let result_text = if i.status == "done" {
        let first = regex::Regex::new(r"\n\s*\n").unwrap().split(i.answer.trim()).next().unwrap_or("").to_string();
        clip(&first, RESULT_MAX)
    } else {
        format!("El turno terminó con estado \"{}\".", i.status)
    };
    let auto = render_auto(i.project_name, &state, &git, &result_text);
    atomic_write(&dir(i.project_path).join("state.json"), &pretty(&state))?;
    atomic_write(&dir(i.project_path).join("SUMMARY.md"), &merge_summary(&summary, &auto, i.project_name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decisions_and_prompt() {
        assert_eq!(extract_decisions("x\n- **Decisión técnica:** usar axum\nDecision: otra"), vec!["usar axum".to_string(), "otra".to_string()]);
        let p = build_prompt("resumen", "", "", &[ChatTurn { role: "user".into(), agent: None, content: "hola".into() }], "haz algo");
        assert!(p.contains("Usuario: hola") && p.ends_with("[Petición actual]\nhaz algo"));
        assert_eq!(build_prompt("", "", "", &[], "solo"), "solo");
    }

    #[test]
    fn iso_matches_js() {
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(1_700_000_000_123), "2023-11-14T22:13:20.123Z");
    }

    #[test]
    fn merge_keeps_manual_notes() {
        let first = merge_summary("", "A", "p");
        let second = merge_summary(&format!("{first}extra"), "B", "p");
        assert!(second.contains("\nB\n") && !second.contains("\nA\n") && second.ends_with("extra"));
    }
}
