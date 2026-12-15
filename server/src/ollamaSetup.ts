import { spawn } from "node:child_process";
import { statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { errorMessage } from "./errors.js";
import { resolveOnPath } from "./launch.js";
import type { AppSettings } from "./settings.js";

export type OllamaSetupEvent =
  | { type: "step"; step: "check" | "install" | "serve" | "pull" | "configure"; message: string }
  | { type: "log"; text: string }
  | { type: "progress"; percent: number | null; status: string }
  | { type: "done"; ok: boolean; error: string | null; settings?: AppSettings };

const isWindows = process.platform === "win32";
const ANSI_ESCAPE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "g");

function isExistingFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function findOllamaBinary(): string | null {
  const onPath = resolveOnPath("ollama");
  if (onPath) return onPath;

  if (isWindows) {
    const candidates = [
      process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "Programs", "Ollama", "ollama.exe") : "",
      process.env.ProgramFiles ? join(process.env.ProgramFiles, "Ollama", "ollama.exe") : "",
    ].filter(Boolean);
    for (const c of candidates) {
      if (isExistingFile(c)) return c;
    }
  } else {
    for (const c of ["/usr/local/bin/ollama", "/opt/homebrew/bin/ollama", "/usr/bin/ollama"]) {
      if (isExistingFile(c)) return c;
    }
  }
  return null;
}

function runStreaming(
  command: string,
  args: string[],
  signal: AbortSignal,
  onChunk: (chunk: string) => void,
): Promise<{ exitCode: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const onAbort = () => {
      try {
        child.kill();
      } catch {
        // ignore
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });

    child.stdout?.setEncoding("utf8").on("data", onChunk);
    child.stderr?.setEncoding("utf8").on("data", onChunk);

    child.on("error", (err) => {
      signal.removeEventListener("abort", onAbort);
      reject(err);
    });
    child.on("close", (code) => {
      signal.removeEventListener("abort", onAbort);
      resolve({ exitCode: code });
    });
  });
}

async function isOllamaReachable(url: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(`${url}/api/tags`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

export async function runOllamaSetup(input: {
  model: string;
  settings: AppSettings;
  fetchImpl: typeof fetch;
  signal: AbortSignal;
  emit: (event: OllamaSetupEvent) => void;
  onSuccess: (model: string) => AppSettings;
}): Promise<void> {
  const { model, settings, fetchImpl, signal, emit, onSuccess } = input;

  try {
    emit({ type: "step", step: "check", message: "Comprobando binario de Ollama en el sistema…" });
    let ollamaBin = findOllamaBinary();

    if (!ollamaBin) {
      emit({ type: "step", step: "install", message: "Ollama no detectado. Instalando automáticamente…" });

      if (isWindows) {
        let installed = false;
        const winget = resolveOnPath("winget" as never) ?? "winget";
        emit({ type: "log", text: "Ejecutando winget install Ollama.Ollama…\n" });
        try {
          const res = await runStreaming(
            winget,
            [
              "install",
              "-e",
              "--id",
              "Ollama.Ollama",
              "--accept-package-agreements",
              "--accept-source-agreements",
            ],
            signal,
            (text) => emit({ type: "log", text }),
          );
          installed = res.exitCode === 0;
        } catch {
          installed = false;
        }

        if (!installed && !signal.aborted) {
          emit({
            type: "log",
            text: "winget no disponible o falló. Descargando instalador oficial OllamaSetup.exe…\n",
          });
          const installerPath = join(tmpdir(), `OllamaSetup-${Date.now()}.exe`);
          const dl = await fetchImpl("https://ollama.com/download/OllamaSetup.exe", { signal });
          if (!dl.ok) throw new Error(`No se pudo descargar OllamaSetup.exe (HTTP ${dl.status}).`);
          const buf = Buffer.from(await dl.arrayBuffer());
          await writeFile(installerPath, buf);
          emit({ type: "log", text: "Ejecutando instalador silencioso de Ollama…\n" });
          const res = await runStreaming(
            installerPath,
            ["/VERYSILENT", "/NORESTART"],
            signal,
            (text) => emit({ type: "log", text }),
          );
          if (res.exitCode !== 0) {
            throw new Error(`El instalador de Ollama terminó con código ${res.exitCode ?? "desconocido"}.`);
          }
        }
      } else {
        emit({ type: "log", text: "Ejecutando instalador oficial de Ollama (ollama.com/install.sh)…\n" });
        const res = await runStreaming(
          "sh",
          ["-c", "curl -fsSL https://ollama.com/install.sh | sh"],
          signal,
          (text) => emit({ type: "log", text }),
        );
        if (res.exitCode !== 0) {
          throw new Error(`El instalador de Ollama terminó con código ${res.exitCode ?? "desconocido"}.`);
        }
      }

      ollamaBin = findOllamaBinary();
      if (!ollamaBin) {
        throw new Error(
          "Ollama se instaló pero aún no aparece en el PATH. Reinicia la terminal o PlvsVltra si persiste.",
        );
      }
    }

    if (signal.aborted) throw new Error("Instalación cancelada.");

    // 2. Arrancar servicio Ollama si no está respondiendo
    emit({ type: "step", step: "serve", message: "Verificando servicio local de Ollama…" });
    if (!(await isOllamaReachable(settings.ollamaUrl, fetchImpl))) {
      emit({ type: "log", text: "Iniciando `ollama serve` en segundo plano…\n" });
      const serverChild = spawn(ollamaBin, ["serve"], {
        detached: true,
        windowsHide: true,
        stdio: "ignore",
      });
      serverChild.unref();

      const deadline = Date.now() + 12_000;
      let ready = false;
      while (Date.now() < deadline && !signal.aborted) {
        await new Promise((r) => setTimeout(r, 500));
        if (await isOllamaReachable(settings.ollamaUrl, fetchImpl)) {
          ready = true;
          break;
        }
      }
      if (!ready) {
        throw new Error(`Ollama no respondió en ${settings.ollamaUrl} tras 12 s.`);
      }
    }

    if (signal.aborted) throw new Error("Instalación cancelada.");

    // 3. Descargar modelo ligero (qwen3:4b por defecto)
    emit({ type: "step", step: "pull", message: `Descargando modelo ${model}…` });
    emit({ type: "progress", percent: 0, status: `Iniciando descarga de ${model}…` });

    const pullRes = await runStreaming(ollamaBin, ["pull", model], signal, (rawChunk) => {
      const clean = rawChunk.replace(ANSI_ESCAPE, "").replace(/\r/g, "\n");
      if (clean.trim()) emit({ type: "log", text: clean });
      const pctMatch = /(\d{1,3})%/.exec(clean);
      if (pctMatch?.[1]) {
        const pct = Math.min(100, Math.max(0, Number(pctMatch[1])));
        emit({ type: "progress", percent: pct, status: `Descargando ${model} (${pct}%)` });
      }
    });

    if (pullRes.exitCode !== 0) {
      throw new Error(`\`ollama pull ${model}\` falló con código ${pullRes.exitCode ?? "desconocido"}.`);
    }

    emit({ type: "progress", percent: 100, status: `${model} listo` });
    emit({ type: "step", step: "configure", message: "Activando router automático con Ollama…" });
    const updated = onSuccess(model);
    emit({ type: "done", ok: true, error: null, settings: updated });
  } catch (err) {
    emit({ type: "done", ok: false, error: errorMessage(err) });
  }
}
