import { spawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import type { RunHandle, RunResult } from "./cliRunner.js";
import { killTree } from "./cliRunner.js";
import type { StreamEvent } from "./events.js";
import { buildLaunch } from "./launch.js";
import { summarizeToolInput } from "./parser.js";
import { PermissionBroker, type PermissionDecision } from "./permissions.js";

/**
 * Ejecuta `agy acp` (Agent Client Protocol por stdio) como subproceso local y emite los mismos
 * eventos que `startRun`. A diferencia de `agy -p`, el protocolo permite preguntar al usuario:
 * cada `session/request_permission` se convierte en una tarjeta y la respuesta vuelve a agy.
 * No se leen credenciales: agy usa la sesión que el usuario ya tiene iniciada.
 */

export interface AcpOptions {
  binaryPath: string;
  prompt: string;
  /** Id de modelo de agy (p. ej. "gemini-4-neon-high"), o null para el predeterminado. */
  model: string | null;
  cwd: string;
  timeoutMs: number;
  /** `permissionPolicy: "auto"`: agy aprueba todo sin preguntar (--dangerously-skip-permissions). */
  autoApprove: boolean;
  killGraceMs?: number;
  env?: NodeJS.ProcessEnv;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const asStr = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const asNum = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

const isWindows = process.platform === "win32";
const STDERR_TAIL_MAX = 4000;
/** Tiempo máximo para que `agy acp` conteste al arrancar la sesión. */
const SETUP_TIMEOUT_MS = 30_000;

class RpcError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
  ) {
    super(message);
  }
}

export function startAcpRun(options: AcpOptions, onEvent: (event: StreamEvent) => void): RunHandle {
  const startedAt = Date.now();
  const decoderOut = new StringDecoder("utf8");
  const decoderErr = new StringDecoder("utf8");

  let finished = false;
  let cancelRequested = false;
  let timedOut = false;
  let spawnError: string | null = null;
  let firstByteMs: number | null = null;
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let stderrTail = "";
  let buffer = "";
  let text = "";
  let lastMessageId: string | null = null;
  let sessionId: string | null = null;
  let usage = { input: 0, output: 0, total: 0 };
  let failure: string | null = null;
  const toolsOpen = new Set<string>();
  const toolsClosed = new Set<string>();
  const timers: NodeJS.Timeout[] = [];

  let child: ChildProcess | null = null;
  let resolveResult!: (r: RunResult) => void;
  const result = new Promise<RunResult>((resolve) => (resolveResult = resolve));

  const emit = (event: StreamEvent) => {
    if (!finished) onEvent(event);
  };
  const broker = new PermissionBroker(emit);

  let nextId = 1;
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (err: Error) => void }>();
  const write = (message: Obj) => child?.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const call = (method: string, params: Obj): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      write({ id, method, params });
    });

  const finish = (exitCode: number | null, signal: string | null, stopReason: string | null) => {
    if (finished) return;
    for (const t of timers) clearTimeout(t);
    broker.cancelAll();
    const tail = decoderErr.end();
    if (tail) stderrTail = (stderrTail + tail).slice(-STDERR_TAIL_MAX);

    let status: RunResult["status"];
    let error: string | null = null;
    if (cancelRequested || stopReason === "cancelled") {
      status = "cancelled";
    } else if (timedOut) {
      status = "timeout";
      error = `Tiempo límite de ${Math.round(options.timeoutMs / 1000)} s superado.`;
    } else if (spawnError) {
      status = "error";
      error = spawnError;
    } else if (failure) {
      status = "error";
      error = failure;
    } else if (stopReason === null) {
      status = "error";
      error = stderrTail.trim() || `agy cerró la conexión antes de responder (código ${exitCode ?? "desconocido"}).`;
    } else if (text.trim() === "") {
      status = "error";
      error = "agy terminó sin devolver texto.";
    } else {
      status = "done";
    }

    const totalMs = Date.now() - startedAt;
    const out: RunResult = {
      status,
      content: text,
      error,
      exitCode,
      signal,
      firstByteMs,
      totalMs,
      stdoutBytes,
      stderrBytes,
      costUsd: null,
      inputTokens: usage.input,
      outputTokens: usage.output,
      totalTokens: usage.total || usage.input + usage.output,
    };
    onEvent({ type: "done", status, content: text, error, exitCode, signal, totalMs });
    finished = true;
    resolveResult(out);
  };

  const escalate = (initial: "SIGINT" | "SIGTERM" | "SIGKILL") => {
    if (!child) return;
    killTree(child, initial);
    const grace = options.killGraceMs ?? 2500;
    timers.push(
      setTimeout(() => child && killTree(child, "SIGTERM"), grace),
      setTimeout(() => child && killTree(child, "SIGKILL"), grace * 2),
    );
  };

  const emitText = (chunk: string, messageId: string | null) => {
    if (!chunk) return;
    const separator = text.length > 0 && messageId && lastMessageId && messageId !== lastMessageId ? "\n\n" : "";
    lastMessageId = messageId ?? lastMessageId;
    text += separator + chunk;
    emit({ type: "text", text: separator + chunk });
  };

  const closeTool = (id: string, ok: boolean, summary: string) => {
    if (toolsClosed.has(id)) return;
    toolsClosed.add(id);
    emit({ type: "tool_result", id, ok, summary });
  };

  const handleUpdate = (update: Obj) => {
    switch (update.sessionUpdate) {
      case "agent_message_chunk": {
        const content = isObj(update.content) ? update.content : {};
        emitText(asStr(content.text) ?? "", asStr(update.messageId) ?? null);
        return;
      }
      case "tool_call": {
        const id = asStr(update.toolCallId);
        if (!id || toolsOpen.has(id)) return;
        toolsOpen.add(id);
        const name = asStr(update.title) ?? asStr(update.name) ?? "herramienta";
        emit({ type: "tool", id, name, summary: summarizeToolInput(update.rawInput ?? update.args) });
        return;
      }
      case "tool_call_update": {
        const id = asStr(update.toolCallId);
        const state = asStr(update.status);
        if (id && (state === "completed" || state === "failed")) closeTool(id, state === "completed", "");
        return;
      }
      case "usage_update": {
        const meta = isObj(update._meta) && isObj(update._meta.antigravity) ? update._meta.antigravity : {};
        const turn = isObj(meta.turnUsage) ? meta.turnUsage : null;
        if (turn) {
          usage = {
            input: asNum(turn.inputTokens) + asNum(turn.cachedReadTokens),
            output: asNum(turn.outputTokens) + asNum(turn.thoughtTokens),
            total: asNum(turn.totalTokens),
          };
        }
        return;
      }
      default:
        // available_commands_update, session_info_update, agent_thought_chunk...: no se reenvían.
        return;
    }
  };

  const handleRequest = (id: unknown, method: string, params: Obj) => {
    if (method === "session/request_permission") {
      const call = isObj(params.toolCall) ? params.toolCall : {};
      const options_ = Array.isArray(params.options) ? params.options.filter(isObj) : [];
      const pick = (kind: string) => asStr(options_.find((o) => asStr(o.kind) === kind)?.optionId);
      const allow = pick("allow_once") ?? pick("allow_always");
      const deny = pick("reject_once") ?? pick("reject_always");
      const toolId = asStr(call.toolCallId) ?? `perm-${String(id)}`;
      const respond = (decision: PermissionDecision) => {
        const optionId = decision === "allow" ? allow : deny;
        write({
          id,
          result: { outcome: optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" } },
        });
      };
      broker.request(
        `${toolId}:${String(id)}`,
        {
          tool: asStr(call.title) ?? asStr(call.name) ?? "herramienta",
          summary: summarizeToolInput(call.rawInput ?? call.args),
          kind: asStr(call.kind) ?? null,
        },
        respond,
      );
      return;
    }
    // Capacidades que no anunciamos (fs, terminal): se rechazan con el error estándar de JSON-RPC.
    write({ id, error: { code: -32601, message: `Método no soportado: ${method}` } });
  };

  const handleLine = (line: string) => {
    if (!line.trim()) return;
    let msg: unknown;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (!isObj(msg)) return;
    const method = asStr(msg.method);
    if (method && msg.id !== undefined) return handleRequest(msg.id, method, isObj(msg.params) ? msg.params : {});
    if (method === "session/update") {
      if (isObj(msg.params) && isObj(msg.params.update)) handleUpdate(msg.params.update);
      return;
    }
    if (typeof msg.id === "number" && waiting.has(msg.id)) {
      const entry = waiting.get(msg.id)!;
      waiting.delete(msg.id);
      if (isObj(msg.error)) {
        entry.reject(new RpcError(asStr(msg.error.message) ?? "error de agy", typeof msg.error.code === "number" ? msg.error.code : null));
      } else {
        entry.resolve(msg.result);
      }
    }
  };

  try {
    const launch = buildLaunch(options.binaryPath, ["acp", ...(options.autoApprove ? ["--dangerously-skip-permissions"] : [])]);
    child = spawn(launch.command, launch.args, {
      ...launch.options,
      cwd: options.cwd,
      env: options.env ?? process.env,
      windowsHide: true,
      detached: !isWindows,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (err) {
    spawnError = `No se pudo lanzar agy: ${(err as Error).message}`;
    queueMicrotask(() => finish(null, null, null));
    return { pid: null, cancel: () => undefined, respondPermission: () => false, result };
  }

  const proc = child;
  emit({ type: "start", agent: "agy", model: options.model, pid: proc.pid ?? null });
  proc.stdin?.on("error", () => undefined);

  proc.stdout?.on("data", (chunk: Buffer) => {
    stdoutBytes += chunk.length;
    firstByteMs ??= Date.now() - startedAt;
    buffer += decoderOut.write(chunk);
    let index: number;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, "");
      buffer = buffer.slice(index + 1);
      handleLine(line);
    }
  });
  proc.stderr?.on("data", (chunk: Buffer) => {
    stderrBytes += chunk.length;
    const value = decoderErr.write(chunk);
    if (!value) return;
    stderrTail = (stderrTail + value).slice(-STDERR_TAIL_MAX);
    emit({ type: "stderr", text: value });
  });

  let stopReason: string | null = null;
  proc.on("error", (err) => {
    spawnError = `No se pudo lanzar agy: ${err.message}`;
    finish(null, null, null);
  });
  proc.on("close", (code, signal) => {
    // Si el proceso muere con peticiones en vuelo, se rechazan para que el flujo termine.
    for (const entry of waiting.values()) entry.reject(new Error("agy cerró la conexión."));
    waiting.clear();
    finish(code, signal, stopReason);
  });

  timers.push(
    setTimeout(() => {
      timedOut = true;
      broker.cancelAll();
      escalate(isWindows ? "SIGTERM" : "SIGINT");
    }, options.timeoutMs),
  );

  const withTimeout = <T>(promise: Promise<T>, ms: number, what: string): Promise<T> =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`agy no respondió al ${what} en ${Math.round(ms / 1000)} s.`)), ms);
      promise.then(
        (v) => (clearTimeout(t), resolve(v)),
        (e) => (clearTimeout(t), reject(e)),
      );
    });

  void (async () => {
    try {
      await withTimeout(call("initialize", { protocolVersion: 1, clientCapabilities: {} }), SETUP_TIMEOUT_MS, "iniciar");
      const created = await withTimeout(call("session/new", { cwd: options.cwd, mcpServers: [] }), SETUP_TIMEOUT_MS, "crear la sesión");
      sessionId = isObj(created) ? (asStr(created.sessionId) ?? null) : null;
      if (!sessionId) throw new Error("agy no devolvió una sesión.");
      if (options.model) {
        emit({ type: "meta", model: options.model });
        await withTimeout(call("session/set_model", { sessionId, modelId: options.model }), SETUP_TIMEOUT_MS, "elegir el modelo");
      }
      if (cancelRequested) throw new RpcError("cancelado", null);
      const done = await call("session/prompt", { sessionId, prompt: [{ type: "text", text: options.prompt }] });
      stopReason = isObj(done) ? (asStr(done.stopReason) ?? "end_turn") : "end_turn";
      if (isObj(done) && isObj(done.usage)) {
        usage = {
          input: asNum(done.usage.inputTokens) + asNum(done.usage.cachedReadTokens),
          output: asNum(done.usage.outputTokens) + asNum(done.usage.thoughtTokens),
          total: asNum(done.usage.totalTokens),
        };
      }
    } catch (err) {
      if (!cancelRequested && !timedOut) {
        const e = err as RpcError;
        failure = /auth/i.test(e.message)
          ? "agy no tiene la sesión iniciada. Ejecuta `agy login` en una terminal."
          : e.message;
      }
    }
    // El turno terminó (bien o mal): se cierra el servidor ACP y `close` resuelve el resultado.
    proc.stdin?.end();
    escalate(isWindows ? "SIGTERM" : "SIGINT");
  })();

  return {
    pid: proc.pid ?? null,
    cancel() {
      if (finished || cancelRequested) return;
      cancelRequested = true;
      broker.cancelAll();
      if (sessionId) write({ method: "session/cancel", params: { sessionId } });
      escalate(isWindows ? "SIGTERM" : "SIGINT");
    },
    respondPermission: (id, decision) => broker.resolve(id, decision),
    result,
  };
}
