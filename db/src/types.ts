/** Tipos de fila compartidos entre backend y frontend. Reflejan db/src/schema.ts. */

export type AgentId = "claude" | "agy";
/** Clave del escalón que eligió el router (depende del catálogo de cada CLI, ya no es una lista cerrada). */
export type ModelHint = string;
export type ThreadMode = "auto" | "claude" | "agy";
export type Isolation = "project" | "worktree";
export type MessageRole = "user" | "assistant" | "system";
export type MessageStatus = "running" | "done" | "error" | "cancelled" | "timeout";
export type RouteSource = "router" | "forced" | "manual" | "fallback";

export interface ProjectRow {
  id: string;
  name: string;
  path: string;
  created_at: number;
  last_opened_at: number;
}

export interface ThreadRow {
  id: string;
  project_id: string;
  title: string;
  mode: ThreadMode;
  isolation: Isolation;
  worktree_path: string | null;
  worktree_branch: string | null;
  created_at: number;
  updated_at: number;
}

export interface MessageRow {
  id: string;
  thread_id: string;
  role: MessageRole;
  content: string;
  agent: AgentId | null;
  model: string | null;
  route_source: RouteSource | null;
  route_reason: string | null;
  status: MessageStatus;
  error: string | null;
  created_at: number;
  finished_at: number | null;
}

export interface RunRow {
  id: string;
  message_id: string;
  thread_id: string;
  agent: AgentId;
  model: string | null;
  router_ms: number | null;
  first_byte_ms: number | null;
  total_ms: number | null;
  exit_code: number | null;
  signal: string | null;
  stdout_bytes: number;
  stderr_bytes: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cost_usd: number | null;
  started_at: number;
  finished_at: number | null;
}

export interface SettingRow {
  key: string;
  value: string;
  updated_at: number;
}
