import { t } from "./i18n";
export type ThemePresetId =
  | "plvsvltra-noir"
  | "imperial-gold"
  | "lucentum-light"
  | "phosphor-terminal"
  | "cyber-cian";

export interface ThemeVariables {
  "--bg-app": string;
  "--bg-sidebar": string;
  "--bg-surface": string;
  "--border-subtle": string;
  "--border-strong": string;
  "--text-primary": string;
  "--text-secondary": string;
  "--text-muted": string;
  "--accent-primary": string;
  "--accent-primary-fg": string;
  "--accent-claude": string;
  "--accent-gemini": string;
  "--accent-gemini-alt": string;
  "--hero-grad-from": string;
  "--hero-grad-via": string;
  "--hero-grad-to": string;
  "--aura-a": string;
  "--aura-b": string;
  "--font-display": string;
  "--font-ui": string;
  "--font-mono": string;
  "--radius-card": string;
}

export interface ThemePreset {
  id: ThemePresetId;
  name: string;
  tagline: string;
  scheme: "dark" | "light";
  swatches: [string, string, string, string];
  vars: ThemeVariables;
}

const FONT_SERIF = '"Instrument Serif", Georgia, "Times New Roman", serif';
const FONT_SANS = '"Inter Variable", Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const FONT_MONO =
  '"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

export const THEME_PRESETS = (): ThemePreset[] => [
  {
    id: "plvsvltra-noir",
    name: "PlvsVltra Noir",
    tagline: "Negro profundo, acentos plata y serif editorial.",
    scheme: "dark",
    swatches: ["#09090B", "#111114", "#F4F4F5", "#D97757"],
    vars: {
      "--bg-app": "#09090B",
      "--bg-sidebar": "#111114",
      "--bg-surface": "#16161A",
      "--border-subtle": "rgba(255, 255, 255, 0.07)",
      "--border-strong": "rgba(255, 255, 255, 0.14)",
      "--text-primary": "#F4F4F5",
      "--text-secondary": "#A1A1AA",
      "--text-muted": "#71717A",
      "--accent-primary": "#F4F4F5",
      "--accent-primary-fg": "#09090B",
      "--accent-claude": "#D97757",
      "--accent-gemini": "#38BDF8",
      "--accent-gemini-alt": "#818CF8",
      "--hero-grad-from": "#FFFFFF",
      "--hero-grad-via": "#E4E4E7",
      "--hero-grad-to": "#8E8E98",
      "--aura-a": "rgba(217, 119, 87, 0.11)",
      "--aura-b": "rgba(56, 189, 248, 0.09)",
      "--font-display": FONT_SERIF,
      "--font-ui": FONT_SANS,
      "--font-mono": FONT_MONO,
      "--radius-card": "0.875rem",
    },
  },
  {
    id: "imperial-gold",
    name: "Imperial Gold",
    tagline: t("Negro carbón con dorado antiguo y carmesí imperial."),
    scheme: "dark",
    swatches: ["#0B0A09", "#141210", "#D4AF37", "#C84B4B"],
    vars: {
      "--bg-app": "#0B0A09",
      "--bg-sidebar": "#13110F",
      "--bg-surface": "#1B1814",
      "--border-subtle": "rgba(212, 175, 55, 0.13)",
      "--border-strong": "rgba(212, 175, 55, 0.28)",
      "--text-primary": "#F7F3E9",
      "--text-secondary": "#C4B99F",
      "--text-muted": "#877D68",
      "--accent-primary": "#D4AF37",
      "--accent-primary-fg": "#0B0A09",
      "--accent-claude": "#D95F4B",
      "--accent-gemini": "#E5C158",
      "--accent-gemini-alt": "#C84B4B",
      "--hero-grad-from": "#FFF7DE",
      "--hero-grad-via": "#E6C767",
      "--hero-grad-to": "#9E7B23",
      "--aura-a": "rgba(212, 175, 55, 0.14)",
      "--aura-b": "rgba(200, 75, 75, 0.11)",
      "--font-display": FONT_SERIF,
      "--font-ui": FONT_SANS,
      "--font-mono": FONT_MONO,
      "--radius-card": "0.75rem",
    },
  },
  {
    id: "lucentum-light",
    name: "Lucentum Light",
    tagline: t("Papel marfil cálido inspirado en ediciones impresas y Arc."),
    scheme: "light",
    swatches: ["#F7F5F0", "#EFECE5", "#18181B", "#C25638"],
    vars: {
      "--bg-app": "#F7F5F0",
      "--bg-sidebar": "#EFECE5",
      "--bg-surface": "#E6E2D8",
      "--border-subtle": "rgba(24, 24, 27, 0.09)",
      "--border-strong": "rgba(24, 24, 27, 0.18)",
      "--text-primary": "#18181B",
      "--text-secondary": "#52525B",
      "--text-muted": "#71717A",
      "--accent-primary": "#18181B",
      "--accent-primary-fg": "#F7F5F0",
      "--accent-claude": "#C25638",
      "--accent-gemini": "#0284C7",
      "--accent-gemini-alt": "#4F46E5",
      "--hero-grad-from": "#18181B",
      "--hero-grad-via": "#27272A",
      "--hero-grad-to": "#63636E",
      "--aura-a": "rgba(194, 86, 56, 0.11)",
      "--aura-b": "rgba(2, 132, 199, 0.09)",
      "--font-display": FONT_SERIF,
      "--font-ui": FONT_SANS,
      "--font-mono": FONT_MONO,
      "--radius-card": "0.875rem",
    },
  },
  {
    id: "phosphor-terminal",
    name: "Phosphor Terminal",
    tagline: t("Consola monocroma de fósforo verde y geometría precisa."),
    scheme: "dark",
    swatches: ["#050A07", "#0A120D", "#39FF88", "#10B981"],
    vars: {
      "--bg-app": "#050A07",
      "--bg-sidebar": "#09110C",
      "--bg-surface": "#0E1A13",
      "--border-subtle": "rgba(57, 255, 136, 0.13)",
      "--border-strong": "rgba(57, 255, 136, 0.3)",
      "--text-primary": "#D7FFE7",
      "--text-secondary": "#7AD9A0",
      "--text-muted": "#468963",
      "--accent-primary": "#39FF88",
      "--accent-primary-fg": "#041209",
      "--accent-claude": "#FFB454",
      "--accent-gemini": "#39FF88",
      "--accent-gemini-alt": "#10B981",
      "--hero-grad-from": "#E6FFF0",
      "--hero-grad-via": "#39FF88",
      "--hero-grad-to": "#15803D",
      "--aura-a": "rgba(57, 255, 136, 0.13)",
      "--aura-b": "rgba(16, 185, 129, 0.09)",
      "--font-display": FONT_MONO,
      "--font-ui": FONT_MONO,
      "--font-mono": FONT_MONO,
      "--radius-card": "0.4rem",
    },
  },
  {
    id: "cyber-cian",
    name: "Cyber Cian",
    tagline: t("Azul noche abisal con trazos neón frío e índigo."),
    scheme: "dark",
    swatches: ["#050914", "#0A1022", "#00E5FF", "#8B5CF6"],
    vars: {
      "--bg-app": "#050914",
      "--bg-sidebar": "#0A1022",
      "--bg-surface": "#101933",
      "--border-subtle": "rgba(0, 229, 255, 0.12)",
      "--border-strong": "rgba(0, 229, 255, 0.28)",
      "--text-primary": "#ECFEFF",
      "--text-secondary": "#94A3B8",
      "--text-muted": "#64748B",
      "--accent-primary": "#00E5FF",
      "--accent-primary-fg": "#040916",
      "--accent-claude": "#FB7185",
      "--accent-gemini": "#00E5FF",
      "--accent-gemini-alt": "#8B5CF6",
      "--hero-grad-from": "#FFFFFF",
      "--hero-grad-via": "#7DD3FC",
      "--hero-grad-to": "#818CF8",
      "--aura-a": "rgba(0, 229, 255, 0.14)",
      "--aura-b": "rgba(139, 92, 246, 0.13)",
      "--font-display": FONT_SERIF,
      "--font-ui": FONT_SANS,
      "--font-mono": FONT_MONO,
      "--radius-card": "0.95rem",
    },
  },
];

export interface SlashCommandItem {
  command: string;
  label: string;
  prompt: string;
  packId: string;
}

export interface PromptPack {
  id: string;
  name: string;
  description: string;
  commands: Omit<SlashCommandItem, "packId">[];
}

export const PROMPT_PACKS = (): PromptPack[] => [
  {
    id: "arch-refactor",
    name: "Arquitectura & Refactor",
    description: t("Comandos para auditar diseño modular, deuda técnica y planes seguros."),
    commands: [
      {
        command: "/audit",
        label: t("Auditoría arquitectónica completa"),
        prompt:
          t("Realiza una auditoría arquitectónica del proyecto: límites entre módulos, acoplamiento, manejo de errores y puntos de mejora prioritarios."),
      },
      {
        command: "/plan",
        label: t("Plan técnico antes de tocar código"),
        prompt:
          t("Traza un plan de implementación paso a paso antes de editar ningún archivo, detallando impacto, riesgos y cómo verificarlo."),
      },
      {
        command: "/refactor",
        label: "Refactor limpio preservando contratos",
        prompt:
          t("Analiza el código reciente y propón una refactorización que reduzca complejidad sin romper ningún contrato público ni test."),
      },
    ],
  },
  {
    id: "git-release",
    name: "Git & Code Review",
    description: t("Inspección de diffs, detección de regresiones y notas de commit."),
    commands: [
      {
        command: "/review-diff",
        label: "Revisar git diff actual",
        prompt:
          t("Inspecciona el `git diff` actual línea por línea buscando bugs sutiles, condiciones de carrera, tipos débiles o regresiones."),
      },
      {
        command: "/commit-msg",
        label: "Redactar Conventional Commit",
        prompt:
          t("Revisa los archivos modificados en git y redacta un mensaje Conventional Commits conciso explicando la intención del cambio."),
      },
    ],
  },
  {
    id: "ui-craft",
    name: "UI Craft & Motion",
    description: "Pulido visual editorial, micro-interacciones y accesibilidad.",
    commands: [
      {
        command: "/polish-ui",
        label: t("Pulir jerarquía visual y micro-interacciones"),
        prompt:
          t("Revisa los componentes visuales del frontend y mejora espaciados, contraste, estados hover/focus y micro-animaciones."),
      },
      {
        command: "/a11y",
        label: t("Verificar accesibilidad y teclado"),
        prompt:
          t("Audita la navegación por teclado, roles ARIA, foco visible y contraste en los componentes principales de la interfaz."),
      },
    ],
  },
  {
    id: "debug-tests",
    name: t("Diagnóstico & Tests"),
    description: t("Caza de causa raíz y cobertura de casos borde."),
    commands: [
      {
        command: "/root-cause",
        label: t("Investigar causa raíz antes de parchear"),
        prompt:
          t("Investiga la causa raíz con hipótesis ordenadas por evidencia antes de proponer cualquier parche sobre el código."),
      },
      {
        command: "/edge-tests",
        label: t("Añadir tests de casos borde"),
        prompt:
          t("Identifica los casos borde críticos sin cobertura de tests y escribe pruebas enfocadas y deterministas para blindarlos."),
      },
    ],
  },
];

export interface AppearanceState {
  presetId: ThemePresetId;
  customCss: string;
  enabledPacks: string[];
  hideStarters: boolean;
  /** Escena ASCII (ascii.rest) de fondo en la pantalla de inicio; null = ninguna. */
  asciiScene: string | null;
  /** Opacidad del fondo ASCII, 0..1. */
  asciiOpacity: number;
}

const STORAGE_KEY = "plvsvltra.appearance.v1";
const CUSTOM_STYLE_ID = "plvsvltra-custom-mod-css";

export const DEFAULT_APPEARANCE: AppearanceState = {
  presetId: "plvsvltra-noir",
  customCss: "",
  enabledPacks: ["arch-refactor", "git-release"],
  hideStarters: false,
  asciiScene: "planet-scale",
  asciiOpacity: 0.1,
};

function clampOpacity(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : DEFAULT_APPEARANCE.asciiOpacity;
}

export function loadAppearance(): AppearanceState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_APPEARANCE;
    const parsed = JSON.parse(raw) as Partial<AppearanceState>;
    const validPreset = THEME_PRESETS().some((p) => p.id === parsed.presetId)
      ? (parsed.presetId as ThemePresetId)
      : DEFAULT_APPEARANCE.presetId;
    return {
      presetId: validPreset,
      customCss: typeof parsed.customCss === "string" ? parsed.customCss.slice(0, 40_000) : "",
      enabledPacks: Array.isArray(parsed.enabledPacks)
        ? parsed.enabledPacks.filter((x): x is string => typeof x === "string")
        : DEFAULT_APPEARANCE.enabledPacks,
      hideStarters: Boolean(parsed.hideStarters),
      asciiScene:
        typeof parsed.asciiScene === "string"
          ? parsed.asciiScene
          : parsed.asciiScene === null
            ? null
            : DEFAULT_APPEARANCE.asciiScene,
      asciiOpacity: clampOpacity(parsed.asciiOpacity),
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function saveAppearance(state: AppearanceState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function applyAppearance(state: AppearanceState): void {
  const preset = THEME_PRESETS().find((p) => p.id === state.presetId) ?? THEME_PRESETS()[0]!;
  const root = document.documentElement;

  root.dataset.theme = preset.id;
  root.dataset.colorScheme = preset.scheme;
  if (preset.scheme === "light") {
    root.classList.remove("dark");
  } else {
    root.classList.add("dark");
  }

  for (const [k, v] of Object.entries(preset.vars)) {
    root.style.setProperty(k, v);
  }

  let styleEl = document.getElementById(CUSTOM_STYLE_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = CUSTOM_STYLE_ID;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = state.customCss;
}

export function getActiveSlashCommands(enabledPacks: readonly string[]): SlashCommandItem[] {
  const activeSet = new Set(enabledPacks);
  const out: SlashCommandItem[] = [];
  for (const pack of PROMPT_PACKS()) {
    if (!activeSet.has(pack.id)) continue;
    for (const cmd of pack.commands) {
      out.push({ ...cmd, packId: pack.id });
    }
  }
  return out;
}

export function parseImportedThemeJson(raw: string): AppearanceState {
  const data = JSON.parse(raw) as Partial<AppearanceState>;
  if (!data || typeof data !== "object") {
    throw new Error(t("El JSON no contiene un objeto de configuración válido."));
  }
  const presetId = THEME_PRESETS().some((p) => p.id === data.presetId)
    ? (data.presetId as ThemePresetId)
    : "plvsvltra-noir";
  const customCss = typeof data.customCss === "string" ? data.customCss.slice(0, 40_000) : "";
  const enabledPacks = Array.isArray(data.enabledPacks)
    ? data.enabledPacks.filter((x): x is string => typeof x === "string")
    : DEFAULT_APPEARANCE.enabledPacks;
  return {
    presetId,
    customCss,
    enabledPacks,
    hideStarters: Boolean(data.hideStarters),
    asciiScene:
      typeof data.asciiScene === "string"
        ? data.asciiScene
        : data.asciiScene === null
          ? null
          : DEFAULT_APPEARANCE.asciiScene,
    asciiOpacity: clampOpacity(data.asciiOpacity),
  };
}
