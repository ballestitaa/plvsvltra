import type { StreamEvent } from "./events.js";

export type PermissionDecision = "allow" | "deny";

/** Tiempo que se espera la respuesta del usuario antes de denegar sola la petición. */
export const PERMISSION_TIMEOUT_MS = 10 * 60_000;

interface Pending {
  respond: (decision: PermissionDecision) => void;
  timer: NodeJS.Timeout;
}

/**
 * Peticiones de permiso abiertas de un turno. Cada una se muestra como una tarjeta en la UI y se
 * resuelve exactamente una vez: por el usuario, por timeout (se deniega) o al terminar el turno.
 * Nunca se aprueba nada sin que el usuario lo haya pedido en la tarjeta.
 */
export class PermissionBroker {
  private readonly pending = new Map<string, Pending>();

  constructor(
    private readonly emit: (event: StreamEvent) => void,
    private readonly timeoutMs = PERMISSION_TIMEOUT_MS,
  ) {}

  get size(): number {
    return this.pending.size;
  }

  /** Registra una petición y avisa a la UI. `respond` envía la respuesta al CLI. */
  request(
    id: string,
    info: { tool: string; summary: string; kind?: string | null },
    respond: (decision: PermissionDecision) => void,
  ): void {
    if (this.pending.has(id)) return;
    const timer = setTimeout(() => this.settle(id, "timeout"), this.timeoutMs);
    timer.unref();
    this.pending.set(id, { respond, timer });
    this.emit({ type: "permission", id, tool: info.tool, summary: info.summary, kind: info.kind ?? null });
  }

  /** Respuesta del usuario. Devuelve false si la petición ya no existe. */
  resolve(id: string, decision: PermissionDecision): boolean {
    return this.settle(id, decision);
  }

  /** El CLI retiró la petición (p. ej. la herramienta se canceló). */
  withdraw(id: string): void {
    const entry = this.pending.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    this.emit({ type: "permission_resolved", id, decision: "cancelled" });
  }

  /** Al terminar o cancelar el turno: lo pendiente se deniega. */
  cancelAll(): void {
    for (const id of [...this.pending.keys()]) this.settle(id, "cancelled");
  }

  private settle(id: string, outcome: PermissionDecision | "timeout" | "cancelled"): boolean {
    const entry = this.pending.get(id);
    if (!entry) return false;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    try {
      entry.respond(outcome === "allow" ? "allow" : "deny");
    } catch {
      // el CLI ya cerró su stdin: no hay a quién responder
    }
    this.emit({ type: "permission_resolved", id, decision: outcome });
    return true;
  }
}
