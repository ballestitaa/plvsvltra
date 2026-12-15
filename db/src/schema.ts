/**
 * Esquema SQLite de PlvsVltra.
 *
 * Reglas:
 *  - Solo se guardan proyectos, hilos, mensajes, métricas y ajustes de la app.
 *  - Nunca se guardan credenciales, tokens ni rutas a archivos de sesión de los CLI.
 *  - Los timestamps son milisegundos Unix (INTEGER).
 *  - Los ids son TEXT (UUID generado por el backend).
 *
 * Las migraciones son aditivas y se aplican en orden usando PRAGMA user_version.
 * Para cambiar el esquema, añade una nueva entrada al final. Nunca edites una existente.
 */

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "initial",
    sql: /* sql */ `
      -- Ajustes clave/valor de la app (modelo de Ollama, timeouts, URL de Ollama...).
      CREATE TABLE settings (
        key         TEXT PRIMARY KEY,
        value       TEXT NOT NULL,
        updated_at  INTEGER NOT NULL
      ) STRICT;

      -- Carpeta local gestionada por PlvsVltra.
      CREATE TABLE projects (
        id              TEXT PRIMARY KEY,
        name            TEXT NOT NULL,
        path            TEXT NOT NULL UNIQUE,
        created_at      INTEGER NOT NULL,
        last_opened_at  INTEGER NOT NULL
      ) STRICT;

      -- Hilo de chat dentro de un proyecto.
      -- isolation = 'project'  -> los agentes trabajan en la carpeta del proyecto.
      -- isolation = 'worktree' -> los agentes trabajan en un git worktree propio del hilo.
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

      -- Mensaje del usuario o respuesta de un agente.
      -- Para role = 'assistant', agent y model indican quién respondió ese turno.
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

      -- Métricas de cada ejecución de un agente (una fila por turno del assistant).
      CREATE TABLE runs (
        id               TEXT PRIMARY KEY,
        message_id       TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
        thread_id        TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        agent            TEXT NOT NULL CHECK (agent IN ('claude', 'agy')),
        model            TEXT,
        router_ms        INTEGER,            -- latencia de la clasificación (NULL si se forzó el agente)
        first_byte_ms    INTEGER,            -- desde el spawn hasta el primer byte de stdout
        total_ms         INTEGER,            -- duración total del subproceso
        exit_code        INTEGER,
        signal           TEXT,
        stdout_bytes     INTEGER NOT NULL DEFAULT 0,
        stderr_bytes     INTEGER NOT NULL DEFAULT 0,
        started_at       INTEGER NOT NULL,
        finished_at      INTEGER
      ) STRICT;

      CREATE INDEX idx_runs_agent ON runs(agent, started_at DESC);
      CREATE INDEX idx_runs_thread ON runs(thread_id, started_at DESC);
    `,
  },
  {
    version: 2,
    name: "run_tokens",
    sql: /* sql */ `
      ALTER TABLE runs ADD COLUMN input_tokens INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE runs ADD COLUMN output_tokens INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE runs ADD COLUMN total_tokens INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE runs ADD COLUMN cost_usd REAL;
    `,
  },
];

export const LATEST_SCHEMA_VERSION: number = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;
