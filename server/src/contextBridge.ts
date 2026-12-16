import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { AgentId, MessageStatus } from "@plvsvltra/db";
import { excludeLocally, snapshot, type GitSnapshot } from "./git.js";

/**
 * ContextBridge: memoria compartida entre `claude` y `agy`.
 *
 * Cada proyecto gestionado tiene `.plvsvltra/` con:
 *  - state.json  → estado estructurado (objetivo, último agente, archivos modificados, decisiones).
 *  - SUMMARY.md  → resumen legible. La parte entre los marcadores AUTO la regenera PlvsVltra;
 *                  todo lo que el usuario escriba fuera de ellos se conserva.
 *
 * Solo se lee y escribe dentro de `.plvsvltra/` del proyecto. No se toca ninguna credencial
 * ni carpeta interna de los CLI.
 */

export const AUTO_START = "<!-- plvsvltra:auto:start -->";
export const AUTO_END = "<!-- plvsvltra:auto:end -->";

const SUMMARY_PROMPT_MAX = 6000;
const TURN_MAX = 3000;
const GOAL_MAX = 240;
const RESULT_MAX = 600;
const MAX_DECISIONS = 20;
const MAX_FILES = 60;

export interface ChatTurn {
  role: "user" | "assistant";
  agent: AgentId | null;
  content: string;
}

export interface LastRun {
  agent: AgentId;
  model: string | null;
  status: Exclude<MessageStatus, "running">;
  threadId: string;
  durationMs: number;
  at: number;
}

export interface BridgeState {
  version: 1;
  goal: string;
  /** Si es true, el objetivo lo fijó el usuario a mano y no se sobrescribe con cada prompt. */
  goalPinned: boolean;
  lastRun: LastRun | null;
  modifiedFiles: string[];
  diffStat: string;
  decisions: string[];
  updatedAt: number;
}

export interface AfterTurnInput {
  projectPath: string;
  projectName: string;
  /** Directorio donde corrió el agente (proyecto o worktree). */
  cwd: string;
  threadId: string;
  agent: AgentId;
  model: string | null;
  status: Exclude<MessageStatus, "running">;
  prompt: string;
  answer: string;
  durationMs: number;
}

function emptyState(): BridgeState {
  return {
    version: 1,
    goal: "",
    goalPinned: false,
    lastRun: null,
    modifiedFiles: [],
    diffStat: "",
    decisions: [],
    updatedAt: Date.now(),
  };
}

function clip(text: string, max: number): string {
  const t = text.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function firstParagraph(text: string): string {
  return text.trim().split(/\n\s*\n/)[0] ?? "";
}

/** Extrae líneas "Decisión: ..." de la respuesta del agente. */
export function extractDecisions(answer: string): string[] {
  const found: string[] = [];
  for (const line of answer.split(/\r?\n/)) {
    const m = /^\s*(?:[-*]\s*)?(?:\*\*)?decisi[oó]n(?: t[eé]cnica)?(?:\*\*)?\s*:\s*(.+)$/i.exec(line);
    const text = m?.[1]?.replace(/\*\*/g, "").trim();
    if (text) found.push(clip(text, 300));
  }
  return found;
}

async function atomicWrite(path: string, content: string): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, content, "utf8");
  await rename(tmp, path);
}

export class ContextBridge {
  dir(projectPath: string): string {
    return join(projectPath, ".plvsvltra");
  }

  /** Crea `.plvsvltra/` con archivos iniciales si no existen. */
  async ensure(projectPath: string, projectName = basename(projectPath)): Promise<void> {
    const dir = this.dir(projectPath);
    await mkdir(dir, { recursive: true });
    await this.createIfMissing(join(dir, "state.json"), `${JSON.stringify(emptyState(), null, 2)}\n`);
    await this.createIfMissing(join(dir, "SUMMARY.md"), this.renderSummary(projectName, emptyState(), "", ""));
    await excludeLocally(projectPath, ".plvsvltra/").catch(() => undefined);
  }

  private async createIfMissing(path: string, content: string): Promise<void> {
    try {
      await writeFile(path, content, { encoding: "utf8", flag: "wx" });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }

  async readState(projectPath: string): Promise<BridgeState> {
    try {
      const raw = await readFile(join(this.dir(projectPath), "state.json"), "utf8");
      const parsed = JSON.parse(raw) as Partial<BridgeState>;
      return { ...emptyState(), ...parsed, version: 1 };
    } catch {
      return emptyState();
    }
  }

  async readSummary(projectPath: string): Promise<string> {
    try {
      return await readFile(join(this.dir(projectPath), "SUMMARY.md"), "utf8");
    } catch {
      return "";
    }
  }

  /** Reemplaza SUMMARY.md completo (edición manual desde el panel de contexto). */
  async writeSummary(projectPath: string, content: string): Promise<void> {
    await mkdir(this.dir(projectPath), { recursive: true });
    await atomicWrite(join(this.dir(projectPath), "SUMMARY.md"), content);
  }

  /** Fija objetivo y/o decisiones a mano desde la UI. */
  async patchState(projectPath: string, patch: { goal?: string; decisions?: string[] }): Promise<BridgeState> {
    await mkdir(this.dir(projectPath), { recursive: true });
    const state = await this.readState(projectPath);
    if (patch.goal !== undefined) {
      state.goal = clip(patch.goal, GOAL_MAX);
      state.goalPinned = state.goal.length > 0;
    }
    if (patch.decisions) state.decisions = patch.decisions.map((d) => clip(d, 300)).filter(Boolean).slice(-MAX_DECISIONS);
    state.updatedAt = Date.now();
    await atomicWrite(join(this.dir(projectPath), "state.json"), `${JSON.stringify(state, null, 2)}\n`);
    return state;
  }

  /**
   * Arma el prompt que recibe el agente: memoria global del usuario + SUMMARY.md + últimos turnos + petición actual.
   * Es la única vía por la que `claude` y `agy` comparten memoria.
   */
  buildPrompt(input: { summary: string; userMemory?: string; memory?: string; turns: readonly ChatTurn[]; prompt: string }): string {
    const parts: string[] = [];
    const userMemory = input.userMemory?.trim() ?? "";
    if (userMemory) {
      parts.push(
        "[Memoria global del usuario (instrucciones permanentes)]",
        clip(userMemory, 3000),
        "",
      );
    }
    const memory = input.memory?.trim() ?? "";
    if (memory) parts.push(memory, "");
    const summary = input.summary.trim();
    if (summary) {
      parts.push(
        "[Contexto compartido del proyecto (SUMMARY.md, mantenido por PlvsVltra)]",
        clip(summary, SUMMARY_PROMPT_MAX),
        "",
      );
    }
    if (input.turns.length > 0) {
      parts.push("[Últimos turnos de la conversación]");
      for (const turn of input.turns) {
        const who = turn.role === "user" ? "Usuario" : `Asistente (${turn.agent ?? "agente"})`;
        parts.push(`${who}: ${clip(turn.content, TURN_MAX)}`);
      }
      parts.push("");
    }
    if (parts.length > 0) {
      parts.push(
        "[Nota]",
        "Eres uno de varios agentes que se turnan en este proyecto y comparten solo el contexto de arriba. " +
          'Si tomas una decisión técnica clave, anótala en una línea que empiece por "Decisión:".',
        "",
        "[Petición actual]",
      );
    }
    parts.push(input.prompt);
    return parts.join("\n");
  }

  /** Actualiza state.json y SUMMARY.md con el git diff real y un resumen breve del resultado. */
  async afterTurn(input: AfterTurnInput): Promise<{ state: BridgeState; git: GitSnapshot }> {
    await this.ensure(input.projectPath, input.projectName);
    const [state, git, summary] = await Promise.all([
      this.readState(input.projectPath),
      snapshot(input.cwd),
      this.readSummary(input.projectPath),
    ]);

    if (!state.goalPinned) state.goal = clip(input.prompt, GOAL_MAX);
    state.lastRun = {
      agent: input.agent,
      model: input.model,
      status: input.status,
      threadId: input.threadId,
      durationMs: input.durationMs,
      at: Date.now(),
    };
    state.modifiedFiles = git.files.slice(0, MAX_FILES).map((f) => `${f.status.trim() || "?"} ${f.path}`);
    state.diffStat = git.diffStat;
    if (input.status === "done") {
      for (const d of extractDecisions(input.answer)) {
        if (!state.decisions.includes(d)) state.decisions.push(d);
      }
      state.decisions = state.decisions.slice(-MAX_DECISIONS);
    }
    state.updatedAt = Date.now();

    const resultText =
      input.status === "done"
        ? clip(firstParagraph(input.answer), RESULT_MAX)
        : `El turno terminó con estado "${input.status}".`;

    const auto = this.renderAuto(input.projectName, state, git, resultText);
    await atomicWrite(join(this.dir(input.projectPath), "state.json"), `${JSON.stringify(state, null, 2)}\n`);
    await atomicWrite(join(this.dir(input.projectPath), "SUMMARY.md"), this.mergeSummary(summary, auto, input.projectName));
    return { state, git };
  }

  private renderAuto(projectName: string, state: BridgeState, git: GitSnapshot, resultText: string): string {
    const lines: string[] = [];
    lines.push("## Estado");
    lines.push(`- Objetivo actual: ${state.goal || "(sin definir)"}`);
    if (state.lastRun) {
      const r = state.lastRun;
      lines.push(
        `- Último agente: ${r.agent}${r.model ? ` (${r.model})` : ""}, estado ${r.status}, ${new Date(r.at).toISOString()}`,
      );
    } else {
      lines.push("- Último agente: ninguno todavía");
    }
    lines.push(`- Proyecto: ${projectName}${git.isRepo && git.branch ? `, rama ${git.branch}` : ""}`);
    lines.push("", "## Archivos modificados");
    if (!git.isRepo) {
      lines.push("(la carpeta no es un repositorio git; no se puede listar cambios)");
    } else if (state.modifiedFiles.length === 0) {
      lines.push("(sin cambios)");
    } else {
      for (const f of state.modifiedFiles) lines.push(`- ${f}`);
      if (git.files.length > MAX_FILES) lines.push(`- … y ${git.files.length - MAX_FILES} más`);
      if (state.diffStat) lines.push("", "```", state.diffStat, "```");
    }
    lines.push("", "## Decisiones técnicas clave");
    if (state.decisions.length === 0) lines.push("(ninguna registrada)");
    else for (const d of state.decisions) lines.push(`- ${d}`);
    if (resultText) lines.push("", "## Último resultado", resultText);
    return lines.join("\n");
  }

  private renderSummary(projectName: string, state: BridgeState, resultText: string, notes: string): string {
    const git: GitSnapshot = { isRepo: true, branch: null, files: [], diffStat: "" };
    return this.mergeSummary(notes, this.renderAuto(projectName, state, git, resultText), projectName, true);
  }

  /** Sustituye solo el bloque AUTO. Si no existe (el usuario reescribió el archivo), lo añade al final. */
  private mergeSummary(existing: string, auto: string, projectName: string, fresh = false): string {
    const block = `${AUTO_START}\n${auto}\n${AUTO_END}`;
    if (fresh || existing.trim() === "") {
      return `# Resumen de ${projectName}\n\n${block}\n\n## Notas manuales\n(Edita esta sección: PlvsVltra no la sobrescribe.)\n`;
    }
    const start = existing.indexOf(AUTO_START);
    const end = existing.indexOf(AUTO_END);
    if (start >= 0 && end > start) {
      return existing.slice(0, start) + block + existing.slice(end + AUTO_END.length);
    }
    return `${existing.trimEnd()}\n\n${block}\n`;
  }
}
