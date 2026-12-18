//! Catálogo de modelos de cada CLI y escalones del router (port de catalog.ts y agyModels.ts).
use regex::Regex;
use serde::Serialize;
use serde_json::{Map, Value};
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use crate::{
    proc::{build_command, run_capture, ResolveBinary},
    settings::{is_model_id, EFFORTS},
};

#[derive(Debug, Clone, Serialize)]
pub struct ModelVariant {
    pub id: String,
    /// Nombre completo tal como lo muestra el CLI.
    pub name: String,
    /// Esfuerzo (low, medium...) o None si el modelo no tiene variantes.
    pub effort: Option<String>,
}

/// Un modelo con todas sus variantes de esfuerzo agrupadas ("Gemini 4 Neon": low, medium, high, xhigh).
#[derive(Debug, Clone, Serialize)]
pub struct ModelFamily {
    pub key: String,
    pub name: String,
    pub variants: Vec<ModelVariant>,
}

/// Escalón del router: una familia concreta con el modelo que se lanzará al elegirla.
#[derive(Debug, Clone)]
pub struct Tier {
    pub key: String,
    pub name: String,
    /// Modelo con el esfuerzo por defecto de los ajustes.
    pub model_id: Option<String>,
    /// Variantes por esfuerzo (agy); vacío si el modelo no las tiene o no hay catálogo.
    pub variants: Vec<ModelVariant>,
}

#[derive(Debug, Clone, Default)]
pub struct TierSet {
    /// De más fácil a más difícil, en el orden de los ajustes.
    pub tiers: Vec<Tier>,
    pub default_key: Option<String>,
}

/// Los alias de Claude: el CLI no ofrece un comando de listado, así que esta es la única lista fija.
pub fn claude_families() -> Vec<ModelFamily> {
    [("haiku", "Haiku"), ("sonnet", "Sonnet"), ("opus", "Opus")]
        .iter()
        .map(|(k, n)| ModelFamily { key: k.to_string(), name: n.to_string(), variants: vec![ModelVariant { id: k.to_string(), name: n.to_string(), effort: None }] })
        .collect()
}

fn effort_rank(effort: &Option<String>) -> usize {
    effort.as_deref().and_then(|e| EFFORTS.iter().position(|x| *x == e)).unwrap_or(EFFORTS.len())
}

/// Agrupa la lista plana de `agy models` por familia: "Gemini 4 Neon (High)" y "(Low)" son dos variantes
/// de la familia "Gemini 4 Neon". El esfuerzo se lee del paréntesis del nombre.
pub fn group_models(models: &[(String, String)]) -> Vec<ModelFamily> {
    let re = Regex::new(r"^(.*?)\s*\(([^)]+)\)\s*$").unwrap();
    let mut families: Vec<ModelFamily> = Vec::new();
    for (id, name) in models {
        let (effort, family_name) = match re.captures(name) {
            Some(c) => (Some(c[2].trim().to_lowercase().split_whitespace().collect::<String>()), c[1].trim().to_string()),
            None => (None, name.clone()),
        };
        let key = match effort.as_ref().map(|e| format!("-{e}")) {
            Some(suffix) if id.to_lowercase().ends_with(&suffix) => id[..id.len() - suffix.len()].to_string(),
            _ => id.clone(),
        };
        let variant = ModelVariant { id: id.clone(), name: name.clone(), effort };
        match families.iter_mut().find(|f| f.key == key) {
            Some(f) => f.variants.push(variant),
            None => families.push(ModelFamily { key, name: family_name, variants: vec![variant] }),
        }
    }
    for f in &mut families {
        f.variants.sort_by_key(|v| effort_rank(&v.effort));
    }
    families
}

/// Variante de una familia para un esfuerzo: la exacta, si no `medium`, si no la primera.
pub fn pick_variant<'a>(variants: &'a [ModelVariant], effort: &str) -> Option<&'a ModelVariant> {
    variants
        .iter()
        .find(|v| v.effort.as_deref() == Some(effort))
        .or_else(|| variants.iter().find(|v| v.effort.as_deref() == Some("medium")))
        .or_else(|| variants.first())
}

/// "haiku, sonnet*, opus" -> claves en orden; el `*` marca el escalón por defecto.
pub fn parse_tier_spec(spec: &str) -> (Vec<String>, Option<String>) {
    let (mut keys, mut default_key) = (Vec::<String>::new(), None);
    for raw in spec.split(',') {
        let star = raw.trim().ends_with('*');
        let key = raw.trim().trim_end_matches('*').trim().to_string();
        if key.is_empty() || keys.contains(&key) {
            continue;
        }
        if star {
            default_key = Some(key.clone());
        }
        keys.push(key);
    }
    (keys, default_key)
}

fn setting<'a>(settings: &'a Map<String, Value>, k: &str) -> &'a str {
    settings.get(k).and_then(Value::as_str).unwrap_or("")
}

/// Escalones del router de un agente: los de los ajustes que existen en el catálogo, en ese orden.
/// Sin catálogo se conservan las claves de los ajustes sin modelo concreto (modelo por defecto del CLI).
pub fn resolve_tiers(agent: &str, families: &[ModelFamily], settings: &Map<String, Value>) -> TierSet {
    let spec = setting(settings, if agent == "claude" { "routerTiersClaude" } else { "routerTiersAgy" });
    let (keys, default_key) = parse_tier_spec(spec);
    let mut tiers = Vec::new();
    for key in keys {
        match families.iter().find(|f| f.key == key) {
            Some(f) => tiers.push(Tier {
                key: key.clone(),
                name: f.name.clone(),
                model_id: pick_variant(&f.variants, setting(settings, "routerEffort")).map(|v| v.id.clone()),
                variants: if f.variants.iter().any(|v| v.effort.is_some()) { f.variants.clone() } else { vec![] },
            }),
            None if families.is_empty() => tiers.push(Tier { key: key.clone(), name: key, model_id: None, variants: vec![] }),
            None => {}
        }
    }
    let default_key = match default_key {
        Some(d) if tiers.iter().any(|t| t.key == d) => Some(d),
        _ => tiers.first().map(|t| t.key.clone()),
    };
    TierSet { tiers, default_key }
}

/// Settings-only: sin catálogo (arranque, fallos) los escalones salen de las claves de los ajustes.
/// Parsea la salida de `agy models`: líneas `id<TAB>Nombre`.
pub fn parse_agy_models(stdout: &str) -> Vec<(String, String)> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for line in stdout.lines() {
        let mut parts = line.split('\t');
        let id = parts.next().unwrap_or("").trim();
        if id.is_empty() || !is_model_id(id) || !seen.insert(id.to_string()) {
            continue;
        }
        let name = parts.collect::<Vec<_>>().join("\t").trim().to_string();
        out.push((id.to_string(), if name.is_empty() { id.to_string() } else { name }));
    }
    out
}

/// Ejecuta `agy models` (solo lectura, sin consumir cuota de prompts).
pub fn list_agy_models(binary: &str) -> Result<Vec<(String, String)>, String> {
    let cmd = build_command(binary, &["models"])?;
    let r = run_capture(cmd, Duration::from_secs(20), None);
    if r.timed_out {
        return Err("`agy models` tardó demasiado.".into());
    }
    if r.exit_code != Some(0) {
        return Err(r.stderr.trim().lines().last().filter(|l| !l.is_empty()).unwrap_or("`agy models` falló.").to_string());
    }
    let models = parse_agy_models(&r.stdout);
    if models.is_empty() {
        return Err("`agy models` no devolvió modelos reconocibles.".into());
    }
    Ok(models)
}

const CACHE: Duration = Duration::from_secs(60);

/// Catálogo de modelos de cada CLI, leído en vivo (agy) con una caché corta.
pub struct Catalog {
    resolve: ResolveBinary,
    agy: Mutex<Option<(Instant, Vec<ModelFamily>)>>,
}

impl Catalog {
    pub fn new(resolve: ResolveBinary) -> Arc<Self> {
        Arc::new(Catalog { resolve, agy: Mutex::new(None) })
    }

    /// Falla si agy no está o no responde y no hay una lectura anterior. Bloqueante.
    pub fn families(&self, agent: &str, refresh: bool) -> Result<Vec<ModelFamily>, String> {
        if agent == "claude" {
            return Ok(claude_families());
        }
        if !refresh {
            if let Some((at, f)) = self.agy.lock().unwrap().as_ref() {
                if at.elapsed() < CACHE {
                    return Ok(f.clone());
                }
            }
        }
        let binary = (self.resolve)("agy").ok_or("`agy` no está en el PATH.")?;
        match list_agy_models(&binary) {
            Ok(models) => {
                let families = group_models(&models);
                *self.agy.lock().unwrap() = Some((Instant::now(), families.clone()));
                Ok(families)
            }
            // Sin respuesta nueva se sirve la última lectura buena, si la hay.
            Err(e) => self.agy.lock().unwrap().as_ref().map(|(_, f)| f.clone()).ok_or(e),
        }
    }

    /// Escalones del router; con el catálogo caído se usan los de los ajustes sin resolver. Bloqueante.
    pub fn tiers(&self, agent: &str, settings: &Map<String, Value>) -> TierSet {
        let families = self.families(agent, false).unwrap_or_default();
        resolve_tiers(agent, &families, settings)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::defaults;

    #[test]
    fn groups_variants_by_effort() {
        let f = group_models(&[
            ("gemini-4-neon-high".into(), "Gemini 4 Neon (High)".into()),
            ("gemini-4-neon-low".into(), "Gemini 4 Neon (Low)".into()),
            ("other".into(), "Other".into()),
        ]);
        assert_eq!(f.len(), 2);
        assert_eq!(f[0].key, "gemini-4-neon");
        assert_eq!(f[0].variants[0].effort.as_deref(), Some("low"));
        assert_eq!(pick_variant(&f[0].variants, "medium").unwrap().id, "gemini-4-neon-low");
    }

    #[test]
    fn tier_spec_and_resolution() {
        assert_eq!(parse_tier_spec("haiku, sonnet*, opus, haiku"), (vec!["haiku".into(), "sonnet".into(), "opus".into()], Some("sonnet".into())));
        let t = resolve_tiers("claude", &claude_families(), &defaults());
        assert_eq!(t.tiers.len(), 3);
        assert_eq!(t.default_key.as_deref(), Some("sonnet"));
        let t = resolve_tiers("agy", &[], &defaults());
        assert!(t.tiers.iter().all(|t| t.model_id.is_none()) && t.tiers.len() == 3);
    }
}
