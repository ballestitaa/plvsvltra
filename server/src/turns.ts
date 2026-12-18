import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import type { AgentId, MessageRow, ThreadMode } from "@plvsvltra/db";
import { startAcpRun } from "./acpRunner.js";
import { startRun, type RunHandle, type RunResult } from "./cliRunner.js";
import { buildAgentCommand } from "./commands.js";
import type { PermissionDecision } from "./permissions.js";
import type { ContextBridge } from "./contextBridge.js";
import type { MemoryService } from "./memory.js";
import { errorMessage, HttpError } from "./errors.js";
import type { SequencedEvent, StreamEvent } from "./events.js";
import type { RouterService } from "./router.js";
import type { Store } from "./store.js";

export const MAX_PROMPT_CHARS = 20_000;
const HISTORY_MESSAGES = 4; // últimos 2 intercambios (usuario + agente)
const RETAIN_FINISHED_MS = 10 * 60_000;

export interface TurnDeps {
  store: Store;
  bridge: ContextBridge;
  memory?: MemoryService;
  router: RouterService;
  resolveBinary: (name: AgentId) => string | null;
  log?: (message: string) => void;
  killGraceMs?: number;
}

export interface StartedTurn {
  turnId: string;
  threadId: string;
  userMessage: MessageRow;
  assistantMessage: MessageRow;
}

type Listener = (event: SequencedEvent) => void;

class Turn {
  readonly events: SequencedEvent[] = [];
  readonly listeners = new Set<Listener>();
  readonly abort = new AbortController();
  handle: RunHandle | null = null;
  finished = false;
  private seq = 0;

  constructor(
    readonly id: string,
    readonly threadId: string,
  ) {}

  emit(event: StreamEvent): void {
    const sequenced: SequencedEvent = { id: ++this.seq, event };
    this.events.push(sequenced);
    for (const listener of this.listeners) listener(sequenced);
    if (event.type === "done") this.finished = true;
  }

  cancel(): void {
    this.abort.abort();
    this.handle?.cancel();
  }
}

interface Context {
  threadId: string;
  projectId: string;
  projectPath: string;
  projectName: string;
  cwd: string;
  mode: ThreadMode;
  /** Modelo elegido a mano para el agente forzado; null = el que decide el router/ajustes. */
  directModel: string | null;
  prompt: string;
  userMessage: MessageRow;
  assistantMessage: MessageRow;
}

/**
 * Orquesta un turno: router → ContextBridge → CliRunner → persistencia → actualización de memoria.
 * Solo hay un turno activo a la vez y cada uno nace de una petición explícita del usuario.
 */
export class TurnManager {
  private readonly turns = new Map<string, Turn>();
  private activeId: string | null = null;

  constructor(private readonly deps: TurnDeps) {}

  active(): { turnId: string; threadId: string } | null {
    const turn = this.activeId ? this.turns.get(this.activeId) : undefined;
    return turn && !turn.finished ? { turnId: turn.id, threadId: turn.threadId } : null;
  }

  async start(input: { threadId: string; prompt: string; mode?: ThreadMode; model?: string | null }): Promise<StartedTurn> {
    const { store } = this.deps;
    const prompt = input.prompt.trim();
    if (!prompt) throw new HttpError(400, "El prompt está vacío.");
    if (prompt.length > MAX_PROMPT_CHARS) throw new HttpError(400, "El prompt supera {max} caracteres.", { max: MAX_PROMPT_CHARS });

    const thread = store.getThread(input.threadId);
    if (!thread) throw new HttpError(404, "Hilo no encontrado.");
    const project = store.getProject(thread.project_id);
    if (!project) throw new HttpError(404, "Proyecto no encontrado.");
    if (this.active()) throw new HttpError(409, "Ya hay una ejecución en curso. Detenla o espera a que termine.");

    const cwd = thread.isolation === "worktree" ? thread.worktree_path : project.path;
    if (!cwd || !(await isDirectory(cwd))) {
      throw new HttpError(409, "La carpeta de trabajo no existe: {cwd}.", { cwd: cwd ?? { key: "(sin worktree)" } });
    }
    // Se repite tras el await: otra petición pudo reservar el hueco mientras se comprobaba la carpeta.
    // Desde aquí hasta fijar activeId no hay ningún await.
    if (this.active()) throw new HttpError(409, "Ya hay una ejecución en curso. Detenla o espera a que termine.");

    const mode = input.mode ?? thread.mode;
    if (mode !== thread.mode) store.updateThread(thread.id, { mode });
    if (thread.title === "Nuevo hilo") store.updateThread(thread.id, { title: titleFrom(prompt) });

    const userMessage = store.insertUserMessage(thread.id, prompt);
    const assistantMessage = store.insertAssistantPlaceholder(thread.id);
    store.touchThread(thread.id);
    store.touchProject(project.id);

    const turn = new Turn(randomUUID(), thread.id);
    this.turns.set(turn.id, turn);
    this.activeId = turn.id;

    const ctx: Context = {
      threadId: thread.id,
      projectId: project.id,
      projectPath: project.path,
      projectName: project.name,
      cwd,
      mode,
      directModel: input.model || null,
      prompt,
      userMessage,
      assistantMessage,
    };
    void this.execute(turn, ctx);
    return { turnId: turn.id, threadId: thread.id, userMessage, assistantMessage };
  }

  /** Reproduce los eventos con id > afterId y deja el listener suscrito hasta que termine el turno. */
  subscribe(turnId: string, afterId: number, listener: Listener): { unsubscribe: () => void; finished: boolean } | null {
    const turn = this.turns.get(turnId);
    if (!turn) return null;
    for (const e of turn.events) if (e.id > afterId) listener(e);
    if (!turn.finished) turn.listeners.add(listener);
    return { unsubscribe: () => turn.listeners.delete(listener), finished: turn.finished };
  }

  has(turnId: string): boolean {
    return this.turns.has(turnId);
  }

  /** Respuesta del usuario a una tarjeta de permiso. false si el turno o la petición ya no existen. */
  respondPermission(turnId: string, permissionId: string, decision: PermissionDecision): boolean {
    const turn = this.turns.get(turnId);
    if (!turn || turn.finished || !turn.handle) return false;
    return turn.handle.respondPermission(permissionId, decision);
  }

  cancel(turnId: string): boolean {
    const turn = this.turns.get(turnId);
    if (!turn || turn.finished) return false;
    turn.cancel();
    return true;
  }

  /** Cancela el turno activo y espera (con tope) a que el proceso termine. */
  async shutdown(): Promise<void> {
    const turn = this.activeId ? this.turns.get(this.activeId) : undefined;
    if (!turn || turn.finished) return;
    turn.cancel();
    const deadline = Date.now() + 8000;
    while (!turn.finished && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  }

  private async execute(turn: Turn, ctx: Context): Promise<void> {
    const { store } = this.deps;
    let runId: string | null = null;
    let agent: AgentId | null = null;
    let model: string | null = null;
    try {
      turn.emit({ type: "routing" });
      const settings = store.getSettings();
      const decision = await this.deps.router.decide({
        prompt: ctx.prompt,
        mode: ctx.mode,
        settings,
        signal: turn.abort.signal,
      });
      if (turn.abort.signal.aborted) return this.finalize(turn, ctx, { status: "cancelled", content: "", error: null }, null);

      agent = decision.target;
      // Modelo elegido a mano en la barra: solo aplica si el agente forzado coincide con el modelo.
      const direct = ctx.directModel && ctx.mode === agent ? ctx.directModel : null;
      model = direct ?? decision.model;
      store.setMessageRoute(ctx.assistantMessage.id, agent, model, decision.source, decision.reason);
      turn.emit({
        type: "route",
        agent,
        modelHint: decision.modelHint,
        model,
        source: decision.source,
        reason: decision.reason,
        routerMs: decision.routerMs,
        effort: decision.effort,
      });

      const binaryPath = this.deps.resolveBinary(agent);
      if (!binaryPath) {
        return this.finalize(turn, ctx, { status: "error", content: "", error: `\`${agent}\` no está en el PATH del sistema.` }, null, agent, model);
      }

      await this.deps.bridge.ensure(ctx.projectPath, ctx.projectName);
      const summary = await this.deps.bridge.readSummary(ctx.projectPath);
      const history = store.recentTurns(ctx.threadId, HISTORY_MESSAGES, [ctx.userMessage.id, ctx.assistantMessage.id]);
      const memory = (await this.deps.memory?.assemble(ctx.projectPath).catch(() => "")) ?? "";
      const prompt = this.deps.bridge.buildPrompt({ summary, userMemory: settings.userMemory, memory, turns: history, prompt: ctx.prompt });

      runId = store.insertRun({
        messageId: ctx.assistantMessage.id,
        threadId: ctx.threadId,
        agent,
        model,
        routerMs: decision.routerMs,
      });

      if (turn.abort.signal.aborted) return this.finalize(turn, ctx, { status: "cancelled", content: "", error: null }, runId, agent, model);

      // El `done` lo emite finalize() cuando la base de datos y la memoria ya están actualizadas.
      const onEvent = (event: StreamEvent) => {
        if (event.type !== "done") turn.emit(event);
      };
      if (agent === "agy") {
        // agy va por ACP: así puede preguntar permisos y la UI responde con una tarjeta.
        turn.handle = startAcpRun(
          {
            binaryPath,
            prompt,
            model,
            cwd: ctx.cwd,
            timeoutMs: settings.runTimeoutSec * 1000,
            autoApprove: settings.permissionPolicy === "auto",
            killGraceMs: this.deps.killGraceMs,
          },
          onEvent,
        );
      } else {
        const command = buildAgentCommand(agent, prompt, model, settings, decision.effort);
        turn.handle = startRun(
          {
            agent,
            binaryPath,
            args: command.args,
            stdin: command.stdin,
            interactive: command.interactive,
            model: command.model,
            cwd: ctx.cwd,
            timeoutMs: settings.runTimeoutSec * 1000,
            killGraceMs: this.deps.killGraceMs,
          },
          onEvent,
        );
      }
      const result = await turn.handle.result;
      await this.finalize(turn, ctx, result, runId, agent, model);
    } catch (err) {
      const cancelled = turn.abort.signal.aborted;
      await this.finalize(
        turn,
        ctx,
        { status: cancelled ? "cancelled" : "error", content: "", error: cancelled ? null : errorMessage(err) },
        runId,
        agent,
        model,
      );
    }
  }

  private async finalize(
    turn: Turn,
    ctx: Context,
    result: Pick<RunResult, "status" | "content" | "error"> & Partial<RunResult>,
    runId: string | null,
    agent: AgentId | null = null,
    model: string | null = null,
  ): Promise<void> {
    if (turn.finished) return;
    const { store, bridge } = this.deps;
    const totalMs = result.totalMs ?? 0;
    try {
      store.finishMessage(ctx.assistantMessage.id, result.status, result.content, result.error);
      if (runId) {
        store.finishRun(runId, {
          first_byte_ms: result.firstByteMs ?? null,
          total_ms: result.totalMs ?? null,
          exit_code: result.exitCode ?? null,
          signal: result.signal ?? null,
          stdout_bytes: result.stdoutBytes ?? 0,
          stderr_bytes: result.stderrBytes ?? 0,
          input_tokens: result.inputTokens ?? 0,
          output_tokens: result.outputTokens ?? 0,
          total_tokens: result.totalTokens ?? 0,
          cost_usd: result.costUsd ?? null,
        });
      }
      store.touchThread(ctx.threadId);
    } catch (err) {
      this.deps.log?.(`No se pudo guardar el turno: ${errorMessage(err)}`);
    }

    if (agent) {
      try {
        await bridge.afterTurn({
          projectPath: ctx.projectPath,
          projectName: ctx.projectName,
          cwd: ctx.cwd,
          threadId: ctx.threadId,
          agent,
          model,
          status: result.status,
          prompt: ctx.prompt,
          answer: result.content,
          durationMs: totalMs,
        });
      } catch (err) {
        this.deps.log?.(`No se pudo actualizar la memoria compartida: ${errorMessage(err)}`);
      }
    }

    turn.emit({
      type: "done",
      status: result.status,
      content: result.content,
      error: result.error,
      exitCode: result.exitCode ?? null,
      signal: result.signal ?? null,
      totalMs,
    });
    turn.listeners.clear();
    // En segundo plano: la extracción llama a un modelo y no debe retrasar el cierre del turno.
    if (agent && this.deps.memory) {
      void this.deps.memory
        .afterTurn({ projectPath: ctx.projectPath, prompt: ctx.prompt, answer: result.content, status: result.status })
        .catch((err) => this.deps.log?.(`No se pudo actualizar la memoria: ${errorMessage(err)}`));
    }
    if (this.activeId === turn.id) this.activeId = null;
    setTimeout(() => this.turns.delete(turn.id), RETAIN_FINISHED_MS).unref();
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

function titleFrom(prompt: string): string {
  const line = prompt.split(/\r?\n/).find((l) => l.trim()) ?? prompt;
  const flat = line.trim().replace(/\s+/g, " ");
  return flat.length > 60 ? `${flat.slice(0, 59)}…` : flat;
}
