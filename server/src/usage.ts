import { execFile } from "node:child_process";
import * as pty from "@lydell/node-pty";
import type { AgentId } from "@plvsvltra/db";
import { runCapture } from "./launch.js";
import type { AgentRunTotals, Store } from "./store.js";

export interface UsageBucket {
  id: string;
  label: string;
  window: "session" | "weekly" | "other";
  usedPercent: number;
  remainingPercent: number;
  resetText: string | null;
}

export interface UsageModelGroup {
  name: string;
  modelsLabel: string | null;
  remainingPercent: number | null;
  buckets: UsageBucket[];
}

export interface ProviderQuota {
  agent: AgentId;
  available: boolean;
  ok: boolean;
  stale: boolean;
  planOrModel: string | null;
  remainingPercent: number | null;
  sessionUsedPercent: number | null;
  sessionRemainingPercent: number | null;
  sessionResetText: string | null;
  weeklyUsedPercent: number | null;
  weeklyRemainingPercent: number | null;
  weeklyResetText: string | null;
  resetText: string | null;
  buckets: UsageBucket[];
  groups: UsageModelGroup[];
  rawOutput: string;
  error: string | null;
  checkedAt: number | null;
}

export interface UsageResponse {
  claude: ProviderQuota;
  agy: ProviderQuota;
  runs: Record<AgentId, AgentRunTotals>;
  checkedAt: number | null;
}

interface CachedUsageSnapshot {
  claude: ProviderQuota;
  agy: ProviderQuota;
  checkedAt: number;
}

const isWindows = process.platform === "win32";
const RAW_OUTPUT_MAX = 3200;

function clampPercent(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function emptyProviderQuota(agent: AgentId): ProviderQuota {
  return {
    agent,
    available: false,
    ok: false,
    stale: false,
    planOrModel: null,
    remainingPercent: null,
    sessionUsedPercent: null,
    sessionRemainingPercent: null,
    sessionResetText: null,
    weeklyUsedPercent: null,
    weeklyRemainingPercent: null,
    weeklyResetText: null,
    resetText: null,
    buckets: [],
    groups: [],
    rawOutput: "",
    error: null,
    checkedAt: null,
  };
}

/** Limpia secuencias ANSI (CSI, OSC, modos privados) y caracteres de control de terminal. */
export function stripAnsi(input: string): string {
  return input
    .replace(/\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)/g, "")
    .replace(/\x1B\[[0-9;?]*[A-Za-z]/g, "")
    .replace(/\x1B[@-_]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
}

function cleanClaudeRawSnippet(clean: string): string {
  const idx = clean.search(/Current session|Session limit|Not logged in|API usage billing/i);
  let slice = idx >= 0 ? clean.slice(idx) : clean;
  const stopIdx = slice.search(/What's contributing to your usage\?|Approximate · sessions|←\/→ to switch · f to fix/i);
  if (stopIdx > 0) slice = slice.slice(0, stopIdx);
  return slice
    .replace(/←\/→ to switch[^\n]*/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, RAW_OUTPUT_MAX);
}

/**
 * Parsea la salida de `/usage` de Claude Code (tanto con `--ax-screen-reader` como TUI estándar).
 * Extrae `sessionUsedPercent`, `weeklyUsedPercent`, `remainingPercent`, textos de reset y plan.
 */
export function parseClaudeUsage(rawInput: string): Omit<ProviderQuota, "agent" | "available" | "stale" | "checkedAt"> {
  const cleanBase = stripAnsi(rawInput).replace(/[█▓▒░▌▐▏▎▍▋▊▉]+/g, " ");
  // Ink en modo screen-reader a veces concatena "Esc to closeCurrent session" sin salto de línea.
  const normalized = cleanBase.replace(
    /([^\n])(Current session|Current week(?:\s*\([^)]*\))?|Extra usage|What's contributing|Usage credits|←\/→ to switch)/gi,
    "$1\n$2",
  );

  const planMatch =
    normalized.match(/·\s*(Claude\s+(?:Pro|Max(?:\s+\d+x)?|Team|Enterprise|API|Code)[A-Za-z0-9 +]*)/i) ??
    normalized.match(/\b(Claude\s+(?:Pro|Max(?:\s+\d+x)?|Team|Enterprise))\b/i);
  const planOrModel = planMatch?.[1]?.trim() ?? null;

  const buckets: UsageBucket[] = [];
  const sectionRegex =
    /(Current session|Current week(?:\s*\([^)]*\))?|Session limit|Weekly limit)([\s\S]*?)(?=Current session|Current week|Session limit|Weekly limit|Extra usage|What's contributing|Usage credits|←\/→ to switch|$)/gi;

  let match: RegExpExecArray | null;
  while ((match = sectionRegex.exec(normalized)) !== null) {
    const heading = (match[1] ?? "").trim();
    const body = (match[2] ?? "").trim();
    const pctMatch = body.match(/(\d+(?:\.\d+)?)\s*%\s*(used|left|remaining)?/i);
    if (!pctMatch) continue;

    const value = Number(pctMatch[1]);
    if (!Number.isFinite(value)) continue;
    const mode = (pctMatch[2] ?? "used").toLowerCase();
    const usedPercent = mode === "left" || mode === "remaining" ? clampPercent(100 - value) : clampPercent(value);
    const remainingPercent = clampPercent(100 - usedPercent);

    const resetLineMatch = body.match(/Resets?\s+([^\n]+)/i);
    const resetText = resetLineMatch?.[1]
      ? resetLineMatch[1].replace(/←\/→.*$/i, "").trim()
      : null;

    const isSession = /session/i.test(heading);
    const isWeekly = /week/i.test(heading);
    const subLabelMatch = heading.match(/\(([^)]+)\)/);
    const subLabel = subLabelMatch?.[1]?.trim();

    let label = heading;
    if (isSession) {
      label = "Sesión actual (5h)";
    } else if (isWeekly) {
      label = !subLabel || /all models/i.test(subLabel) ? "Semanal (todos)" : `Semanal (${subLabel})`;
    }

    buckets.push({
      id: `claude-${buckets.length + 1}`,
      label,
      window: isSession ? "session" : isWeekly ? "weekly" : "other",
      usedPercent,
      remainingPercent,
      resetText,
    });
  }

  const rawOutput = cleanClaudeRawSnippet(normalized);

  if (buckets.length === 0) {
    let error = "No se pudo extraer la cuota de `claude` (`/usage`).";
    if (/not logged in|please run \/login|claude auth login/i.test(normalized)) {
      error = "Sesión no iniciada en Claude Code. Ejecuta `claude auth login`.";
    } else if (/api key|usage billing|console\.anthropic/i.test(normalized)) {
      error = "Cuenta por API Key: `/usage` por porcentaje solo aplica a planes con cuota (Pro/Max/Team).";
    }
    return {
      ok: false,
      planOrModel,
      remainingPercent: null,
      sessionUsedPercent: null,
      sessionRemainingPercent: null,
      sessionResetText: null,
      weeklyUsedPercent: null,
      weeklyRemainingPercent: null,
      weeklyResetText: null,
      resetText: null,
      buckets: [],
      groups: [],
      rawOutput,
      error,
    };
  }

  const sessionBucket = buckets.find((b) => b.window === "session") ?? null;
  const weeklyBucket = buckets.find((b) => b.window === "weekly") ?? null;
  const mostConstrained = buckets.reduce((min, b) => (b.remainingPercent < min.remainingPercent ? b : min), buckets[0]!);

  return {
    ok: true,
    planOrModel,
    remainingPercent: mostConstrained.remainingPercent,
    sessionUsedPercent: sessionBucket?.usedPercent ?? null,
    sessionRemainingPercent: sessionBucket?.remainingPercent ?? null,
    sessionResetText: sessionBucket?.resetText ?? null,
    weeklyUsedPercent: weeklyBucket?.usedPercent ?? null,
    weeklyRemainingPercent: weeklyBucket?.remainingPercent ?? null,
    weeklyResetText: weeklyBucket?.resetText ?? null,
    resetText: mostConstrained.resetText ?? sessionBucket?.resetText ?? weeklyBucket?.resetText ?? null,
    buckets,
    groups: [
      {
        name: planOrModel ?? "Claude Code",
        modelsLabel: null,
        remainingPercent: mostConstrained.remainingPercent,
        buckets,
      },
    ],
    rawOutput,
    error: null,
  };
}

function formatAgyReset(resetIso?: string | null, description?: string | null): string | null {
  // Preferir el cálculo relativo desde reset_time si es válido, o extraer "in X hours, Y minutes" de description.
  if (description) {
    const rel = description.match(/refresh in\s+([^.]+)\.?/i);
    if (rel?.[1]) {
      const compact = rel[1]
        .trim()
        .replace(/\bdays?\b/gi, "d")
        .replace(/\bhours?\b/gi, "h")
        .replace(/\bminutes?\b/gi, "m")
        .replace(/,\s*/g, " ")
        .replace(/\s+/g, " ");
      if (resetIso) {
        const dt = new Date(resetIso);
        if (!Number.isNaN(dt.getTime())) {
          const hm = dt.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
          return `en ${compact} (${hm})`;
        }
      }
      return `en ${compact}`;
    }
  }
  if (!resetIso) return null;
  const dt = new Date(resetIso);
  if (Number.isNaN(dt.getTime())) return resetIso;
  const diffMs = dt.getTime() - Date.now();
  const hm = dt.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  if (diffMs <= 0) return hm;
  const mins = Math.round(diffMs / 60_000);
  if (mins < 60) return `en ${mins}m (${hm})`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return `en ${hours}h ${remMins}m (${hm})`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return `en ${days}d ${remHours}h (${hm})`;
}

interface AgyJsonBucket {
  id?: string;
  name?: string;
  description?: string;
  window?: string;
  remaining_fraction?: number;
  reset_time?: string;
}

interface AgyJsonGroup {
  name?: string;
  description?: string;
  buckets?: AgyJsonBucket[];
}

interface AgyJsonPayload {
  status?: string;
  response?: string;
  command?: {
    data?: {
      groups?: AgyJsonGroup[];
    };
  };
}

function classifyAgyWindow(windowRaw?: string, nameRaw?: string): { window: "session" | "weekly" | "other"; label: string } {
  const w = (windowRaw ?? "").toLowerCase();
  const n = (nameRaw ?? "").toLowerCase();
  if (w === "5h" || /five hour|5[- ]?hour|5h|session/i.test(n)) {
    return { window: "session", label: "Ventana 5h" };
  }
  if (w === "weekly" || /week/i.test(n)) {
    return { window: "weekly", label: "Semanal" };
  }
  return { window: "other", label: nameRaw?.trim() || "Cuota" };
}

/**
 * Parsea la salida de `agy usage --json` (o texto TSV de `agy usage` como respaldo).
 */
export function parseAgyUsage(
  stdout: string,
  configuredModel?: string | null,
): Omit<ProviderQuota, "agent" | "available" | "stale" | "checkedAt"> {
  const trimmed = stripAnsi(stdout).trim();
  const groups: UsageModelGroup[] = [];
  let rawOutput = trimmed.slice(0, RAW_OUTPUT_MAX);

  // 1) Intento JSON estructurado (`agy usage --json`)
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as AgyJsonPayload;
      if (typeof parsed.response === "string" && parsed.response.trim()) {
        rawOutput = parsed.response.trim().slice(0, RAW_OUTPUT_MAX);
      }
      const rawGroups = parsed.command?.data?.groups;
      if (Array.isArray(rawGroups)) {
        for (const g of rawGroups) {
          const gName = (g.name ?? "Modelos").trim();
          const modelsLabel = g.description
            ? g.description.replace(/^Models within this group:\s*/i, "").trim() || null
            : null;
          const buckets: UsageBucket[] = [];
          for (const b of g.buckets ?? []) {
            if (typeof b.remaining_fraction !== "number" || !Number.isFinite(b.remaining_fraction)) continue;
            const remainingPercent = clampPercent(b.remaining_fraction * 100);
            const usedPercent = clampPercent(100 - remainingPercent);
            const { window, label } = classifyAgyWindow(b.window, b.name);
            buckets.push({
              id: b.id ?? `${gName}-${buckets.length + 1}`,
              label,
              window,
              usedPercent,
              remainingPercent,
              resetText: formatAgyReset(b.reset_time ?? null, b.description ?? null),
            });
          }
          if (buckets.length > 0) {
            const groupRemaining = buckets.reduce(
              (min, b) => (b.remainingPercent < min ? b.remainingPercent : min),
              buckets[0]!.remainingPercent,
            );
            groups.push({
              name: gName,
              modelsLabel,
              remainingPercent: groupRemaining,
              buckets,
            });
          }
        }
      }
    } catch {
      // Si el JSON no es válido, cae al parser TSV de abajo.
    }
  }

  // 2) Respaldo TSV (`Gemini Models\tWeekly Limit Remaining\t83%\t2026-12-15T23:34:48Z`)
  if (groups.length === 0 && trimmed) {
    const byGroup = new Map<string, UsageBucket[]>();
    for (const line of trimmed.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const parts = line.split("\t");
      if (parts.length < 3) continue;
      const gName = (parts[0] ?? "").trim();
      const bName = (parts[1] ?? "").trim();
      const pctMatch = (parts[2] ?? "").match(/(\d+(?:\.\d+)?)\s*%/);
      if (!gName || !pctMatch) continue;
      const remainingPercent = clampPercent(Number(pctMatch[1]));
      const usedPercent = clampPercent(100 - remainingPercent);
      const resetIso = (parts[3] ?? "").trim() || null;
      const { window, label } = classifyAgyWindow(undefined, bName);
      const list = byGroup.get(gName) ?? [];
      list.push({
        id: `${gName}-${list.length + 1}`,
        label,
        window,
        usedPercent,
        remainingPercent,
        resetText: formatAgyReset(resetIso, null),
      });
      byGroup.set(gName, list);
    }
    for (const [name, buckets] of byGroup) {
      const groupRemaining = buckets.reduce(
        (min, b) => (b.remainingPercent < min ? b.remainingPercent : min),
        buckets[0]!.remainingPercent,
      );
      groups.push({ name, modelsLabel: null, remainingPercent: groupRemaining, buckets });
    }
  }

  if (groups.length === 0) {
    const notLogged = /login|sign in|unauthenticated|not logged/i.test(trimmed);
    return {
      ok: false,
      planOrModel: configuredModel || null,
      remainingPercent: null,
      sessionUsedPercent: null,
      sessionRemainingPercent: null,
      sessionResetText: null,
      weeklyUsedPercent: null,
      weeklyRemainingPercent: null,
      weeklyResetText: null,
      resetText: null,
      buckets: [],
      groups: [],
      rawOutput,
      error: notLogged
        ? "Sesión no iniciada en Antigravity. Ejecuta `agy login`."
        : "No se pudo interpretar la salida de `agy usage`.",
    };
  }

  const primary = groups.find((g) => /gemini/i.test(g.name)) ?? groups[0]!;
  const sessionBucket = primary.buckets.find((b) => b.window === "session") ?? null;
  const weeklyBucket = primary.buckets.find((b) => b.window === "weekly") ?? null;
  const mostConstrained = primary.buckets.reduce(
    (min, b) => (b.remainingPercent < min.remainingPercent ? b : min),
    primary.buckets[0]!,
  );

  const planOrModel = configuredModel ? `${primary.name} · ${configuredModel}` : primary.name;

  return {
    ok: true,
    planOrModel,
    remainingPercent: mostConstrained.remainingPercent,
    sessionUsedPercent: sessionBucket?.usedPercent ?? null,
    sessionRemainingPercent: sessionBucket?.remainingPercent ?? null,
    sessionResetText: sessionBucket?.resetText ?? null,
    weeklyUsedPercent: weeklyBucket?.usedPercent ?? null,
    weeklyRemainingPercent: weeklyBucket?.remainingPercent ?? null,
    weeklyResetText: weeklyBucket?.resetText ?? null,
    resetText: mostConstrained.resetText ?? sessionBucket?.resetText ?? weeklyBucket?.resetText ?? null,
    buckets: primary.buckets,
    groups,
    rawOutput,
    error: null,
  };
}

function killPtyTree(proc: pty.IPty): void {
  const pid = proc.pid;
  if (isWindows && pid) {
    execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => {
      try {
        proc.kill();
      } catch {
        // ya cerrado
      }
    });
    return;
  }
  try {
    proc.kill("SIGTERM");
  } catch {
    // ya cerrado
  }
  setTimeout(() => {
    try {
      proc.kill("SIGKILL");
    } catch {
      // ya cerrado
    }
  }, 250).unref();
}

/**
 * Lanza `claude` en una PTY breve, envía `/usage` (0 tokens de inferencia) y cierra con `/exit` + `taskkill /T /F`.
 */
export function queryClaudeUsage(
  binaryPath: string,
  opts: { timeoutMs?: number; cwd?: string } = {},
): Promise<ProviderQuota> {
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const cwd = opts.cwd ?? process.cwd();
  const checkedAt = Date.now();

  return new Promise((resolve) => {
    let buffer = "";
    let sentUsage = false;
    let settled = false;
    const timers: NodeJS.Timeout[] = [];

    let term: pty.IPty;
    try {
      const flags = ["--ax-screen-reader", "--safe-mode"];
      if (isWindows && /\.(cmd|bat)$/i.test(binaryPath)) {
        const comspec = process.env.ComSpec ?? "cmd.exe";
        const commandLine = `/d /s /c ""${binaryPath}" ${flags.join(" ")}"`;
        term = pty.spawn(comspec, commandLine, {
          name: "xterm-256color",
          cols: 120,
          rows: 40,
          cwd,
          env: { ...(process.env as Record<string, string>), NO_COLOR: "1", TERM: "xterm-256color" },
        });
      } else {
        term = pty.spawn(binaryPath, flags, {
          name: "xterm-256color",
          cols: 120,
          rows: 40,
          cwd,
          env: { ...(process.env as Record<string, string>), NO_COLOR: "1", TERM: "xterm-256color" },
        });
      }
    } catch (err) {
      resolve({
        ...emptyProviderQuota("claude"),
        available: true,
        error: `No se pudo abrir PTY para \`claude\`: ${(err as Error).message}`,
        checkedAt,
      });
      return;
    }

    const finalize = (timedOut = false) => {
      if (settled) return;
      settled = true;
      for (const t of timers) clearTimeout(t);
      try {
        term.write("\x1b");
        term.write("/exit\r");
      } catch {
        // el proceso ya cerró stdin
      }
      killPtyTree(term);

      const parsed = parseClaudeUsage(buffer);
      if (!parsed.ok && timedOut) {
        resolve({
          ...emptyProviderQuota("claude"),
          ...parsed,
          agent: "claude",
          available: true,
          stale: false,
          error: "Tiempo agotado consultando `/usage` en Claude Code.",
          checkedAt: Date.now(),
        });
        return;
      }
      resolve({
        ...parsed,
        agent: "claude",
        available: true,
        stale: false,
        checkedAt: Date.now(),
      });
    };

    term.onData((chunk) => {
      if (settled) return;
      buffer += chunk;
      const clean = stripAnsi(buffer);

      if (!sentUsage && /Claude Code|Welcome|trust this folder|Yes, I trust|>/i.test(clean)) {
        sentUsage = true;
        timers.push(
          setTimeout(() => {
            if (settled) return;
            const cur = stripAnsi(buffer);
            if (/trust this folder|Yes, I trust/i.test(cur)) {
              try {
                term.write("\r");
              } catch {
                // ignore
              }
              timers.push(
                setTimeout(() => {
                  if (settled) return;
                  try {
                    term.write("/usage\r");
                  } catch {
                    // ignore
                  }
                }, 480),
              );
            } else {
              try {
                term.write("/usage\r");
              } catch {
                // ignore
              }
            }
          }, 320),
        );
      }

      if (settled) return;

      // Salida completa habitual: Current session + Current week + Resets
      const hasFullUsage =
        /Current session[\s\S]*?\d+%\s*(?:used|left|remaining)[\s\S]*?Current week[\s\S]*?\d+%\s*(?:used|left|remaining)[\s\S]*?Resets?\s+[^\n]+\n/i.test(
          clean,
        );
      if (hasFullUsage) {
        timers.push(setTimeout(() => finalize(false), 140));
        return;
      }

      // Si solo aparece sesión (o un aviso de login/API key), damos un pequeño margen por si llega el bloque semanal.
      const hasPartialOrError =
        /Current session[\s\S]*?\d+%\s*(?:used|left|remaining)[\s\S]*?Resets?\s+[^\n]+\n/i.test(clean) ||
        /not logged in|please run \/login|API usage billing/i.test(clean);
      if (hasPartialOrError) {
        timers.push(setTimeout(() => finalize(false), 650));
      }
    });

    term.onExit(() => {
      if (!settled) finalize(false);
    });

    timers.push(setTimeout(() => finalize(true), timeoutMs));
  });
}

/**
 * Ejecuta `agy usage --json` (con respaldo a `agy usage`) y parsea los porcentajes restantes por grupo/ventana.
 */
export async function queryAgyUsage(
  binaryPath: string,
  configuredModel: string | null,
  timeoutMs = 12_000,
): Promise<ProviderQuota> {
  let r = await runCapture(binaryPath, ["usage", "--json"], timeoutMs);
  if (!r.timedOut && r.exitCode !== 0 && /unknown flag|flag provided but not defined|--json/i.test(r.stderr)) {
    r = await runCapture(binaryPath, ["usage"], timeoutMs);
  }

  const now = Date.now();
  if (r.timedOut) {
    return {
      ...emptyProviderQuota("agy"),
      available: true,
      planOrModel: configuredModel,
      error: "Tiempo agotado ejecutando `agy usage`.",
      checkedAt: now,
    };
  }

  if (r.exitCode !== 0 && !r.stdout.trim()) {
    const errLine = stripAnsi(r.stderr).trim().split(/\r?\n/).pop() || "`agy usage` terminó con error.";
    return {
      ...emptyProviderQuota("agy"),
      available: true,
      planOrModel: configuredModel,
      rawOutput: stripAnsi(r.stderr).trim().slice(0, RAW_OUTPUT_MAX),
      error: errLine,
      checkedAt: now,
    };
  }

  const parsed = parseAgyUsage(r.stdout, configuredModel);
  return {
    ...parsed,
    agent: "agy",
    available: true,
    stale: false,
    checkedAt: now,
  };
}

export interface UsageServiceDeps {
  store: Store;
  resolveBinary: (name: AgentId) => string | null;
  probeClaude?: (binaryPath: string) => Promise<ProviderQuota>;
  probeAgy?: (binaryPath: string, configuredModel: string | null) => Promise<ProviderQuota>;
}

/**
 * Servicio de consulta de cuota bajo demanda (sin timers ni polling).
 * Conserva en memoria y SQLite el último resultado válido para respuesta instantánea en `GET /api/usage`.
 */
export class UsageService {
  private cached: CachedUsageSnapshot | null;
  private inFlight: Promise<UsageResponse> | null = null;

  constructor(private readonly deps: UsageServiceDeps) {
    this.cached = deps.store.getUsageCache<CachedUsageSnapshot>();
  }

  getCached(): UsageResponse {
    const runs = this.deps.store.runUsageTotals();
    if (!this.cached) {
      const claudeAvail = this.deps.resolveBinary("claude") !== null;
      const agyAvail = this.deps.resolveBinary("agy") !== null;
      return {
        claude: { ...emptyProviderQuota("claude"), available: claudeAvail },
        agy: { ...emptyProviderQuota("agy"), available: agyAvail },
        runs,
        checkedAt: null,
      };
    }
    return {
      claude: this.cached.claude,
      agy: this.cached.agy,
      runs,
      checkedAt: this.cached.checkedAt,
    };
  }

  refresh(): Promise<UsageResponse> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.doRefresh().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async doRefresh(): Promise<UsageResponse> {
    const settings = this.deps.store.getSettings();
    const claudeBin = this.deps.resolveBinary("claude");
    const agyBin = this.deps.resolveBinary("agy");
    const configuredAgyModel: string | null = null;
    const now = Date.now();

    const probeClaude = this.deps.probeClaude ?? ((bin: string) => queryClaudeUsage(bin));
    const probeAgy =
      this.deps.probeAgy ?? ((bin: string, model: string | null) => queryAgyUsage(bin, model));

    const [freshClaude, freshAgy] = await Promise.all([
      claudeBin
        ? probeClaude(claudeBin)
        : Promise.resolve<ProviderQuota>({
            ...emptyProviderQuota("claude"),
            available: false,
            error: "`claude` no está instalado en el PATH.",
            checkedAt: now,
          }),
      agyBin
        ? probeAgy(agyBin, configuredAgyModel)
        : Promise.resolve<ProviderQuota>({
            ...emptyProviderQuota("agy"),
            available: false,
            error: "`agy` no está instalado en el PATH.",
            checkedAt: now,
          }),
    ]);

    const claude = this.mergeWithPrevious(freshClaude, this.cached?.claude ?? null);
    const agy = this.mergeWithPrevious(freshAgy, this.cached?.agy ?? null);
    const checkedAt = Date.now();

    this.cached = { claude, agy, checkedAt };
    this.deps.store.saveUsageCache(this.cached);

    return {
      claude,
      agy,
      runs: this.deps.store.runUsageTotals(),
      checkedAt,
    };
  }

  /** Si una actualización puntual falla pero teníamos una lectura válida previa, conserva los porcentajes como `stale`. */
  private mergeWithPrevious(fresh: ProviderQuota, prev: ProviderQuota | null): ProviderQuota {
    if (fresh.ok || !prev || prev.remainingPercent === null) {
      return fresh;
    }
    return {
      ...prev,
      available: fresh.available,
      ok: false,
      stale: true,
      error: fresh.error,
      rawOutput: fresh.rawOutput || prev.rawOutput,
    };
  }
}
