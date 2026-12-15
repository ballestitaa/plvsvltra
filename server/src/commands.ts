import type { AgentId } from "@plvsvltra/db";
import type { AppSettings } from "./settings.js";

export interface AgentCommand {
  args: string[];
  /** Texto que se envía por stdin (nunca por la línea de comandos). */
  stdin?: string;
  /** Modelo efectivo que se pasa al CLI, o null si se usa el predeterminado del CLI. */
  model: string | null;
  /** stdin queda abierto para responder a peticiones de permiso (solo Claude con `permissionPolicy: "ask"`). */
  interactive: boolean;
}

/** Límite de longitud del prompt para agy, que lo recibe como argumento (límite de CreateProcess ≈ 32k). */
export const AGY_MAX_PROMPT_CHARS = 24_000;

/**
 * Construye los argumentos de `claude -p` / `agy -p`.
 * `model` ya viene resuelto (escalón del router o modelo elegido a mano) y validado; null = predeterminado del CLI.
 * `effort` es el esfuerzo elegido por el router (solo Claude: en agy va dentro del id del modelo).
 *
 * Permisos (`settings.permissionPolicy`):
 *  - `ask`: Claude pide permiso por stdin (`--permission-prompt-tool stdio`) y PlvsVltra muestra una tarjeta.
 *  - `auto`: `--dangerously-skip-permissions`; no se pregunta nada. Solo si el usuario lo activó en los ajustes.
 */
export function buildAgentCommand(
  agent: AgentId,
  prompt: string,
  model: string | null,
  settings: AppSettings,
  effort: string | null = null,
): AgentCommand {
  const auto = settings.permissionPolicy === "auto";

  if (agent === "claude") {
    const args = [
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      ...(settings.claudeIncludePartialMessages ? ["--include-partial-messages"] : []),
      "--no-session-persistence",
    ];
    if (auto) {
      args.push("--dangerously-skip-permissions", "--permission-prompts", "none");
    } else {
      args.push(
        "--input-format",
        "stream-json",
        "--permission-mode",
        settings.claudePermissionMode,
        "--permission-prompts",
        "host",
        "--permission-prompt-tool",
        "stdio",
      );
    }
    if (model) args.push("--model", model);
    if (effort) args.push("--effort", effort);
    if (auto) return { args, stdin: prompt, model, interactive: false };
    const message = { type: "user", message: { role: "user", content: prompt } };
    return { args, stdin: `${JSON.stringify(message)}\n`, model, interactive: true };
  }

  if (prompt.length > AGY_MAX_PROMPT_CHARS) {
    throw new Error(
      `El prompt (${prompt.length} caracteres) excede el límite de ${AGY_MAX_PROMPT_CHARS} para agy. Acórtalo o usa Claude.`,
    );
  }
  const args = ["-p", prompt, "--output-format", "stream-json", "--mode", settings.agyMode];
  if (auto) args.push("--dangerously-skip-permissions");
  if (model) args.push("--model", model);
  return { args, model, interactive: false };
}
