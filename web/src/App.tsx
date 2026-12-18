import { setLang, t } from "./lib/i18n";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { AlertCircle, GitBranch, PanelRight, ShieldAlert, X } from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "./api";
import { ChatView } from "./components/Chat";
import { AppSkeleton } from "./components/AppSkeleton";
import { ConfirmDialog, type ConfirmRequest } from "./components/ConfirmDialog";
import { ContextPanel } from "./components/ContextPanel";
import { PromptBar } from "./components/PromptBar";
import { QuickSwitcher } from "./components/QuickSwitcher";
import type { SettingsTab } from "./components/SettingsModal";
import { Sidebar } from "./components/Sidebar";
import { UsagePopover } from "./components/UsagePopover";
import { WindowControls } from "./components/WindowControls";
import { isDesktop } from "./lib/desktop";
import { routerStatus } from "./lib/agents";
import { loadScene } from "./lib/ascii/scenes";
import { applyEvent, newLiveTurn, openTurnStream, type LiveTurn } from "./lib/stream";
import {
  THEME_PRESETS,
  applyAppearance,
  getActiveSlashCommands,
  loadAppearance,
  saveAppearance,
  type AppearanceState,
} from "./lib/themes";
import type {
  BridgeState,
  GitSnapshot,
  Health,
  Isolation,
  Message,
  ModelFamily,
  Project,
  Settings,
  Thread,
  ThreadMode,
  UsageResponse,
} from "./types";

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// Carga bajo demanda: Ajustes (con Temas & Mods e instalador de Ollama) y el asistente de primer uso
// no se descargan hasta que el usuario los abre.
const SettingsModal = lazy(() => import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal })));
const OnboardingWizard = lazy(() => import("./components/OnboardingWizard").then((m) => ({ default: m.OnboardingWizard })));

export default function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [health, setHealth] = useState<Health | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [usage, setUsage] = useState<UsageResponse | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>("general");
  const [appearance, setAppearance] = useState<AppearanceState>(() => loadAppearance());

  const [summary, setSummary] = useState<string | null>(null);
  const [bridgeState, setBridgeState] = useState<BridgeState | null>(null);
  const [git, setGit] = useState<GitSnapshot | null>(null);
  const [sideLoading, setSideLoading] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);

  const [mode, setMode] = useState<ThreadMode>("auto");
  // Modelo elegido a mano en la barra para cada agente forzado ("" = el que decide el router/ajustes).
  const [directModels, setDirectModels] = useState<Record<"claude" | "agy", string>>({ claude: "", agy: "" });
  const [modelLists, setModelLists] = useState<Record<"claude" | "agy", ModelFamily[]>>({ claude: [], agy: [] });
  useEffect(() => {
    if (mode === "auto" || modelLists[mode].length > 0) return;
    const load = mode === "claude" ? api.claudeModels() : api.agyModels();
    load.then((r) => setModelLists((prev) => ({ ...prev, [mode]: r.families }))).catch(() => undefined);
  }, [mode, modelLists]);
  const [live, setLive] = useState<LiveTurn | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [promptSeed, setPromptSeed] = useState<{ id: number; text: string } | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [forceOnboarding, setForceOnboarding] = useState(false);
  const [booted, setBooted] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem("plvsvltra.sidebarCollapsed") === "1";
    } catch {
      return false;
    }
  });
  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((v) => {
      try {
        window.localStorage.setItem("plvsvltra.sidebarCollapsed", v ? "0" : "1");
      } catch {
        // ignore
      }
      return !v;
    });
  }, []);
  // Ventana estrecha (en px de UI, sin el zoom): el panel de contexto flota encima en vez de aplastar el chat.
  const [overlayPanel, setOverlayPanel] = useState(false);
  useEffect(() => {
    const update = () => {
      const zoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--ui-zoom")) || 1;
      setOverlayPanel(document.documentElement.clientWidth / zoom < 1280);
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  const [addRequest, setAddRequest] = useState(0);
  const [confirmReq, setConfirmReq] = useState<(ConfirmRequest & { resolve: (v: boolean) => void }) | null>(null);
  const ask = useCallback(
    (req: ConfirmRequest) => new Promise<boolean>((resolve) => setConfirmReq({ ...req, resolve })),
    [],
  );
  const confirmOpen = confirmReq !== null;
  const answerConfirm = useCallback((value: boolean) => {
    setConfirmReq((cur) => {
      cur?.resolve(value);
      return null;
    });
  }, []);

  const closeStream = useRef<(() => void) | null>(null);
  const liveRef = useRef<LiveTurn | null>(null);
  const selection = useRef({ projectId, threadId });
  liveRef.current = live;
  selection.current = { projectId, threadId };

  const project = useMemo(() => projects.find((p) => p.id === projectId) ?? null, [projects, projectId]);
  const thread = useMemo(() => threads.find((t) => t.id === threadId) ?? null, [threads, threadId]);
  const router = useMemo(() => routerStatus(health, settings), [health, settings]);
  const running = live !== null && live.phase !== "finished" && !live.lost;
  const slashCommands = useMemo(() => getActiveSlashCommands(appearance.enabledPacks), [appearance.enabledPacks]);
  const activeThemeName = useMemo(
    () => THEME_PRESETS().find((t) => t.id === appearance.presetId)?.name ?? "Noir",
    [appearance.presetId],
  );

  // Precarga la escena ASCII elegida mientras se muestra el skeleton, para que aparezca sin esperar.
  useEffect(() => {
    if (appearance.asciiScene) void loadScene(appearance.asciiScene);
  }, [appearance.asciiScene]);

  useEffect(() => {
    applyAppearance(appearance);
    saveAppearance(appearance);
  }, [appearance]);

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((t) => (t === message ? null : t)), 7000);
  }, []);

  // ---- carga de datos ----
  const refreshHealth = useCallback(async () => {
    setHealthLoading(true);
    try {
      setHealth(await api.health(true));
    } catch (e) {
      notify(errText(e));
    } finally {
      setHealthLoading(false);
    }
  }, [notify]);

  const refreshUsage = useCallback(async () => {
    setUsageLoading(true);
    try {
      setUsage(await api.refreshUsage());
    } catch (e) {
      notify(errText(e));
    } finally {
      setUsageLoading(false);
    }
  }, [notify]);

  const refreshSide = useCallback(async () => {
    const { projectId: pid, threadId: tid } = selection.current;
    if (!pid) {
      setSummary(null);
      setBridgeState(null);
      setGit(null);
      return;
    }
    setSideLoading(true);
    try {
      const [ctx, snapshot] = await Promise.all([api.context(pid), tid ? api.threadGit(tid) : api.projectGit(pid)]);
      setSummary(ctx.summary);
      setBridgeState(ctx.state);
      setGit(snapshot);
    } catch (e) {
      notify(errText(e));
    } finally {
      setSideLoading(false);
    }
  }, [notify]);

  const refreshThreads = useCallback(
    async (pid: string) => {
      try {
        setThreads(await api.threads(pid));
      } catch (e) {
        notify(errText(e));
      }
    },
    [notify],
  );

  useEffect(() => {
    void (async () => {
      try {
        const [list, s, h, cachedUsage] = await Promise.all([
          api.projects(),
          api.settings(),
          api.health(),
          api.usage().catch(() => null),
        ]);
        setProjects(list);
        setSettings(s);
        setHealth(h);
        if (cachedUsage) setUsage(cachedUsage);
      } catch (e) {
        notify(errText(e));
      } finally {
        window.setTimeout(() => setBooted(true), 600);
      }
    })();
  }, [notify]);

  // Al cambiar de proyecto: hilos y memoria compartida.
  useEffect(() => {
    setThreadId(null);
    setThreads([]);
    setMessages([]);
    if (!projectId) {
      void refreshSide();
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const list = await api.threads(projectId);
        if (cancelled) return;
        setThreads(list);
        if (list[0]) setThreadId(list[0].id);
      } catch (e) {
        notify(errText(e));
      }
    })();
    void refreshSide();
    return () => {
      cancelled = true;
    };
  }, [projectId, notify, refreshSide]);

  const attach = useCallback(
    (turnId: string, tid: string, messageId: string) => {
      closeStream.current?.();
      setLive(newLiveTurn(turnId, tid, messageId));
      closeStream.current = openTurnStream(turnId, {
        onEvent: (event) => {
          setLive((prev) => (prev && prev.turnId === turnId ? applyEvent(prev, event) : prev));
          if (event.type === "done") {
            const { projectId: pid, threadId: cur } = selection.current;
            if (cur === tid) void api.messages(tid).then(setMessages).catch((e) => notify(errText(e)));
            if (pid) void refreshThreads(pid);
            void refreshSide();
            void api.usage().then(setUsage).catch(() => undefined);
          }
        },
        onLost: () => setLive((prev) => (prev && prev.turnId === turnId ? { ...prev, lost: true } : prev)),
      });
    },
    [notify, refreshSide, refreshThreads],
  );

  // Al cambiar de hilo: mensajes, modo y, si el servidor está ejecutando ese hilo, reenganche al stream.
  useEffect(() => {
    if (!threadId) {
      setMessages([]);
      void refreshSide();
      return;
    }
    let cancelled = false;
    setLoadingMessages(true);
    void (async () => {
      try {
        const [msgs, active] = await Promise.all([api.messages(threadId), api.activeTurn()]);
        if (cancelled) return;
        setMessages(msgs);
        if (active && active.threadId === threadId && liveRef.current?.turnId !== active.turnId) {
          const pending = [...msgs].reverse().find((m) => m.role === "assistant" && m.status === "running");
          if (pending) attach(active.turnId, threadId, pending.id);
        }
      } catch (e) {
        if (!cancelled) notify(errText(e));
      } finally {
        if (!cancelled) setLoadingMessages(false);
      }
    })();
    void refreshSide();
    return () => {
      cancelled = true;
    };
  }, [threadId, attach, notify, refreshSide]);

  useEffect(() => {
    if (thread) setMode(thread.mode);
  }, [thread?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => closeStream.current?.(), []);

  // Atajos globales: Ctrl/Cmd + K (selector rápido) y Esc (cancelar turno activo cuando no hay modales)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setQuickOpen((v) => !v);
        return;
      }
      if (e.key === "Escape" && !settingsOpen && !quickOpen && !usageOpen && !confirmOpen && running && liveRef.current) {
        e.preventDefault();
        void api.cancelTurn(liveRef.current.turnId).catch((err) => notify(errText(err)));
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settingsOpen, quickOpen, usageOpen, confirmOpen, running, notify, toggleSidebar]);

  // ---- acciones ----
  async function addProject(path: string): Promise<boolean> {
    try {
      const p = await api.addProject(path);
      setProjects((prev) => (prev.some((x) => x.id === p.id) ? prev : [p, ...prev]));
      setProjectId(p.id);
      return true;
    } catch (e) {
      notify(errText(e));
      return false;
    }
  }

  async function deleteProject(p: Project) {
    const ok = await ask({
      title: t("Quitar proyecto"),
      message: t("¿Quitar {name} de PlvsVltra?\nNo se borra la carpeta ni su contenido.", { name: `"${p.name}"` }),
      okLabel: t("Quitar"),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteProject(p.id);
      const rest = projects.filter((x) => x.id !== p.id);
      setProjects(rest);
      if (projectId === p.id) setProjectId(rest[0]?.id ?? null);
    } catch (e) {
      notify(errText(e));
    }
  }

  async function createThread(isolation: Isolation): Promise<Thread | null> {
    if (!projectId) return null;
    try {
      const created = await api.createThread(projectId, { mode, isolation });
      setThreads((prev) => [created, ...prev]);
      setThreadId(created.id);
      return created;
    } catch (e) {
      notify(errText(e));
      return null;
    }
  }

  async function deleteThread(target: Thread) {
    const ok = await ask({
      title: t("Eliminar hilo"),
      message: t("¿Eliminar el hilo {title}?", { title: `"${target.title}"` }),
      okLabel: t("Eliminar"),
      danger: true,
    });
    if (!ok) return;
    const opts: { removeWorktree?: boolean; force?: boolean } = {};
    if (target.isolation === "worktree") {
      opts.removeWorktree = await ask({
        title: t("Carpeta de trabajo"),
        message:
          t("Este hilo usa un git worktree.\n¿Eliminar también su carpeta de trabajo? La rama git se conserva."),
        okLabel: t("Eliminar carpeta"),
        cancelLabel: t("Conservar carpeta"),
        danger: true,
      });
    }
    try {
      try {
        await api.deleteThread(target.id, opts);
      } catch (e) {
        if (e instanceof ApiError && e.status === 409 && opts.removeWorktree && /sin confirmar/.test(e.message)) {
          const force = await ask({
            title: t("Cambios sin confirmar"),
            message: t("{msg}\n¿Descartar esos cambios?", { msg: e.message }),
            okLabel: t("Descartar"),
            danger: true,
          });
          if (!force) return;
          await api.deleteThread(target.id, { ...opts, force: true });
        } else {
          throw e;
        }
      }
      setThreads((prev) => prev.filter((x) => x.id !== target.id));
      if (threadId === target.id) setThreadId(null);
    } catch (e) {
      notify(errText(e));
    }
  }

  async function send(prompt: string): Promise<boolean> {
    if (!project) return false;
    try {
      let tid = threadId;
      if (!tid) {
        const created = await createThread("project");
        if (!created) return false;
        tid = created.id;
      }
      const started = await api.startTurn(tid, prompt, mode, mode === "auto" ? null : directModels[mode] || null);
      setMessages(await api.messages(tid));
      attach(started.turnId, tid, started.assistantMessage.id);
      return true;
    } catch (e) {
      notify(errText(e));
      return false;
    }
  }

  async function cancel() {
    if (!live) return;
    try {
      await api.cancelTurn(live.turnId);
    } catch (e) {
      notify(errText(e));
    }
  }

  async function saveSummary(content: string): Promise<boolean> {
    if (!projectId) return false;
    try {
      await api.saveSummary(projectId, content);
      return true;
    } catch (e) {
      notify(errText(e));
      return false;
    }
  }

  const disabledReason = !project ? t("Añade o selecciona un proyecto para empezar.") : null;
  const activePath =
    thread?.isolation === "worktree" && thread.worktree_path ? thread.worktree_path : project?.path;
  const showOnboarding = settings !== null && (!settings.onboardingCompleted || forceOnboarding);

  // El idioma vive en un módulo: se fija antes de pintar. La key remonta la interfaz al cambiarlo.
  const uiLang = settings?.uiLanguage ?? "en";
  setLang(uiLang);

  if (!booted) return <AppSkeleton />;

  return (
    <MotionConfig key={uiLang} reducedMotion={settings?.forceAnimations === false ? "user" : "never"}>
      <div className="relative flex h-full overflow-hidden bg-bg text-zinc-200">
      <Sidebar
        projects={projects}
        selectedProjectId={projectId}
        onSelectProject={setProjectId}
        onGoHome={() => {
          setProjectId(null);
          setThreadId(null);
        }}
        onAddProject={addProject}
        onDeleteProject={deleteProject}
        threads={threads}
        selectedThreadId={threadId}
        onSelectThread={setThreadId}
        onNewThread={(iso) => void createThread(iso)}
        onDeleteThread={deleteThread}
        busyThreadId={running ? live.threadId : null}
        health={health}
        router={router}
        onRefreshHealth={() => void refreshHealth()}
        healthLoading={healthLoading}
        onOpenSettings={() => {
          setSettingsInitialTab("general");
          setSettingsOpen(true);
        }}
        onOpenThemes={() => {
          setSettingsInitialTab("themes");
          setSettingsOpen(true);
        }}
        onOpenQuickSwitcher={() => setQuickOpen(true)}
        activeThemeName={activeThemeName}
        collapsed={sidebarCollapsed}
        onToggleCollapsed={toggleSidebar}
        addRequest={addRequest}
      />

      <main className="relative flex min-w-0 flex-1 flex-col bg-bg">
        {/* Barra superior editorial */}
        <header
          className={`relative flex h-12 shrink-0 items-center justify-between gap-4 border-b border-line pl-6 ${isDesktop ? "pr-0" : "pr-6"}`}
        >
          {/* App de escritorio: toda la barra arrastra la ventana; los botones quedan por encima */}
          {isDesktop && <div data-tauri-drag-region className="absolute inset-0" />}
          <div className={`relative flex min-w-0 items-center gap-2 text-[12.5px] ${isDesktop ? "pointer-events-none" : ""}`}>
            {project ? (
              <>
                <span className="shrink-0 text-zinc-500">{project.name}</span>
                {thread && (
                  <>
                    <span className="text-zinc-700">/</span>
                    <span className="min-w-[5rem] truncate font-medium text-zinc-100" title={thread.title}>{thread.title}</span>
                  </>
                )}
                {thread?.isolation === "worktree" && (
                  <span className="hidden shrink-0 items-center gap-1 rounded border border-gemini/20 bg-gemini/10 px-1.5 py-0.5 font-mono text-[10px] text-gemini sm:inline-flex">
                    <GitBranch size={10} />
                    {thread.worktree_branch ?? "worktree"}
                  </span>
                )}
              </>
            ) : (
              <span className="font-medium text-zinc-400">PlvsVltra</span>
            )}

            {activePath && (
              <span
                className="hidden truncate pl-2 font-mono text-[11px] text-zinc-600 2xl:inline"
                title={activePath}
              >
                {activePath}
              </span>
            )}
          </div>

          <div className="relative ml-auto flex shrink-0 items-center gap-2">
            <UsagePopover
              usage={usage}
              loading={usageLoading}
              open={usageOpen}
              onOpenChange={setUsageOpen}
              onRefresh={() => void refreshUsage()}
            />

            {settings?.permissionPolicy === "auto" && (
              <button
                type="button"
                onClick={() => {
                  setSettingsInitialTab("general");
                  setSettingsOpen(true);
                }}
                title={t("Los agentes ejecutan todo sin pedir permiso. Pulsa para cambiarlo en Ajustes.")}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-red-400/35 bg-red-500/10 px-2.5 py-1 text-[12px] font-medium text-red-200 transition-colors hover:bg-red-500/20"
              >
                <ShieldAlert size={13.5} />
                <span>{t("Auto-aprobar")}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setPanelOpen((v) => !v)}
              aria-pressed={panelOpen}
              title={t("Abrir o cerrar panel de Contexto y Git")}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors ${
                panelOpen
                  ? "border-line-strong bg-panel text-zinc-100"
                  : "border-line bg-transparent text-zinc-400 hover:border-line-strong hover:bg-panel hover:text-zinc-100"
              }`}
            >
              <PanelRight size={13.5} />
              <span>{t("Contexto & Git")}</span>
              {git && git.files.length > 0 && (
                <span className="rounded bg-white/[0.08] px-1.5 py-0.2 font-mono text-[10.5px] text-zinc-300">
                  {git.files.length}
                </span>
              )}
            </button>
            {isDesktop && <div className="w-1" />}
          </div>
          {isDesktop && <WindowControls />}
        </header>

        <ChatView
          messages={messages}
          live={live}
          loading={loadingMessages}
          hasProject={project !== null}
          projects={projects}
          onSelectProject={setProjectId}
          onAddFolder={() => {
            if (sidebarCollapsed) toggleSidebar();
            setAddRequest((n) => n + 1);
          }}
          projectName={project?.name}
          health={health}
          userProfile={settings?.userProfile ?? "fullstack"}
          hideStarters={appearance.hideStarters}
          asciiScene={appearance.asciiScene}
          asciiOpacity={appearance.asciiOpacity}
          showCost={settings?.showTurnCost ?? false}
          routerBackend={settings?.routerBackend ?? null}
          onToggleStarters={() => setAppearance((a) => ({ ...a, hideStarters: !a.hideStarters }))}
          onQuickPrompt={(text) => setPromptSeed({ id: Date.now(), text })}
        />

        <PromptBar
          mode={mode}
          onModeChange={setMode}
          modelFamilies={mode === "auto" ? [] : modelLists[mode]}
          model={mode === "auto" ? "" : directModels[mode]}
          onModelChange={(v) => mode !== "auto" && setDirectModels((prev) => ({ ...prev, [mode]: v }))}
          onSend={send}
          onCancel={() => void cancel()}
          running={running}
          activeAgent={running ? live.agent : null}
          disabled={!project}
          disabledReason={disabledReason}
          router={router}
          settings={settings}
          isolation={thread?.isolation ?? "project"}
          worktreeBranch={thread?.isolation === "worktree" ? thread.worktree_branch : null}
          seed={promptSeed}
          slashCommands={slashCommands}
        />
      </main>

      <AnimatePresence initial={false}>
        {panelOpen && (
          <div
            key="context-panel"
            className={overlayPanel ? "absolute bottom-0 right-0 top-12 z-30 shadow-[-24px_0_48px_rgba(0,0,0,0.45)]" : "contents"}
          >
            <ContextPanel
              summary={summary}
              state={bridgeState}
              git={git}
              loading={sideLoading}
              onRefresh={() => void refreshSide()}
              onSaveSummary={saveSummary}
              onClose={() => setPanelOpen(false)}
              disabled={!project}
              worktreeBranch={thread?.isolation === "worktree" ? thread.worktree_branch : null}
            />
          </div>
        )}
      </AnimatePresence>

      <ConfirmDialog req={confirmReq} onAnswer={answerConfirm} />

      <AnimatePresence>
        {quickOpen && (
          <QuickSwitcher
            projects={projects}
            threads={threads}
            selectedProjectId={projectId}
            selectedThreadId={threadId}
            onSelectProject={setProjectId}
            onSelectThread={setThreadId}
            onClose={() => setQuickOpen(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {settingsOpen && settings && (
          <Suspense fallback={null}>
            <SettingsModal
              settings={settings}
              health={health}
              router={router}
              appearance={appearance}
              onAppearanceChange={setAppearance}
              onUseCommand={(text) => setPromptSeed({ id: Date.now(), text })}
              initialTab={settingsInitialTab}
              onClose={() => setSettingsOpen(false)}
              onSaved={setSettings}
              onConfirm={ask}
              onRefreshHealth={() => void refreshHealth()}
              onReopenOnboarding={() => setForceOnboarding(true)}
            />
          </Suspense>
        )}
      </AnimatePresence>

      {showOnboarding && settings && (
        <Suspense fallback={null}>
          <OnboardingWizard
            settings={settings}
            health={health}
            onCompleted={(saved) => {
              setSettings(saved);
              setForceOnboarding(false);
            }}
            onRefreshHealth={() => void refreshHealth()}
          />
        </Suspense>
      )}

      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 10, x: "-50%" }}
            animate={{ opacity: 1, y: 0, x: "-50%" }}
            exit={{ opacity: 0, y: 8, x: "-50%" }}
            transition={{ duration: 0.16 }}
            className="fixed bottom-24 left-1/2 z-toast flex max-w-lg items-start gap-2.5 rounded-xl border border-red-500/25 bg-panel px-3.5 py-2.5 text-[12.5px] text-red-200"
          >
            <AlertCircle size={14} className="mt-0.5 shrink-0 text-red-400" />
            <span className="whitespace-pre-wrap break-words">{toast}</span>
            <button
              type="button"
              className="ml-1 text-red-300/70 transition-colors hover:text-red-100"
              onClick={() => setToast(null)}
              aria-label={t("Cerrar notificación")}
            >
              <X size={13.5} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
