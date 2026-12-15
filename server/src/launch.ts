import { spawn, type SpawnOptions } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, join } from "node:path";

export type BinaryName = "claude" | "agy" | "ollama";

const isWindows = process.platform === "win32";

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/**
 * Busca un binario oficial en el PATH del sistema. No se aceptan rutas personalizadas:
 * PlvsVltra solo ejecuta lo que el usuario ya tiene instalado en el PATH.
 */
export function resolveOnPath(name: BinaryName, env: NodeJS.ProcessEnv = process.env): string | null {
  const dirs = (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean);
  const extensions = isWindows ? [".exe", ".cmd", ".bat", ".com"] : [""];
  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = join(dir, name + ext);
      if (!isFile(candidate)) continue;
      if (!isWindows) {
        try {
          accessSync(candidate, constants.X_OK);
        } catch {
          continue;
        }
      }
      return candidate;
    }
  }
  return null;
}

/** Argumentos que pueden pasar por cmd.exe sin riesgo de inyección. */
const SAFE_SHELL_ARG = /^[A-Za-z0-9._:=/@+-]+$/;

export interface Launch {
  command: string;
  args: string[];
  options: Pick<SpawnOptions, "windowsVerbatimArguments">;
}

/**
 * Prepara el spawn de un binario resuelto en el PATH.
 *
 * - `.exe` / binarios POSIX: spawn directo, sin shell. Los argumentos van como array.
 * - `.cmd` / `.bat` (shims de npm en Windows, p. ej. `claude.cmd`): Node no puede lanzarlos sin
 *   shell, así que pasan por cmd.exe. Para evitar inyección, solo se admiten argumentos
 *   alfanuméricos conocidos. El texto del usuario NUNCA va en la línea de comandos: se envía por stdin.
 */
export function buildLaunch(binaryPath: string, args: readonly string[]): Launch {
  if (isWindows && /\.(cmd|bat)$/i.test(binaryPath)) {
    for (const arg of args) {
      if (!SAFE_SHELL_ARG.test(arg)) {
        throw new Error(
          `Argumento no permitido para un shim .cmd: "${arg.slice(0, 40)}". Este binario debe recibir el prompt por stdin.`,
        );
      }
    }
    const comspec = process.env.ComSpec ?? "cmd.exe";
    // Con /s, cmd.exe quita la primera y la última comilla de la línea: se añade un par exterior.
    const commandLine = `""${binaryPath}" ${args.join(" ")}"`;
    return {
      command: comspec,
      args: ["/d", "/s", "/c", commandLine],
      options: { windowsVerbatimArguments: true },
    };
  }
  return { command: binaryPath, args: [...args], options: {} };
}

export interface CaptureResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Ejecuta un comando corto (p. ej. `--version`) y captura su salida. Con timeout. */
export function runCapture(
  binaryPath: string,
  args: readonly string[],
  timeoutMs: number,
  input?: string,
): Promise<CaptureResult> {
  return new Promise((resolve) => {
    let launch: Launch;
    try {
      launch = buildLaunch(binaryPath, args);
    } catch (err) {
      resolve({ exitCode: null, stdout: "", stderr: (err as Error).message, timedOut: false });
      return;
    }
    const child = spawn(launch.command, launch.args, {
      ...launch.options,
      windowsHide: true,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    if (input !== undefined) {
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(input);
    }
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout?.setEncoding("utf8").on("data", (d: string) => (stdout += d));
    child.stderr?.setEncoding("utf8").on("data", (d: string) => (stderr += d));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ exitCode: null, stdout, stderr: stderr || err.message, timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, stdout, stderr, timedOut });
    });
  });
}
