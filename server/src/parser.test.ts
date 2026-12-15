import assert from "node:assert/strict";
import { test } from "node:test";
import type { StreamEvent } from "./events.js";
import { StreamJsonNormalizer } from "./parser.js";
import { AGY_STREAM, CLAUDE_STREAM } from "./testUtils.js";

function run(lines: readonly unknown[], chunkSize?: number): { events: StreamEvent[]; n: StreamJsonNormalizer } {
  const n = new StreamJsonNormalizer();
  const data = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
  const events: StreamEvent[] = [];
  if (chunkSize) {
    for (let i = 0; i < data.length; i += chunkSize) events.push(...n.push(data.slice(i, i + chunkSize)));
  } else {
    events.push(...n.push(data));
  }
  events.push(...n.flush());
  return { events, n };
}

/**
 * Proyección estable de los eventos para comparar dialectos. Los deltas de texto consecutivos se
 * funden: Claude emite fragmentos y agy puede emitir mensajes completos, pero el texto resultante
 * y el orden de herramientas deben coincidir.
 */
function shape(events: StreamEvent[]): unknown[] {
  const out: unknown[][] = [];
  for (const e of events) {
    if (e.type === "meta" || e.type === "usage") continue;
    if (e.type === "text") {
      const last = out.at(-1);
      if (last?.[0] === "text") last[1] = `${last[1] as string}${e.text}`;
      else out.push(["text", e.text]);
    } else if (e.type === "tool") out.push(["tool", e.id, e.name, e.summary]);
    else if (e.type === "tool_result") out.push(["tool_result", e.id, e.ok]);
    else out.push([e.type]);
  }
  return out;
}

test("claude y agy producen la misma secuencia de eventos de contenido", () => {
  const claude = run(CLAUDE_STREAM);
  const agy = run(AGY_STREAM);
  assert.deepEqual(shape(claude.events), shape(agy.events));
  assert.equal(claude.n.text, "Hola mundo.\n\nListo.");
  assert.equal(agy.n.text, claude.n.text);
});

test("no duplica texto cuando hay parciales y mensaje completo", () => {
  const { n } = run(CLAUDE_STREAM);
  assert.equal(n.text.split("Hola mundo.").length - 1, 1);
});

test("tolera fragmentos partidos en mitad de una línea", () => {
  const whole = run(CLAUDE_STREAM);
  const chunked = run(CLAUDE_STREAM, 7);
  assert.deepEqual(shape(chunked.events), shape(whole.events));
});

test("captura métricas y error del resultado", () => {
  const ok = run(CLAUDE_STREAM);
  assert.equal(ok.n.resultInfo?.isError, false);
  assert.equal(ok.n.resultInfo?.costUsd, 0.001);

  const bad = run([{ type: "result", subtype: "error_during_execution", is_error: true, result: "boom" }]);
  assert.equal(bad.n.resultInfo?.isError, true);
  assert.equal(bad.n.reportedError, "boom");
});

test("el texto plano y los formatos desconocidos no se pierden en silencio", () => {
  const plain = new StreamJsonNormalizer();
  plain.push("hola\n");
  assert.equal(plain.text, "hola\n");

  const odd = run([{ type: "algo_raro", x: 1 }]);
  assert.equal(odd.n.text, "");
  assert.equal(odd.n.unrecognized, 1);
});

test("agy stream-json real: init, step_update con text_delta y result envuelto", () => {
  const lines = [
    { event: "init", conversation_id: "c1", init: { model: "gemini-4-hydrogen-medium", cwd: "C:\\x", tools: [] } },
    { event: "step_update", step_update: { step_index: 0, state: "DONE", step_type: "user_input" } },
    { event: "step_update", step_update: { step_index: 1, state: "ACTIVE", step_type: "agent_response", text_delta: "¡Hola! ¿En qué te pue" } },
    {
      event: "step_update",
      step_update: { step_index: 1, state: "DONE", step_type: "agent_response", text_delta: "do ayudar hoy?\n", duration_seconds: 1.6, usage: { input_tokens: 11330, output_tokens: 35, thinking_tokens: 23, total_tokens: 11365 } },
    },
    {
      event: "result",
      result: { status: "SUCCESS", response: "¡Hola! ¿En qué te puedo ayudar hoy?\n", duration_seconds: 1.68, usage: { input_tokens: 11330, output_tokens: 35, thinking_tokens: 23, total_tokens: 11365 } },
    },
  ];
  const { events, n } = run(lines);
  assert.deepEqual(events.filter((e) => e.type === "meta"), [{ type: "meta", model: "gemini-4-hydrogen-medium" }]);
  assert.equal(n.text, "¡Hola! ¿En qué te puedo ayudar hoy?\n");
  assert.equal(n.resultInfo?.isError, false);
  assert.equal(n.resultInfo?.totalTokens, 11365);
  assert.equal(n.unrecognized, 0);
});

test("agy result con status distinto de SUCCESS es error", () => {
  const { n } = run([{ event: "result", result: { status: "FAILED", response: "" } }]);
  assert.equal(n.resultInfo?.isError, true);
});

test("agy real con herramienta denegada: tool, tool_result con error, aviso jetski fuera del texto y error explícito", () => {
  const lines: unknown[] = [
    { event: "step_update", step_update: { step_index: 2, state: "ACTIVE", step_type: "tool", tool_name: "run_command", tool_info: { name: "run_command", parameters: { CommandLine: "Get-ChildItem" } } } },
    { event: "step_update", step_update: { step_index: 2, state: "ERROR", step_type: "tool", tool_name: "run_command", duration_seconds: 0.2, tool_info: { name: "run_command", parameters: { CommandLine: "Get-ChildItem" }, error: { type: "TOOL_ERROR", message: "user denied permission" } } } },
    { event: "result", result: { status: "SUCCESS", response: "", denied_actions: [{ action: "command", display_name: "Bash" }] } },
  ];
  const raw = lines.map((l) => JSON.stringify(l)).join("\n") + "\njetski: no output produced — a tool required the \"command\" permission\n";
  const n = new StreamJsonNormalizer();
  const events = [...n.push(raw), ...n.flush()];
  assert.equal(events.find((e) => e.type === "tool")?.type, "tool");
  const toolResult = events.find((e) => e.type === "tool_result") as { ok: boolean; summary: string } | undefined;
  assert.equal(toolResult?.ok, false);
  assert.match(toolResult?.summary ?? "", /user denied permission/);
  assert.ok(events.some((e) => e.type === "stderr" && /jetski:/.test(e.text)));
  assert.equal(n.text, "");
  assert.match(n.reportedError ?? "", /Bash.*permiso denegado/);
});
