import assert from "node:assert/strict";
import { test } from "node:test";
import { applyEvent, newLiveTurn } from "../src/lib/stream";
import { setLang, t } from "../src/lib/i18n";
import { EN } from "../src/lib/i18nEn";
import type { StreamEvent } from "../src/types";

test("applyEvent reconstruye un turno completo solo a partir de eventos", () => {
  const events: StreamEvent[] = [
    { type: "routing" },
    { type: "route", agent: "claude", modelHint: "balanced", model: "sonnet", source: "forced", reason: "r", routerMs: 3, effort: null },
    { type: "text", text: "Hola " },
    { type: "text", text: "mundo" },
    { type: "tool", id: "t1", name: "Bash", summary: "ls" },
    { type: "tool_result", id: "t1", ok: true, summary: "ok" },
    { type: "permission", id: "p1", tool: "Bash", summary: "rm", kind: null },
    { type: "permission_resolved", id: "p1", decision: "deny" },
    { type: "usage", durationMs: 5, costUsd: 0.02 },
    { type: "done", status: "done", content: "Hola mundo!", error: null, exitCode: 0, signal: null, totalMs: 9 },
  ] as StreamEvent[];
  const s = events.reduce(applyEvent, newLiveTurn("turn", "thread", "msg"));
  assert.equal(s.phase, "finished");
  assert.equal(s.agent, "claude");
  assert.equal(s.model, "sonnet");
  assert.equal(s.text, "Hola mundo!"); // el `done` trae el texto final y manda
  assert.deepEqual(s.tools.map((x) => [x.id, x.status]), [["t1", "ok"]]);
  assert.deepEqual(s.permissions.map((x) => x.state), ["deny"]);
  assert.equal(s.costUsd, 0.02);
});

test("stderr se recorta a los últimos 4000 caracteres", () => {
  const s = applyEvent(newLiveTurn("a", "b", "c"), { type: "stderr", text: "x".repeat(5000) });
  assert.equal(s.stderr.length, 4000);
});

test("i18n: sustituye variables y cae al español si no hay traducción", () => {
  setLang("en");
  assert.equal(t("texto sin traducir {n}", { n: 3 }), "texto sin traducir 3");
  assert.equal(t("Nuevo hilo"), EN["Nuevo hilo"]);
  setLang("es");
  assert.equal(t("Nuevo hilo"), "Nuevo hilo");
});
