//! Peticiones de permiso abiertas de un turno. Cada una se muestra como tarjeta en la UI y se resuelve
//! exactamente una vez: por el usuario, por timeout (se deniega) o al terminar el turno.
//! Nunca se aprueba nada sin que el usuario lo haya pedido en la tarjeta.
use serde_json::{json, Value};
use std::{collections::HashMap, sync::{Arc, Mutex}, time::Duration};
use tokio::task::JoinHandle;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decision {
    Allow,
    Deny,
}

/// Tiempo que se espera la respuesta del usuario antes de denegar sola la petición.
pub const PERMISSION_TIMEOUT: Duration = Duration::from_secs(10 * 60);

type Respond = Box<dyn FnOnce(Decision) + Send>;
pub type Emit = Arc<dyn Fn(Value) + Send + Sync>;

struct Pending {
    respond: Respond,
    timer: JoinHandle<()>,
}

pub struct Broker {
    pending: Mutex<HashMap<String, Pending>>,
    emit: Emit,
    timeout: Duration,
}

impl Broker {
    pub fn new(emit: Emit) -> Arc<Self> {
        Arc::new(Broker { pending: Mutex::new(HashMap::new()), emit, timeout: PERMISSION_TIMEOUT })
    }

    /// Registra una petición y avisa a la UI. `respond` envía la respuesta al CLI.
    pub fn request(self: &Arc<Self>, id: &str, tool: &str, summary: &str, kind: Option<&str>, respond: Respond) {
        let mut pending = self.pending.lock().unwrap();
        if pending.contains_key(id) {
            return;
        }
        let (me, key, t) = (self.clone(), id.to_string(), self.timeout);
        let timer = tokio::spawn(async move {
            tokio::time::sleep(t).await;
            me.settle(&key, "timeout");
        });
        pending.insert(id.to_string(), Pending { respond, timer });
        drop(pending);
        (self.emit)(json!({"type": "permission", "id": id, "tool": tool, "summary": summary, "kind": kind}));
    }

    /// Respuesta del usuario. false si la petición ya no existe.
    pub fn resolve(&self, id: &str, decision: Decision) -> bool {
        self.settle(id, if decision == Decision::Allow { "allow" } else { "deny" })
    }

    /// El CLI retiró la petición (p. ej. la herramienta se canceló).
    pub fn withdraw(&self, id: &str) {
        let entry = self.pending.lock().unwrap().remove(id);
        if let Some(e) = entry {
            e.timer.abort();
            (self.emit)(json!({"type": "permission_resolved", "id": id, "decision": "cancelled"}));
        }
    }

    /// Al terminar o cancelar el turno: lo pendiente se deniega.
    pub fn cancel_all(&self) {
        let ids: Vec<String> = self.pending.lock().unwrap().keys().cloned().collect();
        for id in ids {
            self.settle(&id, "cancelled");
        }
    }

    fn settle(&self, id: &str, outcome: &str) -> bool {
        let Some(entry) = self.pending.lock().unwrap().remove(id) else { return false };
        entry.timer.abort();
        (entry.respond)(if outcome == "allow" { Decision::Allow } else { Decision::Deny });
        (self.emit)(json!({"type": "permission_resolved", "id": id, "decision": outcome}));
        true
    }
}
