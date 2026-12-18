import { t } from "../lib/i18n";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronDown,
  Folder,
  FolderPlus,
  GitBranch,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings as SettingsIcon,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { timeAgo, type RouterStatus } from "../lib/agents";
import type { Health, Isolation, Project, Thread } from "../types";
import { Logo } from "./Logo";

type Tone = "ok" | "warn" | "bad";

const TONE_DOT: Record<Tone, string> = {
  ok: "bg-emerald-400",
  warn: "bg-amber-400",
  bad: "bg-red-400",
};

const TONE_TEXT: Record<Tone, string> = {
  ok: "text-emerald-400",
  warn: "text-amber-300",
  bad: "text-red-400",
};

function StatusDots({
  health,
  router,
  onRefresh,
  loading,
}: {
  health: Health | null;
  router: RouterStatus;
  onRefresh: () => void;
  loading: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const items: { name: string; tone: Tone | null; short: string; tip: string }[] = [
    {
      name: "claude",
      tone: health ? (health.claude.found ? "ok" : "bad") : null,
      short: health ? (health.claude.found ? (health.claude.version ?? t("disponible")) : t("no encontrado")) : t("comprobando…"),
      tip: health
        ? health.claude.found
          ? `claude ${health.claude.version ?? ""}`.trim()
          : t("claude no está en el PATH")
        : t("claude: comprobando…"),
    },
    {
      name: "agy",
      tone: health ? (health.agy.found ? "ok" : "bad") : null,
      short: health ? (health.agy.found ? (health.agy.version ?? t("disponible")) : t("no encontrado")) : t("comprobando…"),
      tip: health
        ? health.agy.found
          ? `agy ${health.agy.version ?? ""}`.trim()
          : t("agy no está en el PATH")
        : t("agy: comprobando…"),
    },
    {
      name: "ollama",
      tone: health ? (health.ollama.running && health.ollama.modelAvailable !== false ? "ok" : "warn") : null,
      short: health
        ? health.ollama.running
          ? health.ollama.modelAvailable !== false
            ? health.ollama.model
            : t("falta {model}", { model: health.ollama.model })
          : t("inactivo")
        : t("comprobando…"),
      tip: t("ollama · {title}. {detail}", { title: router.title, detail: router.detail }),
    },
  ];

  return (
    <div
      ref={wrapRef}
      className="relative"
      onMouseEnter={() => {
        const r = wrapRef.current?.getBoundingClientRect();
        if (r) setPos({ left: r.left, top: r.bottom + 6 });
        setHovered(true);
      }}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        onClick={onRefresh}
        className="flex items-center gap-1.5 rounded-full border border-transparent px-2 py-1.5 transition-colors hover:border-line hover:bg-white/[0.04]"
        aria-label={t("Estado de claude, agy y ollama (clic para comprobar)")}
      >
        {items.map((item) => (
          <span
            key={item.name}
            title={item.tip}
            className={`h-[6px] w-[6px] rounded-full transition-colors ${
              item.tone ? TONE_DOT[item.tone] : "bg-zinc-600"
            } ${loading ? "animate-pulseDot" : ""}`}
          />
        ))}
      </button>

      {createPortal(
      <AnimatePresence>
        {hovered && pos && (
          <motion.div
            initial={{ opacity: 0, y: 4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 3, scale: 0.98 }}
            transition={{ duration: 0.14, ease: "easeOut" }}
            style={{ left: pos.left, top: pos.top }}
            className="pointer-events-none fixed z-popover w-72 rounded-xl border border-line bg-raised p-4 text-[12px] leading-relaxed"
          >
            <div className="mb-1.5 flex items-center justify-between text-[10px] uppercase tracking-wider text-zinc-500">
              <span>{t("Binarios locales")}</span>
              <span className="font-mono normal-case text-zinc-600">{loading ? t("comprobando…") : t("clic = refrescar")}</span>
            </div>
            <div className="space-y-2.5">
              {items.map((item) => (
                <div key={item.name} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-mono text-zinc-300">
                    <span className={`h-1.5 w-1.5 rounded-full ${item.tone ? TONE_DOT[item.tone] : "bg-zinc-600"}`} />
                    {item.name}
                  </span>
                  <span className={`truncate font-mono text-[10.5px] ${item.tone ? TONE_TEXT[item.tone] : "text-zinc-500"}`}>
                    {item.short}
                  </span>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>,
      document.body,
      )}
    </div>
  );
}

/** Logo de GitHub (Simple Icons, CC0): usa el color del texto. */
export function GithubMark({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="shrink-0">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

/** Etiqueta que se pliega suavemente (ancho + opacidad) al contraer la barra. */
function Lbl({ collapsed, children, className = "" }: { collapsed: boolean; children: ReactNode; className?: string }) {
  return (
    <motion.span
      initial={false}
      animate={{ opacity: collapsed ? 0 : 1, width: collapsed ? 0 : "auto" }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className={`overflow-hidden whitespace-nowrap ${className}`}
    >
      {children}
    </motion.span>
  );
}

function RailButton({
  title,
  onClick,
  disabled,
  children,
}: {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

export function Sidebar({
  projects,
  selectedProjectId,
  onSelectProject,
  onGoHome,
  onAddProject,
  onDeleteProject,
  threads,
  selectedThreadId,
  onSelectThread,
  onNewThread,
  onDeleteThread,
  busyThreadId,
  health,
  router,
  onRefreshHealth,
  healthLoading,
  onOpenSettings,
  onOpenThemes,
  onOpenQuickSwitcher,
  activeThemeName,
  collapsed,
  onToggleCollapsed,
  addRequest = 0,
}: {
  projects: Project[];
  selectedProjectId: string | null;
  onSelectProject: (id: string) => void;
  /** Vuelve a la pantalla de inicio (sin proyecto ni hilo seleccionados). */
  onGoHome: () => void;
  onAddProject: (path: string) => Promise<boolean>;
  onDeleteProject: (project: Project) => void;
  threads: Thread[];
  selectedThreadId: string | null;
  onSelectThread: (id: string) => void;
  onNewThread: (isolation: Isolation) => void;
  onDeleteThread: (thread: Thread) => void;
  busyThreadId: string | null;
  health: Health | null;
  router: RouterStatus;
  onRefreshHealth: () => void;
  healthLoading: boolean;
  onOpenSettings: () => void;
  onOpenThemes: () => void;
  onOpenQuickSwitcher: () => void;
  activeThemeName?: string;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** Cada incremento abre el formulario de vincular carpeta (lo pide la pantalla de inicio). */
  addRequest?: number;
}) {
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (addRequest > 0) setAdding(true);
  }, [addRequest]);
  const [path, setPath] = useState("");
  const [worktree, setWorktree] = useState(false);
  const [hoveredRow, setHoveredRow] = useState<string | null>(null);

  async function submitPath() {
    if (!path.trim()) return;
    if (await onAddProject(path.trim())) {
      setPath("");
      setAdding(false);
    }
  }

  return (
    <motion.aside
      initial={false}
      animate={{ width: collapsed ? 60 : 250 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      style={{ fontFamily: '"Archivo Variable", "Inter Variable", ui-sans-serif, system-ui, sans-serif' }}
      className="flex h-full shrink-0 select-none flex-col overflow-hidden border-r border-line bg-panel"
    >
      {/* Cabecera: Monograma PV + Shimmer sutil + Puntos de estado en línea */}
      <div className={`flex h-12 shrink-0 items-center ${collapsed ? "justify-center" : "justify-between pl-3.5 pr-1.5"}`}>
        <button
          type="button"
          onClick={onGoHome}
          title={t("Inicio")}
          aria-label={t("Volver a la pantalla de inicio")}
          className="flex items-center rounded-md outline-none focus-visible:ring-1 focus-visible:ring-line-strong"
        >
          <Logo size={21} />
          <Lbl collapsed={collapsed}>
            <span className="brand-shimmer animate-shimmer block pl-2.5 text-[13.5px] font-semibold tracking-[-0.02em]">PlvsVltra</span>
          </Lbl>
        </button>
        {!collapsed && (
          <div className="flex items-center gap-0.5">
            <StatusDots health={health} router={router} onRefresh={onRefreshHealth} loading={healthLoading} />
            <button
              type="button"
              onClick={onToggleCollapsed}
              title="Contraer barra lateral (Ctrl+B)"
              aria-label="Contraer barra lateral"
              className="flex h-7 w-7 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-100"
            >
              <PanelLeftClose size={14.5} />
            </button>
          </div>
        )}
      </div>

      {collapsed && (
        <div className="flex animate-fadeIn flex-col items-center gap-1 px-1 pb-2">
          <RailButton title="Expandir barra lateral (Ctrl+B)" onClick={onToggleCollapsed}>
            <PanelLeftOpen size={15} />
          </RailButton>
          <RailButton
            title={t("Nuevo hilo")}
            onClick={() => onNewThread(worktree ? "worktree" : "project")}
            disabled={!selectedProjectId}
          >
            <Plus size={16} />
          </RailButton>
          <RailButton title={t("Saltar a…") + " (Ctrl+K)"} onClick={onOpenQuickSwitcher}>
            <Search size={14.5} />
          </RailButton>
        </div>
      )}

      {/* Acción principal: + Nuevo hilo + toggle de aislamiento git worktree + selector rápido */}
      {!collapsed && (
      <div className="animate-fadeIn space-y-1.5 px-2.5 pb-2.5 pt-0.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onNewThread(worktree ? "worktree" : "project")}
            disabled={!selectedProjectId}
            className="group flex h-8 flex-1 items-center justify-between rounded-lg border border-line bg-white/[0.025] px-2.5 text-[12.5px] font-medium text-zinc-200 transition-colors hover:border-line-strong hover:bg-white/[0.055] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span className="flex items-center gap-1.5">
              <Plus size={14} className="text-zinc-400 transition-colors group-hover:text-zinc-100" />
              <span>{t("Nuevo hilo")}</span>
            </span>
            {worktree && (
              <span className="rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                worktree
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setWorktree((v) => !v)}
            disabled={!selectedProjectId}
            aria-pressed={worktree}
            title={
              worktree
                ? t("Aislamiento en git worktree activado para nuevos hilos")
                : t("Crear nuevos hilos en git worktree aislado")
            }
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              worktree
                ? "border-line-strong bg-white/[0.08] text-zinc-100"
                : "border-line bg-transparent text-zinc-500 hover:border-line-strong hover:bg-white/[0.04] hover:text-zinc-300"
            }`}
          >
            <GitBranch size={13.5} />
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenQuickSwitcher}
          className="flex h-7 w-full items-center justify-between rounded-lg border border-line bg-bg/60 px-2.5 text-[11.5px] text-zinc-500 transition-colors hover:border-line-strong hover:text-zinc-300"
          title={t("Selector rápido de hilos y proyectos (Ctrl+K / Cmd+K)")}
        >
          <span className="flex items-center gap-1.5">
            <Search size={11.5} />
            <span>{t("Saltar a…")}</span>
          </span>
          <kbd className="font-mono text-[10px] text-zinc-600">Ctrl K</kbd>
        </button>
      </div>
      )}

      {/* Árbol de proyectos e hilos agrupados */}
      {collapsed ? (
        <nav className="flex min-h-0 flex-1 animate-fadeIn flex-col items-center gap-1 overflow-y-auto px-1 pb-3 pt-1">
          {projects.map((p) => (
            <button
              key={p.id}
              type="button"
              title={p.name}
              aria-label={p.name}
              onClick={() => onSelectProject(p.id)}
              className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors hover:bg-white/[0.06] ${
                p.id === selectedProjectId ? "bg-white/[0.07] text-zinc-100" : "text-zinc-500 hover:text-zinc-200"
              }`}
            >
              <Folder size={15} />
            </button>
          ))}
        </nav>
      ) : (
      <nav
        className="min-h-0 flex-1 animate-fadeIn overflow-y-auto px-2 pb-3 pt-1"
        onMouseLeave={() => setHoveredRow(null)}
      >
        <div className="mb-1 flex items-center justify-between px-2 py-1">
          <span className="text-[10.5px] font-medium uppercase tracking-[0.08em] text-zinc-500">
            {t("Espacios")}
          </span>
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="flex h-5 w-5 items-center justify-center rounded-md text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
            title={adding ? t("Cerrar") : t("Vincular carpeta local")}
            aria-label={adding ? t("Cerrar") : t("Vincular carpeta local")}
          >
            {adding ? <X size={12.5} /> : <FolderPlus size={12.5} />}
          </button>
        </div>

        <AnimatePresence initial={false}>
          {adding && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.16, ease: "easeOut" }}
              className="overflow-hidden"
            >
              <div className="mb-2 px-1 pt-0.5">
                <input
                  autoFocus
                  className="field font-mono !py-1.5 !text-[11.5px]"
                  placeholder="C:\ruta\al\repositorio"
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void submitPath();
                    if (e.key === "Escape") setAdding(false);
                  }}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {projects.length === 0 && !adding && (
          <div className="px-2 py-6 text-center">
            <p className="text-[12px] leading-relaxed text-zinc-500">
              {t("Ningún repositorio vinculado.")}
            </p>
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-line bg-white/[0.025] px-2.5 py-1 text-[11.5px] font-medium text-zinc-300 transition-colors hover:border-line-strong hover:bg-white/[0.05] hover:text-white"
            >
              <FolderPlus size={12} /> {t("Añadir carpeta")}
            </button>
          </div>
        )}

        <div className="space-y-1">
          {projects.map((p) => {
            const active = p.id === selectedProjectId;
            const projHoverKey = `proj:${p.id}`;

            return (
              <div key={p.id}>
                <div
                  onMouseEnter={() => setHoveredRow(projHoverKey)}
                  onClick={() => onSelectProject(p.id)}
                  title={p.path}
                  className={`group relative flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px] transition-colors ${
                    active ? "text-zinc-100" : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  {hoveredRow === projHoverKey && (
                    <motion.span
                      layoutId="sidebar-hover-bg"
                      transition={{ type: "spring", stiffness: 520, damping: 38 }}
                      className="pointer-events-none absolute inset-0 rounded-lg bg-white/[0.04]"
                    />
                  )}
                  <ChevronDown
                    size={12}
                    className={`relative z-10 shrink-0 text-zinc-600 transition-transform duration-150 ${
                      active ? "rotate-0 text-zinc-400" : "-rotate-90"
                    }`}
                  />
                  <Folder size={13} className={`relative z-10 shrink-0 ${active ? "text-zinc-300" : "text-zinc-600"}`} />
                  <span className="relative z-10 flex-1 truncate font-medium">{p.name}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteProject(p);
                    }}
                    title={t("Quitar proyecto de PlvsVltra (no borra archivos)")}
                    className="relative z-10 flex h-5 w-5 items-center justify-center rounded text-zinc-600 opacity-0 transition-opacity hover:text-zinc-300 group-hover:opacity-100"
                  >
                    <Trash2 size={11.5} />
                  </button>
                </div>

                <AnimatePresence initial={false}>
                  {active && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={{ opacity: 0, height: 0 }}
                      transition={{ duration: 0.18, ease: "easeOut" }}
                      className="overflow-hidden"
                    >
                      <div className="ml-3.5 mt-0.5 space-y-0.5 border-l border-line pl-2">
                        {threads.length === 0 ? (
                          <p className="px-2 py-1.5 text-[11.5px] text-zinc-600">{t("Sin hilos activos")}</p>
                        ) : (
                          threads.map((th) => {
                            const current = th.id === selectedThreadId;
                            const busy = th.id === busyThreadId;
                            const threadHoverKey = `thread:${th.id}`;

                            return (
                              <div
                                key={th.id}
                                onMouseEnter={() => setHoveredRow(threadHoverKey)}
                                onClick={() => onSelectThread(th.id)}
                                className={`group relative flex cursor-pointer items-center gap-2 rounded-md py-1.5 pl-2 pr-1.5 text-[12.5px] transition-colors ${
                                  current ? "text-zinc-50" : "text-zinc-400 hover:text-zinc-200"
                                }`}
                              >
                                {current && (
                                  <motion.span
                                    layoutId="sidebar-active-thread"
                                    transition={{ type: "spring", stiffness: 500, damping: 38 }}
                                    className="pointer-events-none absolute inset-0 rounded-md bg-white/[0.065]"
                                  />
                                )}
                                {!current && hoveredRow === threadHoverKey && (
                                  <motion.span
                                    layoutId="sidebar-hover-bg"
                                    transition={{ type: "spring", stiffness: 520, damping: 38 }}
                                    className="pointer-events-none absolute inset-0 rounded-md bg-white/[0.035]"
                                  />
                                )}

                                {busy ? (
                                  <span className="relative z-10 h-1.5 w-1.5 shrink-0 animate-pulseDot rounded-full bg-zinc-100" />
                                ) : th.isolation === "worktree" ? (
                                  <GitBranch size={11} className="relative z-10 shrink-0 text-zinc-500" />
                                ) : null}

                                <span className="relative z-10 flex-1 truncate">{th.title}</span>

                                <span className="relative z-10 shrink-0 font-mono text-[10px] text-zinc-600 group-hover:hidden">
                                  {timeAgo(th.updated_at)}
                                </span>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteThread(th);
                                  }}
                                  title={t("Eliminar hilo")}
                                  className="relative z-10 hidden h-5 w-5 shrink-0 items-center justify-center rounded text-zinc-500 hover:text-red-300 group-hover:inline-flex"
                                >
                                  <Trash2 size={11.5} />
                                </button>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </nav>
      )}

      {collapsed ? (
        <div className="flex animate-fadeIn flex-col items-center gap-1 border-th border-line px-1 py-2">
          <RailButton title={t("Temas & Mods")} onClick={onOpenThemes}>
            <Palette size={15} />
          </RailButton>
          <RailButton title={t("Ajustes")} onClick={onOpenSettings}>
            <SettingsIcon size={15} />
          </RailButton>
          <a
            href="https://github.com/ballestitaa"
            target="_blank"
            rel="noreferrer noopener"
            title="made by ballestitaa"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-100"
          >
            <GithubMark size={15} />
          </a>
        </div>
      ) : (
      <div className="animate-fadeIn space-y-0.5 border-t border-line p-2">
        <button
          type="button"
          onClick={onOpenThemes}
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.04] hover:text-zinc-100"
        >
          <span className="flex items-center gap-2">
            <Palette size={13.5} className="text-zinc-500" />
            <span>{t("Temas & Mods")}</span>
          </span>
          {activeThemeName && (
            <span className="max-w-[84px] truncate font-mono text-[10px] text-zinc-500">
              {activeThemeName}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.04] hover:text-zinc-100"
        >
          <span className="flex items-center gap-2">
            <SettingsIcon size={13.5} className="text-zinc-500" />
            <span>{t("Ajustes")}</span>
          </span>
          <span className="font-mono text-[10px] text-zinc-600">
            {router.kind === "router" ? "auto" : router.kind === "fallback" ? "fallback" : "…"}
          </span>
        </button>

        <div className="flex items-center justify-between px-2.5 pb-0.5 pt-1.5">
          <a
            href="https://github.com/ballestitaa"
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-1.5 font-mono text-[11px] text-zinc-500 transition-colors hover:text-zinc-200"
          >
            <GithubMark size={12} />
            made by ballestitaa
          </a>
        </div>
      </div>
      )}
    </motion.aside>
  );
}
