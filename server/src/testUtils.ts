import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function makeTempDir(prefix = "plvsvltra-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** Línea NDJSON de Claude Code con --include-partial-messages. */
export const CLAUDE_STREAM = [
  { type: "system", subtype: "init", model: "claude-sonnet-test" },
  { type: "stream_event", event: { type: "message_start" } },
  { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hola " } } },
  { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "mundo." } } },
  {
    type: "assistant",
    message: {
      content: [
        { type: "text", text: "Hola mundo." },
        { type: "tool_use", id: "t1", name: "Read", input: { file_path: "a.ts" } },
      ],
    },
  },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok", is_error: false }] } },
  { type: "stream_event", event: { type: "message_start" } },
  { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Listo." } } },
  { type: "assistant", message: { content: [{ type: "text", text: "Listo." }] } },
  { type: "result", subtype: "success", is_error: false, result: "Listo.", duration_ms: 12, total_cost_usd: 0.001 },
];

/** Mismo contenido en el dialecto genérico (sin parciales, mensajes completos). */
export const AGY_STREAM = [
  { type: "system", model: "gemini-test" },
  { type: "assistant", message: { content: [{ type: "text", text: "Hola mundo." }, { type: "tool_use", id: "t1", name: "Read", input: { file_path: "a.ts" } }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } },
  { type: "assistant", message: { content: "Listo." } },
  { type: "result", result: "Listo.", duration_ms: 12 },
];

/**
 * Crea un "binario" falso para los tests. Es un script de Node; en Windows se envuelve en un
 * .cmd (igual que los shims de npm de `claude`), en POSIX en un script con shebang.
 * Devuelve la ruta que se pasaría como binario resuelto.
 */
export function makeFakeCli(dir: string, name: string, scriptBody: string): string {
  const script = join(dir, `${name}.js`);
  writeFileSync(script, scriptBody, "utf8");
  if (process.platform === "win32") {
    const shim = join(dir, `${name}.cmd`);
    writeFileSync(shim, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`, "utf8");
    return shim;
  }
  const shim = join(dir, name);
  writeFileSync(shim, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, "utf8");
  chmodSync(shim, 0o755);
  return shim;
}

/** Script de Node que emite un stream NDJSON y termina con el código indicado. */
export function streamScript(lines: readonly unknown[], exitCode = 0): string {
  return `
let input = "";
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  const lines = ${JSON.stringify(lines)};
  for (const l of lines) process.stdout.write(JSON.stringify(l) + "\\n");
  process.exit(${exitCode});
});
if (process.stdin.isTTY) process.stdin.emit("end");
`;
}
