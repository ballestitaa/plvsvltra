import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { MemoryService, parseEntries, parseOps } from "./memory.js";
import { makeTempDir } from "./testUtils.js";

const long = "x".repeat(500);

test("parseOps ignora basura y valida campos", () => {
  assert.deepEqual(parseOps("no es json"), []);
  const ops = parseOps('ruido {"ops":[{"title":"A","text":"t","core":true},{"text":"sin título"},{"id":"m2","delete":true}]} fin');
  assert.equal(ops.length, 2);
  assert.equal(ops[0]?.core, true);
  assert.equal(ops[1]?.remove, true);
});

test("extrae, sobrescribe por id, y global solo si se pide expresamente", async () => {
  const data = makeTempDir();
  const proj = makeTempDir();
  let reply = '{"ops":[{"title":"Auth","text":"JWT en cookie","scope":"global"}]}';
  const mem = new MemoryService(data, async () => reply);

  await mem.afterTurn({ projectPath: proj, prompt: long, answer: long, status: "done" });
  let p = parseEntries(await readFile(mem.projectFile(proj), "utf8"));
  assert.equal(p[0]?.title, "¿Global? Auth"); // sin petición explícita se queda en el proyecto

  reply = '{"ops":[{"id":"m1","title":"Auth","text":"cambiado"}]}';
  await mem.afterTurn({ projectPath: proj, prompt: long, answer: long, status: "done" });
  p = parseEntries(await readFile(mem.projectFile(proj), "utf8"));
  assert.equal(p.length, 1); // sobrescrito, no duplicado
  assert.equal(p[0]?.text, "cambiado");

  reply = '{"ops":[{"title":"Idioma","text":"responder en español","scope":"global"}]}';
  await mem.afterTurn({ projectPath: proj, prompt: "recuerda: siempre en español", answer: "ok", status: "done" });
  assert.equal(parseEntries(await readFile(mem.globalFile(), "utf8"))[0]?.id, "g1");
});

test("turno trivial no llama al modelo; assemble pasa a núcleo + índice al superar el presupuesto", async () => {
  const data = makeTempDir();
  const proj = makeTempDir();
  let calls = 0;
  const mem = new MemoryService(data, async () => (calls++, '{"ops":[]}'));
  await mem.afterTurn({ projectPath: proj, prompt: "hola", answer: "hola", status: "done" });
  assert.equal(calls, 0);

  const big = Array.from({ length: 30 }, (_, i) => `## m${i + 1} · Tema ${i + 1}${i === 0 ? " [núcleo]" : ""}\n${"y".repeat(300)}\n`).join("\n");
  await mkdir(`${proj}/.plvsvltra`, { recursive: true });
  await writeFile(mem.projectFile(proj), big);
  const out = await mem.assemble(proj);
  assert.match(out, /- m5: Tema 5\n?$|- m5: Tema 5/);
  assert.ok(!out.includes("y".repeat(300).repeat(2)));
  assert.ok(out.includes("núcleo"));
});

test("un update sin core conserva el núcleo y la memoria global no se toca sin pedirlo", async () => {
  const data = makeTempDir();
  const proj = makeTempDir();
  let reply = '{"ops":[{"id":"g1","title":"Idioma","text":"inglés"},{"id":"g1","delete":true},{"id":"m1","text":"nuevo","title":"Estado"}]}';
  const mem = new MemoryService(data, async () => reply);
  await mkdir(join(proj, ".plvsvltra"), { recursive: true });
  await writeFile(mem.globalFile(), "## g1 · Idioma\nespañol\n");
  await writeFile(mem.projectFile(proj), "## m1 · Estado [núcleo]\nviejo\n");

  await mem.afterTurn({ projectPath: proj, prompt: long, answer: long, status: "done" });
  assert.equal(await readFile(mem.globalFile(), "utf8"), "## g1 · Idioma\nespañol\n");
  const p = parseEntries(await readFile(mem.projectFile(proj), "utf8"));
  assert.deepEqual(p.map((e) => [e.title, e.core]), [["¿Global? Idioma", false], ["Estado", true]].reverse());

  reply = '{"ops":[{"id":"g1","title":"Idioma","text":"inglés"}]}';
  await mem.afterTurn({ projectPath: proj, prompt: "recuerda: en todos los proyectos, inglés", answer: "ok", status: "done" });
  assert.equal(parseEntries(await readFile(mem.globalFile(), "utf8"))[0]?.text, "inglés");
});

test("lo escrito a mano sobrevive a la reescritura: preámbulo, BOM y recuerdos sin id", async () => {
  const data = makeTempDir();
  const proj = makeTempDir();
  const mem = new MemoryService(data, async () => '{"ops":[null,{"title":"Nuevo\\n## falso","text":"a\\n## b"}]}');
  await mkdir(join(proj, ".plvsvltra"), { recursive: true });
  await writeFile(mem.projectFile(proj), "\uFEFF# Mis notas\r\n\r\n## Usar tabs [núcleo]\r\nsiempre\r\n## m4 · Otro\r\nx\r\n");
  assert.match(await mem.assemble(proj), /m5: Usar tabs/);

  await mem.afterTurn({ projectPath: proj, prompt: long, answer: long, status: "done" });
  const md = await readFile(mem.projectFile(proj), "utf8");
  assert.ok(md.startsWith("# Mis notas\n\n"));
  assert.deepEqual(parseEntries(md).map((e) => e.id), ["m5", "m4", "m6"]);
});

test("si la memoria no se puede leer, falla en vez de darla por vacía", async () => {
  const data = makeTempDir();
  const mem = new MemoryService(data, null);
  await mkdir(mem.globalFile());
  await assert.rejects(mem.assemble(makeTempDir()));
});
