import type { AgentId, Health, RouteSource, Settings } from "../types";

export const AGENT_LABEL: Record<AgentId, string> = { claude: "Claude", agy: "Gemini" };

export const SOURCE_LABEL: Record<RouteSource, string> = {
  router: "Router local (Ollama)",
  forced: "Selector manual",
  manual: "Selección manual",
  fallback: "Fallback (router no disponible)",
};

export interface RouterStatus {
  kind: "router" | "fallback" | "unknown";
  title: string;
  detail: string;
}

/** Qué hará el modo Auto ahora mismo, según el estado de Ollama y el agente de fallback. */
export function routerStatus(health: Health | null, settings: Settings | null): RouterStatus {
  if (!health || !settings) {
    return { kind: "unknown", title: "Router: comprobando…", detail: "Aún no hay datos del servidor." };
  }
  const o = health.ollama;
  const fallback = `${AGENT_LABEL[settings.fallbackAgent]}${settings.fallbackAgent === "agy" ? " (agy)" : ""}`;
  if (o.running && o.modelAvailable) {
    return {
      kind: "router",
      title: `Router activo · ${o.model}`,
      detail: `Ollama responde en ${o.url}. Auto clasifica cada prompt; si falla, usa ${fallback}.`,
    };
  }
  if (o.running && o.modelAvailable === false) {
    return {
      kind: "fallback",
      title: `Fallback → ${fallback}`,
      detail: `Ollama está en marcha pero falta el modelo ${o.model}. Descárgalo con: ollama pull ${o.model}`,
    };
  }
  return {
    kind: "fallback",
    title: `Fallback → ${fallback}`,
    detail: o.error ?? "Ollama no está disponible.",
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
  if (m < 1) return "ahora";
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.floor(h / 24)} d`;
}
