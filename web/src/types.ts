/** Tipos del contrato HTTP/SSE del backend (reflejan server/src y db/src/types.ts). */

export type AgentId = "claude" | "agy";
/** Clave del escalón que eligió el router; depende del catálogo de cada CLI. */
export type ModelHint = string;
export type ThreadMode = "auto" | "claude" | "agy";
export type Isolation = "project" | "worktree";
export type MessageStatus = "running" | "done" | "error" | "cancelled" | "timeout";
export type RouteSource = "router" | "forced" | "manual" | "fallback";

export interface Project {
  id: string;
  name: string;
  path: string;
  created_at: number;
  last_opened_at: number;
}

export interface Thread {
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

export interface Message {
  id: string;
  thread_id: string;
  role: "user" | "assistant" | "system";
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

export interface BinaryStatus {
  name: "claude" | "agy";
  found: boolean;
  path: string | null;
  version: string | null;
  error: string | null;
}

export interface OllamaStatus {
  name: "ollama";
  installed: boolean;
  running: boolean;
  url: string;
  model: string;
  modelAvailable: boolean | null;
  models: string[];
  error: string | null;
}

export interface Health {
  claude: BinaryStatus;
  agy: BinaryStatus;
  ollama: OllamaStatus;
  checkedAt: number;
}

export type UserProfile = "fullstack" | "frontend" | "scripting" | "custom";
export type UserPriority = "quality" | "speed";

export interface Settings {
  ollamaUrl: string;
  ollamaModel: string;
  ollamaTimeoutMs: number;
  fallbackAgent: AgentId;
  runTimeoutSec: number;
  claudePermissionMode: "acceptEdits" | "plan" | "default" | "auto" | "dontAsk";
  claudeDefaultModel: string;
  claudeIncludePartialMessages: boolean;
  agyMode: "accept-edits" | "plan" | "auto";
  agyDefaultModel: string;
  showTurnCost: boolean;
  uiLanguage: "en" | "es";
  permissionPolicy: "ask" | "auto";
  routerTiersClaude: string;
  routerTiersAgy: string;
  routerEffort: "low" | "medium" | "high" | "xhigh";
  routerBackend: "haiku" | "ollama";
  routerNotesClaude: string;
  routerNotesAgy: string;
  forceAnimations: boolean;
  onboardingCompleted: boolean;
  userProfile: UserProfile;
  userPriority: UserPriority;
  userMemory: string;
}

export type OllamaSetupEvent =
  | { type: "step"; step: "check" | "install" | "serve" | "pull" | "configure"; message: string }
  | { type: "log"; text: string }
  | { type: "progress"; percent: number | null; status: string }
  | { type: "done"; ok: boolean; error: string | null; settings?: Settings };

export interface AgyModel {
  id: string;
  name: string;
}

export interface ModelVariant {
  id: string;
  name: string;
  /** low, medium, high, xhigh... o null si el modelo no tiene variantes. */
  effort: string | null;
}

/** Un modelo con todas sus variantes de esfuerzo agrupadas. */
export interface ModelFamily {
  key: string;
  name: string;
  variants: ModelVariant[];
}

export interface ModelCatalog {
  families: ModelFamily[];
  /** Lista plana de variantes. */
  models: AgyModel[];
}

export interface UsageBucket {
  id: string;
  label: string;
  window: "session" | "weekly" | "other";
  usedPercent: number;
  remainingPercent: number;
  resetText: string | null;
}

export interface UsageModelGroup {
  name: string;
  modelsLabel: string | null;
  remainingPercent: number | null;
  buckets: UsageBucket[];
}

export interface ProviderQuota {
  agent: AgentId;
  available: boolean;
  ok: boolean;
  stale: boolean;
  planOrModel: string | null;
  remainingPercent: number | null;
  sessionUsedPercent: number | null;
  sessionRemainingPercent: number | null;
  sessionResetText: string | null;
  weeklyUsedPercent: number | null;
  weeklyRemainingPercent: number | null;
  weeklyResetText: string | null;
  resetText: string | null;
  buckets: UsageBucket[];
  groups: UsageModelGroup[];
  rawOutput: string;
  error: string | null;
  checkedAt: number | null;
}

export interface AgentRunTotals {
  runs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
}

export interface UsageResponse {
  claude: ProviderQuota;
  agy: ProviderQuota;
  runs: Record<AgentId, AgentRunTotals>;
  checkedAt: number | null;
}

export interface ChangedFile {
  status: string;
  path: string;
}

export interface GitSnapshot {
  isRepo: boolean;
  branch: string | null;
  files: ChangedFile[];
  diffStat: string;
}

export interface BridgeState {
  version: 1;
  goal: string;
  goalPinned: boolean;
  lastRun: {
    agent: AgentId;
    model: string | null;
    status: Exclude<MessageStatus, "running">;
    threadId: string;
    durationMs: number;
    at: number;
  } | null;
  modifiedFiles: string[];
  diffStat: string;
  decisions: string[];
  updatedAt: number;
}

export interface ContextResponse {
  summary: string;
  state: BridgeState;
}

export interface StartedTurn {
  turnId: string;
  threadId: string;
  userMessage: Message;
  assistantMessage: Message;
}

export type RouteEvent = {
  type: "route";
  agent: AgentId;
  modelHint: ModelHint;
  model: string | null;
  source: RouteSource;
  reason: string;
  routerMs: number | null;
  /** Esfuerzo que eligió el router (low, medium...), o null si no se fija. */
  effort: string | null;
};

export type DoneEvent = {
  type: "done";
  status: Exclude<MessageStatus, "running">;
  content: string;
  error: string | null;
  exitCode: number | null;
  signal: string | null;
  totalMs: number;
};

export type StreamEvent =
  | { type: "routing" }
  | RouteEvent
  | { type: "start"; agent: AgentId; model: string | null; pid: number | null }
  | { type: "meta"; model: string }
  | { type: "text"; text: string }
  | { type: "tool"; id: string; name: string; summary: string }
  | { type: "tool_result"; id: string; ok: boolean; summary: string }
  | { type: "stderr"; text: string }
  | { type: "usage"; durationMs: number | null; costUsd: number | null }
  | { type: "permission"; id: string; tool: string; summary: string; kind: string | null }
  | { type: "permission_resolved"; id: string; decision: "allow" | "deny" | "timeout" | "cancelled" }
  | DoneEvent;

export const STREAM_EVENT_TYPES: StreamEvent["type"][] = [
  "routing",
  "route",
  "start",
  "meta",
  "text",
  "tool",
  "tool_result",
  "stderr",
  "usage",
  "permission",
  "permission_resolved",
  "done",
];
