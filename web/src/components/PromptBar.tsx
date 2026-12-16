import { t } from "../lib/i18n";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, ArrowUp, FolderGit2, GitBranch, Slash, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AGENT_LABEL, type RouterStatus } from "../lib/agents";
import type { SlashCommandItem } from "../lib/themes";
import type { AgentId, Isolation, ModelFamily, Settings, ThreadMode } from "../types";
import { ModelPicker } from "./ModelPicker";
import { ClaudeIcon, GeminiIcon, RouterIcon } from "./AgentIcons";
import { MetalButton } from "./MetalButton";

/** Color RGB del brillo al seleccionar modo (naranja Claude, azul Gemini, blanco Auto). */
const MODE_GLOW: Record<ThreadMode, string> = {
  auto: "255,255,255",
  claude: "217,119,87",
  agy: "66,133,244",
};

const MODES = (): { value: ThreadMode; label: string; title: string }[] => [
  { value: "auto", label: "Auto", title: t("Auto (Router local)") },
  { value: "claude", label: "Claude", title: t("Forzar Claude Code") },
  { value: "agy", label: "Gemini", title: t("Forzar Google Antigravity (agy)") },
];

export function PromptBar({
  mode,
  onModeChange,
  modelFamilies = [],
  model = "",
  onModelChange,
  onSend,
  onCancel,
  running,
  activeAgent,
  disabled,
  disabledReason,
  router,
  settings,
  isolation = "project",
  worktreeBranch,
  seed,
  slashCommands = [],
}: {
  mode: ThreadMode;
  onModeChange: (mode: ThreadMode) => void;
  /** Modelos del agente forzado agrupados por familia (vacío en Auto). */
  modelFamilies?: ModelFamily[];
  model?: string;
  onModelChange?: (model: string) => void;
  onSend: (prompt: string) => Promise<boolean>;
  onCancel: () => void;
  running: boolean;
  activeAgent: AgentId | null;
  disabled: boolean;
  disabledReason: string | null;
  router: RouterStatus;
  settings: Settings | null;
  isolation?: Isolation;
  worktreeBranch: string | null;
  seed?: { id: number; text: string } | null;
  slashCommands?: SlashCommandItem[];
}) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [typing, setTyping] = useState(false);
  const typingTimer = useRef<number | undefined>(undefined);
  const [slashCursor, setSlashCursor] = useState(0);
  const [manualSlashOpen, setManualSlashOpen] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!seed) return;
    setText(seed.text);
    setManualSlashOpen(false);
    window.requestAnimationFrame(() => {
      const el = area.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }, [seed]);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(62, Math.min(el.scrollHeight, 240))}px`;
  }, [text]);

  const typingSlash = text.startsWith("/") && !text.includes("\n") && !text.includes(" ");
  const filteredCommands = useMemo(() => {
    if (slashCommands.length === 0) return [];
    if (typingSlash) {
      const q = text.toLowerCase();
      return slashCommands.filter((c) => c.command.toLowerCase().startsWith(q));
    }
    return manualSlashOpen ? slashCommands : [];
  }, [slashCommands, typingSlash, text, manualSlashOpen]);

  const showSlashMenu = !disabled && filteredCommands.length > 0 && (typingSlash || manualSlashOpen);

  useEffect(() => {
    setSlashCursor(0);
  }, [text, manualSlashOpen]);

  function applySlashCommand(item: SlashCommandItem) {
    setText(item.prompt);
    setManualSlashOpen(false);
    window.requestAnimationFrame(() => {
      const el = area.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }

  async function submit() {
    const prompt = text.trim();
    if (!prompt || running || sending || disabled) return;
    setSending(true);
    setManualSlashOpen(false);
    const ok = await onSend(prompt);
    setSending(false);
    if (ok) setText("");
    area.current?.focus();
  }

  const showFallback = mode === "auto" && router.kind === "fallback";
  const isWorktree = isolation === "worktree" || Boolean(worktreeBranch);

  const beamClass =
    activeAgent === "claude"
      ? "border-beam-rotor border-beam-rotor-claude"
      : activeAgent === "agy"
        ? "border-beam-rotor border-beam-rotor-gemini"
        : "border-beam-rotor";

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-prompt bg-gradient-to-t from-bg via-bg/95 to-transparent px-6 pb-4 pt-12 sm:px-8">
      <div className="pointer-events-auto relative mx-auto w-full max-w-[860px]">
        {/* Al elegir modo: brillo en degradado que sube desde el borde inferior, centrado en el input */}
        <AnimatePresence initial={false}>
          <motion.div
            key={`mode-glow-${mode}`}
            aria-hidden="true"
            initial={{ opacity: 0, scaleY: 0.2 }}
            animate={{ opacity: [0, 1, 0], scaleY: [0.2, 1, 1.15] }}
            transition={{ duration: 1.5, ease: "easeOut" }}
            className="pointer-events-none absolute inset-x-[-12%] -bottom-4 h-56"
            style={{
              transformOrigin: "50% 100%",
              background: `radial-gradient(ellipse 60% 100% at 50% 100%, rgba(${MODE_GLOW[mode]}, 0.75) 0%, rgba(${MODE_GLOW[mode]}, 0.28) 45%, transparent 75%)`,
            }}
          />
        </AnimatePresence>
        {/* Menú flotante de Slash Commands (Prompt Packs activos) */}
        <AnimatePresence>
          {showSlashMenu && (
            <motion.div
              initial={{ opacity: 0, y: 6, scale: 0.99 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.99 }}
              transition={{ duration: 0.14 }}
              className="mb-2 max-h-56 overflow-y-auto rounded-2xl border border-line-strong bg-panel p-1.5"
            >
              <div className="px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                Prompt Packs · Slash Commands
              </div>
              {filteredCommands.map((cmd, idx) => {
                const active = idx === slashCursor;
                return (
                  <button
                    key={cmd.command}
                    type="button"
                    onMouseEnter={() => setSlashCursor(idx)}
                    onClick={() => applySlashCommand(cmd)}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
                      active ? "bg-raised text-zinc-100" : "text-zinc-400 hover:bg-white/[0.04]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="shrink-0 rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-[11.5px] font-medium text-zinc-200">
                        {cmd.command}
                      </span>
                      <span className="truncate text-[13px]">{cmd.label}</span>
                    </div>
                    <span className="hidden shrink-0 font-mono text-[10.5px] text-zinc-500 sm:inline">
                      Tab / Enter
                    </span>
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Contenedor flotante rounded-2xl más generoso con Border Beam reactivo */}
        <div
          className={`relative rounded-2xl border bg-panel transition-colors duration-200 ${
            running ? "border-line-strong" : "border-line focus-within:border-line-strong"
          }`}
        >
          <AnimatePresence>
            {typing && !running && (
              <motion.div
                key="typing-glow"
                aria-hidden="true"
                initial={{ opacity: 0 }}
                animate={{ opacity: [0.5, 1, 0.5] }}
                exit={{ opacity: 0, transition: { duration: 0.35 } }}
                transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
                className="pointer-events-none absolute -inset-px rounded-2xl"
                style={{
                  boxShadow: `0 0 0 1px rgba(${MODE_GLOW[mode]}, 0.5), 0 0 28px rgba(${MODE_GLOW[mode]}, 0.28), inset 0 -22px 30px -20px rgba(${MODE_GLOW[mode]}, 0.4)`,
                }}
              />
            )}
          </AnimatePresence>
          {running && (
            <div className="border-beam-mask" aria-hidden="true">
              <div className={beamClass} />
            </div>
          )}

          <textarea
            ref={area}
            value={text}
            rows={2}
            onChange={(e) => {
              setText(e.target.value);
              setTyping(true);
              window.clearTimeout(typingTimer.current);
              typingTimer.current = window.setTimeout(() => setTyping(false), 1400);
            }}
            onKeyDown={(e) => {
              if (showSlashMenu) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSlashCursor((c) => (c + 1) % filteredCommands.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSlashCursor((c) => (c - 1 + filteredCommands.length) % filteredCommands.length);
                  return;
                }
                if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                  const chosen = filteredCommands[slashCursor];
                  if (chosen) {
                    e.preventDefault();
                    applySlashCommand(chosen);
                    return;
                  }
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setManualSlashOpen(false);
                  return;
                }
              }

              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder={
              disabled
                ? (disabledReason ?? t("Selecciona un proyecto para comenzar"))
                : running
                  ? activeAgent === "claude"
                    ? t("Claude está respondiendo… pulsa Esc o Detener para cancelar")
                    : activeAgent === "agy"
                      ? t("Gemini está respondiendo… pulsa Esc o Detener para cancelar")
                      : t("Router evaluando prompt… pulsa Esc para cancelar")
                  : t("Escribe un prompt o usa / para invocar un Prompt Pack…")
            }
            disabled={disabled}
            className="prompt-input block min-h-[62px] max-h-[240px] w-full resize-none bg-transparent px-5 pb-2 pt-4 text-base leading-relaxed text-zinc-100 outline-none ring-0 placeholder:text-zinc-500 focus:outline-none focus:ring-0 focus-visible:outline-none disabled:cursor-not-allowed"
          />

          <div className="flex items-center justify-between gap-2 px-3.5 pb-3 pt-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {/* Selector tipo pill: Auto | Claude | Gemini */}
              <div
                role="radiogroup"
                aria-label={t("Modo de ejecución")}
                className="relative flex items-center rounded-full border border-line bg-bg p-0.5"
              >
                {MODES().map((o) => {
                  const active = mode === o.value;
                  return (
                    <button
                      key={o.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      aria-label={o.title}
                      title={o.title}
                      disabled={running}
                      onClick={() => onModeChange(o.value)}
                      className={`relative z-10 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                        active ? "text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="promptbar-mode-pill"
                          transition={{ type: "spring", stiffness: 520, damping: 36 }}
                          className="pointer-events-none absolute inset-0 rounded-full border border-line-strong bg-raised"
                        />
                      )}
                      <span className="relative z-10 flex items-center">
                        {o.value === "auto" ? (
                          <RouterIcon size={12} className={active ? "text-zinc-200" : "text-zinc-500"} />
                        ) : o.value === "claude" ? (
                          <ClaudeIcon size={12} />
                        ) : (
                          <GeminiIcon size={12} />
                        )}
                      </span>
                      <span className="relative z-10">{o.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Selector de modelo directo para el agente forzado */}
              {mode !== "auto" && (
                <ModelPicker
                  ariaLabel={t("Modelo de {agent}", { agent: AGENT_LABEL[mode] })}
                  families={modelFamilies}
                  value={model}
                  disabled={running || !onModelChange}
                  onChange={(id) => onModelChange?.(id)}
                />
              )}

              {/* Indicador de aislamiento: Proyecto / Worktree */}
              <div
                className="inline-flex min-w-0 cursor-default select-none items-center gap-1.5 px-1 py-1 text-[11.5px] text-zinc-500"
                title={
                  isWorktree
                    ? `Aislamiento en git worktree${worktreeBranch ? ` (${worktreeBranch})` : ""}`
                    : t("Ejecución directa sobre el directorio del proyecto")
                }
              >
                {isWorktree ? (
                  <>
                    <GitBranch size={11.5} className="shrink-0 text-gemini" />
                    <span className="font-medium text-zinc-300">Worktree</span>
                    {worktreeBranch && (
                      <span className="hidden max-w-[140px] truncate font-mono text-[10.5px] text-zinc-500 sm:inline">
                        · {worktreeBranch}
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <FolderGit2 size={11.5} className="shrink-0 text-zinc-500" />
                    <span>{t("Proyecto")}</span>
                  </>
                )}
              </div>

              {/* Botón discreto para desplegar Slash Commands */}
              {slashCommands.length > 0 && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => setManualSlashOpen((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-[11px] transition-colors disabled:opacity-40 ${
                    manualSlashOpen
                      ? "border-line-strong bg-raised text-zinc-100"
                      : "border-line bg-white/[0.02] text-zinc-500 hover:border-line-strong hover:text-zinc-200"
                  }`}
                  title={t("Abrir comandos de Prompt Packs activos (/)")}
                >
                  <Slash size={10.5} />
                  <span>{t("Comandos")} ({slashCommands.length})</span>
                </button>
              )}
            </div>

            {/* Botón dinámico de Enviar / Cancelar */}
            <AnimatePresence mode="wait" initial={false}>
              {running ? (
                <motion.button
                  key="cancel"
                  type="button"
                  initial={{ opacity: 0, scale: 0.88 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.88 }}
                  transition={{ duration: 0.14 }}
                  onClick={onCancel}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-red-400/25 bg-red-500/15 px-3.5 text-[12px] font-medium text-red-200 transition-colors hover:bg-red-500/25"
                  title={t("Detener ejecución en curso (Esc)")}
                  aria-label={t("Detener")}
                >
                  <Square size={10.5} fill="currentColor" />
                  <span className="hidden sm:inline">{t("Detener")}</span>
                </motion.button>
              ) : (
                <motion.div
                  key="send"
                  initial={{ opacity: 0, scale: 0.88 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.88 }}
                  transition={{ duration: 0.14 }}
                >
                  <MetalButton
                    onClick={() => void submit()}
                    disabled={!text.trim() || sending || disabled}
                    title={t("Enviar prompt (Enter)")}
                    aria-label={t("Enviar")}
                  >
                    <ArrowUp size={16} strokeWidth={2.3} />
                  </MetalButton>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Pie editorial */}
        <div className="mt-2 flex h-4 items-center justify-center text-[11px] text-zinc-500">
          {showFallback ? (
            <span className="inline-flex items-center gap-1.5 text-amber-400/90">
              <AlertTriangle size={11} />
              <span>
                {settings?.routerBackend === "haiku" ? t("Clasificador (Haiku) no disponible") : "Router local no disponible"} · Auto usará{" "}
                <strong className="font-medium">
                  {settings ? AGENT_LABEL[settings.routerBackend === "haiku" ? "agy" : settings.fallbackAgent] : t("el agente de fallback")}
                </strong>
              </span>
            </span>
          ) : (
            <span>
              <kbd className="font-mono text-[10.5px]">Enter</kbd> {t("enviar")} ·{" "}
              <kbd className="font-mono text-[10.5px]">Shift+Enter</kbd> {t("salto")} ·{" "}
              <kbd className="font-mono text-[10.5px]">/</kbd> {t("comandos")} ·{" "}
              <kbd className="font-mono text-[10.5px]">Ctrl+K</kbd> {t("cambiar hilo")}
              {running && (
                <>
                  {" "}
                  · <kbd className="font-mono text-[10.5px]">Esc</kbd> {t("detener")}
                </>
              )}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
