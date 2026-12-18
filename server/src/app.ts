import { spawn } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import type { AgentId, ThreadMode } from "@plvsvltra/db";
import { CatalogService } from "./catalog.js";
import { ContextBridge } from "./contextBridge.js";
import { MemoryService } from "./memory.js";
import { errorMessage, HttpError } from "./errors.js";
import { addWorktree, isGitRepo, removeWorktree, snapshot } from "./git.js";
import { runHealthcheck, type HealthReport } from "./health.js";
import { resolveOnPath, runCapture } from "./launch.js";
import { runOllamaSetup, type OllamaSetupEvent } from "./ollamaSetup.js";
import { RouterService, type CliClassifier } from "./router.js";
import { validateSettingsPatch } from "./settings.js";
import type { Store } from "./store.js";
import { TurnManager } from "./turns.js";
import { UsageService, type ProviderQuota } from "./usage.js";

/** Mismo criterio que los ajustes: IDs de modelo sin espacios ni caracteres de shell. */
const MODEL_ID = /^[A-Za-z0-9._:/-]{1,100}$/;

/**
 * Lista blanca de tipos que se abren con la app del sistema: documentos y medios que no ejecutan código.
 * Todo lo demás (scripts, ejecutables, html/svg, accesos directos…) solo se muestra en su carpeta:
 * en Windows `.js`, `.py` o `.url` se ejecutarían al abrirlos.
 */
export const OPENABLE_EXT =
  /\.(md|markdown|txt|log|csv|tsv|json|ya?ml|toml|pdf|png|jpe?g|gif|webp|bmp|ico|mp3|wav|ogg|mp4|webm|mov|docx|xlsx|pptx|odt|ods|odp|rtf)$/i;

/** Abre un archivo con la app por defecto del sistema, o lo muestra en su carpeta (`reveal`), sin esperar. */
function openWithSystem(file: string, reveal: boolean): void {
  let cmd: string;
  let args: string[];
  let verbatim = false;
  if (process.platform === "win32") {
    cmd = "explorer.exe";
    // `/select,"ruta"` va tal cual: explorer no entiende el escapado habitual de Node.
    args = reveal ? [`/select,"${file}"`] : [file];
    verbatim = reveal;
  } else if (process.platform === "darwin") {
    [cmd, args] = ["open", reveal ? ["-R", file] : [file]];
  } else {
    [cmd, args] = ["xdg-open", [reveal ? dirname(file) : file]];
  }
  const child = spawn(cmd, args, { detached: true, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: verbatim });
  child.on("error", () => {});
  child.unref();
}

const WEB_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** Token por arranque: cabecera `x-plvsvltra-token` o cookie `pv_token` (EventSource no puede enviar cabeceras). */
function hasValidToken(headers: IncomingHttpHeaders, token: string): boolean {
  const cookie = /(?:^|;\s*)pv_token=([^;]+)/.exec(headers.cookie ?? "")?.[1];
  const given = Buffer.from(String(headers["x-plvsvltra-token"] ?? cookie ?? ""));
  const expected = Buffer.from(token);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export interface AppOptions {
  /** Si se indica, toda petición a `/api/*` debe llevar este token. En desarrollo no se usa. */
  apiToken?: string;
  store: Store;
  dataDir: string;
  port: number;
  webPort: number;
  /** Carpeta con la web compilada (`web/dist`). Si se indica, el servidor la sirve en `/` (modo escritorio). */
  webDist?: string;
  resolveBinary?: (name: AgentId) => string | null;
  router?: RouterService;
  fetchImpl?: typeof fetch;
  killGraceMs?: number;
  logger?: boolean;
  probeClaudeUsage?: (binaryPath: string) => Promise<ProviderQuota>;
  probeAgyUsage?: (binaryPath: string, configuredModel: string | null) => Promise<ProviderQuota>;
}

export interface BuiltApp {
  app: FastifyInstance;
  turns: TurnManager;
  bridge: ContextBridge;
}

const MODES: readonly ThreadMode[] = ["auto", "claude", "agy"];
const HEALTH_TTL_MS = 10_000;

export function buildApp(options: AppOptions): BuiltApp {
  const { store, dataDir } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const bridge = new ContextBridge();
  const resolveBinary = options.resolveBinary ?? ((name: AgentId) => resolveOnPath(name));
  const catalog = new CatalogService({ resolveBinary });
  // Clasificador por CLI: Haiku con esfuerzo bajo, una sola llamada corta por turno en modo Auto.
  const cliClassifier: CliClassifier = async (system, user) => {
    const binary = resolveBinary("claude");
    if (!binary) throw new Error("`claude` no está en el PATH.");
    const r = await runCapture(
      binary,
      ["-p", "--model", "haiku", "--effort", "low", "--output-format", "text", "--no-session-persistence", "--permission-mode", "plan"],
      60_000,
      `${system}\n\n${user}`,
    );
    if (r.timedOut) throw new Error("el clasificador de Claude tardó demasiado.");
    if (r.exitCode !== 0) throw new Error(r.stderr.trim().split(/\r?\n/).pop() || "el clasificador de Claude falló.");
    return r.stdout;
  };
  const router =
    options.router ??
    new RouterService(fetchImpl, (agent, settings) => catalog.tiers(agent, settings), cliClassifier);

  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 1024 * 1024 });
  const turns = new TurnManager({
    store,
    bridge,
    memory: new MemoryService(dataDir, cliClassifier),
    router,
    resolveBinary,
    killGraceMs: options.killGraceMs,
    log: (m) => app.log.error(m),
  });
  const usage = new UsageService({
    store,
    resolveBinary,
    probeClaude: options.probeClaudeUsage,
    probeAgy: options.probeAgyUsage,
  });

  // ---- seguridad: solo la propia UI local puede hablar con el servidor ----
  const allowedHosts = new Set([
    `127.0.0.1:${options.port}`,
    `localhost:${options.port}`,
    `127.0.0.1:${options.webPort}`,
    `localhost:${options.webPort}`,
  ]);
  const allowedOrigins = new Set([...allowedHosts].map((h) => `http://${h}`));

  app.addHook("onRequest", async (request) => {
    const host = request.headers.host;
    if (!host || !allowedHosts.has(host)) throw new HttpError(403, "Host no permitido.");
    const origin = request.headers.origin;
    if (origin && !allowedOrigins.has(origin)) throw new HttpError(403, "Origen no permitido.");
    if (options.apiToken && request.url.startsWith("/api/") && !hasValidToken(request.headers, options.apiToken)) {
      throw new HttpError(401, "Falta el token de la API.");
    }
  });

  if (options.webDist) {
    const root = options.webDist;
    // La web renderiza texto de modelos: sin scripts ajenos ni conexiones fuera del propio servidor.
    app.addHook("onRequest", async (request, reply) => {
      if (!request.url.startsWith("/api/")) reply.header("Content-Security-Policy", WEB_CSP);
    });
    void app.register(fastifyStatic, { root, wildcard: false });
    // SPA: cualquier GET que no sea de la API devuelve index.html.
    app.setNotFoundHandler((request, reply) => {
      if (request.method === "GET" && !request.url.startsWith("/api/")) return reply.sendFile("index.html");
      return reply.status(404).send({ error: "No encontrado." });
    });
  }

  void app.register(cors, {
    origin: [...allowedOrigins],
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof HttpError) {
      void reply.status(error.status).send({ error: error.message, msg: error.msg });
      return;
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status && status >= 400 && status < 500) {
      void reply.status(status).send({ error: errorMessage(error) });
      return;
    }
    app.log.error(error);
    void reply.status(500).send({ error: "Error interno del servidor." });
  });

  // ---- helpers ----
  const requireProject = (id: string) => {
    const project = store.getProject(id);
    if (!project) throw new HttpError(404, "Proyecto no encontrado.");
    return project;
  };
  const requireThread = (id: string) => {
    const thread = store.getThread(id);
    if (!thread) throw new HttpError(404, "Hilo no encontrado.");
    return thread;
  };
  const threadCwd = (threadId: string) => {
    const thread = requireThread(threadId);
    const project = requireProject(thread.project_id);
    return { thread, project, cwd: thread.isolation === "worktree" ? (thread.worktree_path ?? project.path) : project.path };
  };

  // ---- salud ----
  let healthCache: { at: number; report: HealthReport } | null = null;
  const getHealth = async (refresh: boolean): Promise<HealthReport> => {
    if (!refresh && healthCache && Date.now() - healthCache.at < HEALTH_TTL_MS) return healthCache.report;
    const report = await runHealthcheck(store.getSettings(), fetchImpl);
    healthCache = { at: Date.now(), report };
    return report;
  };

  app.get("/api/health", async (request) => {
    const refresh = (request.query as { refresh?: string }).refresh === "1";
    return getHealth(refresh);
  });

  // ---- ajustes ----
  app.get("/api/settings", async () => store.getSettings());
  app.put("/api/settings", async (request) => {
    const patch = validateSettingsPatch(request.body);
    const saved = store.saveSettings(patch);
    healthCache = null;
    return saved;
  });

  // ---- instalador automático de Ollama + modelo ligero (SSE) ----
  const handleOllamaSetup = async (
    request: { body?: unknown; headers: { origin?: string } },
    reply: { hijack: () => void; raw: NodeJS.WritableStream & { writeHead: (s: number, h: Record<string, string>) => void; on: (ev: string, cb: () => void) => void } },
  ) => {
    const body = (request.body ?? {}) as { model?: unknown };
    const requestedModel = typeof body.model === "string" && body.model.trim() ? body.model.trim() : "qwen3:4b";
    validateSettingsPatch({ ollamaModel: requestedModel });

    const origin = request.headers.origin;
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      ...(origin && allowedOrigins.has(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
    });

    const ac = new AbortController();
    raw.on("close", () => ac.abort());

    const emit = (ev: OllamaSetupEvent) => {
      if (!ac.signal.aborted) {
        raw.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
      }
    };

    await runOllamaSetup({
      model: requestedModel,
      settings: store.getSettings(),
      fetchImpl,
      signal: ac.signal,
      emit,
      onSuccess: (model) => {
        const saved = store.saveSettings({ ollamaModel: model });
        healthCache = null;
        return saved;
      },
    });
    raw.end();
  };

  app.post("/api/system/install-ollama", handleOllamaSetup);
  app.post("/api/system/setup-ollama", handleOllamaSetup);

  app.get("/api/metrics", async () => store.metrics());

  // ---- cuota en vivo de los CLI (solo bajo demanda, sin polling) ----
  app.get("/api/usage", async () => usage.getCached());
  app.post("/api/usage/refresh", async () => usage.refresh());

  // ---- catálogo de modelos de cada CLI, agrupado por familia (agy: en vivo con `agy models`; claude: sus alias) ----
  for (const agent of ["claude", "agy"] as const) {
    app.get(`/api/${agent}/models`, async (request) => {
      const refresh = (request.query as { refresh?: string }).refresh === "1";
      if (agent === "agy" && !resolveBinary("agy")) throw new HttpError(404, "`agy` no está en el PATH.");
      try {
        const families = await catalog.families(agent, refresh);
        return { families, models: families.flatMap((f) => f.variants.map((v) => ({ id: v.id, name: v.name }))) };
      } catch (err) {
        throw new HttpError(502, errorMessage(err));
      }
    });
  }

  // ---- proyectos ----
  app.get("/api/projects", async () => store.listProjects());

  app.post("/api/projects", async (request, reply) => {
    const body = (request.body ?? {}) as { path?: unknown; name?: unknown };
    if (typeof body.path !== "string" || !isAbsolute(body.path)) {
      throw new HttpError(400, "Indica la ruta absoluta de una carpeta local.");
    }
    let real: string;
    try {
      real = await realpath(body.path);
      if (!(await stat(real)).isDirectory()) throw new Error("no es una carpeta");
    } catch {
      throw new HttpError(400, "La ruta no existe o no es una carpeta.");
    }
    const existing = store.getProjectByPath(real);
    if (existing) {
      store.touchProject(existing.id);
      return existing;
    }
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 80) : basename(real) || real;
    const project = store.addProject(name, real);
    await bridge.ensure(real, name).catch((err) => app.log.warn(`ensure .plvsvltra falló: ${errorMessage(err)}`));
    return reply.status(201).send(project);
  });

  app.delete("/api/projects/:id", async (request, reply) => {
    const project = requireProject((request.params as { id: string }).id);
    if (turns.active()) throw new HttpError(409, "Hay una ejecución en curso.");
    store.deleteProject(project.id);
    return reply.status(204).send();
  });

  // ---- hilos ----
  app.get("/api/projects/:id/threads", async (request) => {
    return store.listThreads(requireProject((request.params as { id: string }).id).id);
  });

  app.post("/api/projects/:id/threads", async (request, reply) => {
    const project = requireProject((request.params as { id: string }).id);
    const body = (request.body ?? {}) as { title?: unknown; mode?: unknown; isolation?: unknown };
    const mode = (body.mode ?? "auto") as ThreadMode;
    if (!MODES.includes(mode)) throw new HttpError(400, "Modo no válido.");
    if (body.isolation !== undefined && body.isolation !== "project" && body.isolation !== "worktree") {
      throw new HttpError(400, "Aislamiento no válido.");
    }
    const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 120) : "Nuevo hilo";
    const id = randomUUID();

    if (body.isolation === "worktree") {
      if (!(await isGitRepo(project.path))) throw new HttpError(400, "El proyecto no es un repositorio git.");
      const worktreePath = join(dataDir, "worktrees", project.id, id);
      const branch = `plvsvltra/${id.slice(0, 8)}`;
      try {
        await addWorktree(project.path, worktreePath, branch);
      } catch (err) {
        throw new HttpError(400, errorMessage(err));
      }
      const thread = store.createThread({
        id,
        projectId: project.id,
        title,
        mode,
        isolation: "worktree",
        worktreePath,
        worktreeBranch: branch,
      });
      return reply.status(201).send(thread);
    }

    const thread = store.createThread({
      id,
      projectId: project.id,
      title,
      mode,
      isolation: "project",
      worktreePath: null,
      worktreeBranch: null,
    });
    return reply.status(201).send(thread);
  });

  app.patch("/api/threads/:id", async (request) => {
    const thread = requireThread((request.params as { id: string }).id);
    const body = (request.body ?? {}) as { title?: unknown; mode?: unknown };
    const patch: { title?: string; mode?: ThreadMode } = {};
    if (body.title !== undefined) {
      if (typeof body.title !== "string" || !body.title.trim()) throw new HttpError(400, "Título no válido.");
      patch.title = body.title.trim().slice(0, 120);
    }
    if (body.mode !== undefined) {
      if (!MODES.includes(body.mode as ThreadMode)) throw new HttpError(400, "Modo no válido.");
      patch.mode = body.mode as ThreadMode;
    }
    store.updateThread(thread.id, patch);
    return store.getThread(thread.id);
  });

  /**
   * Borra el hilo. Un worktree solo se elimina con ?removeWorktree=1, y si tiene cambios
   * sin confirmar hace falta además ?force=1: así nunca se pierde trabajo sin avisar.
   */
  app.delete("/api/threads/:id", async (request, reply) => {
    const thread = requireThread((request.params as { id: string }).id);
    const query = request.query as { removeWorktree?: string; force?: string };
    if (turns.active()?.threadId === thread.id) throw new HttpError(409, "El hilo tiene una ejecución en curso.");
    let keptWorktree: string | null = null;

    if (thread.isolation === "worktree" && thread.worktree_path) {
      if (query.removeWorktree === "1") {
        const project = requireProject(thread.project_id);
        const dirty = (await snapshot(thread.worktree_path)).files.length > 0;
        if (dirty && query.force !== "1") {
          throw new HttpError(409, "El worktree tiene cambios sin confirmar. Repite con force=1 para descartarlos.");
        }
        try {
          await removeWorktree(project.path, thread.worktree_path, query.force === "1");
        } catch (err) {
          throw new HttpError(500, errorMessage(err));
        }
      } else {
        keptWorktree = thread.worktree_path;
      }
    }
    store.deleteThread(thread.id);
    return reply.status(200).send({ deleted: true, keptWorktree });
  });

  app.get("/api/threads/:id/messages", async (request) => {
    return store.listMessages(requireThread((request.params as { id: string }).id).id);
  });

  // ---- turnos: iniciar, transmitir por SSE, cancelar ----
  app.post("/api/threads/:id/turns", async (request, reply) => {
    const threadId = requireThread((request.params as { id: string }).id).id;
    const body = (request.body ?? {}) as { prompt?: unknown; mode?: unknown; model?: unknown };
    if (typeof body.prompt !== "string") throw new HttpError(400, "Falta el prompt.");
    if (body.mode !== undefined && !MODES.includes(body.mode as ThreadMode)) throw new HttpError(400, "Modo no válido.");
    if (body.model !== undefined && body.model !== null && (typeof body.model !== "string" || !MODEL_ID.test(body.model))) {
      throw new HttpError(400, "Identificador de modelo no válido.");
    }
    const started = await turns.start({
      threadId,
      prompt: body.prompt,
      mode: body.mode as ThreadMode | undefined,
      model: (body.model as string | null | undefined) ?? null,
    });
    return reply.status(202).send(started);
  });

  app.get("/api/turns/active", async () => turns.active());

  app.post("/api/turns/:id/cancel", async (request) => {
    const cancelled = turns.cancel((request.params as { id: string }).id);
    if (!cancelled) throw new HttpError(404, "No hay un turno activo con ese id.");
    return { cancelled: true };
  });

  // Respuesta del usuario a una tarjeta de permiso: allow | deny.
  app.post("/api/turns/:id/permissions/:permissionId", async (request) => {
    const { id, permissionId } = request.params as { id: string; permissionId: string };
    const body = (request.body ?? {}) as { decision?: unknown };
    if (body.decision !== "allow" && body.decision !== "deny") {
      throw new HttpError(400, "decision debe ser \"allow\" o \"deny\".");
    }
    if (!turns.respondPermission(id, permissionId, body.decision)) {
      throw new HttpError(404, "Esa petición de permiso ya no está pendiente.");
    }
    return { decision: body.decision };
  });

  app.get("/api/turns/:id/events", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!turns.has(id)) throw new HttpError(404, "Turno no encontrado o caducado.");

    const query = request.query as { lastEventId?: string };
    const header = request.headers["last-event-id"];
    const afterId = Number(query.lastEventId ?? (Array.isArray(header) ? header[0] : header) ?? 0) || 0;

    const origin = request.headers.origin;
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      ...(origin && allowedOrigins.has(origin) ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {}),
    });
    raw.write("retry: 2000\n\n");

    const send = (e: { id: number; event: { type: string } }) => {
      raw.write(`id: ${e.id}\nevent: ${e.event.type}\ndata: ${JSON.stringify(e.event)}\n\n`);
      if (e.event.type === "done") raw.end();
    };
    const subscription = turns.subscribe(id, afterId, send);
    if (!subscription) {
      raw.end();
      return;
    }
    if (subscription.finished) {
      raw.end();
      return;
    }
    const heartbeat = setInterval(() => raw.write(": ping\n\n"), 15_000);
    raw.on("close", () => {
      clearInterval(heartbeat);
      subscription.unsubscribe();
    });
  });

  // ---- contexto compartido y git ----
  app.get("/api/projects/:id/context", async (request) => {
    const project = requireProject((request.params as { id: string }).id);
    await bridge.ensure(project.path, project.name);
    const [summary, state] = await Promise.all([bridge.readSummary(project.path), bridge.readState(project.path)]);
    return { summary, state };
  });

  app.put("/api/projects/:id/summary", async (request) => {
    const project = requireProject((request.params as { id: string }).id);
    const body = (request.body ?? {}) as { content?: unknown };
    if (typeof body.content !== "string" || body.content.length > 200_000) {
      throw new HttpError(400, "Contenido de SUMMARY.md no válido.");
    }
    await bridge.ensure(project.path, project.name);
    await bridge.writeSummary(project.path, body.content);
    return { ok: true };
  });

  app.patch("/api/projects/:id/state", async (request) => {
    const project = requireProject((request.params as { id: string }).id);
    const body = (request.body ?? {}) as { goal?: unknown; decisions?: unknown };
    const patch: { goal?: string; decisions?: string[] } = {};
    if (body.goal !== undefined) {
      if (typeof body.goal !== "string") throw new HttpError(400, "Objetivo no válido.");
      patch.goal = body.goal;
    }
    if (body.decisions !== undefined) {
      if (!Array.isArray(body.decisions) || body.decisions.some((d) => typeof d !== "string")) {
        throw new HttpError(400, "Decisiones no válidas.");
      }
      patch.decisions = body.decisions as string[];
    }
    await bridge.ensure(project.path, project.name);
    return bridge.patchState(project.path, patch);
  });

  app.get("/api/threads/:id/git", async (request) => {
    const { cwd } = threadCwd((request.params as { id: string }).id);
    return snapshot(cwd);
  });

  // Abre un archivo del hilo con la app por defecto del sistema. Solo dentro de su carpeta de trabajo.
  app.post("/api/threads/:id/open-file", async (request) => {
    const { cwd } = threadCwd((request.params as { id: string }).id);
    const body = (request.body ?? {}) as { path?: unknown };
    if (typeof body.path !== "string" || body.path.length === 0 || body.path.length > 500) {
      throw new HttpError(400, "Ruta no válida.");
    }
    const root = await realpath(cwd);
    const target = await realpath(resolve(root, body.path)).catch(() => null);
    if (!target) throw new HttpError(404, "No existe: {path}", { path: body.path });
    const rel = relative(root, target);
    if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new HttpError(403, "El archivo está fuera de la carpeta del proyecto.");
    }
    if (!(await stat(target)).isFile()) throw new HttpError(400, "No es un archivo.");
    const reveal = !OPENABLE_EXT.test(target);
    openWithSystem(target, reveal);
    return { opened: rel, revealed: reveal };
  });

  app.get("/api/projects/:id/git", async (request) => {
    return snapshot(requireProject((request.params as { id: string }).id).path);
  });

  // La respuesta SSE hijacked no pasa por el manejador de errores: se evita dejar sockets colgados.
  app.addHook("onClose", async () => {
    await turns.shutdown();
  });

  return { app, turns, bridge };
}
