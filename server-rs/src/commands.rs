//! Argumentos de `claude -p` / `agy -p` (port de commands.ts).
use serde_json::{json, Map, Value};

pub struct AgentCommand {
    pub args: Vec<String>,
    /// Texto que se envía por stdin (nunca por la línea de comandos).
    pub stdin: Option<String>,
    pub model: Option<String>,
    /// stdin queda abierto para responder a peticiones de permiso (solo Claude con `permissionPolicy: "ask"`).
    pub interactive: bool,
}

/// Límite de longitud del prompt para agy, que lo recibe como argumento (límite de CreateProcess ≈ 32k).
pub const AGY_MAX_PROMPT_CHARS: usize = 24_000;

fn s<'a>(settings: &'a Map<String, Value>, k: &str) -> &'a str {
    settings.get(k).and_then(Value::as_str).unwrap_or("")
}

pub fn build_agent_command(
    agent: &str,
    prompt: &str,
    model: Option<&str>,
    settings: &Map<String, Value>,
    effort: Option<&str>,
) -> Result<AgentCommand, String> {
    let auto = s(settings, "permissionPolicy") == "auto";
    let v = |xs: &[&str]| xs.iter().map(|x| x.to_string()).collect::<Vec<_>>();

    if agent == "claude" {
        let mut args = v(&["-p", "--output-format", "stream-json", "--verbose"]);
        if settings.get("claudeIncludePartialMessages") == Some(&Value::Bool(true)) {
            args.push("--include-partial-messages".into());
        }
        args.push("--no-session-persistence".into());
        if auto {
            args.extend(v(&["--dangerously-skip-permissions", "--permission-prompts", "none"]));
        } else {
            args.extend(v(&["--input-format", "stream-json", "--permission-mode"]));
            args.push(s(settings, "claudePermissionMode").into());
            args.extend(v(&["--permission-prompts", "host", "--permission-prompt-tool", "stdio"]));
        }
        if let Some(m) = model {
            args.extend(v(&["--model", m]));
        }
        if let Some(e) = effort {
            args.extend(v(&["--effort", e]));
        }
        let model = model.map(String::from);
        if auto {
            return Ok(AgentCommand { args, stdin: Some(prompt.into()), model, interactive: false });
        }
        let message = json!({"type": "user", "message": {"role": "user", "content": prompt}});
        return Ok(AgentCommand { args, stdin: Some(format!("{message}\n")), model, interactive: true });
    }

    let n = prompt.chars().count();
    if n > AGY_MAX_PROMPT_CHARS {
        return Err(format!("El prompt ({n} caracteres) excede el límite de {AGY_MAX_PROMPT_CHARS} para agy. Acórtalo o usa Claude."));
    }
    let mut args = vec!["-p".to_string(), prompt.to_string()];
    args.extend(v(&["--output-format", "stream-json", "--mode"]));
    args.push(s(settings, "agyMode").into());
    if auto {
        args.push("--dangerously-skip-permissions".into());
    }
    if let Some(m) = model {
        args.extend(v(&["--model", m]));
    }
    Ok(AgentCommand { args, stdin: None, model: model.map(String::from), interactive: false })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::defaults;

    #[test]
    fn claude_ask_is_interactive_and_auto_is_not() {
        let mut st = defaults();
        let c = build_agent_command("claude", "hola", Some("sonnet"), &st, Some("low")).unwrap();
        assert!(c.interactive && c.args.contains(&"--permission-prompt-tool".into()) && c.stdin.unwrap().starts_with("{\"type\":\"user\""));
        st.insert("permissionPolicy".into(), json!("auto"));
        let c = build_agent_command("claude", "hola", None, &st, None).unwrap();
        assert!(!c.interactive && c.args.contains(&"--dangerously-skip-permissions".into()) && c.stdin.unwrap() == "hola");
    }

    #[test]
    fn agy_rejects_long_prompts() {
        assert!(build_agent_command("agy", &"x".repeat(AGY_MAX_PROMPT_CHARS + 1), None, &defaults(), None).is_err());
    }
}
