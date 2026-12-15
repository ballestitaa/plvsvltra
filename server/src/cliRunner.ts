import { execFile, spawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import type { AgentId } from "@plvsvltra/db";
import type { StreamEvent } from "./events.js";
import { buildLaunch } from "./launch.js";
import { PermissionBroker, type PermissionDecision } from "./permissions.js";
import { StreamJsonNormalizer } from "./parser.js";

export interface RunOptions {
  agent: AgentId;
  /** Binario oficial resuelto en el PATH. */
  binaryPath: string;
  args: readonly string[];
  stdin?: string;
  /**
   * Claude con permisos interactivos (`--input-format stream-json --permission-prompt-tool stdio`):
   * stdin queda abierto para responder a las peticiones de permiso y se cierra al llegar el resultado.
   */
  interactive?: boolean;
  /** Modelo que se pasó al CLI (solo informativo, para el evento `start`). */
  model?: string | null;
  cwd: string;
  timeoutMs: number;
  /** Retardo antes de escalar a un cierre forzoso tras cancelar/expirar. */
  killGraceMs?: number;
  env?: NodeJS.ProcessEnv;
}

export interface RunResult {
  status: "done" | "error" | "cancelled" | "timeout";
  content: string;
  error: string | null;
  exitCode: number | null;
  signal: string | null;
  firstByteMs: number | null;
  totalMs: number;
  stdoutBytes: number;
  stderrBytes: number;
  costUsd: number | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface RunHandle {
  pid: number | null;
  /** Pide un cierre limpio (SIGINT/SIGTERM; taskkill en Windows) y escala a forzoso si hace falta. */
  cancel(): void;
  /** Responde a una tarjeta de permiso. Devuelve false si la petición ya no existe. */
  respondPermission(id: string, decision: PermissionDecision): boolean;
  result: Promise<RunResult>;
}

const STDERR_TAIL_MAX = 4000;
const isWindows = process.platform === "win32";

type KillSignal = "SIGINT" | "SIGTERM" | "SIGKILL";

/** Termina el árbol de procesos. child.kill() no mata a los nietos en Windows, por eso taskkill /T. */
export function killTree(child: ChildProcess, signal: KillSignal): void {
  const pid = child.pid;
  if (!pid || child.exitCode !== null || child.signalCode !== null) return;
  if (isWindows) {
    const args = ["/PID", String(pid), "/T"];
    if (signal === "SIGKILL") args.push("/F");
    execFile("taskkill", args, { windowsHide: true }, () => undefined);
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // el proceso ya terminó
    }
  }
}

/**
 * Lanza `claude -p` o `agy -p` como subproceso local y emite eventos normalizados.
 * Solo se ejecuta cuando el llamador lo pide (acción del usuario). No reintenta ni encola.
 */
export function startRun(options: RunOptions, onEvent: (event: StreamEvent) => void): RunHandle {
  const startedAt = Date.now();
  const writeControl = (requestId: string, input: unknown, decision: PermissionDecision) => {
    const response =
      decision === "allow"
        ? { behavior: "allow", updatedInput: input }
        : { behavior: "deny", message: "El usuario denegó el permiso en PlvsVltra." };
    child?.stdin?.write(
      `${JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: requestId, response } })}\n`,
    );
  };
  const broker = new PermissionBroker((event) => emit(event));
  const normalizer = new StreamJsonNormalizer({
    onPermission: (req) =>
      broker.request(req.requestId, { tool: req.tool, summary: req.summary }, (decision) =>
        writeControl(req.requestId, req.input, decision),
      ),
    onPermissionCancelled: (requestId) => broker.withdraw(requestId),
  });
  const decoderOut = new StringDecoder("utf8");
  const decoderErr = new StringDecoder("utf8");

  let finished = false;
  let cancelRequested = false;
  let timedOut = false;
  let firstByteMs: number | null = null;
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let stderrTail = "";
  let spawnError: string | null = null;
  const timers: NodeJS.Timeout[] = [];

  const emit = (event: StreamEvent) => {
    if (!finished) onEvent(event);
  };

  let child: ChildProcess | null = null;
  let resolveResult!: (r: RunResult) => void;
  const result = new Promise<RunResult>((resolve) => (resolveResult = resolve));

  const finish = (exitCode: number | null, signal: string | null) => {
    if (finished) return;
    for (const t of timers) clearTimeout(t);
    for (const e of normalizer.push(decoderOut.end())) emit(e);
    broker.cancelAll();
    for (const e of normalizer.flush()) emit(e);
    const tail = decoderErr.end();
    if (tail) stderrTail = (stderrTail + tail).slice(-STDERR_TAIL_MAX);

    const info = normalizer.resultInfo;
    let status: RunResult["status"];
    let error: string | null = null;

    if (cancelRequested) {
      status = "cancelled";
    } else if (timedOut) {
      status = "timeout";
      error = `Tiempo límite de ${Math.round(options.timeoutMs / 1000)} s superado.`;
    } else if (spawnError) {
      status = "error";
      error = spawnError;
    } else if (exitCode !== 0) {
      status = "error";
      error =
        normalizer.reportedError ??
        (stderrTail.trim() || `El proceso terminó con código ${exitCode ?? "desconocido"}.`);
    } else if (info?.isError || normalizer.reportedError) {
      status = "error";
      error = normalizer.reportedError ?? "El CLI terminó con error.";
    } else if (normalizer.text.trim() === "") {
      status = "error";
      error =
        normalizer.unrecognized > 0
          ? `El CLI no devolvió texto reconocible (${normalizer.unrecognized} líneas con formato desconocido, p. ej. ${normalizer.unrecognizedSample}).`
          : "El CLI terminó sin devolver texto.";
    } else {
      status = "done";
    }

    const totalMs = Date.now() - startedAt;
    const content = normalizer.text;
    const out: RunResult = {
      status,
      content,
      error,
      exitCode,
      signal,
      firstByteMs,
      totalMs,
      stdoutBytes,
      stderrBytes,
      costUsd: info?.costUsd ?? null,
      inputTokens: info?.inputTokens ?? 0,
      outputTokens: info?.outputTokens ?? 0,
      totalTokens: info?.totalTokens ?? 0,
    };
    // El evento `done` es siempre el último: se emite antes de cerrar el canal.
    onEvent({ type: "done", status, content, error, exitCode, signal, totalMs });
    finished = true;
    resolveResult(out);
  };

  const escalate = (initial: KillSignal) => {
    if (!child) return;
    killTree(child, initial);
    const grace = options.killGraceMs ?? 2500;
    timers.push(
      setTimeout(() => child && killTree(child, "SIGTERM"), grace),
      setTimeout(() => child && killTree(child, "SIGKILL"), grace * 2),
    );
  };

  try {
    const launch = buildLaunch(options.binaryPath, options.args);
    child = spawn(launch.command, launch.args, {
      ...launch.options,
      cwd: options.cwd,
      env: options.env ?? process.env,
      windowsHide: true,
      detached: !isWindows,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (err) {
    spawnError = `No se pudo lanzar ${options.agent}: ${(err as Error).message}`;
    queueMicrotask(() => finish(null, null));
    return { pid: null, cancel: () => undefined, respondPermission: () => false, result };
  }

  const proc = child;
  emit({ type: "start", agent: options.agent, model: options.model ?? null, pid: proc.pid ?? null });

  proc.stdout?.on("data", (chunk: Buffer) => {
    stdoutBytes += chunk.length;
    firstByteMs ??= Date.now() - startedAt;
    for (const e of normalizer.push(decoderOut.write(chunk))) emit(e);
    // Con stdin abierto, el CLI no termina solo: al llegar el resultado se cierra para que salga.
    if (options.interactive && normalizer.resultInfo) proc.stdin?.end();
  });

  proc.stderr?.on("data", (chunk: Buffer) => {
    stderrBytes += chunk.length;
    const text = decoderErr.write(chunk);
    if (!text) return;
    stderrTail = (stderrTail + text).slice(-STDERR_TAIL_MAX);
    emit({ type: "stderr", text });
  });

  // Si el CLI cierra stdin antes de leerlo (EPIPE), no debe tumbar el servidor.
  proc.stdin?.on("error", () => undefined);
  if (options.stdin !== undefined) proc.stdin?.write(options.stdin, "utf8");
  if (!options.interactive) proc.stdin?.end();

  proc.on("error", (err) => {
    spawnError = `No se pudo lanzar ${options.agent}: ${err.message}`;
    finish(null, null);
  });
  proc.on("close", (code, signal) => finish(code, signal));

  timers.push(
    setTimeout(() => {
      timedOut = true;
      escalate(isWindows ? "SIGTERM" : "SIGINT");
    }, options.timeoutMs),
  );

  return {
    pid: proc.pid ?? null,
    cancel() {
      if (finished || cancelRequested) return;
      cancelRequested = true;
      broker.cancelAll();
      escalate(isWindows ? "SIGTERM" : "SIGINT");
    },
    respondPermission: (id, decision) => broker.resolve(id, decision),
    result,
  };
}
