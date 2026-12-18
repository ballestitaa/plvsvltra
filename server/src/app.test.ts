import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { openDatabase } from "@plvsvltra/db";
import { buildApp, OPENABLE_EXT, type BuiltApp } from "./app.js";
import { git } from "./git.js";
import { Store } from "./store.js";
import { getFreePort, makeFakeCli, makeTempDir } from "./testUtils.js";

const ECHO_CLAUDE = `
let input = "";
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
  const text = "ECHO:" + input;
  out({ type: "system", model: "fake-claude" });
  out({ type: "stream_event", event: { type: "message_start" } });
  out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
  out({ type: "assistant", message: { content: [{ type: "text", text }] } });
  out({ type: "result", subtype: "success", is_error: false, result: text, duration_ms: 5, usage: { input_tokens: 100, output_tokens: 25 } });
});
`;

let built: BuiltApp;
let base: string;
let port: number;
let projectDir: string;
let store: Store;

async function api<T>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : null) as T };
}

interface Frame {
  id: number;
  event: string;
  data: Record<string, unknown>;
}

async function readEvents(turnId: string): Promise<Frame[]> {
  const res = await fetch(`${base}/api/turns/${turnId}/events`);
  assert.equal(res.headers.get("content-type")?.startsWith("text/event-stream"), true);
  const text = await res.text();
  return text
    .split("\n\n")
    .filter((f) => f.includes("event:"))
    .map((frame) => {
      const get = (k: string) => frame.split("\n").find((l) => l.startsWith(`${k}:`))?.slice(k.length + 1).trim() ?? "";
      return { id: Number(get("id")), event: get("event"), data: JSON.parse(get("data")) as Record<string, unknown> };
    });
}

before(async () => {
  const dataDir = makeTempDir("plvsvltra-data-");
  const binDir = makeTempDir("plvsvltra-bin-");
  projectDir = makeTempDir("plvsvltra-proj-");
  await git(projectDir, ["init", "-q"]);
  await git(projectDir, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-q", "-m", "init"]);

  const fakeClaude = makeFakeCli(binDir, "claude", ECHO_CLAUDE);
  port = await getFreePort();
  store = new Store(openDatabase(":memory:"));
  const ollamaDown = (async () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  }) as unknown as typeof fetch;

  built = buildApp({
    store,
    dataDir,
    port,
    webPort: 5173,
    fetchImpl: ollamaDown,
    resolveBinary: (name) => (name === "claude" ? fakeClaude : null),
    probeClaudeUsage: async () => ({
      agent: "claude",
      available: true,
      ok: true,
      stale: false,
      planOrModel: "Claude Pro",
      remainingPercent: 91,
      sessionUsedPercent: 9,
      sessionRemainingPercent: 91,
      sessionResetText: "11:00pm",
      weeklyUsedPercent: 4,
      weeklyRemainingPercent: 96,
      weeklyResetText: "Dec 19",
      resetText: "11:00pm",
      buckets: [],
      groups: [],
      rawOutput: "Current session\n9% used",
      error: null,
      checkedAt: Date.now(),
    }),
    killGraceMs: 300,
  });
  await built.app.listen({ host: "127.0.0.1", port });
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  await built.app.close();
});

test("flujo completo: Ollama caído → fallback, SSE unificado, memoria compartida", async () => {
  // El fallback apunta a claude para poder usar el CLI falso (agy lo usaría por defecto).
  const settings = await api<{ fallbackAgent: string }>("PUT", "/api/settings", { fallbackAgent: "claude", routerBackend: "ollama", permissionPolicy: "auto" });
  assert.equal(settings.json.fallbackAgent, "claude");

  const project = (await api<{ id: string }>("POST", "/api/projects", { path: projectDir })).json;
  const thread = (await api<{ id: string }>("POST", `/api/projects/${project.id}/threads`, {})).json;

  const started = await api<{ turnId: string }>("POST", `/api/threads/${thread.id}/turns`, {
    prompt: "primera pregunta",
    mode: "auto",
  });
  assert.equal(started.status, 202);

  const frames = await readEvents(started.json.turnId);
  const types = frames.map((f) => f.event);
  assert.equal(types[0], "routing");
  assert.equal(types[1], "route");
  assert.equal(types.at(-1), "done");
  assert.equal(types.filter((t) => t === "done").length, 1);
  assert.deepEqual(
    frames.map((f) => f.id),
    frames.map((_, i) => i + 1),
  );

  const route = frames[1]?.data as { agent: string; source: string; reason: string };
  assert.equal(route.agent, "claude");
  assert.equal(route.source, "fallback");
  assert.match(route.reason, /Ollama/);

  const done = frames.at(-1)?.data as { status: string; content: string };
  assert.equal(done.status, "done");
  assert.match(done.content, /^ECHO:/);
  assert.match(done.content, /primera pregunta/);

  // Persistencia: el mensaje del asistente guarda agente, modelo y motivo de ruta.
  const messages = (await api<{ role: string; agent: string | null; route_source: string | null; status: string }[]>(
    "GET",
    `/api/threads/${thread.id}/messages`,
  )).json;
  const assistant = messages.find((m) => m.role === "assistant");
  assert.deepEqual([assistant?.agent, assistant?.route_source, assistant?.status], ["claude", "fallback", "done"]);

  // Memoria compartida creada y actualizada.
  assert.equal(existsSync(join(projectDir, ".plvsvltra", "state.json")), true);
  const ctx = (await api<{ summary: string; state: { goal: string; lastRun: { agent: string } } }>(
    "GET",
    `/api/projects/${project.id}/context`,
  )).json;
  assert.equal(ctx.state.goal, "primera pregunta");
  assert.equal(ctx.state.lastRun.agent, "claude");
  assert.match(ctx.summary, /Objetivo actual: primera pregunta/);

  // El usuario edita SUMMARY.md a mano: la edición debe sobrevivir al siguiente turno.
  await api("PUT", `/api/projects/${project.id}/summary`, { content: `${ctx.summary}\nNOTA-MANUAL-NO-BORRAR\n` });

  const second = await api<{ turnId: string }>("POST", `/api/threads/${thread.id}/turns`, {
    prompt: "segunda pregunta",
    mode: "claude",
  });
  const frames2 = await readEvents(second.json.turnId);
  const route2 = frames2.find((f) => f.event === "route")?.data as { source: string };
  assert.equal(route2.source, "forced");

  // El prompt del segundo turno incluyó SUMMARY.md + el turno anterior (el CLI falso lo devuelve en eco).
  const content2 = (frames2.at(-1)?.data as { content: string }).content;
  assert.match(content2, /\[Contexto compartido del proyecto/);
  assert.match(content2, /NOTA-MANUAL-NO-BORRAR/);
  assert.match(content2, /Usuario: primera pregunta/);
  assert.match(content2, /\[Petición actual\]\nsegunda pregunta/);

  const ctx2 = (await api<{ summary: string }>("GET", `/api/projects/${project.id}/context`)).json;
  assert.match(ctx2.summary, /NOTA-MANUAL-NO-BORRAR/);
  assert.match(ctx2.summary, /Objetivo actual: segunda pregunta/);

  // Métricas de latencia registradas.
  const metrics = (await api<{ agent: string; runs: number }[]>("GET", "/api/metrics")).json;
  assert.equal(metrics.find((m) => m.agent === "claude")?.runs, 2);
});

test("solo un turno a la vez y agente ausente del PATH da error claro", async () => {
  const project = (await api<{ id: string }>("POST", "/api/projects", { path: projectDir })).json;
  const thread = (await api<{ id: string }>("POST", `/api/projects/${project.id}/threads`, {})).json;

  // agy no está "instalado" en este entorno de prueba.
  const started = await api<{ turnId: string }>("POST", `/api/threads/${thread.id}/turns`, {
    prompt: "hola",
    mode: "agy",
  });
  const frames = await readEvents(started.json.turnId);
  const done = frames.at(-1)?.data as { status: string; error: string };
  assert.equal(done.status, "error");
  assert.match(done.error, /agy.*PATH/);

  // Ya terminó, así que se puede lanzar otro; pero dos a la vez no.
  const first = await api<{ turnId: string }>("POST", `/api/threads/${thread.id}/turns`, { prompt: "uno", mode: "claude" });
  const clash = await api<{ error: string }>("POST", `/api/threads/${thread.id}/turns`, { prompt: "dos", mode: "claude" });
  assert.equal(clash.status, 409);
  await readEvents(first.json.turnId);

  // Dos peticiones simultáneas: solo una puede arrancar (antes ambas pasaban el chequeo).
  const race = await Promise.all([
    api("POST", `/api/threads/${thread.id}/turns`, { prompt: "a", mode: "claude" }),
    api("POST", `/api/threads/${thread.id}/turns`, { prompt: "b", mode: "claude" }),
  ]);
  assert.deepEqual(race.map((r) => r.status).sort(), [202, 409]);
  await readEvents((race.find((r) => r.status === 202)!.json as { turnId: string }).turnId);
});

test("rechaza hosts y orígenes ajenos (anti DNS-rebinding / CSRF)", async () => {
  const badHost = await built.app.inject({ method: "GET", url: "/api/projects", headers: { host: "evil.example:80" } });
  assert.equal(badHost.statusCode, 403);
  const badOrigin = await built.app.inject({
    method: "POST",
    url: "/api/projects",
    headers: { host: `127.0.0.1:${port}`, origin: "https://evil.example" },
    payload: { path: projectDir },
  });
  assert.equal(badOrigin.statusCode, 403);
});

test("valida ajustes: Ollama solo en loopback y sin bypassPermissions", async () => {
  const remote = await api("PUT", "/api/settings", { ollamaUrl: "http://example.com:11434" });
  assert.equal(remote.status, 400);
  const bypass = await api("PUT", "/api/settings", { claudePermissionMode: "bypassPermissions" });
  assert.equal(bypass.status, 400);
});

test("worktree: crea rama aislada y no borra trabajo sin confirmar", async () => {
  const project = (await api<{ id: string }>("POST", "/api/projects", { path: projectDir })).json;
  const created = await api<{ id: string; worktree_path: string; worktree_branch: string }>(
    "POST",
    `/api/projects/${project.id}/threads`,
    { isolation: "worktree" },
  );
  assert.equal(created.status, 201);
  assert.equal(existsSync(created.json.worktree_path), true);
  assert.match(created.json.worktree_branch, /^plvsvltra\//);

  // Sin removeWorktree el directorio se conserva.
  const kept = await api<{ keptWorktree: string | null }>("DELETE", `/api/threads/${created.json.id}`);
  assert.equal(kept.json.keptWorktree, created.json.worktree_path);
  assert.equal(existsSync(created.json.worktree_path), true);
});

test("endpoints /api/usage y /api/usage/refresh devuelven caché, refrescan bajo demanda y suman tokens de runs", async () => {
  const cached = await api<{ checkedAt: number | null; runs: { claude: { totalTokens: number } } }>("GET", "/api/usage");
  assert.equal(cached.status, 200);
  assert.equal(cached.json.checkedAt, null);
  assert.equal(cached.json.runs.claude.totalTokens >= 250, true);

  const live = await api<{
    checkedAt: number | null;
    claude: { ok: boolean; remainingPercent: number | null };
    agy: { available: boolean; ok: boolean };
  }>("POST", "/api/usage/refresh");
  assert.equal(live.status, 200);
  assert.notEqual(live.json.checkedAt, null);
  assert.equal(live.json.claude.ok, true);
  assert.equal(live.json.claude.remainingPercent, 91);
  assert.equal(live.json.agy.available, false);
});

test("open-file: solo documentos y medios se abren; scripts y accesos directos solo se muestran en su carpeta", () => {
  for (const ok of ["a.md", "foto.PNG", "informe.pdf", "datos.csv", "x/y/z.docx"]) assert.equal(OPENABLE_EXT.test(ok), true, ok);
  for (const bad of ["a.js", "a.jse", "a.py", "a.pyw", "a.url", "a.html", "a.svg", "a.exe", "a.cpl", "a.msc", "a.scf", "a.pif", "a.docm", "noext"]) {
    assert.equal(OPENABLE_EXT.test(bad), false, bad);
  }
});

test("los errores de validación llevan el mensaje traducible con sus parámetros", async () => {
  const bad = await api<{ error: string; msg: { key: string; params: { key: string; reason: { key: string; params: { min: number; max: number } } } } }>(
    "PUT",
    "/api/settings",
    { runTimeoutSec: 1 },
  );
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error, "Ajuste runTimeoutSec: debe ser un entero entre 5 y 7200");
  assert.equal(bad.json.msg.key, "Ajuste {key}: {reason}");
  assert.deepEqual(bad.json.msg.params.reason.params, { min: 5, max: 7200 });
});
