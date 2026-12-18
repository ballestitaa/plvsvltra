import { t } from "../lib/i18n";
import {
  AnimatePresence,
  motion,
} from "framer-motion";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUpRight,
  Check,
  ChevronRight,
  Compass,
  Cpu,
  Eye,
  EyeOff,
  Folder,
  FolderPlus,
  GitCompareArrows,
  Layers,
  Loader2,
  Palette,
  Route,
  SlidersHorizontal,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import { Suspense, lazy, useDeferredValue, useEffect, useRef, useState } from "react";
import { AGENT_LABEL, formatDuration, sourceLabel } from "../lib/agents";
import type { LiveTurn, ToolItem } from "../lib/stream";
import type { AgentId, Health, Message, RouteSource, Settings, UserProfile } from "../types";
import { ClaudeIcon, GeminiIcon, RouterIcon } from "./AgentIcons";
import { CopyButton } from "./CopyButton";
import { Logo } from "./Logo";
import { AsciiCanvas } from "./AsciiCanvas";
import WarpText from "./WarpText";
import { OrchestratorBeam } from "./OrchestratorBeam";
import { PermissionCards } from "./PermissionCards";
import { useSmoothWheel } from "../lib/smoothWheel";

// react-markdown + remark-gfm pesan mucho: se cargan al primer render de una respuesta.
// Mientras tanto se muestra el texto plano, sin saltos de layout relevantes.
const Markdown = lazy(() => import("./Markdown").then((m) => ({ default: m.Markdown })));

function MarkdownLazy({ content, threadId }: { content: string; threadId?: string | null }) {
  return (
    <Suspense fallback={<div className="md whitespace-pre-wrap">{content}</div>}>
      <Markdown content={content} threadId={threadId} />
    </Suspense>
  );
}

const SOURCE_BADGE: Record<RouteSource, { label: string; cls: string }> = {
  router: { label: "Auto", cls: "border-line bg-white/[0.03] text-zinc-400" },
  fallback: { label: "Fallback", cls: "border-amber-400/25 bg-amber-400/[0.07] text-amber-300/90" },
  forced: { label: "Manual", cls: "border-line bg-white/[0.03] text-zinc-400" },
  manual: { label: "Manual", cls: "border-line bg-white/[0.03] text-zinc-400" },
};

interface StarterCard {
  icon: typeof Compass;
  tag: string;
  title: string;
  description: string;
  prompt: string;
}

const STARTERS_BY_PROFILE = (): Record<UserProfile, StarterCard[]> => ({
  fullstack: [
    {
      icon: Compass,
      tag: t("Arquitectura"),
      title: t("Mapa del repositorio"),
      description: t("Analiza módulos clave, contratos HTTP/DB y puntos críticos del sistema."),
      prompt:
        t("Analiza la arquitectura actual del repositorio, resume sus módulos principales y señala posibles riesgos o cuellos de botella."),
    },
    {
      icon: GitCompareArrows,
      tag: t("Revisión"),
      title: t("Auditar cambios recientes"),
      description: t("Inspecciona el diff actual buscando regresiones, tipos rotos o casos borde."),
      prompt:
        t("Revisa los cambios recientes en git, verifica si hay posibles regresiones o casos borde sin cubrir y sugiere mejoras concretas."),
    },
    {
      icon: Layers,
      tag: t("Planificación"),
      title: t("Trazar plan técnico"),
      description: t("Diseña una estrategia paso a paso antes de editar archivos del proyecto."),
      prompt:
        t("Antes de modificar código, propón un plan técnico paso a paso indicando qué archivos tocarías y cómo validar cada cambio."),
    },
  ],
  frontend: [
    {
      icon: Palette,
      tag: t("UI / UX"),
      title: "Auditar componentes UI",
      description: t("Revisa jerarquía visual, contraste, accesibilidad y estados vacíos."),
      prompt:
        t("Inspecciona los componentes de interfaz actuales, detecta inconsistencias visuales o de accesibilidad y propón mejoras."),
    },
    {
      icon: Layers,
      tag: t("Estado"),
      title: t("Flujo de estado y render"),
      description: t("Detecta re-renders innecesarios y simplifica el acoplamiento de vistas."),
      prompt:
        t("Analiza cómo fluye el estado en el frontend, señala posibles re-renders innecesarios y sugiere cómo simplificarlo."),
    },
    {
      icon: GitCompareArrows,
      tag: t("Sistema visual"),
      title: t("Revisar tokens y CSS"),
      description: t("Unifica variables, radios, espaciados y micro-animaciones de la interfaz."),
      prompt:
        t("Revisa la configuración de estilos y tokens del proyecto y propón ajustes para mantener consistencia visual."),
    },
  ],
  scripting: [
    {
      icon: Terminal,
      tag: t("Automatización"),
      title: t("Crear script o CLI"),
      description: t("Diseña una utilidad reproducible con validación y manejo limpio de errores."),
      prompt:
        t("Propón y estructura un script limpio para automatizar la tarea principal de este repositorio con validación de argumentos."),
    },
    {
      icon: Cpu,
      tag: t("Diagnóstico"),
      title: "Perfilar procesos y I/O",
      description: t("Identifica cuellos de botella, subprocesos lentos o bloqueos."),
      prompt:
        t("Revisa la ejecución de comandos, procesos hijo y lectura de archivos para detectar cuellos de botella o bloqueos."),
    },
    {
      icon: GitCompareArrows,
      tag: t("Verificación"),
      title: "Blindar tests y edge cases",
      description: t("Añade cobertura para timeouts, rutas inválidas y códigos de salida."),
      prompt:
        t("Analiza los tests existentes y señala qué casos borde (timeouts, rutas inválidas, errores de salida) faltan por cubrir."),
    },
  ],
  custom: [
    {
      icon: Compass,
      tag: t("Explorar"),
      title: t("Resumen del proyecto"),
      description: t("Obtén una radiografía clara de archivos, dependencias y scripts."),
      prompt: t("Explora el repositorio actual y dame un resumen ejecutivo de su estructura, dependencias y comandos."),
    },
    {
      icon: Layers,
      tag: t("Planificar"),
      title: t("Planificar siguiente tarea"),
      description: t("Define alcance y criterios de aceptación antes de implementar."),
      prompt: t("Ayúdame a planificar la siguiente iteración sobre este proyecto definiendo archivos y validaciones."),
    },
    {
      icon: GitCompareArrows,
      tag: t("Revisar"),
      title: t("Revisar estado Git"),
      description: t("Comprueba cambios pendientes en el árbol de trabajo y posibles riesgos."),
      prompt: t("Revisa el estado actual de git y resume los cambios pendientes junto con posibles riesgos."),
    },
  ],
});

function dynamicGreeting(projectName?: string | null): string {
  const hour = new Date().getHours();
  const saludo =
    hour >= 6 && hour < 13
      ? t("Buenos días")
      : hour >= 13 && hour < 20
        ? t("Buenas tardes")
        : t("Sesión nocturna");
  return projectName
    ? t("{saludo}. Orquestación local entre Claude Code y Google Antigravity, con memoria compartida.", { saludo })
    : t("{saludo}. Orquestación local entre Claude Code y Google Antigravity.", { saludo });
}

/** Título gigante: WarpText (React Bits), vidrio que se curva con el cursor sobre Archivo en negrita. */
function HeroDisplayTitle({ text, compact = false }: { text: string; compact?: boolean }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 14, filter: "blur(8px)" }}
      animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      className="relative w-full select-none"
      style={{
        height: compact ? "clamp(80px, calc(14vh / var(--ui-zoom, 1.33)), 110px)" : "clamp(120px, calc(24vh / var(--ui-zoom, 1.33)), 200px)",
        color: "#e4e4e7",
      }}
    >
      <WarpText
        text={text}
        className="!min-h-0 h-full" /* .warp-text trae min-height: 220px, que ignoraba el alto del contenedor */
        fontFamily="'Archivo Variable', Archivo, ui-sans-serif, system-ui, sans-serif"
        fontWeight={700}
        fontSize={
          compact
            ? "clamp(2.4rem, min(calc(9vw / var(--ui-zoom, 1.33)), calc(10vh / var(--ui-zoom, 1.33))), 5rem)"
            : "clamp(3.2rem, min(calc(11vw / var(--ui-zoom, 1.33)), calc(16vh / var(--ui-zoom, 1.33))), 8.5rem)"
        }
        letterSpacing="-0.03em"
        warpStrength={0.05}
        speed={0.4}
        lens="bulge"
        pointerStrength={0.3}
        idleDrift={0.15}
        ripple={false}
        clickRipple
        intro
      />
    </motion.div>
  );
}

/** Placeholder animado (shimmer) con forma de mensaje mientras carga la conversación. */
function SkeletonTurn({ lines, align = "left" }: { lines: number; align?: "left" | "right" }) {
  return (
    <div className={`flex w-full flex-col gap-2.5 ${align === "right" ? "items-end" : "items-start"}`}>
      {Array.from({ length: lines }).map((_, i) => (
        <div
          key={i}
          className="skeleton-shimmer h-3.5 rounded-full"
          style={{ width: `${align === "right" ? 55 - i * 8 : 88 - i * 14}%`, animationDelay: `${i * 120}ms` }}
        />
      ))}
    </div>
  );
}

function AgentAvatar({ agent, active }: { agent: AgentId | null; active: boolean }) {
  if (agent === "claude") {
    return (
      <motion.div
        animate={
          active
            ? {
                scale: [1, 1.09, 1],
                boxShadow: [
                  "0 0 0px rgba(217,119,87,0)",
                  "0 0 14px rgba(217,119,87,0.45)",
                  "0 0 0px rgba(217,119,87,0)",
                ],
              }
            : { scale: 1, boxShadow: "0 0 0px rgba(217,119,87,0)" }
        }
        transition={active ? { duration: 1.8, repeat: Infinity, ease: "easeInOut" } : { duration: 0.2 }}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-claude/25 bg-claude/[0.08]"
      >
        <ClaudeIcon size={14} active={active} />
      </motion.div>
    );
  }

  if (agent === "agy") {
    return (
      <motion.div
        animate={
          active
            ? {
                rotate: [0, 8, -8, 0],
                boxShadow: [
                  "0 0 0px rgba(56,189,248,0)",
                  "0 0 14px rgba(56,189,248,0.42)",
                  "0 0 0px rgba(129,140,248,0)",
                ],
              }
            : { rotate: 0, boxShadow: "0 0 0px rgba(56,189,248,0)" }
        }
        transition={active ? { duration: 2.2, repeat: Infinity, ease: "easeInOut" } : { duration: 0.2 }}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-gemini/25 bg-gemini/[0.08]"
      >
        <GeminiIcon size={14} active={active} />
      </motion.div>
    );
  }

  return (
    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-line bg-panel text-zinc-400">
      <RouterIcon size={13} />
    </div>
  );
}

function LiveToolsBar({ tools }: { tools: ToolItem[] }) {
  const [collapsed, setCollapsed] = useState(false);
  if (tools.length === 0) return null;

  const runningCount = tools.filter((t) => t.status === "running").length;

  return (
    <div className="mb-3">
      <div className="mb-1.5 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel px-2.5 py-0.5 text-[11px] text-zinc-400 transition-colors hover:border-line-strong hover:text-zinc-200"
        >
          <ChevronRight
            size={11}
            className={`transition-transform duration-150 ${collapsed ? "" : "rotate-90"}`}
          />
          <Wrench size={10.5} className="text-zinc-500" />
          <span>
            {runningCount > 0
              ? `Ejecutando herramientas (${runningCount} activa${runningCount > 1 ? "s" : ""})`
              : `${tools.length} herramienta${tools.length > 1 ? "s" : ""} ejecutada${tools.length > 1 ? "s" : ""}`}
          </span>
        </button>
      </div>

      <AnimatePresence initial={false}>
        {!collapsed && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="flex flex-wrap gap-1.5 overflow-hidden"
          >
            {tools.map((t) => (
              <motion.div
                key={t.id}
                layout
                initial={{ opacity: 0, scale: 0.94, y: 2 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                transition={{ duration: 0.16, ease: "easeOut" }}
                title={t.result ? `${t.name} ${t.summary}\n↳ ${t.result}` : `${t.name} ${t.summary}`}
                className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                  t.status === "running"
                    ? "border-line-strong bg-raised text-zinc-200"
                    : t.status === "ok"
                      ? "border-line bg-panel text-zinc-400"
                      : "border-red-500/25 bg-red-500/[0.06] text-red-300"
                }`}
              >
                {t.status === "running" ? (
                  <Loader2 size={11} className="shrink-0 animate-spin text-zinc-300" />
                ) : t.status === "ok" ? (
                  <Check size={11} className="shrink-0 text-emerald-400" />
                ) : (
                  <XCircle size={11} className="shrink-0 text-red-400" />
                )}
                <span className="shrink-0 font-medium text-zinc-200">{t.name}</span>
                {t.summary && <span className="max-w-[220px] truncate text-zinc-500">{t.summary}</span>}
              </motion.div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function AssistantMessage({
  message,
  live,
  showCost,
  routerBackend,
}: {
  message: Message;
  live: LiveTurn | null;
  showCost: boolean;
  routerBackend: Settings["routerBackend"] | null;
}) {
  const [open, setOpen] = useState(false);
  const [showRouteNote, setShowRouteNote] = useState(false);

  const isLive = live !== null && live.messageId === message.id;
  const streaming = isLive && live.phase !== "finished" && message.status === "running";
  const isRouting = isLive && (live.phase === "connecting" || live.phase === "routing");
  const status = isLive && live.done ? live.done.status : message.status;
  const error = isLive && live.done ? live.done.error : message.error;
  const content = streaming || (isLive && live.done) ? live.text : message.content;
  const deferred = useDeferredValue(content);

  const agent = (isLive ? live.agent : null) ?? message.agent;
  const model = (isLive ? live.model : null) ?? message.model;
  const route = isLive ? live.route : null;
  const source = route?.source ?? message.route_source;
  const reason = route?.reason ?? message.route_reason;
  const tools = isLive ? live.tools : [];
  const stderr = isLive ? live.stderr.trim() : "";
  const totalMs = isLive && live.done ? live.done.totalMs : null;
  const costUsd = showCost && isLive ? live.costUsd : null;

  useEffect(() => {
    if (!isLive || !route?.reason) return;
    setShowRouteNote(true);
    const timer = window.setTimeout(() => setShowRouteNote(false), 3200);
    return () => window.clearTimeout(timer);
  }, [isLive, route?.reason]);

  useEffect(() => {
    if (isLive && live.text.length > 40) {
      setShowRouteNote(false);
    }
  }, [isLive, live?.text.length]);

  const hasDetails = Boolean(source || reason || tools.length > 0 || stderr);
  const sourceBadge = source ? SOURCE_BADGE[source] : null;

  return (
    <motion.article
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: "easeOut" }}
      className="group/msg"
    >
      <header className="mb-2.5 flex min-h-[28px] flex-wrap items-center gap-2 text-[12px]">
        <AnimatePresence mode="wait" initial={false}>
          {isRouting ? (
            <motion.div
              key="routing-pill"
              layoutId={`turn-header-${message.id}`}
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.18 }}
              className="relative inline-flex items-center gap-2 overflow-hidden rounded-full border border-line-strong bg-panel px-3 py-1"
            >
              <motion.span
                aria-hidden="true"
                animate={{ x: ["-100%", "220%"] }}
                transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
                className="pointer-events-none absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/[0.08] to-transparent"
              />
              <motion.span
                animate={{ opacity: [0.45, 1, 0.45] }}
                transition={{ duration: 1.2, repeat: Infinity }}
                className="flex items-center"
              >
                <ClaudeIcon size={12.5} />
              </motion.span>
              <span className="font-mono text-[11px] text-zinc-300">{t("Evaluando prompt…")}</span>
              <motion.span
                animate={{ opacity: [1, 0.45, 1] }}
                transition={{ duration: 1.2, repeat: Infinity }}
                className="flex items-center"
              >
                <GeminiIcon size={12.5} />
              </motion.span>
            </motion.div>
          ) : (
            <motion.div
              key="agent-identity"
              layoutId={`turn-header-${message.id}`}
              transition={{ type: "spring", stiffness: 460, damping: 34 }}
              className="flex flex-wrap items-center gap-2"
            >
              <AgentAvatar agent={agent} active={streaming} />

              <span
                className={`text-[13px] font-semibold tracking-tight ${
                  agent === "claude" ? "text-claude" : agent === "agy" ? "text-gemini" : "text-zinc-300"
                }`}
              >
                {agent ? AGENT_LABEL[agent] : "Orquestador"}
              </span>

              {model && (
                <span
                  className="max-w-[210px] truncate rounded-md border border-line bg-panel px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300"
                  title={model}
                >
                  {model}
                </span>
              )}

              {sourceBadge && (
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${sourceBadge.cls}`}
                  title={source ? sourceLabel(source, routerBackend) : undefined}
                >
                  {source === "router" ? (
                    <RouterIcon size={10.5} />
                  ) : source === "fallback" ? (
                    <AlertTriangle size={10} />
                  ) : (
                    <SlidersHorizontal size={10} />
                  )}
                  <span>{sourceBadge.label}</span>
                </span>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {!streaming && totalMs !== null && (
          <span className="font-mono text-[11px] text-zinc-500">
            {formatDuration(totalMs)}
            {costUsd !== null ? ` · $${costUsd.toFixed(4)}` : ""}
          </span>
        )}

        {hasDetails && (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className={`ml-auto inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
              open
                ? "border-line-strong bg-white/[0.05] text-zinc-200"
                : "border-transparent text-zinc-500 hover:border-line hover:bg-white/[0.03] hover:text-zinc-300"
            }`}
          >
            <ChevronRight
              size={11.5}
              className={`transition-transform duration-150 ${open ? "rotate-90" : ""}`}
            />
            <span>{t("Traza")}</span>
            {tools.length > 0 && (
              <span className="font-mono text-[10px] text-zinc-400">· {tools.length}</span>
            )}
          </button>
        )}
      </header>

      <AnimatePresence initial={false}>
        {showRouteNote && reason && !open && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <p className="mb-2.5 flex items-center gap-1.5 text-[11.5px] text-zinc-500">
              <RouterIcon size={11.5} className="text-zinc-500" />
              <span className="truncate">{reason}</span>
            </p>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {open && hasDetails && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="mb-3.5 space-y-2.5 rounded-card border border-line bg-panel px-3.5 py-3 text-[12px]">
              {(source || reason) && (
                <div className="flex items-start gap-2.5">
                  <Route size={12.5} className="mt-0.5 shrink-0 text-zinc-500" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-zinc-300">
                        {source ? sourceLabel(source, routerBackend) : t("Decisión de enrutado")}
                      </span>
                      {route?.effort && (
                        <span className="font-mono text-[10.5px] text-zinc-600">esfuerzo {route.effort}</span>
                      )}
                      {route?.routerMs != null && (
                        <span className="font-mono text-[10.5px] text-zinc-600">
                          {formatDuration(route.routerMs)}
                        </span>
                      )}
                    </div>
                    {reason && <p className="mt-0.5 leading-relaxed text-zinc-500">{reason}</p>}
                  </div>
                </div>
              )}

              {stderr && (
                <div className={source || reason ? "border-t border-line pt-2.5" : ""}>
                  <div className="mb-1 font-mono text-[10.5px] uppercase tracking-wider text-zinc-500">
                    stderr
                  </div>
                  <pre className="max-h-36 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-zinc-500">
                    {stderr}
                  </pre>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {isLive && <PermissionCards turnId={live.turnId} items={live.permissions} />}

      {isLive && <LiveToolsBar tools={tools} />}

      {deferred ? (
        <div className="relative">
          {agent === "agy" && streaming ? (
            <motion.div initial={{ opacity: 0.7 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }}>
              <MarkdownLazy content={deferred} threadId={message.thread_id} />
            </motion.div>
          ) : (
            <MarkdownLazy content={deferred} threadId={message.thread_id} />
          )}

          {streaming && (
            <motion.span
              aria-hidden="true"
              animate={{ opacity: [1, 0.25, 1] }}
              transition={{ duration: 0.9, repeat: Infinity, ease: "easeInOut" }}
              className={`ml-1 inline-block h-3.5 w-[3px] translate-y-[2px] rounded-full ${
                agent === "claude"
                  ? "bg-claude shadow-[0_0_8px_var(--accent-claude)]"
                  : agent === "agy"
                    ? "bg-gemini shadow-[0_0_8px_var(--accent-gemini)]"
                    : "bg-zinc-400"
              }`}
            />
          )}
        </div>
      ) : streaming && !isRouting ? (
        <div className="flex items-center gap-2 py-2 text-[12px] text-zinc-500">
          <span
            className={`h-1.5 w-1.5 animate-pulseDot rounded-full ${
              agent === "claude" ? "bg-claude" : agent === "agy" ? "bg-gemini" : "bg-zinc-400"
            }`}
          />
          <span className="font-mono text-[11.5px]">
            {agent === "claude" ? "Claude pensando…" : agent === "agy" ? "Gemini procesando…" : "Preparando…"}
          </span>
        </div>
      ) : null}

      {!streaming && status === "cancelled" && (
        <div className="mt-3 flex items-center gap-2 rounded-card border border-amber-400/25 bg-amber-400/[0.06] px-3.5 py-2 text-[12px] text-amber-300">
          <AlertTriangle size={13.5} className="shrink-0 text-amber-400" />
          <span>{t("Ejecución cancelada por el usuario.")}</span>
        </div>
      )}

      {!streaming && (status === "error" || status === "timeout") && (
        <div className="mt-3 rounded-card border border-red-500/25 bg-red-500/[0.06] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-red-300">
          <div className="mb-0.5 flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-red-400">
            <XCircle size={12} />
            <span>{status === "timeout" ? t("Tiempo límite excedido (timeout)") : t("Error en el agente")}</span>
          </div>
          <p className="whitespace-pre-wrap break-words">
            {error ?? t("El subproceso terminó con un error.")}
          </p>
        </div>
      )}

      {!streaming && content && (
        <div className="-ml-2 mt-2 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/msg:opacity-100">
          <CopyButton text={content} label={t("Copiar respuesta")} />
        </div>
      )}
    </motion.article>
  );
}

function UserMessage({ message }: { message: Message }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, ease: "easeOut" }}
      className="flex justify-end"
    >
      <div className="max-w-[82%] whitespace-pre-wrap break-words rounded-card border border-line bg-panel px-4 py-3 text-[15px] leading-relaxed text-zinc-100">
        {message.content}
      </div>
    </motion.div>
  );
}

function SpotlightCard({
  icon: Icon,
  tag,
  title,
  description,
  onClick,
}: {
  icon: typeof Compass;
  tag: string;
  title: string;
  description: string;
  onClick: () => void;
}) {
  const [spot, setSpot] = useState({ x: 0, y: 0, active: false });

  return (
    <motion.button
      type="button"
      whileHover={{ y: -2 }}
      whileTap={{ scale: 0.99 }}
      transition={{ type: "spring", stiffness: 450, damping: 30 }}
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        setSpot({ x: e.clientX - rect.left, y: e.clientY - rect.top, active: true });
      }}
      onMouseLeave={() => setSpot((s) => ({ ...s, active: false }))}
      onClick={onClick}
      className="group relative flex flex-col justify-between overflow-hidden rounded-card border border-line bg-panel p-5 text-left transition-colors hover:border-line-strong"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-200"
        style={{
          opacity: spot.active ? 1 : 0,
          background: `radial-gradient(220px circle at ${spot.x}px ${spot.y}px, var(--border-strong), transparent 72%)`,
        }}
      />

      <div className="relative z-10">
        <div className="mb-3.5 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-zinc-500">
            <Icon size={13.5} className="text-zinc-400 transition-colors group-hover:text-zinc-200" />
            {tag}
          </span>
          <ArrowUpRight
            size={14}
            className="text-zinc-600 transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-zinc-200"
          />
        </div>
        <div className="text-[15px] font-medium leading-snug text-zinc-100">{title}</div>
        <p className="mt-1.5 text-[13px] leading-relaxed text-zinc-500">{description}</p>
      </div>
    </motion.button>
  );
}

function InlineHealthPills({ health }: { health: Health | null }) {
  if (!health) return null;
  const items = [
    {
      name: "claude",
      ok: health.claude.found,
      icon: <ClaudeIcon size={12} />,
      detail: health.claude.found ? t("listo") : "ausente",
    },
    {
      name: "agy",
      ok: health.agy.found,
      icon: <GeminiIcon size={12} />,
      detail: health.agy.found ? t("listo") : "ausente",
    },
    {
      name: "ollama",
      ok: health.ollama.running && health.ollama.modelAvailable !== false,
      icon: <RouterIcon size={12} className="text-zinc-400" />,
      detail: health.ollama.running ? health.ollama.model : "fallback",
    },
  ];

  return (
    <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
      {items.map((item) => (
        <span
          key={item.name}
          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-panel/80 px-3 py-1 font-mono text-[11.5px] text-zinc-400"
        >
          {item.icon}
          <span className="text-zinc-200">{item.name}</span>
          <span className="text-zinc-500">· {item.detail}</span>
          <span className={`ml-0.5 h-1.5 w-1.5 rounded-full ${item.ok ? "bg-emerald-400" : "bg-amber-400"}`} />
        </span>
      ))}
    </div>
  );
}

export function ChatView({
  messages,
  live,
  loading,
  hasProject,
  projectName,
  health,
  userProfile = "fullstack",
  hideStarters = false,
  onToggleStarters,
  onQuickPrompt,
  asciiScene = null,
  asciiOpacity = 0.45,
  showCost = false,
  routerBackend = null,
  projects = [],
  onSelectProject,
  onAddFolder,
}: {
  /** Proyectos vinculados: la pantalla sin proyecto seleccionado los ofrece como acceso directo. */
  projects?: { id: string; name: string }[];
  onSelectProject?: (id: string) => void;
  onAddFolder?: () => void;
  asciiScene?: string | null;
  asciiOpacity?: number;
  showCost?: boolean;
  routerBackend?: Settings["routerBackend"] | null;
  messages: Message[];
  live: LiveTurn | null;
  loading: boolean;
  hasProject: boolean;
  projectName?: string | null;
  health?: Health | null;
  userProfile?: UserProfile;
  hideStarters?: boolean;
  onToggleStarters?: () => void;
  onQuickPrompt?: (prompt: string) => void;
}) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const stick = useRef(true);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  useSmoothWheel(scrollEl);
  const [showScrollDown, setShowScrollDown] = useState(false);
  // Ventana baja: pantalla de inicio compacta para que las tarjetas de inicio rápido no queden bajo el composer.
  // Valor inicial estimado con la ventana (sin cabecera ni zoom) para no montar el título dos veces.
  const [compact, setCompact] = useState(() => {
    const zoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ui-zoom")) || 1;
    return window.innerHeight / zoom - 48 < 800;
  });
  useEffect(() => {
    if (!scrollEl) return;
    const update = () => setCompact(scrollEl.clientHeight < 800);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(scrollEl);
    return () => ro.disconnect();
  }, [scrollEl]);

  useEffect(() => {
    const el = scroller.current;
    if (el && messages.length === 0) {
      el.scrollTop = 0; // pantalla de inicio: siempre desde arriba, para ver el título entero
    } else if (el && stick.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, live?.text, live?.tools.length, live?.phase]);

  function onScroll() {
    const el = scroller.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
    stick.current = nearBottom;
    setShowScrollDown(!nearBottom && el.scrollHeight > el.clientHeight + 120);
  }

  function scrollToBottom() {
    const el = scroller.current;
    if (!el) return;
    stick.current = true;
    setShowScrollDown(false);
    el.scrollTop = el.scrollHeight; // salto directo: no depende de la animación de scroll
  }

  if (!hasProject) {
    return (
      <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden px-6 pb-28 text-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute h-[340px] w-[560px] rounded-full blur-3xl"
          style={{
            background: "radial-gradient(ellipse, var(--aura-a) 0%, var(--aura-b) 48%, transparent 74%)",
          }}
        />
        {/* Fondo ASCII también en la pantalla sin proyecto (antes solo aparecía con un chat vacío) */}
        {asciiScene && (
          <motion.div
            key={`ascii-empty-${asciiScene}`}
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: asciiOpacity }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.6 }}
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            <AsciiCanvas scene={asciiScene} cover className="h-full w-full" />
          </motion.div>
        )}
        {/* Logo, título, texto y pastillas centrados en la columna, igual que el campo de abajo */}
        <Logo size={42} className="relative z-10 mb-5" />
        <HeroDisplayTitle text="PlvsVltra" />
        {/* Texto y pastillas centrados en la columna, igual que el campo de abajo */}
        <div className="relative z-10 flex flex-col items-center">
          {projects.length === 0 ? (
            <p className="mt-3 max-w-lg text-center text-lg leading-relaxed text-zinc-400">
              {t("Vincula una carpeta local desde la barra lateral para orquestar")}{" "}
              <span className="text-claude">Claude Code</span> {t("y")}{" "}
              <span className="text-gemini">Google Antigravity</span> {t("sobre una misma memoria compartida.")}
            </p>
          ) : (
            <p className="mt-3 max-w-lg text-center text-lg leading-relaxed text-zinc-400">{t("Elige un proyecto para continuar.")}</p>
          )}
          <div className="mt-4 flex max-w-xl flex-wrap items-center justify-center gap-2">
            {projects.slice(0, 4).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectProject?.(p.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line-strong bg-raised/80 px-3 py-1.5 text-[13px] font-medium text-zinc-100 transition-colors hover:bg-panel"
              >
                <Folder size={13.5} className="text-zinc-400" />
                <span className="max-w-[180px] truncate">{p.name}</span>
              </button>
            ))}
            {onAddFolder && (
              <button
                type="button"
                onClick={onAddFolder}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors ${
                  projects.length === 0
                    ? "border border-zinc-200 bg-zinc-100 text-zinc-900 hover:bg-white"
                    : "border border-line text-zinc-400 hover:border-line-strong hover:text-zinc-100"
                }`}
              >
                <FolderPlus size={13.5} />
                <span>{projects.length === 0 ? t("Vincular una carpeta") : t("Vincular otra carpeta")}</span>
              </button>
            )}
          </div>
          <div className="mt-0">
            <InlineHealthPills health={health ?? null} />
          </div>
        </div>
      </div>
    );
  }

  const writing = Boolean(live && live.phase !== "finished" && !live.lost);

  return (
    <div className="relative min-h-0 flex-1">
      {/* Fondo ASCII: solo en la pantalla de inicio, antes de escribir */}
      <AnimatePresence>
        {asciiScene && !loading && messages.length === 0 && (
          <motion.div
            key={`ascii-${asciiScene}`}
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: asciiOpacity }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.6 }}
            className="pointer-events-none absolute inset-0 z-base overflow-hidden"
          >
            <AsciiCanvas scene={asciiScene} cover className="h-full w-full" />
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {writing && (
          <motion.div
            key="beam"
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.25 }}
            className="pointer-events-none absolute inset-x-0 top-4 z-beam flex justify-center"
          >
            <OrchestratorBeam activeAgent={live?.agent ?? null} />
          </motion.div>
        )}
      </AnimatePresence>
      <div
        ref={(n) => {
          scroller.current = n;
          setScrollEl(n);
        }}
        onScroll={onScroll}
        className="h-full overflow-y-auto"
      >
        <div className="mx-auto flex w-full max-w-[860px] flex-col gap-8 px-6 pb-52 pt-8 sm:px-8">
          {loading && messages.length === 0 && (
            <div aria-busy="true" aria-label={t("Cargando conversación")} className="flex flex-col gap-6 py-10">
              <SkeletonTurn lines={2} />
              <SkeletonTurn lines={4} align="right" />
              <SkeletonTurn lines={3} />
            </div>
          )}

          {!loading && messages.length === 0 && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, ease: "easeOut" }}
              className={`relative flex flex-col items-center text-center ${compact ? "pt-2" : "pt-12 sm:pt-20"}`}
            >
              {/* Aura ambiental centrada detrás del Hero */}
              <div
                aria-hidden="true"
                className="pointer-events-none -top-10 absolute h-[320px] w-[620px] rounded-full blur-3xl"
                style={{
                  background: "radial-gradient(ellipse, var(--aura-a) 0%, var(--aura-b) 50%, transparent 75%)",
                }}
              />

              <div className="relative z-10 flex max-w-2xl flex-col items-center">
                {/* Halo degradado tras el texto para que no se confunda con el fondo ASCII */}
                {asciiScene && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-x-32 -inset-y-14 -z-10 blur-2xl"
                    style={{
                      background:
                        "radial-gradient(ellipse at center, color-mix(in srgb, var(--bg-app) 94%, transparent) 0%, color-mix(in srgb, var(--bg-app) 82%, transparent) 50%, transparent 78%)",
                    }}
                  />
                )}
                {/* Misma bienvenida que la pantalla de inicio; el proyecto activo ya se ve en la cabecera */}
                {!compact && <Logo size={42} className="mb-5" />}

                {/* key: WarpText no reajusta bien el alto de su lienzo si cambia el contenedor; se remonta */}
                <HeroDisplayTitle key={compact ? "compact" : "full"} text="PlvsVltra" compact={compact} />

                <motion.p
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.28, delay: 0.12 }}
                  className={`max-w-lg text-center leading-relaxed text-zinc-400 ${compact ? "mt-2 text-[15px]" : "mt-3 text-lg"}`}
                >
                  {dynamicGreeting(projectName)}
                </motion.p>

                {/* En ventanas bajas se omiten: el estado ya se ve en los puntos de la barra lateral */}
                {!compact && <InlineHealthPills health={health ?? null} />}
              </div>

              {/* Control discreto para mostrar/ocultar tarjetas de arranque rápido */}
              <div className={`relative z-10 flex w-full items-center justify-between border-b border-line pb-2.5 ${compact ? "mt-5" : "mt-9"}`}>
                <span className={`font-mono text-[11px] uppercase tracking-[0.12em] text-zinc-500 ${asciiScene ? "rounded-md bg-bg/80 px-2 py-0.5" : ""}`}>
                  {t("Inicio rápido")}
                </span>
                {onToggleStarters && (
                  <button
                    type="button"
                    onClick={onToggleStarters}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11.5px] text-zinc-500 transition-colors hover:bg-white/[0.04] hover:text-zinc-200 ${asciiScene ? "bg-bg/80" : ""}`}
                  >
                    {hideStarters ? <Eye size={12.5} /> : <EyeOff size={12.5} />}
                    <span>{hideStarters ? t("Mostrar sugerencias") : t("Lienzo limpio")}</span>
                  </button>
                )}
              </div>

              <AnimatePresence initial={false}>
                {!hideStarters && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.22, ease: "easeOut" }}
                    className="relative z-10 w-full overflow-hidden pt-3.5"
                  >
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      {STARTERS_BY_PROFILE()[userProfile].map((card) => (
                        <SpotlightCard
                          key={card.title}
                          icon={card.icon}
                          tag={card.tag}
                          title={card.title}
                          description={card.description}
                          onClick={() => onQuickPrompt?.(card.prompt)}
                        />
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}

          {messages.map((m) =>
            m.role === "user" ? (
              <UserMessage key={m.id} message={m} />
            ) : (
              <AssistantMessage key={m.id} message={m} live={live} showCost={showCost} routerBackend={routerBackend} />
            ),
          )}

          {live?.lost && !live.done && (
            <div className="rounded-card border border-amber-400/25 bg-amber-400/[0.06] px-3.5 py-2.5 text-[12.5px] text-amber-300">
              {t("Se interrumpió el stream SSE con el servidor local. Recarga la ventana para sincronizar el estado guardado.")}
            </div>
          )}
        </div>
      </div>

      <AnimatePresence>
        {showScrollDown && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 8, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.94 }}
            transition={{ duration: 0.16 }}
            onClick={scrollToBottom}
            style={{ x: "-50%" }}
            className="absolute bottom-60 left-1/2 z-beam inline-flex items-center gap-1.5 rounded-full border border-line-strong bg-raised/95 px-3 py-1.5 text-[11.5px] font-medium text-zinc-200 backdrop-blur-sm transition-colors hover:bg-panel hover:text-white"
          >
            <ArrowDown size={12} />
            <span>{t("Bajar al final")}</span>
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
