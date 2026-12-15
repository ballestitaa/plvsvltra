import {
  STREAM_EVENT_TYPES,
  type AgentId,
  type DoneEvent,
  type RouteEvent,
  type StreamEvent,
} from "../types";

export interface PermissionItem {
  id: string;
  tool: string;
  summary: string;
  kind: string | null;
  state: "pending" | "allow" | "deny" | "timeout" | "cancelled";
}

export interface ToolItem {
  id: string;
  name: string;
  summary: string;
  status: "running" | "ok" | "error";
  result: string;
}

/** Estado en vivo de un turno, reconstruido solo a partir de los eventos SSE. */
export interface LiveTurn {
  turnId: string;
  threadId: string;
  messageId: string;
  phase: "connecting" | "routing" | "running" | "finished";
  route: RouteEvent | null;
  agent: AgentId | null;
  model: string | null;
  text: string;
  tools: ToolItem[];
  permissions: PermissionItem[];
  stderr: string;
  costUsd: number | null;
  done: DoneEvent | null;
  /** La conexión SSE se perdió sin recibir `done`. */
  lost: boolean;
}

const STDERR_MAX = 4000;

export function newLiveTurn(turnId: string, threadId: string, messageId: string): LiveTurn {
  return {
    turnId,
    threadId,
    messageId,
    phase: "connecting",
    route: null,
    agent: null,
    model: null,
    text: "",
    tools: [],
    permissions: [],
    stderr: "",
    costUsd: null,
    done: null,
    lost: false,
  };
}

export function applyEvent(s: LiveTurn, e: StreamEvent): LiveTurn {
  switch (e.type) {
    case "routing":
      return { ...s, phase: "routing" };
    case "route":
      return { ...s, phase: "running", route: e, agent: e.agent, model: e.model ?? s.model };
    case "start":
      return { ...s, phase: "running", agent: e.agent, model: e.model ?? s.model };
    case "meta":
      return { ...s, model: e.model };
    case "text":
      return { ...s, text: s.text + e.text };
    case "tool":
      return { ...s, tools: [...s.tools, { id: e.id, name: e.name, summary: e.summary, status: "running", result: "" }] };
    case "tool_result":
      return {
        ...s,
        tools: s.tools.map((t) =>
          t.id === e.id ? { ...t, status: e.ok ? "ok" : "error", result: e.summary } : t,
        ),
      };
    case "permission":
      return {
        ...s,
        permissions: [...s.permissions, { id: e.id, tool: e.tool, summary: e.summary, kind: e.kind, state: "pending" }],
      };
    case "permission_resolved":
      return {
        ...s,
        permissions: s.permissions.map((p) => (p.id === e.id ? { ...p, state: e.decision } : p)),
      };
    case "stderr":
      return { ...s, stderr: (s.stderr + e.text).slice(-STDERR_MAX) };
    case "usage":
      return { ...s, costUsd: e.costUsd ?? s.costUsd };
    case "done":
      return { ...s, phase: "finished", done: e, text: e.content || s.text };
  }
}

/**
 * Abre el SSE de un turno. Reproduce todos los eventos desde el principio, así que sirve igual
 * para un turno nuevo que para reengancharse a uno en curso tras recargar la página.
 * Devuelve la función para cerrarlo.
 */
export function openTurnStream(
  turnId: string,
  handlers: { onEvent: (event: StreamEvent) => void; onLost: () => void },
): () => void {
  const source = new EventSource(`/api/turns/${turnId}/events`);
  let ended = false;

  for (const type of STREAM_EVENT_TYPES) {
    source.addEventListener(type, (message) => {
      if (ended) return;
      let event: StreamEvent;
      try {
        event = JSON.parse((message as MessageEvent<string>).data) as StreamEvent;
      } catch {
        return;
      }
      handlers.onEvent(event);
      if (event.type === "done") {
        ended = true;
        source.close(); // evita que EventSource reconecte tras el cierre normal del servidor
      }
    });
  }

  source.onerror = () => {
    if (ended) return;
    // CONNECTING: el navegador reintenta solo con Last-Event-ID. CLOSED: el servidor lo rechazó (404).
    if (source.readyState === EventSource.CLOSED) {
      ended = true;
      handlers.onLost();
    }
  };

  return () => {
    ended = true;
    source.close();
  };
}
