import { resolveOnPath, runCapture, type BinaryName } from "./launch.js";
import type { AppSettings } from "./settings.js";

export interface BinaryStatus {
  name: "claude" | "agy";
  found: boolean;
  path: string | null;
  version: string | null;
  error: string | null;
}

export interface OllamaStatus {
  name: "ollama";
  /** El binario `ollama` está en el PATH. */
  installed: boolean;
  /** El servidor responde en la URL configurada. */
  running: boolean;
  url: string;
  model: string;
  /** null si el servidor no está en marcha. */
  modelAvailable: boolean | null;
  models: string[];
  error: string | null;
}

export interface HealthReport {
  claude: BinaryStatus;
  agy: BinaryStatus;
  ollama: OllamaStatus;
  checkedAt: number;
}

async function checkBinary(name: "claude" | "agy"): Promise<BinaryStatus> {
  const path = resolveOnPath(name satisfies BinaryName);
  if (!path) {
    return { name, found: false, path: null, version: null, error: `\`${name}\` no está en el PATH.` };
  }
  // La versión es informativa: un fallo de --version no invalida el binario.
  const r = await runCapture(path, ["--version"], 8000);
  const firstLine = r.stdout.trim().split(/\r?\n/)[0] ?? "";
  const version = r.exitCode === 0 && firstLine && firstLine.length <= 80 ? firstLine : null;
  return { name, found: true, path, version, error: null };
}

async function checkOllama(settings: AppSettings, fetchImpl: typeof fetch): Promise<OllamaStatus> {
  const installed = resolveOnPath("ollama") !== null;
  const base = {
    name: "ollama" as const,
    installed,
    url: settings.ollamaUrl,
    model: settings.ollamaModel,
  };
  try {
    const response = await fetchImpl(`${settings.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = (await response.json()) as { models?: { name?: unknown }[] };
    const models = (body.models ?? []).map((m) => m.name).filter((n): n is string => typeof n === "string");
    const wanted = settings.ollamaModel;
    const modelAvailable = models.some((m) => m === wanted || m === `${wanted}:latest`);
    return { ...base, running: true, modelAvailable, models, error: null };
  } catch (err) {
    return {
      ...base,
      running: false,
      modelAvailable: null,
      models: [],
      error: installed
        ? "Ollama está instalado pero el servidor no responde (ejecuta `ollama serve`)."
        : "Ollama no está instalado. El modo Auto usará el agente de fallback.",
    };
  }
}

export async function runHealthcheck(settings: AppSettings, fetchImpl: typeof fetch = fetch): Promise<HealthReport> {
  const [claude, agy, ollama] = await Promise.all([
    checkBinary("claude"),
    checkBinary("agy"),
    checkOllama(settings, fetchImpl),
  ]);
  return { claude, agy, ollama, checkedAt: Date.now() };
}
