import { t } from "./lib/i18n";

/** Mensaje del servidor con huecos: se traduce la clave y se rellenan los parámetros (también los anidados). */
interface Msg {
  key: string;
  params?: Record<string, string | number | Msg>;
}
const tMsg = (m: Msg): string =>
  t(
    m.key,
    Object.fromEntries(Object.entries(m.params ?? {}).map(([k, v]) => [k, typeof v === "object" ? tMsg(v) : v])),
  );
import type {
  ContextResponse,
  GitSnapshot,
  Health,
  Isolation,
  Message,
  ModelCatalog,
  OllamaSetupEvent,
  Project,
  Settings,
  StartedTurn,
  Thread,
  ThreadMode,
  UsageResponse,
} from "./types";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, t("No se puede conectar con el servidor de PlvsVltra (¿está arrancado?)."));
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const body = data as { error?: string; msg?: Msg } | null;
    throw new ApiError(res.status, body?.msg ? tMsg(body.msg) : t(body?.error ?? `Error ${res.status}`));
  }
  return data as T;
}

export const api = {
  health: (refresh = false) => request<Health>("GET", `/health${refresh ? "?refresh=1" : ""}`),
  usage: () => request<UsageResponse>("GET", "/usage"),
  refreshUsage: () => request<UsageResponse>("POST", "/usage/refresh"),
  settings: () => request<Settings>("GET", "/settings"),
  saveSettings: (patch: Partial<Settings>) => request<Settings>("PUT", "/settings", patch),
  agyModels: (refresh = false) =>
    request<ModelCatalog>("GET", `/agy/models${refresh ? "?refresh=1" : ""}`),
  claudeModels: () => request<ModelCatalog>("GET", "/claude/models"),

  projects: () => request<Project[]>("GET", "/projects"),
  addProject: (path: string) => request<Project>("POST", "/projects", { path }),
  deleteProject: (id: string) => request<null>("DELETE", `/projects/${id}`),

  threads: (projectId: string) => request<Thread[]>("GET", `/projects/${projectId}/threads`),
  createThread: (projectId: string, input: { mode: ThreadMode; isolation: Isolation; title?: string }) =>
    request<Thread>("POST", `/projects/${projectId}/threads`, input),
  deleteThread: (id: string, opts: { removeWorktree?: boolean; force?: boolean } = {}) => {
    const q = new URLSearchParams();
    if (opts.removeWorktree) q.set("removeWorktree", "1");
    if (opts.force) q.set("force", "1");
    const qs = q.toString();
    return request<{ deleted: boolean; keptWorktree: string | null }>("DELETE", `/threads/${id}${qs ? `?${qs}` : ""}`);
  },
  messages: (threadId: string) => request<Message[]>("GET", `/threads/${threadId}/messages`),
  openThreadFile: (threadId: string, path: string) =>
    request<{ opened: string; revealed: boolean }>("POST", `/threads/${threadId}/open-file`, { path }),

  startTurn: (threadId: string, prompt: string, mode: ThreadMode, model: string | null) =>
    request<StartedTurn>("POST", `/threads/${threadId}/turns`, { prompt, mode, model }),
  cancelTurn: (turnId: string) => request<{ cancelled: boolean }>("POST", `/turns/${turnId}/cancel`),
  respondPermission: (turnId: string, permissionId: string, decision: "allow" | "deny") =>
    request<{ decision: string }>("POST", `/turns/${turnId}/permissions/${encodeURIComponent(permissionId)}`, { decision }),
  activeTurn: () => request<{ turnId: string; threadId: string } | null>("GET", "/turns/active"),

  context: (projectId: string) => request<ContextResponse>("GET", `/projects/${projectId}/context`),
  saveSummary: (projectId: string, content: string) =>
    request<{ ok: boolean }>("PUT", `/projects/${projectId}/summary`, { content }),
  threadGit: (threadId: string) => request<GitSnapshot>("GET", `/threads/${threadId}/git`),
  projectGit: (projectId: string) => request<GitSnapshot>("GET", `/projects/${projectId}/git`),

  /** Ejecuta POST /api/system/install-ollama y consume su stream SSE en vivo. */
  async installOllama(
    model: string,
    opts: { onEvent: (ev: OllamaSetupEvent) => void; signal?: AbortSignal },
  ): Promise<void> {
    let res: Response;
    try {
      res = await fetch("/api/system/install-ollama", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model }),
        signal: opts.signal,
      });
    } catch (err) {
      if (opts.signal?.aborted) return;
      throw new ApiError(0, err instanceof Error ? err.message : t("No se pudo conectar con el servidor."));
    }
    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      let msg = `Error ${res.status}`;
      try {
        msg = (JSON.parse(text) as { error?: string }).error ?? msg;
      } catch {
        // ignore
      }
      throw new ApiError(res.status, msg);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep = buffer.indexOf("\n\n");
      while (sep !== -1) {
        const frame = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const dataLines = frame
          .split(/\r?\n/)
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trim());
        if (dataLines.length > 0) {
          try {
            opts.onEvent(JSON.parse(dataLines.join("\n")) as OllamaSetupEvent);
          } catch {
            // ignore malformed frame
          }
        }
        sep = buffer.indexOf("\n\n");
      }
    }
  },
};
