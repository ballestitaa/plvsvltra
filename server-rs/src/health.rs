//! Comprobación de claude, agy y Ollama.
use serde_json::{json, Value};
use std::time::Duration;

use crate::{db::now_ms, proc::{build_command, resolve_on_path, run_capture}};

fn check_binary(name: &str) -> Value {
    let Some(path) = resolve_on_path(name) else {
        return json!({"name": name, "found": false, "path": null, "version": null, "error": format!("`{name}` no está en el PATH.")});
    };
    let p = path.to_string_lossy().to_string();
    // La versión es informativa: un fallo de --version no invalida el binario.
    let version = build_command(&p, &["--version"]).ok().map(|c| run_capture(c, Duration::from_secs(8), None)).and_then(|r| {
        let first = r.stdout.trim().lines().next().unwrap_or("").to_string();
        (r.exit_code == Some(0) && !first.is_empty() && first.chars().count() <= 80).then_some(first)
    });
    json!({"name": name, "found": true, "path": p, "version": version, "error": null})
}

fn check_ollama(url: &str, model: &str) -> Value {
    let installed = resolve_on_path("ollama").is_some();
    let base = |running: bool, available: Value, models: Vec<String>, error: Value| {
        json!({"name": "ollama", "installed": installed, "running": running, "url": url, "model": model,
               "modelAvailable": available, "models": models, "error": error})
    };
    let fetched = ureq::get(&format!("{url}/api/tags"))
        .timeout(Duration::from_secs(2))
        .call()
        .ok()
        .and_then(|r| r.into_json::<Value>().ok());
    match fetched {
        Some(body) => {
            let models: Vec<String> = body["models"]
                .as_array()
                .map(|a| a.iter().filter_map(|m| m["name"].as_str().map(String::from)).collect())
                .unwrap_or_default();
            let available = models.iter().any(|m| m == model || *m == format!("{model}:latest"));
            base(true, json!(available), models, Value::Null)
        }
        None => base(
            false,
            Value::Null,
            vec![],
            json!(if installed {
                "Ollama está instalado pero el servidor no responde (ejecuta `ollama serve`)."
            } else {
                "Ollama no está instalado. El modo Auto usará el agente de fallback."
            }),
        ),
    }
}

pub fn run_healthcheck(ollama_url: &str, ollama_model: &str) -> Value {
    let (url, model) = (ollama_url.to_string(), ollama_model.to_string());
    let ollama = std::thread::spawn(move || check_ollama(&url, &model));
    let claude = std::thread::spawn(|| check_binary("claude"));
    let agy = check_binary("agy");
    json!({
        "claude": claude.join().unwrap_or(Value::Null),
        "agy": agy,
        "ollama": ollama.join().unwrap_or(Value::Null),
        "checkedAt": now_ms()
    })
}
