//! Ajustes de la app: valores por defecto y validadores (port de server/src/settings.ts).
use regex::Regex;
use serde_json::{json, Map, Value};

use crate::errors::{ApiError, Msg};

pub const EFFORTS: &[&str] = &["low", "medium", "high", "xhigh"];
const CLAUDE_PERMISSION_MODES: &[&str] = &["acceptEdits", "plan", "default", "auto", "dontAsk"];
const AGY_MODES: &[&str] = &["accept-edits", "plan", "auto"];

pub fn defaults() -> Map<String, Value> {
    json!({
        "ollamaUrl": "http://127.0.0.1:11434",
        "ollamaModel": "qwen3:4b",
        "ollamaTimeoutMs": 30000,
        "fallbackAgent": "agy",
        "runTimeoutSec": 600,
        "claudePermissionMode": "acceptEdits",
        "claudeDefaultModel": "",
        "claudeIncludePartialMessages": true,
        "agyMode": "accept-edits",
        "agyDefaultModel": "",
        "showTurnCost": false,
        "uiLanguage": "en",
        "permissionPolicy": "ask",
        "routerTiersClaude": "haiku, sonnet*, opus",
        "routerTiersAgy": "gemini-4-hydrogen*, gemini-4-neon, gemini-4-carbon",
        "routerEffort": "medium",
        "routerBackend": "haiku",
        "routerNotesClaude": "complex architecture, multi-file refactors, deep debugging of hard bugs, critical logic.",
        "routerNotesAgy": "information search, reading or analysing large files or logs, boilerplate, tests, quick UI tasks.",
        "forceAnimations": true,
        "onboardingCompleted": false,
        "userProfile": "fullstack",
        "userPriority": "quality",
        "userMemory": ""
    })
    .as_object()
    .cloned()
    .unwrap()
}

enum V {
    OneOf(&'static [&'static str]),
    Int(i64, i64),
    Bool,
    Model(bool),
    Tier,
    Text(usize),
    OllamaUrl,
}

const SPEC: &[(&str, V)] = &[
    ("ollamaUrl", V::OllamaUrl),
    ("ollamaModel", V::Model(false)),
    ("ollamaTimeoutMs", V::Int(500, 60_000)),
    ("fallbackAgent", V::OneOf(&["claude", "agy"])),
    ("runTimeoutSec", V::Int(5, 7200)),
    ("claudePermissionMode", V::OneOf(CLAUDE_PERMISSION_MODES)),
    ("claudeDefaultModel", V::Model(true)),
    ("claudeIncludePartialMessages", V::Bool),
    ("agyMode", V::OneOf(AGY_MODES)),
    ("agyDefaultModel", V::Model(true)),
    ("showTurnCost", V::Bool),
    ("uiLanguage", V::OneOf(&["en", "es"])),
    ("permissionPolicy", V::OneOf(&["ask", "auto"])),
    ("routerTiersClaude", V::Tier),
    ("routerTiersAgy", V::Tier),
    ("routerEffort", V::OneOf(EFFORTS)),
    ("routerBackend", V::OneOf(&["haiku", "ollama"])),
    ("routerNotesClaude", V::Text(600)),
    ("routerNotesAgy", V::Text(600)),
    ("forceAnimations", V::Bool),
    ("onboardingCompleted", V::Bool),
    ("userProfile", V::OneOf(&["fullstack", "frontend", "scripting", "custom"])),
    ("userPriority", V::OneOf(&["quality", "speed"])),
    ("userMemory", V::Text(8000)),
];

fn invalid(key: &str, params: &[(&str, Value)]) -> Msg {
    Msg::new(key, params)
}

/// Mismo criterio que el servidor TS: IDs de modelo sin espacios ni caracteres de shell.
pub fn is_model_id(s: &str) -> bool {
    let n = s.chars().count();
    (1..=100).contains(&n) && s.chars().all(|c| c.is_ascii_alphanumeric() || "._:/-".contains(c))
}

fn validate_value(v: &V, value: &Value) -> Result<Value, Msg> {
    match v {
        V::OneOf(allowed) => match value.as_str() {
            Some(s) if allowed.contains(&s) => Ok(value.clone()),
            _ => Err(invalid("debe ser uno de: {list}", &[("list", json!(allowed.join(", ")))])),
        },
        V::Int(min, max) => match value.as_f64() {
            Some(n) if n.fract() == 0.0 && n >= *min as f64 && n <= *max as f64 => Ok(json!(n as i64)),
            _ => Err(invalid("debe ser un entero entre {min} y {max}", &[("min", json!(min)), ("max", json!(max))])),
        },
        V::Bool => value.is_boolean().then(|| value.clone()).ok_or_else(|| invalid("debe ser booleano", &[])),
        V::Model(allow_empty) => match value.as_str() {
            Some(s) if (*allow_empty && s.is_empty()) || is_model_id(s) => Ok(value.clone()),
            _ => Err(invalid("identificador de modelo no válido", &[])),
        },
        V::Tier => match value.as_str() {
            Some(s) if s.chars().count() <= 400 && s.chars().all(|c| c.is_ascii_alphanumeric() || "._:/*, -".contains(c)) => Ok(value.clone()),
            _ => Err(invalid("lista de claves separadas por comas (un `*` marca el escalón por defecto)", &[])),
        },
        V::Text(max) => match value.as_str() {
            Some(s) if s.chars().count() <= *max => Ok(value.clone()),
            _ => Err(invalid("debe ser texto de como máximo {max} caracteres", &[("max", json!(max))])),
        },
        V::OllamaUrl => {
            let s = value.as_str().ok_or_else(|| invalid("debe ser una URL", &[]))?;
            let url = url::Url::parse(s).map_err(|_| invalid("URL no válida", &[]))?;
            let loopback = ["127.0.0.1", "localhost", "[::1]"];
            if !["http", "https"].contains(&url.scheme()) || !url.host_str().is_some_and(|h| loopback.contains(&h)) {
                return Err(invalid("solo se admite un host local (127.0.0.1, localhost o ::1)", &[]));
            }
            Ok(json!(url.origin().ascii_serialization()))
        }
    }
}

fn spec(key: &str) -> Option<&'static V> {
    SPEC.iter().find(|(k, _)| *k == key).map(|(_, v)| v)
}

/// Valida un parche parcial. Falla con 400 indicando el campo que no vale.
pub fn validate_patch(patch: &Value) -> Result<Map<String, Value>, ApiError> {
    let obj = patch.as_object().ok_or_else(|| ApiError::new(400, "El cuerpo debe ser un objeto con ajustes."))?;
    let mut out = Map::new();
    for (key, value) in obj {
        let v = spec(key).ok_or_else(|| ApiError::with(400, "Ajuste desconocido: {key}", &[("key", json!(key))]))?;
        let ok = validate_value(v, value)
            .map_err(|m| ApiError::with(400, "Ajuste {key}: {reason}", &[("key", json!(key)), ("reason", m.to_json())]))?;
        out.insert(key.clone(), ok);
    }
    Ok(out)
}

/// Mezcla los valores guardados (JSON) con los defaults. Un valor guardado inválido cae al default.
pub fn resolve(stored: &[(String, String)]) -> Map<String, Value> {
    let mut result = defaults();
    for (key, v) in SPEC {
        let Some((_, raw)) = stored.iter().find(|(k, _)| k == key) else { continue };
        if let Some(valid) = serde_json::from_str::<Value>(raw).ok().and_then(|j| validate_value(v, &j).ok()) {
            result.insert(key.to_string(), valid);
        }
    }
    result
}

pub fn model_id_regex() -> Regex {
    Regex::new(r"^[A-Za-z0-9._:/-]{1,100}$").unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_like_ts() {
        assert!(validate_patch(&json!({"uiLanguage": "es", "runTimeoutSec": 30})).is_ok());
        assert!(validate_patch(&json!({"uiLanguage": "fr"})).is_err());
        assert!(validate_patch(&json!({"nope": 1})).is_err());
        assert!(validate_patch(&json!({"ollamaUrl": "http://evil.com"})).is_err());
        assert_eq!(validate_patch(&json!({"ollamaUrl": "http://localhost:11434/x"})).unwrap()["ollamaUrl"], "http://localhost:11434");
        assert!(validate_patch(&json!({"runTimeoutSec": 1})).is_err());
        assert!(validate_patch(&Value::Null).is_err());
    }
}
