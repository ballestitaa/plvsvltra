import type { AgentId, MessageStatus, ModelHint, RouteSource } from "@plvsvltra/db";

/**
 * Eventos que recibe el frontend por SSE. El formato es idéntico para `claude` y `agy`:
 * el CliRunner normaliza el stream-json de cada CLI a esta única unión.
 */
export type StreamEvent =
  /** El router está clasificando el prompt. */
  | { type: "routing" }
  /** Decisión del router (o selector manual / fallback). */
  | {
      type: "route";
      agent: AgentId;
      modelHint: ModelHint;
      model: string | null;
      source: RouteSource;
      reason: string;
      routerMs: number | null;
      /** Esfuerzo elegido por el router (low, medium...), o null si no se fija. */
      effort: string | null;
    }
  /** El agente pide permiso para una acción: la UI muestra una tarjeta y el usuario responde. */
  | { type: "permission"; id: string; tool: string; summary: string; kind: string | null }
  /** La petición de permiso se resolvió (por el usuario, por timeout o al terminar el turno). */
  | { type: "permission_resolved"; id: string; decision: "allow" | "deny" | "timeout" | "cancelled" }
  /** El subproceso arrancó. */
  | { type: "start"; agent: AgentId; model: string | null; pid: number | null }
  /** Modelo real que reporta el CLI, si lo informa. */
  | { type: "meta"; model: string }
  /** Fragmento de texto de la respuesta (delta). */
  | { type: "text"; text: string }
  /** El agente invoca una herramienta. */
  | { type: "tool"; id: string; name: string; summary: string }
  /** Resultado de una herramienta. */
  | { type: "tool_result"; id: string; ok: boolean; summary: string }
  /** Línea de stderr del subproceso. */
  | { type: "stderr"; text: string }
  /** Métricas finales que reporta el CLI. */
  | { type: "usage"; durationMs: number | null; costUsd: number | null }
  /** Fin del turno. Siempre es el último evento. */
  | {
      type: "done";
      status: Exclude<MessageStatus, "running">;
      content: string;
      error: string | null;
      exitCode: number | null;
      signal: string | null;
      totalMs: number;
    };

export type StreamEventType = StreamEvent["type"];

export interface SequencedEvent {
  /** Id incremental dentro del turno. Se usa como `id:` de SSE para reanudar con Last-Event-ID. */
  id: number;
  event: StreamEvent;
}
