import { randomUUID } from "node:crypto";
import type {
  AgentId,
  Db,
  Isolation,
  MessageRow,
  MessageStatus,
  ProjectRow,
  RouteSource,
  RunRow,
  ThreadMode,
  ThreadRow,
} from "@plvsvltra/db";
import { resolveSettings, type AppSettings } from "./settings.js";
import type { ChatTurn } from "./contextBridge.js";

export interface MetricsRow {
  agent: AgentId;
  runs: number;
  avg_total_ms: number | null;
  avg_first_byte_ms: number | null;
  avg_router_ms: number | null;
  errors: number;
}

export interface AgentRunTotals {
  runs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
}

const USAGE_CACHE_KEY = "__usage_cache__";

/** Acceso a SQLite. Todas las consultas son parametrizadas. */
export class Store {
  constructor(private readonly db: Db) {}

  // ---- ajustes ----
  getSettings(): AppSettings {
    const rows = this.db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
    return resolveSettings(Object.fromEntries(rows.map((r) => [r.key, r.value])));
  }

  saveSettings(patch: Partial<AppSettings>): AppSettings {
    const upsert = this.db.prepare(
      "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    );
    const now = Date.now();
    this.db.transaction(() => {
      for (const [key, value] of Object.entries(patch)) upsert.run(key, JSON.stringify(value), now);
    })();
    return this.getSettings();
  }

  // ---- proyectos ----
  listProjects(): ProjectRow[] {
    return this.db.prepare("SELECT * FROM projects ORDER BY last_opened_at DESC").all() as ProjectRow[];
  }

  getProject(id: string): ProjectRow | undefined {
    return this.db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as ProjectRow | undefined;
  }

  getProjectByPath(path: string): ProjectRow | undefined {
    return this.db.prepare("SELECT * FROM projects WHERE path = ?").get(path) as ProjectRow | undefined;
  }

  addProject(name: string, path: string): ProjectRow {
    const now = Date.now();
    const row: ProjectRow = { id: randomUUID(), name, path, created_at: now, last_opened_at: now };
    this.db
      .prepare("INSERT INTO projects (id, name, path, created_at, last_opened_at) VALUES (@id, @name, @path, @created_at, @last_opened_at)")
      .run(row);
    return row;
  }

  touchProject(id: string): void {
    this.db.prepare("UPDATE projects SET last_opened_at = ? WHERE id = ?").run(Date.now(), id);
  }

  deleteProject(id: string): void {
    this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
  }

  // ---- hilos ----
  listThreads(projectId: string): ThreadRow[] {
    return this.db
      .prepare("SELECT * FROM threads WHERE project_id = ? ORDER BY updated_at DESC")
      .all(projectId) as ThreadRow[];
  }

  getThread(id: string): ThreadRow | undefined {
    return this.db.prepare("SELECT * FROM threads WHERE id = ?").get(id) as ThreadRow | undefined;
  }

  createThread(input: {
    id?: string;
    projectId: string;
    title: string;
    mode: ThreadMode;
    isolation: Isolation;
    worktreePath: string | null;
    worktreeBranch: string | null;
  }): ThreadRow {
    const now = Date.now();
    const row: ThreadRow = {
      id: input.id ?? randomUUID(),
      project_id: input.projectId,
      title: input.title,
      mode: input.mode,
      isolation: input.isolation,
      worktree_path: input.worktreePath,
      worktree_branch: input.worktreeBranch,
      created_at: now,
      updated_at: now,
    };
    this.db
      .prepare(
        `INSERT INTO threads (id, project_id, title, mode, isolation, worktree_path, worktree_branch, created_at, updated_at)
         VALUES (@id, @project_id, @title, @mode, @isolation, @worktree_path, @worktree_branch, @created_at, @updated_at)`,
      )
      .run(row);
    return row;
  }

  updateThread(id: string, patch: { title?: string; mode?: ThreadMode }): void {
    if (patch.title !== undefined) this.db.prepare("UPDATE threads SET title = ? WHERE id = ?").run(patch.title, id);
    if (patch.mode !== undefined) this.db.prepare("UPDATE threads SET mode = ? WHERE id = ?").run(patch.mode, id);
  }

  touchThread(id: string): void {
    this.db.prepare("UPDATE threads SET updated_at = ? WHERE id = ?").run(Date.now(), id);
  }

  deleteThread(id: string): void {
    this.db.prepare("DELETE FROM threads WHERE id = ?").run(id);
  }

  // ---- mensajes ----
  listMessages(threadId: string): MessageRow[] {
    return this.db
      .prepare("SELECT * FROM messages WHERE thread_id = ? ORDER BY created_at, rowid")
      .all(threadId) as MessageRow[];
  }

  insertUserMessage(threadId: string, content: string): MessageRow {
    const now = Date.now();
    const row: MessageRow = {
      id: randomUUID(),
      thread_id: threadId,
      role: "user",
      content,
      agent: null,
      model: null,
      route_source: null,
      route_reason: null,
      status: "done",
      error: null,
      created_at: now,
      finished_at: now,
    };
    this.insertMessage(row);
    return row;
  }

  insertAssistantPlaceholder(threadId: string): MessageRow {
    const row: MessageRow = {
      id: randomUUID(),
      thread_id: threadId,
      role: "assistant",
      content: "",
      agent: null,
      model: null,
      route_source: null,
      route_reason: null,
      status: "running",
      error: null,
      created_at: Date.now(),
      finished_at: null,
    };
    this.insertMessage(row);
    return row;
  }

  private insertMessage(row: MessageRow): void {
    this.db
      .prepare(
        `INSERT INTO messages (id, thread_id, role, content, agent, model, route_source, route_reason, status, error, created_at, finished_at)
         VALUES (@id, @thread_id, @role, @content, @agent, @model, @route_source, @route_reason, @status, @error, @created_at, @finished_at)`,
      )
      .run(row);
  }

  setMessageRoute(id: string, agent: AgentId, model: string | null, source: RouteSource, reason: string): void {
    this.db
      .prepare("UPDATE messages SET agent = ?, model = ?, route_source = ?, route_reason = ? WHERE id = ?")
      .run(agent, model, source, reason, id);
  }

  finishMessage(id: string, status: Exclude<MessageStatus, "running">, content: string, error: string | null): void {
    this.db
      .prepare("UPDATE messages SET status = ?, content = ?, error = ?, finished_at = ? WHERE id = ?")
      .run(status, content, error, Date.now(), id);
  }

  /** Últimos `limit` mensajes completados del hilo (sin los ids excluidos), en orden cronológico. */
  recentTurns(threadId: string, limit: number, excludeIds: readonly string[]): ChatTurn[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM messages WHERE thread_id = ? AND role IN ('user','assistant') AND status = 'done' AND content <> '' ORDER BY created_at DESC, rowid DESC LIMIT ?",
      )
      .all(threadId, limit + excludeIds.length) as MessageRow[];
    return rows
      .filter((r) => !excludeIds.includes(r.id))
      .slice(0, limit)
      .reverse()
      .map((r) => ({ role: r.role as "user" | "assistant", agent: r.agent, content: r.content }));
  }

  /** Marca como error los mensajes que quedaron "running" por un cierre inesperado del servidor. */
  recoverStale(): number {
    const r = this.db
      .prepare(
        "UPDATE messages SET status = 'error', error = 'Interrumpido: el servidor se cerró durante la ejecución.', finished_at = ? WHERE status = 'running'",
      )
      .run(Date.now());
    return r.changes;
  }

  // ---- métricas ----
  insertRun(row: { messageId: string; threadId: string; agent: AgentId; model: string | null; routerMs: number | null }): string {
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO runs (id, message_id, thread_id, agent, model, router_ms, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(id, row.messageId, row.threadId, row.agent, row.model, row.routerMs, Date.now());
    return id;
  }

  finishRun(
    id: string,
    r: Pick<
      RunRow,
      | "first_byte_ms"
      | "total_ms"
      | "exit_code"
      | "signal"
      | "stdout_bytes"
      | "stderr_bytes"
      | "input_tokens"
      | "output_tokens"
      | "total_tokens"
      | "cost_usd"
    >,
  ): void {
    this.db
      .prepare(
        `UPDATE runs
            SET first_byte_ms = ?, total_ms = ?, exit_code = ?, signal = ?, stdout_bytes = ?, stderr_bytes = ?,
                input_tokens = ?, output_tokens = ?, total_tokens = ?, cost_usd = ?, finished_at = ?
          WHERE id = ?`,
      )
      .run(
        r.first_byte_ms,
        r.total_ms,
        r.exit_code,
        r.signal,
        r.stdout_bytes,
        r.stderr_bytes,
        r.input_tokens,
        r.output_tokens,
        r.total_tokens,
        r.cost_usd,
        Date.now(),
        id,
      );
  }

  runUsageTotals(): Record<AgentId, AgentRunTotals> {
    const empty = (): AgentRunTotals => ({ runs: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0, costUsd: 0 });
    const out: Record<AgentId, AgentRunTotals> = { claude: empty(), agy: empty() };
    const rows = this.db
      .prepare(
        `SELECT agent,
                COUNT(*) AS runs,
                COALESCE(SUM(input_tokens), 0) AS input_tokens,
                COALESCE(SUM(output_tokens), 0) AS output_tokens,
                COALESCE(SUM(total_tokens), 0) AS total_tokens,
                COALESCE(SUM(cost_usd), 0) AS cost_usd
           FROM runs
          GROUP BY agent`,
      )
      .all() as {
      agent: AgentId;
      runs: number;
      input_tokens: number;
      output_tokens: number;
      total_tokens: number;
      cost_usd: number;
    }[];
    for (const r of rows) {
      if (r.agent === "claude" || r.agent === "agy") {
        out[r.agent] = {
          runs: r.runs,
          inputTokens: r.input_tokens,
          outputTokens: r.output_tokens,
          totalTokens: r.total_tokens,
          costUsd: r.cost_usd,
        };
      }
    }
    return out;
  }

  getUsageCache<T>(): T | null {
    const row = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(USAGE_CACHE_KEY) as
      | { value: string }
      | undefined;
    if (!row) return null;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return null;
    }
  }

  saveUsageCache<T>(payload: T): void {
    this.db
      .prepare(
        "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      )
      .run(USAGE_CACHE_KEY, JSON.stringify(payload), Date.now());
  }

  metrics(): MetricsRow[] {
    return this.db
      .prepare(
        `SELECT r.agent AS agent,
                COUNT(*) AS runs,
                AVG(r.total_ms) AS avg_total_ms,
                AVG(r.first_byte_ms) AS avg_first_byte_ms,
                AVG(r.router_ms) AS avg_router_ms,
                SUM(CASE WHEN m.status IN ('error','timeout') THEN 1 ELSE 0 END) AS errors
           FROM runs r JOIN messages m ON m.id = r.message_id
          GROUP BY r.agent`,
      )
      .all() as MetricsRow[];
  }
}
