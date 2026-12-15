import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { startRun } from "./cliRunner.js";
import type { StreamEvent } from "./events.js";
import { AGY_STREAM, CLAUDE_STREAM, makeTempDir, streamScript } from "./testUtils.js";
import { writeFileSync } from "node:fs";

function script(name: string, body: string): string {
  const path = join(makeTempDir(), `${name}.js`);
  writeFileSync(path, body, "utf8");
  return path;
}

async function runNode(agent: "claude" | "agy", scriptPath: string, extra: { timeoutMs?: number } = {}) {
  const events: StreamEvent[] = [];
  const handle = startRun(
    { agent, binaryPath: process.execPath, args: [scriptPath], cwd: process.cwd(), timeoutMs: extra.timeoutMs ?? 10_000, killGraceMs: 300 },
    (e) => events.push(e),
  );
  return { handle, events, result: handle.result };
}

test("claude y agy emiten el mismo SSE de contenido y terminan con done", async () => {
  const a = await runNode("claude", script("c", streamScript(CLAUDE_STREAM)));
  const b = await runNode("agy", script("a", streamScript(AGY_STREAM)));
  const [ra, rb] = await Promise.all([a.result, b.result]);

  assert.equal(ra.status, "done");
  assert.equal(rb.status, "done");
  assert.equal(ra.content, rb.content);
  assert.equal(ra.content, "Hola mundo.\n\nListo.");

  // Se funden los deltas de texto consecutivos: Claude emite fragmentos, agy puede emitir bloques.
  const types = (events: StreamEvent[]) =>
    events
      .map((e) => e.type)
      .filter((t) => t !== "meta" && t !== "usage")
      .filter((t, i, all) => !(t === "text" && all[i - 1] === "text"));
  assert.deepEqual(types(a.events), types(b.events));
  assert.equal(a.events.at(-1)?.type, "done");
  assert.equal(a.events.filter((e) => e.type === "done").length, 1);
});

test("código de salida distinto de 0 es error con el stderr", async () => {
  const body = `process.stderr.write("fallo de login"); process.exit(3);`;
  const r = await (await runNode("claude", script("fail", body))).result;
  assert.equal(r.status, "error");
  assert.equal(r.exitCode, 3);
  assert.match(r.error ?? "", /fallo de login/);
});

test("salida sin texto reconocible es error explícito, no una respuesta vacía", async () => {
  const r = await (await runNode("agy", script("odd", streamScript([{ type: "algo_raro" }])))).result;
  assert.equal(r.status, "error");
  assert.match(r.error ?? "", /formato desconocido/);
});

test("cancelar termina el proceso y marca cancelled", async () => {
  const body = `process.stdout.write(JSON.stringify({type:"text",text:"hola"})+"\\n"); setInterval(()=>{}, 1000);`;
  const run = await runNode("claude", script("hang", body));
  await new Promise((r) => setTimeout(r, 400));
  run.handle.cancel();
  const r = await run.result;
  assert.equal(r.status, "cancelled");
  assert.equal(run.events.at(-1)?.type, "done");
});

test("el timeout termina el proceso y marca timeout", async () => {
  const body = `setInterval(()=>{}, 1000);`;
  const r = await (await runNode("claude", script("slow", body), { timeoutMs: 300 })).result;
  assert.equal(r.status, "timeout");
  assert.match(r.error ?? "", /Tiempo límite/);
});

test("un binario inexistente devuelve error sin lanzar excepciones", async () => {
  const events: StreamEvent[] = [];
  const handle = startRun(
    { agent: "agy", binaryPath: join(makeTempDir(), "no-existe.exe"), args: [], cwd: process.cwd(), timeoutMs: 5000 },
    (e) => events.push(e),
  );
  const r = await handle.result;
  assert.equal(r.status, "error");
  assert.match(r.error ?? "", /No se pudo lanzar agy/);
});
