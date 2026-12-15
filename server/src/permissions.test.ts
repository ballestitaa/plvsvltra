import assert from "node:assert/strict";
import { test } from "node:test";
import { startAcpRun } from "./acpRunner.js";
import { startRun } from "./cliRunner.js";
import type { StreamEvent } from "./events.js";
import { PermissionBroker } from "./permissions.js";
import { makeFakeCli, makeTempDir } from "./testUtils.js";

/** Claude falso: pide permiso por stdin (control_request) y responde según la decisión recibida. */
const FAKE_CLAUDE_INTERACTIVE = `
let buf = "";
let asked = false;
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    const o = JSON.parse(line);
    if (o.type === "user" && !asked) {
      asked = true;
      out({ type: "system", subtype: "init", model: "fake-claude" });
      out({ type: "control_request", request_id: "req-1", request: { subtype: "can_use_tool", tool_name: "Bash", input: { command: "rm -rf build" } } });
    } else if (o.type === "control_response") {
      const r = o.response.response;
      const text = r.behavior === "allow" ? "PERMITIDO " + JSON.stringify(r.updatedInput) : "DENEGADO " + r.message;
      out({ type: "assistant", message: { content: [{ type: "text", text }] } });
      out({ type: "result", subtype: "success", is_error: false, result: text });
    }
  }
});
process.stdin.on("end", () => process.exit(0));
`;

function collect(events: StreamEvent[]) {
  return (e: StreamEvent) => events.push(e);
}

async function runClaude(decision: "allow" | "deny") {
  const dir = makeTempDir();
  const events: StreamEvent[] = [];
  const handle = startRun(
    {
      agent: "claude",
      binaryPath: makeFakeCli(dir, "claude", FAKE_CLAUDE_INTERACTIVE),
      args: [],
      stdin: `${JSON.stringify({ type: "user", message: { role: "user", content: "hola" } })}\n`,
      interactive: true,
      cwd: dir,
      timeoutMs: 15_000,
      killGraceMs: 300,
    },
    (e) => {
      events.push(e);
      if (e.type === "permission") setImmediate(() => handle.respondPermission(e.id, decision));
    },
  );
  return { result: await handle.result, events };
}

test("Claude: la tarjeta de permiso se aprueba y el CLI continúa", async () => {
  const { result, events } = await runClaude("allow");
  const ask = events.find((e) => e.type === "permission");
  assert.deepEqual(ask && ask.type === "permission" ? [ask.tool, ask.summary] : null, ["Bash", "rm -rf build"]);
  assert.equal(result.status, "done");
  assert.match(result.content, /PERMITIDO .*rm -rf build/);
  assert.deepEqual(
    events.filter((e) => e.type === "permission_resolved").map((e) => (e.type === "permission_resolved" ? e.decision : "")),
    ["allow"],
  );
});

test("Claude: denegar devuelve el motivo al CLI y el turno termina", async () => {
  const { result } = await runClaude("deny");
  assert.equal(result.status, "done");
  assert.match(result.content, /DENEGADO .*denegó/);
});

test("PermissionBroker: timeout deniega, responder dos veces no repite y cancelAll deniega lo pendiente", async () => {
  const events: StreamEvent[] = [];
  const answers: string[] = [];
  const broker = new PermissionBroker(collect(events), 40);
  broker.request("a", { tool: "Bash", summary: "x" }, (d) => answers.push(`a:${d}`));
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(answers, ["a:deny"]);
  assert.equal(broker.resolve("a", "allow"), false);

  const slow = new PermissionBroker(collect(events), 60_000);
  slow.request("b", { tool: "Edit", summary: "y" }, (d) => answers.push(`b:${d}`));
  slow.request("c", { tool: "Edit", summary: "z" }, (d) => answers.push(`c:${d}`));
  assert.equal(slow.resolve("b", "allow"), true);
  slow.cancelAll();
  assert.deepEqual(answers, ["a:deny", "b:allow", "c:deny"]);
  assert.equal(slow.size, 0);
});

/** agy falso en modo ACP: pide permiso para un comando y responde según la decisión. */
const FAKE_AGY_ACP = `
const fs = require("node:fs");
let buf = "";
const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\\n");
let promptId = null;
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    const m = JSON.parse(line);
    if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: 1 } });
    else if (m.method === "session/new") send({ id: m.id, result: { sessionId: "s1" } });
    else if (m.method === "session/set_model") { fs.appendFileSync(process.env.ACP_LOG, "model:" + m.params.modelId + "\\n"); send({ id: m.id, result: {} }); }
    else if (m.method === "session/prompt") {
      promptId = m.id;
      send({ method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "tool_call", toolCallId: "c1", title: "Get-ChildItem", kind: "execute", rawInput: { CommandLine: "Get-ChildItem" } } } });
      send({ id: 100, method: "session/request_permission", params: { sessionId: "s1", toolCall: { toolCallId: "c1", title: "Get-ChildItem", kind: "execute", rawInput: { CommandLine: "Get-ChildItem" } }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }] } });
    } else if (m.id === 100) {
      const chosen = m.result.outcome.optionId;
      send({ method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "tool_call_update", toolCallId: "c1", status: chosen === "allow" ? "completed" : "failed" } } });
      send({ method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "agent_message_chunk", messageId: "m1", content: { type: "text", text: "RESPUESTA " + chosen } } } });
      send({ id: promptId, result: { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } } });
    }
  }
});
process.stdin.on("end", () => process.exit(0));
`;

async function runAcp(decision: "allow" | "deny") {
  const dir = makeTempDir();
  const log = `${dir}/acp.log`;
  process.env.ACP_LOG = log;
  const events: StreamEvent[] = [];
  const handle = startAcpRun(
    {
      binaryPath: makeFakeCli(dir, "agy", FAKE_AGY_ACP),
      prompt: "lista los archivos",
      model: "gemini-4-neon-high",
      cwd: dir,
      timeoutMs: 15_000,
      autoApprove: false,
      killGraceMs: 300,
    },
    (e) => {
      events.push(e);
      if (e.type === "permission") setImmediate(() => handle.respondPermission(e.id, decision));
    },
  );
  return { result: await handle.result, events, log };
}

test("agy ACP: la tarjeta de permiso llega a la UI y la decisión vuelve a agy", async () => {
  const { result, events, log } = await runAcp("allow");
  const ask = events.find((e) => e.type === "permission");
  assert.deepEqual(ask && ask.type === "permission" ? [ask.tool, ask.summary, ask.kind] : null, ["Get-ChildItem", "Get-ChildItem", "execute"]);
  assert.equal(result.status, "done");
  assert.equal(result.content, "RESPUESTA allow");
  assert.equal(result.totalTokens, 15);
  assert.deepEqual(events.filter((e) => e.type === "tool_result").length, 1);
  const { readFileSync } = await import("node:fs");
  assert.match(readFileSync(log, "utf8"), /model:gemini-4-neon-high/);
});

test("agy ACP: denegar llega como rechazo y el turno termina", async () => {
  const { result } = await runAcp("deny");
  assert.equal(result.status, "done");
  assert.equal(result.content, "RESPUESTA deny");
});
