import { t } from "./i18n";
import type { AgentId, Health, RouteSource, Settings } from "../types";

export const AGENT_LABEL: Record<AgentId, string> = { claude: "Claude", agy: "Gemini" };

export const SOURCE_LABEL = (): Record<RouteSource, string> => ({
  router: t("Router local (Ollama)"),
  forced: t("Selector manual"),
  manual: t("Selección manual"),
  fallback: t("Fallback (router no disponible)"),
});

/** Etiqueta de la traza. "router" depende del clasificador: Haiku (CLI) u Ollama local. */
export function sourceLabel(source: RouteSource, routerBackend: Settings["routerBackend"] | null | undefined): string {
  if (source === "router") return routerBackend === "haiku" ? t("Router (Haiku · claude)") : t("Router local (Ollama)");
  if (source === "fallback") return routerBackend === "haiku" ? t("Fallback (Haiku no disponible)") : t("Fallback (Ollama no disponible)");
  return SOURCE_LABEL()[source];
}

export interface RouterStatus {
  kind: "router" | "fallback" | "unknown";
  title: string;
  detail: string;
}

/** Qué hará el modo Auto ahora mismo, según el estado de Ollama y el agente de fallback. */
export function routerStatus(health: Health | null, settings: Settings | null): RouterStatus {
  if (!health || !settings) {
    return { kind: "unknown", title: t("Router: comprobando…"), detail: t("Aún no hay datos del servidor.") };
  }
  const o = health.ollama;
  // Con Haiku el respaldo es siempre Gemini (ver effectiveFallback en el servidor).
  const fb = settings.routerBackend === "haiku" ? "agy" : settings.fallbackAgent;
  const fallback = `${AGENT_LABEL[fb]}${fb === "agy" ? " (agy)" : ""}`;
  if (settings.routerBackend === "haiku") {
    if (health.claude.found) {
      return {
        kind: "router",
        title: t("Router activo · Haiku (CLI)"),
        detail: t("Haiku clasifica cada prompt con claude, con esfuerzo bajo. Si falla, usa {fallback}.", { fallback }),
      };
    }
    return {
      kind: "fallback",
      title: `Fallback → ${fallback}`,
      detail: health.claude.error ?? t("El CLI de Claude no está disponible para clasificar."),
    };
  }
  if (o.running && o.modelAvailable) {
    return {
      kind: "router",
      title: t("Router activo · {model}", { model: o.model }),
      detail: t("Ollama responde en {url}. Auto clasifica cada prompt; si falla, usa {fallback}.", { url: o.url, fallback }),
    };
  }
  if (o.running && o.modelAvailable === false) {
    return {
      kind: "fallback",
      title: `Fallback → ${fallback}`,
      detail: t("Ollama está en marcha pero falta el modelo {model}. Descárgalo con: ollama pull {model}", { model: o.model }),
    };
  }
  return {
    kind: "fallback",
    title: `Fallback → ${fallback}`,
    detail: o.error ?? t("Ollama no está disponible."),
  };
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return s < 60 ? `${s.toFixed(1)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
}

export function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return t("ahora");
  if (m < 60) return t("hace {n} min", { n: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t("hace {n} h", { n: h });
  return t("hace {n} d", { n: Math.floor(h / 24) });
}
