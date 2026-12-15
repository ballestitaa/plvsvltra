import type { StreamEvent } from "./events.js";

/**
 * Normalizador único de `--output-format stream-json` para `claude` y `agy`.
 *
 * Ambos CLI emiten NDJSON (un objeto JSON por línea). Este parser convierte cualquiera de los
 * dos dialectos a la misma secuencia de `StreamEvent`, de modo que el SSE hacia el frontend es
 * idéntico sin importar qué agente respondió.
 *
 * Dialectos admitidos:
 *  - Claude Code: `system`, `stream_event` (con --include-partial-messages), `assistant`, `user`, `result`.
 *  - Formato genérico (agy y otros): `text`/`content`/`delta`, `assistant`/`model` con `message.content`,
 *    `tool_use`/`tool_call`, `tool_result`, `result`/`final`, `error`.
 *  - Líneas que no son JSON se tratan como texto plano (por si un CLI ignora el formato).
 *
 * Lo que no se reconoce se cuenta en `unrecognized`, para que el runner pueda avisar en vez de
 * devolver una respuesta vacía en silencio.
 */

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const asStr = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const asNum = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

const SUMMARY_MAX = 160;

function truncate(text: string, max = SUMMARY_MAX): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const INPUT_KEYS = ["command", "CommandLine", "file_path", "Path", "TargetFile", "AbsolutePath", "path", "pattern", "url", "query", "description", "prompt"];

export function summarizeToolInput(input: unknown): string {
  if (typeof input === "string") return truncate(input);
  if (isObj(input)) {
    for (const key of INPUT_KEYS) {
      const v = asStr(input[key]);
      if (v) return truncate(v);
    }
    try {
      return truncate(JSON.stringify(input));
    } catch {
      return "";
    }
  }
  return "";
}

function blockText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => (isObj(b) ? (asStr(b.text) ?? "") : typeof b === "string" ? b : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

export interface ResultInfo {
  isError: boolean;
  text: string | null;
  durationMs: number | null;
  costUsd: number | null;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

/** Petición de permiso de Claude (`control_request` / `can_use_tool`) pendiente de respuesta. */
export interface ControlPermissionRequest {
  requestId: string;
  tool: string;
  input: unknown;
  summary: string;
}

export interface NormalizerHooks {
  onPermission?: (request: ControlPermissionRequest) => void;
  /** Claude retiró una petición que aún no se había respondido. */
  onPermissionCancelled?: (requestId: string) => void;
}

export class StreamJsonNormalizer {
  constructor(private readonly hooks: NormalizerHooks = {}) {}

  private buffer = "";
  private emitted = "";
  private sawDelta = false;
  private breakPending = false;
  private toolCounter = 0;
  private result: ResultInfo | null = null;
  private errorMessage: string | null = null;

  /** Líneas JSON válidas con un formato que no se supo interpretar. */
  unrecognized = 0;
  unrecognizedSample: string | null = null;

  /** Todo el texto emitido hasta ahora. */
  get text(): string {
    return this.emitted;
  }

  get resultInfo(): ResultInfo | null {
    return this.result;
  }

  /** Mensaje de un evento `error` del CLI, si lo hubo. */
  get reportedError(): string | null {
    return this.errorMessage;
  }

  push(chunk: string): StreamEvent[] {
    this.buffer += chunk;
    const out: StreamEvent[] = [];
    let index: number;
    while ((index = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, index).replace(/\r$/, "");
      this.buffer = this.buffer.slice(index + 1);
      this.line(line, out);
    }
    return out;
  }

  flush(): StreamEvent[] {
    const out: StreamEvent[] = [];
    if (this.buffer.trim()) this.line(this.buffer.replace(/\r$/, ""), out);
    this.buffer = "";
    return out;
  }

  private line(line: string, out: StreamEvent[]): void {
    if (!line.trim()) return;
    let parsed: unknown;
    if (line.trimStart().startsWith("{")) {
      try {
        parsed = JSON.parse(line);
      } catch {
        parsed = undefined;
      }
    }
    if (isObj(parsed)) {
      this.handle(parsed, line, out);
    } else if (/^\s*jetski:/i.test(line)) {
      // agy avisa así por stdout de cosas como permisos denegados en modo headless: es aviso, no respuesta.
      out.push({ type: "stderr", text: `${line}\n` });
    } else {
      this.emitText(`${line}\n`, out, false);
    }
  }

  private emitText(text: string, out: StreamEvent[], allowBreak = true): void {
    if (!text) return;
    let value = text;
    if (allowBreak && this.breakPending && this.emitted.length > 0) value = `\n\n${value}`;
    this.breakPending = false;
    this.emitted += value;
    out.push({ type: "text", text: value });
  }

  private unknown(line: string): void {
    this.unrecognized++;
    this.unrecognizedSample ??= truncate(line, 200);
  }

  private handle(o: Obj, raw: string, out: StreamEvent[]): void {
    // agy (stream-json) usa `event` en vez de `type`: {"event":"init","init":{"model":...}}.
    const type = asStr(o.type) ?? asStr(o.event);
    switch (type) {
      case "init": {
        const model = isObj(o.init) ? asStr(o.init.model) : undefined;
        if (model) out.push({ type: "meta", model });
        return;
      }
      case "step_update": {
        // agy: el texto de `agent_response` es contenido; los pasos `tool` son herramientas con su resultado.
        const step = isObj(o.step_update) ? o.step_update : {};
        const delta = asStr(step.text_delta);
        if (step.step_type === "agent_response" && delta) {
          this.sawDelta = true;
          this.emitText(delta, out);
        } else if (step.step_type === "tool") {
          this.emitAgyTool(step, out);
        }
        return;
      }
      case "control_request": {
        // Claude pide permiso para usar una herramienta; la respuesta la envía el runner por stdin.
        const request = isObj(o.request) ? o.request : {};
        const requestId = asStr(o.request_id);
        if (request.subtype === "can_use_tool" && requestId) {
          const tool = asStr(request.display_name) ?? asStr(request.tool_name) ?? "herramienta";
          this.hooks.onPermission?.({
            requestId,
            tool,
            input: request.input,
            summary: summarizeToolInput(request.input) || asStr(request.description) || "",
          });
        }
        return;
      }
      case "control_cancel_request": {
        const requestId = asStr(o.request_id);
        if (requestId) this.hooks.onPermissionCancelled?.(requestId);
        return;
      }
      case "control_response":
        return;
      case "system": {
        const model = asStr(o.model);
        if (model) out.push({ type: "meta", model });
        return;
      }
      case "stream_event":
        this.handleStreamEvent(o.event, out);
        return;
      case "assistant":
      case "model":
        this.handleMessage(isObj(o.message) ? o.message : o, out);
        return;
      case "message":
        if (o.role === "user") return;
        this.handleMessage(isObj(o.message) ? o.message : o, out);
        return;
      case "user":
        this.handleUser(isObj(o.message) ? o.message : o, out);
        return;
      case "tool_use":
      case "tool_call":
      case "tool":
        this.emitTool(o, out);
        return;
      case "tool_result":
        this.emitToolResult(o, out);
        return;
      case "result":
      case "final":
      case "done":
        this.handleResult(o, out);
        return;
      case "error": {
        const message = asStr(o.message) ?? asStr(o.error) ?? (isObj(o.error) ? asStr(o.error.message) : undefined);
        this.errorMessage = message ?? "El CLI reportó un error.";
        return;
      }
      case "text":
      case "content":
      case "token":
      case "delta":
      case "message_delta":
      case "content_block_delta": {
        const text =
          asStr(o.text) ?? asStr(o.content) ?? (typeof o.delta === "string" ? o.delta : undefined) ??
          (isObj(o.delta) ? asStr(o.delta.text) : undefined);
        if (text !== undefined) {
          this.sawDelta = true;
          this.emitText(text, out);
        } else {
          this.unknown(raw);
        }
        return;
      }
      case undefined: {
        const text = asStr(o.text);
        if (text !== undefined) this.emitText(text, out);
        else this.unknown(raw);
        return;
      }
      default:
        // Tipos informativos conocidos (rate_limit_event, hooks...) se ignoran sin contarlos.
        if (!/^(rate_limit|hook|status|log|debug|ping|heartbeat|progress|usage|session)/.test(type ?? "")) {
          this.unknown(raw);
        }
    }
  }

  private handleStreamEvent(event: unknown, out: StreamEvent[]): void {
    if (!isObj(event)) return;
    if (event.type === "message_start") {
      this.sawDelta = false;
      return;
    }
    if (event.type === "content_block_delta" && isObj(event.delta) && event.delta.type === "text_delta") {
      const text = asStr(event.delta.text);
      if (text) {
        this.sawDelta = true;
        this.emitText(text, out);
      }
    }
  }

  private handleMessage(message: Obj, out: StreamEvent[]): void {
    const content = message.content ?? message.text ?? message.parts;
    let hadContent = false;
    if (typeof content === "string") {
      if (!this.sawDelta) this.emitText(content, out);
      hadContent = content.length > 0;
    } else if (Array.isArray(content)) {
      for (const block of content) {
        if (typeof block === "string") {
          if (!this.sawDelta) this.emitText(block, out);
          hadContent = true;
          continue;
        }
        if (!isObj(block)) continue;
        const kind = asStr(block.type);
        if (kind === "tool_use" || kind === "tool_call") {
          this.emitTool(block, out);
          hadContent = true;
        } else if (kind === "text" || kind === undefined) {
          const text = asStr(block.text);
          if (text !== undefined) {
            if (!this.sawDelta) this.emitText(text, out);
            hadContent = true;
          }
        }
        // `thinking` y otros bloques internos no se reenvían.
      }
    }
    this.sawDelta = false;
    if (hadContent) this.breakPending = true;
  }

  private handleUser(message: Obj, out: StreamEvent[]): void {
    const content = message.content;
    if (!Array.isArray(content)) return;
    for (const block of content) {
      if (isObj(block) && block.type === "tool_result") this.emitToolResult(block, out);
    }
  }

  private emitTool(o: Obj, out: StreamEvent[]): void {
    const id = asStr(o.id) ?? asStr(o.tool_use_id) ?? asStr(o.call_id) ?? `tool-${++this.toolCounter}`;
    const name = asStr(o.name) ?? asStr(o.tool) ?? "tool";
    out.push({ type: "tool", id, name, summary: summarizeToolInput(o.input ?? o.args ?? o.arguments ?? o.parameters) });
    this.breakPending = true;
  }

  private emitToolResult(o: Obj, out: StreamEvent[]): void {
    const id = asStr(o.tool_use_id) ?? asStr(o.id) ?? asStr(o.call_id) ?? `tool-${this.toolCounter}`;
    const ok = !(o.is_error === true || o.error !== undefined);
    out.push({ type: "tool_result", id, ok, summary: truncate(blockText(o.content ?? o.output ?? o.result ?? o.error)) });
  }

  /** Paso de herramienta de agy: ACTIVE abre la herramienta; DONE/ERROR cierran su resultado. */
  private emitAgyTool(step: Obj, out: StreamEvent[]): void {
    const id = String(asNum(step.step_index) ?? "");
    const state = asStr(step.state);
    const name = asStr(step.tool_name) ?? "herramienta";
    const info = isObj(step.tool_info) ? step.tool_info : {};
    const params = isObj(info.parameters) ? info.parameters : undefined;
    if (state === "ACTIVE") {
      out.push({ type: "tool", id, name, summary: summarizeToolInput(params) });
      return;
    }
    if (state === "DONE" || state === "ERROR") {
      const err = isObj(info.error) ? asStr(info.error.message) : undefined;
      out.push({
        type: "tool_result",
        id,
        ok: state === "DONE" && !err,
        summary: truncate(err ?? ""),
      });
    }
  }

  private handleResult(outer: Obj, out: StreamEvent[]): void {
    // agy envuelve el resultado: {"event":"result","result":{"status":"SUCCESS","response":...}}.
    const o = isObj(outer.result) ? outer.result : outer;
    // agy en modo headless: si una acción se denegó, la respuesta llega vacía; se avisa en vez de quedar en silencio.
    const denied = Array.isArray(o.denied_actions) ? o.denied_actions : [];
    if (denied.length > 0 && this.emitted.length === 0 && !this.errorMessage) {
      const names = denied
        .map((d) => (isObj(d) ? (asStr(d.display_name) ?? asStr(d.action) ?? "acción") : "acción"))
        .join(", ");
      this.errorMessage = `agy no pudo ejecutar ${names}: permiso denegado en modo headless. Añade una regla allow en la configuración de agy.`;
    }
    const text = asStr(o.result) ?? asStr(o.text) ?? asStr(o.response) ?? asStr(o.output) ?? null;
    const subtype = asStr(o.subtype);
    const status = asStr(o.status);
    const isError =
      o.is_error === true ||
      (subtype !== undefined && subtype.startsWith("error")) ||
      (status !== undefined && status.toUpperCase() !== "SUCCESS");
    if (!isError && text && this.emitted.length === 0) this.emitText(text, out, false);
    const durationMs = asNum(o.duration_ms) ?? (asNum(o.duration_seconds) !== undefined ? Math.round((asNum(o.duration_seconds) ?? 0) * 1000) : null);
    const costUsd = asNum(o.total_cost_usd) ?? asNum(o.cost_usd) ?? null;

    let inputTokens = 0;
    let outputTokens = 0;
    let totalTokens = 0;
    if (isObj(o.usage)) {
      const u = o.usage;
      const inBase = asNum(u.input_tokens) ?? 0;
      const cacheRead = asNum(u.cache_read_input_tokens) ?? asNum(u.cache_read_tokens) ?? 0;
      const cacheCreate = asNum(u.cache_creation_input_tokens) ?? 0;
      const outBase = asNum(u.output_tokens) ?? 0;
      const thinking = asNum(u.thinking_tokens) ?? 0;
      inputTokens = Math.max(0, Math.round(inBase + cacheRead + cacheCreate));
      outputTokens = Math.max(0, Math.round(outBase + thinking));
      const explicitTotal = asNum(u.total_tokens);
      totalTokens = explicitTotal !== undefined ? Math.max(0, Math.round(explicitTotal)) : inputTokens + outputTokens;
    }

    this.result = { isError, text, durationMs, costUsd, inputTokens, outputTokens, totalTokens };
    if (isError && !this.errorMessage) this.errorMessage = text ?? subtype ?? "El CLI terminó con error.";
    out.push({ type: "usage", durationMs, costUsd });
  }
}
