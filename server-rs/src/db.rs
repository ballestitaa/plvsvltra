//! SQLite: migraciones (idénticas a db/src/schema.ts, mismo `user_version`) y consultas parametrizadas.
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::{path::Path, sync::Mutex};

use crate::settings;

const MIGRATIONS: &[(i64, &str)] = &[
    (
        1,
        r#"
      CREATE TABLE settings (
        key         TEXT PRIMARY KEY,
        value       TEXT NOT NULL,
        updated_at  INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE projects (
        id              TEXT PRIMARY KEY,
        name            TEXT NOT NULL,
        path            TEXT NOT NULL UNIQUE,
        created_at      INTEGER NOT NULL,
        last_opened_at  INTEGER NOT NULL
      ) STRICT;

      CREATE TABLE threads (
        id               TEXT PRIMARY KEY,
        project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        title            TEXT NOT NULL,
        mode             TEXT NOT NULL DEFAULT 'auto'
                           CHECK (mode IN ('auto', 'claude', 'agy')),
        isolation        TEXT NOT NULL DEFAULT 'project'
                           CHECK (isolation IN ('project', 'worktree')),
        worktree_path    TEXT,
        worktree_branch  TEXT,
        created_at       INTEGER NOT NULL,
        updated_at       INTEGER NOT NULL,
        CHECK (isolation = 'project' OR (worktree_path IS NOT NULL AND worktree_branch IS NOT NULL))
      ) STRICT;

      CREATE INDEX idx_threads_project ON threads(project_id, updated_at DESC);

      CREATE TABLE messages (
        id             TEXT PRIMARY KEY,
        thread_id      TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        role           TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
        content        TEXT NOT NULL DEFAULT '',
        agent          TEXT CHECK (agent IN ('claude', 'agy')),
        model          TEXT,
        route_source   TEXT CHECK (route_source IN ('router', 'forced', 'manual', 'fallback')),
        route_reason   TEXT,
        status         TEXT NOT NULL DEFAULT 'done'
                         CHECK (status IN ('running', 'done', 'error', 'cancelled', 'timeout')),
        error          TEXT,
        created_at     INTEGER NOT NULL,
        finished_at    INTEGER,
        CHECK (role = 'assistant' OR agent IS NULL)
      ) STRICT;

      CREATE INDEX idx_messages_thread ON messages(thread_id, created_at);

      CREATE TABLE runs (
        id               TEXT PRIMARY KEY,
        message_id       TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
        thread_id        TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        agent            TEXT NOT NULL CHECK (agent IN ('claude', 'agy')),
        model            TEXT,
        router_ms        INTEGER,
        first_byte_ms    INTEGER,
        total_ms         INTEGER,
        exit_code        INTEGER,
        signal           TEXT,
        stdout_bytes     INTEGER NOT NULL DEFAULT 0,
        stderr_bytes     INTEGER NOT NULL DEFAULT 0,
        started_at       INTEGER NOT NULL,
        finished_at      INTEGER
      ) STRICT;

      CREATE INDEX idx_runs_agent ON runs(agent, started_at DESC);
      CREATE INDEX idx_runs_thread ON runs(thread_id, started_at DESC);
    "#,
  ),
    (
        2,
        r#"
      ALTER TABLE runs ADD COLUMN input_tokens INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE runs ADD COLUMN output_tokens INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE runs ADD COLUMN total_tokens INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE runs ADD COLUMN cost_usd REAL;
    "#,
    ),
];

pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[derive(Debug, Clone, Serialize)]
pub struct ProjectRow {
    pub id: String,
    pub name: String,
    pub path: String,
    pub created_at: i64,
    pub last_opened_at: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ThreadRow {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub mode: String,
    pub isolation: String,
    pub worktree_path: Option<String>,
    pub worktree_branch: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct MessageRow {
    pub id: String,
    pub thread_id: String,
    pub role: String,
    pub content: String,
    pub agent: Option<String>,
    pub model: Option<String>,
    pub route_source: Option<String>,
    pub route_reason: Option<String>,
    pub status: String,
    pub error: Option<String>,
    pub created_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MetricsRow {
    pub agent: String,
    pub runs: i64,
    pub avg_total_ms: Option<f64>,
    pub avg_first_byte_ms: Option<f64>,
    pub avg_router_ms: Option<f64>,
    pub errors: i64,
}

pub struct NewThread {
    pub id: String,
    pub project_id: String,
    pub title: String,
    pub mode: String,
    pub isolation: String,
    pub worktree_path: Option<String>,
    pub worktree_branch: Option<String>,
}

fn project(r: &Row) -> rusqlite::Result<ProjectRow> {
    Ok(ProjectRow { id: r.get(0)?, name: r.get(1)?, path: r.get(2)?, created_at: r.get(3)?, last_opened_at: r.get(4)? })
}

const THREAD_COLS: &str = "id, project_id, title, mode, isolation, worktree_path, worktree_branch, created_at, updated_at";

fn thread(r: &Row) -> rusqlite::Result<ThreadRow> {
    Ok(ThreadRow {
        id: r.get(0)?,
        project_id: r.get(1)?,
        title: r.get(2)?,
        mode: r.get(3)?,
        isolation: r.get(4)?,
        worktree_path: r.get(5)?,
        worktree_branch: r.get(6)?,
        created_at: r.get(7)?,
        updated_at: r.get(8)?,
    })
}

fn message(r: &Row) -> rusqlite::Result<MessageRow> {
    Ok(MessageRow {
        id: r.get(0)?,
        thread_id: r.get(1)?,
        role: r.get(2)?,
        content: r.get(3)?,
        agent: r.get(4)?,
        model: r.get(5)?,
        route_source: r.get(6)?,
        route_reason: r.get(7)?,
        status: r.get(8)?,
        error: r.get(9)?,
        created_at: r.get(10)?,
        finished_at: r.get(11)?,
    })
}

/// Acceso a SQLite. Todas las consultas son parametrizadas.
pub struct Store {
    conn: Mutex<Connection>,
}

type Res<T> = rusqlite::Result<T>;

impl Store {
    pub fn open(file: &Path) -> Result<Self, String> {
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        Self::init(Connection::open(file).map_err(|e| e.to_string())?)
    }

    pub fn memory() -> Result<Self, String> {
        Self::init(Connection::open_in_memory().map_err(|e| e.to_string())?)
    }

    fn init(mut conn: Connection) -> Result<Self, String> {
        conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")
            .map_err(|e| e.to_string())?;
        let current: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0)).map_err(|e| e.to_string())?;
        let latest = MIGRATIONS.last().map(|m| m.0).unwrap_or(0);
        if current > latest {
            return Err(format!(
                "La base de datos tiene el esquema v{current}, pero esta versión de PlvsVltra solo conoce hasta v{latest}."
            ));
        }
        for (version, sql) in MIGRATIONS.iter().filter(|m| m.0 > current) {
            let tx = conn.transaction().map_err(|e| e.to_string())?;
            tx.execute_batch(sql).map_err(|e| e.to_string())?;
            tx.execute_batch(&format!("PRAGMA user_version = {version}")).map_err(|e| e.to_string())?;
            tx.commit().map_err(|e| e.to_string())?;
        }
        Ok(Store { conn: Mutex::new(conn) })
    }

    fn c(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.conn.lock().unwrap_or_else(|e| e.into_inner())
    }

    // ---- ajustes ----
    pub fn get_settings(&self) -> Res<Map<String, Value>> {
        let c = self.c();
        let mut st = c.prepare("SELECT key, value FROM settings")?;
        let stored = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?.collect::<Res<Vec<_>>>()?;
        Ok(settings::resolve(&stored))
    }

    pub fn save_settings(&self, patch: &Map<String, Value>) -> Res<Map<String, Value>> {
        {
            let mut c = self.c();
            let tx = c.transaction()?;
            let now = now_ms();
            for (key, value) in patch {
                tx.execute(
                    "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                    params![key, value.to_string(), now],
                )?;
            }
            tx.commit()?;
        }
        self.get_settings()
    }

    // ---- proyectos ----
    pub fn list_projects(&self) -> Res<Vec<ProjectRow>> {
        let c = self.c();
        let mut st = c.prepare("SELECT id, name, path, created_at, last_opened_at FROM projects ORDER BY last_opened_at DESC")?;
        let rows = st.query_map([], project)?.collect();
        rows
    }

    pub fn get_project(&self, id: &str) -> Res<Option<ProjectRow>> {
        self.c().query_row("SELECT id, name, path, created_at, last_opened_at FROM projects WHERE id = ?", [id], project).optional()
    }

    pub fn get_project_by_path(&self, path: &str) -> Res<Option<ProjectRow>> {
        self.c().query_row("SELECT id, name, path, created_at, last_opened_at FROM projects WHERE path = ?", [path], project).optional()
    }

    pub fn add_project(&self, name: &str, path: &str) -> Res<ProjectRow> {
        let now = now_ms();
        let row = ProjectRow { id: new_id(), name: name.into(), path: path.into(), created_at: now, last_opened_at: now };
        self.c().execute(
            "INSERT INTO projects (id, name, path, created_at, last_opened_at) VALUES (?, ?, ?, ?, ?)",
            params![row.id, row.name, row.path, row.created_at, row.last_opened_at],
        )?;
        Ok(row)
    }

    pub fn touch_project(&self, id: &str) -> Res<()> {
        self.c().execute("UPDATE projects SET last_opened_at = ? WHERE id = ?", params![now_ms(), id])?;
        Ok(())
    }

    pub fn delete_project(&self, id: &str) -> Res<()> {
        self.c().execute("DELETE FROM projects WHERE id = ?", [id])?;
        Ok(())
    }

    // ---- hilos ----
    pub fn list_threads(&self, project_id: &str) -> Res<Vec<ThreadRow>> {
        let c = self.c();
        let mut st = c.prepare(&format!("SELECT {THREAD_COLS} FROM threads WHERE project_id = ? ORDER BY updated_at DESC"))?;
        let rows = st.query_map([project_id], thread)?.collect();
        rows
    }

    pub fn get_thread(&self, id: &str) -> Res<Option<ThreadRow>> {
        self.c().query_row(&format!("SELECT {THREAD_COLS} FROM threads WHERE id = ?"), [id], thread).optional()
    }

    pub fn create_thread(&self, t: NewThread) -> Res<ThreadRow> {
        let now = now_ms();
        let row = ThreadRow {
            id: t.id,
            project_id: t.project_id,
            title: t.title,
            mode: t.mode,
            isolation: t.isolation,
            worktree_path: t.worktree_path,
            worktree_branch: t.worktree_branch,
            created_at: now,
            updated_at: now,
        };
        self.c().execute(
            &format!("INSERT INTO threads ({THREAD_COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"),
            params![row.id, row.project_id, row.title, row.mode, row.isolation, row.worktree_path, row.worktree_branch, row.created_at, row.updated_at],
        )?;
        Ok(row)
    }

    pub fn update_thread(&self, id: &str, title: Option<&str>, mode: Option<&str>) -> Res<()> {
        let c = self.c();
        if let Some(t) = title {
            c.execute("UPDATE threads SET title = ? WHERE id = ?", params![t, id])?;
        }
        if let Some(m) = mode {
            c.execute("UPDATE threads SET mode = ? WHERE id = ?", params![m, id])?;
        }
        Ok(())
    }

    pub fn delete_thread(&self, id: &str) -> Res<()> {
        self.c().execute("DELETE FROM threads WHERE id = ?", [id])?;
        Ok(())
    }

    // ---- mensajes ----
    pub fn list_messages(&self, thread_id: &str) -> Res<Vec<MessageRow>> {
        let c = self.c();
        let mut st = c.prepare(
            "SELECT id, thread_id, role, content, agent, model, route_source, route_reason, status, error, created_at, finished_at FROM messages WHERE thread_id = ? ORDER BY created_at, rowid",
        )?;
        let rows = st.query_map([thread_id], message)?.collect();
        rows
    }

    /// Marca como error los mensajes que quedaron "running" por un cierre inesperado.
    pub fn recover_stale(&self) -> Res<usize> {
        self.c().execute(
            "UPDATE messages SET status = 'error', error = 'Interrumpido: el servidor se cerró durante la ejecución.', finished_at = ? WHERE status = 'running'",
            [now_ms()],
        )
    }

    pub fn touch_thread(&self, id: &str) -> Res<()> {
        self.c().execute("UPDATE threads SET updated_at = ? WHERE id = ?", params![now_ms(), id])?;
        Ok(())
    }

    pub fn insert_user_message(&self, thread_id: &str, content: &str) -> Res<MessageRow> {
        let now = now_ms();
        let row = MessageRow {
            id: new_id(), thread_id: thread_id.into(), role: "user".into(), content: content.into(), agent: None, model: None,
            route_source: None, route_reason: None, status: "done".into(), error: None, created_at: now, finished_at: Some(now),
        };
        self.insert_message(&row)?;
        Ok(row)
    }

    pub fn insert_assistant_placeholder(&self, thread_id: &str) -> Res<MessageRow> {
        let row = MessageRow {
            id: new_id(), thread_id: thread_id.into(), role: "assistant".into(), content: String::new(), agent: None, model: None,
            route_source: None, route_reason: None, status: "running".into(), error: None, created_at: now_ms(), finished_at: None,
        };
        self.insert_message(&row)?;
        Ok(row)
    }

    fn insert_message(&self, r: &MessageRow) -> Res<()> {
        self.c().execute(
            "INSERT INTO messages (id, thread_id, role, content, agent, model, route_source, route_reason, status, error, created_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![r.id, r.thread_id, r.role, r.content, r.agent, r.model, r.route_source, r.route_reason, r.status, r.error, r.created_at, r.finished_at],
        )?;
        Ok(())
    }

    pub fn set_message_route(&self, id: &str, agent: &str, model: Option<&str>, source: &str, reason: &str) -> Res<()> {
        self.c().execute("UPDATE messages SET agent = ?, model = ?, route_source = ?, route_reason = ? WHERE id = ?", params![agent, model, source, reason, id])?;
        Ok(())
    }

    pub fn finish_message(&self, id: &str, status: &str, content: &str, error: Option<&str>) -> Res<()> {
        self.c().execute("UPDATE messages SET status = ?, content = ?, error = ?, finished_at = ? WHERE id = ?", params![status, content, error, now_ms(), id])?;
        Ok(())
    }

    /// Últimos `limit` mensajes completados del hilo (sin los ids excluidos), en orden cronológico.
    pub fn recent_turns(&self, thread_id: &str, limit: usize, exclude: &[&str]) -> Res<Vec<crate::bridge::ChatTurn>> {
        let c = self.c();
        let mut st = c.prepare(
            "SELECT id, role, agent, content FROM messages WHERE thread_id = ? AND role IN ('user','assistant') AND status = 'done' AND content <> '' ORDER BY created_at DESC, rowid DESC LIMIT ?",
        )?;
        let rows = st
            .query_map(params![thread_id, (limit + exclude.len()) as i64], |r| Ok((r.get::<_, String>(0)?, crate::bridge::ChatTurn { role: r.get(1)?, agent: r.get(2)?, content: r.get(3)? })))?
            .collect::<Res<Vec<_>>>()?;
        let mut out: Vec<_> = rows.into_iter().filter(|(id, _)| !exclude.contains(&id.as_str())).map(|(_, t)| t).take(limit).collect();
        out.reverse();
        Ok(out)
    }

    pub fn insert_run(&self, message_id: &str, thread_id: &str, agent: &str, model: Option<&str>, router_ms: Option<i64>) -> Res<String> {
        let id = new_id();
        self.c().execute(
            "INSERT INTO runs (id, message_id, thread_id, agent, model, router_ms, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            params![id, message_id, thread_id, agent, model, router_ms, now_ms()],
        )?;
        Ok(id)
    }

    pub fn finish_run(&self, id: &str, r: &crate::runner::RunResult) -> Res<()> {
        self.c().execute(
            "UPDATE runs SET first_byte_ms = ?, total_ms = ?, exit_code = ?, signal = ?, stdout_bytes = ?, stderr_bytes = ?, input_tokens = ?, output_tokens = ?, total_tokens = ?, cost_usd = ?, finished_at = ? WHERE id = ?",
            params![r.first_byte_ms, r.total_ms, r.exit_code, r.signal, r.stdout_bytes, r.stderr_bytes, r.input_tokens, r.output_tokens, r.total_tokens, r.cost_usd, now_ms(), id],
        )?;
        Ok(())
    }

    /// Totales de ejecuciones y tokens por agente (siempre claude y agy).
    pub fn run_usage_totals(&self) -> Res<Value> {
        let mut out = json!({"claude": {}, "agy": {}});
        for a in ["claude", "agy"] {
            out[a] = json!({"runs": 0, "inputTokens": 0, "outputTokens": 0, "totalTokens": 0, "costUsd": 0});
        }
        let c = self.c();
        let mut st = c.prepare(
            "SELECT agent, COUNT(*), COALESCE(SUM(input_tokens), 0), COALESCE(SUM(output_tokens), 0), COALESCE(SUM(total_tokens), 0), COALESCE(SUM(cost_usd), 0) FROM runs GROUP BY agent",
        )?;
        let rows = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?, r.get::<_, i64>(4)?, r.get::<_, f64>(5)?)))?;
        for row in rows {
            let (agent, runs, i, o, t, cost) = row?;
            if agent == "claude" || agent == "agy" {
                out[agent.as_str()] = json!({"runs": runs, "inputTokens": i, "outputTokens": o, "totalTokens": t, "costUsd": cost});
            }
        }
        Ok(out)
    }

    pub fn get_usage_cache(&self) -> Option<Value> {
        let raw: String = self.c().query_row("SELECT value FROM settings WHERE key = '__usage_cache__'", [], |r| r.get(0)).ok()?;
        serde_json::from_str(&raw).ok()
    }

    pub fn save_usage_cache(&self, payload: &Value) -> Res<()> {
        self.c().execute(
            "INSERT INTO settings (key, value, updated_at) VALUES ('__usage_cache__', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
            params![payload.to_string(), now_ms()],
        )?;
        Ok(())
    }

    // ---- métricas ----
    pub fn metrics(&self) -> Res<Vec<MetricsRow>> {
        let c = self.c();
        let mut st = c.prepare(
            "SELECT r.agent, COUNT(*), AVG(r.total_ms), AVG(r.first_byte_ms), AVG(r.router_ms),
                    SUM(CASE WHEN m.status IN ('error','timeout') THEN 1 ELSE 0 END)
               FROM runs r JOIN messages m ON m.id = r.message_id GROUP BY r.agent",
        )?;
        let rows = st
            .query_map([], |r| {
                Ok(MetricsRow {
                    agent: r.get(0)?,
                    runs: r.get(1)?,
                    avg_total_ms: r.get(2)?,
                    avg_first_byte_ms: r.get(3)?,
                    avg_router_ms: r.get(4)?,
                    errors: r.get(5)?,
                })
            })?
            .collect();
        rows
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrates_and_roundtrips() {
        let s = Store::memory().unwrap();
        let p = s.add_project("demo", "C:\\x").unwrap();
        let t = s
            .create_thread(NewThread {
                id: new_id(),
                project_id: p.id.clone(),
                title: "t".into(),
                mode: "auto".into(),
                isolation: "project".into(),
                worktree_path: None,
                worktree_branch: None,
            })
            .unwrap();
        assert_eq!(s.list_threads(&p.id).unwrap().len(), 1);
        s.delete_project(&p.id).unwrap();
        assert!(s.get_thread(&t.id).unwrap().is_none(), "ON DELETE CASCADE");
        assert_eq!(s.get_settings().unwrap()["uiLanguage"], "en");
    }
}
