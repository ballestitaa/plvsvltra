import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { AUTO_END, AUTO_START, ContextBridge, extractDecisions } from "./contextBridge.js";
import { git } from "./git.js";
import { makeTempDir } from "./testUtils.js";

test("afterTurn combina git real con el resumen y conserva notas manuales", async () => {
  const dir = makeTempDir();
  await git(dir, ["init", "-q"]);
  await git(dir, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-q", "-m", "init"]);
  await writeFile(join(dir, "nuevo.ts"), "export {};\n");

  const bridge = new ContextBridge();
  await bridge.ensure(dir, "demo");
  const base = await bridge.readSummary(dir);
  await bridge.writeSummary(dir, `${base}\nMi nota\n`);

  const { state } = await bridge.afterTurn({
    projectPath: dir,
    projectName: "demo",
    cwd: dir,
    threadId: "t1",
    agent: "agy",
    model: null,
    status: "done",
    prompt: "crear nuevo.ts",
    answer: "Creado.\n\nDecisión: usar ESM.",
    durationMs: 10,
  });

  assert.deepEqual(state.modifiedFiles, ["?? nuevo.ts"]);
  assert.deepEqual(state.decisions, ["usar ESM."]);

  const summary = await readFile(join(dir, ".plvsvltra", "SUMMARY.md"), "utf8");
  assert.match(summary, /Mi nota/);
  assert.match(summary, /\?\? nuevo\.ts/);
  assert.match(summary, /Último agente: agy/);
  assert.equal(summary.split(AUTO_START).length, 2);
  assert.equal(summary.split(AUTO_END).length, 2);

  // .plvsvltra queda fuera de git sin tocar el .gitignore del usuario.
  const status = await git(dir, ["status", "--porcelain"]);
  assert.doesNotMatch(status.stdout, /\.plvsvltra/);
});

test("si el usuario reescribe SUMMARY.md sin marcadores, el bloque auto se añade al final", async () => {
  const dir = makeTempDir();
  const bridge = new ContextBridge();
  await bridge.ensure(dir, "demo");
  await bridge.writeSummary(dir, "# Mío\nTexto libre\n");
  await bridge.afterTurn({
    projectPath: dir, projectName: "demo", cwd: dir, threadId: "t", agent: "claude", model: "sonnet",
    status: "done", prompt: "x", answer: "ok", durationMs: 1,
  });
  const summary = await readFile(join(dir, ".plvsvltra", "SUMMARY.md"), "utf8");
  assert.match(summary, /^# Mío\nTexto libre/);
  assert.match(summary, /no es un repositorio git/);
});

test("buildPrompt incluye resumen, últimos turnos y la petición", () => {
  const bridge = new ContextBridge();
  const prompt = bridge.buildPrompt({
    summary: "RESUMEN",
    turns: [
      { role: "user", agent: null, content: "pregunta previa" },
      { role: "assistant", agent: "agy", content: "respuesta previa" },
    ],
    prompt: "ahora esto",
  });
  assert.match(prompt, /RESUMEN/);
  assert.match(prompt, /Usuario: pregunta previa/);
  assert.match(prompt, /Asistente \(agy\): respuesta previa/);
  assert.match(prompt, /\[Petición actual\]\nahora esto$/);
  // Sin contexto previo, el prompt va tal cual.
  assert.equal(bridge.buildPrompt({ summary: "", turns: [], prompt: "solo" }), "solo");
});

test("extractDecisions reconoce variantes de la línea Decisión", () => {
  const found = extractDecisions("- **Decisión:** usar Fastify\nDecision técnica: SQLite\nnada");
  assert.deepEqual(found, ["usar Fastify", "SQLite"]);
});
