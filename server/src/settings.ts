import type { AgentId } from "@plvsvltra/db";
import { EFFORTS } from "./catalog.js";
import { HttpError } from "./errors.js";

/** Error de validación de un valor: mensaje traducible (ver `Msg`). */
const invalid = (key: string, params?: Record<string, string | number>) => new HttpError(400, key, params);

export const CLAUDE_PERMISSION_MODES = ["acceptEdits", "plan", "default", "auto", "dontAsk"] as const;
export const AGY_MODES = ["accept-edits", "plan", "auto"] as const;
export const UI_LANGUAGES = ["en", "es"] as const;
export const USER_PROFILES = ["fullstack", "frontend", "scripting", "custom"] as const;
export const USER_PRIORITIES = ["quality", "speed"] as const;

export type UserProfile = (typeof USER_PROFILES)[number];
export type UserPriority = (typeof USER_PRIORITIES)[number];

export interface AppSettings {
  /** URL de Ollama. Solo se admiten hosts loopback para que el prompt no salga de tu máquina. */
  ollamaUrl: string;
  ollamaModel: string;
  ollamaTimeoutMs: number;
  /** Agente que se usa en modo Auto cuando Ollama no está disponible. */
  fallbackAgent: AgentId;
  /** Timeout de cada ejecución de un agente. */
  runTimeoutSec: number;
  /** Modo de permisos de Claude (qué se aprueba solo). `bypassPermissions` solo vía `permissionPolicy: "auto"`. */
  claudePermissionMode: (typeof CLAUDE_PERMISSION_MODES)[number];
  /** Modelo por defecto para Claude cuando Auto o el usuario lo selecciona. Vacío = hint del router. */
  claudeDefaultModel: string;
  /** Streaming palabra a palabra en Claude (`--include-partial-messages`). */
  claudeIncludePartialMessages: boolean;
  agyMode: (typeof AGY_MODES)[number];
  /** Modelo fijo para Gemini (agy) que manda sobre el escalón del router. Vacío = lo elige el router. */
  agyDefaultModel: string;
  /** Muestra el coste en USD de cada turno en el chat. Apagado por defecto. */
  showTurnCost: boolean;
  /** Idioma de la interfaz. Inglés por defecto. */
  uiLanguage: (typeof UI_LANGUAGES)[number];
  /**
   * Qué pasa cuando un agente pide permiso (ejecutar un comando, etc.).
   * `ask`: aparece una tarjeta para aprobar o denegar. `auto`: se aprueba todo sin preguntar
   * (equivale a `--dangerously-skip-permissions` en ambos CLI). Solo se activa a propósito.
   */
  permissionPolicy: "ask" | "auto";
  /**
   * Escalones del router de cada agente, de más fácil a más difícil, separados por comas.
   * Cada clave es una familia del catálogo del CLI; `*` marca el escalón por defecto.
   * Cambiar de modelos es editar esto, no el router.
   */
  routerTiersClaude: string;
  routerTiersAgy: string;
  /** Esfuerzo (low, medium, high, xhigh) de la variante que lanza el router en cada familia. */
  routerEffort: (typeof EFFORTS)[number];
  /**
   * Quién clasifica en modo Auto. `haiku`: llamada corta a `claude -p --model haiku --effort low` (consume cuota).
   * `ollama`: modelo local con Ollama.
   */
  routerBackend: "haiku" | "ollama";
  /** Cuándo conviene cada agente: es el texto que lee el clasificador. */
  routerNotesClaude: string;
  routerNotesAgy: string;
  /** Forzar animaciones en Framer Motion/CSS aunque el SO tenga reduced-motion (AtlasOS). */
  forceAnimations: boolean;
  /** Onboarding inicial completado. */
  onboardingCompleted: boolean;
  /** Perfil de trabajo elegido en el onboarding. */
  userProfile: UserProfile;
  /** Prioridad de enrutamiento elegida en el onboarding. */
  userPriority: UserPriority;
  /** Memoria global permanente del usuario inyectada junto a SUMMARY.md. */
  userMemory: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  ollamaUrl: "http://127.0.0.1:11434",
  ollamaModel: "qwen3:4b",
  // Holgado: la primera consulta tras arrancar carga el modelo en RAM y puede tardar más de 8 s.
  ollamaTimeoutMs: 30000,
  fallbackAgent: "agy",
  runTimeoutSec: 600,
  claudePermissionMode: "acceptEdits",
  claudeDefaultModel: "",
  claudeIncludePartialMessages: true,
  agyMode: "accept-edits",
  agyDefaultModel: "",
  showTurnCost: false,
  uiLanguage: "en",
  permissionPolicy: "ask",
  routerTiersClaude: "haiku, sonnet*, opus",
  routerTiersAgy: "gemini-4-hydrogen*, gemini-4-neon, gemini-4-carbon",
  routerEffort: "medium",
  routerBackend: "haiku",
  routerNotesClaude:
    "complex architecture, multi-file refactors, deep debugging of hard bugs, critical logic.",
  routerNotesAgy:
    "information search, reading or analysing large files or logs, boilerplate, tests, quick UI tasks.",
  forceAnimations: true,
  onboardingCompleted: false,
  userProfile: "fullstack",
  userPriority: "quality",
  userMemory: "",
};

const MODEL_ID = /^[A-Za-z0-9._:/-]{1,100}$/;

type Validator = (value: unknown) => unknown;

function oneOf<T extends string>(allowed: readonly T[]): Validator {
  return (v) => {
    if (typeof v === "string" && (allowed as readonly string[]).includes(v)) return v;
    throw invalid("debe ser uno de: {list}", { list: allowed.join(", ") });
  };
}

function intRange(min: number, max: number): Validator {
  return (v) => {
    if (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max) return v;
    throw invalid("debe ser un entero entre {min} y {max}", { min, max });
  };
}

function boolVal(): Validator {
  return (v) => {
    if (typeof v === "boolean") return v;
    throw invalid("debe ser booleano");
  };
}

function modelId(allowEmpty: boolean): Validator {
  return (v) => {
    if (typeof v === "string" && ((allowEmpty && v === "") || MODEL_ID.test(v))) return v;
    throw invalid("identificador de modelo no válido");
  };
}

function tierSpec(): Validator {
  return (v) => {
    if (typeof v === "string" && v.length <= 400 && /^[A-Za-z0-9._:/*, -]*$/.test(v)) return v;
    throw invalid("lista de claves separadas por comas (un `*` marca el escalón por defecto)");
  };
}

function textMax(max: number): Validator {
  return (v) => {
    if (typeof v === "string" && v.length <= max) return v;
    throw invalid("debe ser texto de como máximo {max} caracteres", { max });
  };
}

const VALIDATORS: { [K in keyof AppSettings]: Validator } = {
  ollamaUrl: (v) => {
    if (typeof v !== "string") throw invalid("debe ser una URL");
    let url: URL;
    try {
      url = new URL(v);
    } catch {
      throw invalid("URL no válida");
    }
    const loopback = ["127.0.0.1", "localhost", "[::1]"];
    if (!["http:", "https:"].includes(url.protocol) || !loopback.includes(url.hostname)) {
      throw invalid("solo se admite un host local (127.0.0.1, localhost o ::1)");
    }
    return url.origin;
  },
  ollamaModel: modelId(false),
  ollamaTimeoutMs: intRange(500, 60_000),
  fallbackAgent: oneOf(["claude", "agy"] as const),
  runTimeoutSec: intRange(5, 7200),
  claudePermissionMode: oneOf(CLAUDE_PERMISSION_MODES),
  claudeDefaultModel: modelId(true),
  claudeIncludePartialMessages: boolVal(),
  agyMode: oneOf(AGY_MODES),
  agyDefaultModel: modelId(true),
  showTurnCost: boolVal(),
  uiLanguage: oneOf(UI_LANGUAGES),
  permissionPolicy: oneOf(["ask", "auto"] as const),
  routerTiersClaude: tierSpec(),
  routerTiersAgy: tierSpec(),
  routerEffort: oneOf(EFFORTS),
  routerBackend: oneOf(["haiku", "ollama"] as const),
  routerNotesClaude: textMax(600),
  routerNotesAgy: textMax(600),
  forceAnimations: boolVal(),
  onboardingCompleted: boolVal(),
  userProfile: oneOf(USER_PROFILES),
  userPriority: oneOf(USER_PRIORITIES),
  userMemory: textMax(8000),
};

export const SETTING_KEYS = Object.keys(VALIDATORS) as (keyof AppSettings)[];

/** Valida un parche parcial. Lanza HttpError 400 con el campo que falla. */
export function validateSettingsPatch(patch: unknown): Partial<AppSettings> {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
    throw new HttpError(400, "El cuerpo debe ser un objeto con ajustes.");
  }
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!(key in VALIDATORS)) throw new HttpError(400, "Ajuste desconocido: {key}", { key });
    try {
      out[key] = VALIDATORS[key as keyof AppSettings](value);
    } catch (err) {
      throw new HttpError(400, "Ajuste {key}: {reason}", { key, reason: err instanceof HttpError ? err.msg : (err as Error).message });
    }
  }
  return out as Partial<AppSettings>;
}

/** Mezcla los valores guardados (JSON) con los defaults. Un valor guardado inválido cae al default. */
export function resolveSettings(stored: Record<string, string>): AppSettings {
  const result: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const key of SETTING_KEYS) {
    const raw = stored[key];
    if (raw === undefined) continue;
    try {
      result[key] = VALIDATORS[key](JSON.parse(raw));
    } catch {
      // se conserva el default
    }
  }
  return result as unknown as AppSettings;
}
