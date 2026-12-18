//! Errores HTTP con mensaje traducible: `key` es el texto en español con huecos `{nombre}`.
use axum::{http::StatusCode, response::{IntoResponse, Response}, Json};
use serde_json::{json, Map, Value};

#[derive(Debug, Clone)]
pub struct Msg {
    pub key: String,
    pub params: Map<String, Value>,
}

impl Msg {
    pub fn new(key: &str, params: &[(&str, Value)]) -> Self {
        Msg { key: key.into(), params: params.iter().map(|(k, v)| (k.to_string(), v.clone())).collect() }
    }

    /// `{key, params?}` igual que en el servidor TypeScript (sin `params` si está vacío).
    pub fn to_json(&self) -> Value {
        let mut o = Map::new();
        o.insert("key".into(), Value::String(self.key.clone()));
        if !self.params.is_empty() {
            o.insert("params".into(), Value::Object(self.params.clone()));
        }
        Value::Object(o)
    }

    pub fn render(&self) -> String {
        render_value(&self.to_json())
    }
}

fn render_value(msg: &Value) -> String {
    let mut text = msg["key"].as_str().unwrap_or_default().to_string();
    if let Some(params) = msg["params"].as_object() {
        for (name, value) in params {
            let rendered = match value {
                Value::Object(_) => render_value(value),
                Value::String(s) => s.clone(),
                other => other.to_string(),
            };
            text = text.replace(&format!("{{{name}}}"), &rendered);
        }
    }
    text
}

#[derive(Debug)]
pub struct ApiError {
    pub status: StatusCode,
    pub msg: Msg,
}

impl ApiError {
    pub fn new(status: u16, key: &str) -> Self {
        Self::with(status, key, &[])
    }

    pub fn with(status: u16, key: &str, params: &[(&str, Value)]) -> Self {
        ApiError { status: StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR), msg: Msg::new(key, params) }
    }

    pub fn from_msg(status: u16, msg: Msg) -> Self {
        ApiError { status: StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR), msg }
    }

    pub fn internal(err: impl std::fmt::Display) -> Self {
        eprintln!("error interno: {err}");
        Self::new(500, "Error interno del servidor.")
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.status, Json(json!({ "error": self.msg.render(), "msg": self.msg.to_json() }))).into_response()
    }
}

pub type ApiResult<T> = Result<T, ApiError>;
