import { t } from "../lib/i18n";
import { motion } from "framer-motion";
import { AlertTriangle, Brain, Cpu, Layers, Loader2, Mail, Monitor, Palette, Puzzle, RefreshCw, RotateCcw, Sliders, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api";
import type { RouterStatus } from "../lib/agents";
import { readUiZoom, saveUiZoom, UI_ZOOM_DEFAULT, UI_ZOOM_OPTIONS, type UiZoom } from "../lib/uiZoom";
import type { AppearanceState } from "../lib/themes";
import type { AgyModel, AgentId, Health, ModelFamily, Settings, UserPriority, UserProfile } from "../types";
import { ClaudeIcon, GeminiIcon, RouterIcon } from "./AgentIcons";
import type { ConfirmRequest } from "./ConfirmDialog";
import { OllamaInstaller } from "./OllamaInstaller";
import { Choice, Row, Section, Switch } from "./settingsUi";
import { GithubMark } from "./Sidebar";
import { ThemesModsTab } from "./ThemesModsTab";

export type SettingsTab =
  | "general"
  | "memory"
  | "themes"
  | "display"
  | "extensions"
  | "router"
  | "tiers"
  | "ollama"
  | "claude"
  | "agy"
  | "contact";

interface Screen {
  id: SettingsTab;
  label: string;
  title: string;
  desc: string;
  icon: React.ReactNode;
}

/** Menú lateral: cada pantalla trata un solo tema. */
const NAV = (): { group: string; items: Screen[] }[] => [
  {
    group: "General",
    items: [
      { id: "general", label: t("Comportamiento"), title: t("Comportamiento"), desc: t("Permisos, perfil de trabajo y límites de cada turno."), icon: <Sliders size={13} /> },
      { id: "memory", label: t("Memoria"), title: t("Memoria"), desc: t("Lo que los agentes saben de ti en todos los proyectos."), icon: <Brain size={13} /> },
    ],
  },
  {
    group: t("Interfaz"),
    items: [
      { id: "themes", label: t("Apariencia"), title: t("Apariencia"), desc: t("Colores y fondo."), icon: <Palette size={13} /> },
      { id: "display", label: t("Pantalla"), title: t("Pantalla"), desc: t("Tamaño de la interfaz y animaciones."), icon: <Monitor size={13} /> },
      { id: "extensions", label: t("Extensiones"), title: t("Extensiones"), desc: t("Comandos, CSS propio e importación de temas."), icon: <Puzzle size={13} /> },
    ],
  },
  {
    group: t("Modo Auto"),
    items: [
      { id: "router", label: "Router", title: "Router", desc: t("Quién decide qué agente responde."), icon: <RouterIcon size={13} /> },
      { id: "tiers", label: t("Modelos"), title: t("Modelos del router"), desc: t("Entre qué modelos puede elegir y cuándo."), icon: <Layers size={13} /> },
      { id: "ollama", label: "Ollama", title: "Ollama", desc: t("Clasificador local: instalación y conexión."), icon: <Cpu size={13} /> },
    ],
  },
  {
    group: t("Agentes"),
    items: [
      { id: "claude", label: "Claude Code", title: "Claude Code", desc: t("Estado del CLI, modelo y permisos."), icon: <ClaudeIcon size={13} /> },
      { id: "agy", label: "Antigravity", title: "Antigravity", desc: t("Estado del CLI, modelos y modo."), icon: <GeminiIcon size={13} /> },
    ],
  },
  {
    group: t("Ayuda"),
    items: [{ id: "contact", label: t("Contacto"), title: t("Contacto"), desc: "Dudas, ideas o algo roto.", icon: <Mail size={13} /> }],
  },
];

const CLAUDE_MODES = (): { value: Settings["claudePermissionMode"]; title: string; desc: string }[] => [
  {
    value: "acceptEdits",
    title: "acceptEdits",
    desc: t("Permite editar y crear archivos automáticamente sin confirmar cada cambio; comandos de shell siguen bloqueados si requieren permiso."),
  },
  {
    value: "plan",
    title: "plan",
    desc: t("Modo solo lectura y planificación: Claude analiza y propone cambios sin modificar archivos del disco."),
  },
  {
    value: "default",
    title: "default",
    desc: t("Comportamiento estándar del CLI; en ejecución no interactiva las herramientas que pidan permiso se deniegan."),
  },
  {
    value: "auto",
    title: "auto",
    desc: t("El CLI decide según su política automática sin prompt interactivo."),
  },
  {
    value: "dontAsk",
    title: "dontAsk",
    desc: t("Deniega automáticamente cualquier acción fuera de las herramientas explícitamente permitidas."),
  },
];

const AGY_MODES = (): { value: Settings["agyMode"]; title: string; desc: string }[] => [
  {
    value: "accept-edits",
    title: "accept-edits",
    desc: t("Aplica ediciones de archivos sin confirmar cada cambio. Es el modo por defecto."),
  },
  {
    value: "plan",
    title: "plan",
    desc: t("Solo planifica: Antigravity propone cambios sin modificar archivos del disco."),
  },
  {
    value: "auto",
    title: "auto",
    desc: t("El CLI de Antigravity decide según su política automática, sin prompt interactivo."),
  },
];

const EFFORT_OPTIONS: Settings["routerEffort"][] = ["low", "medium", "high", "xhigh"];

/** Añade una clave a una lista "a, b*, c" sin duplicarla. */
function appendTier(spec: string, key: string): string {
  const keys = spec.split(",").map((k) => k.trim().replace(/\*$/, ""));
  if (keys.includes(key)) return spec;
  return spec.trim() ? `${spec.trim().replace(/,$/, "")}, ${key}` : key;
}

/** Editor de los escalones de un agente: orden de fácil a difícil, `*` = por defecto, y chips con lo que existe. */
function TierEditor({
  label,
  value,
  available,
  onChange,
}: {
  label: string;
  value: string;
  available: { key: string; name: string }[];
  onChange: (v: string) => void;
}) {
  const used = value.split(",").map((k) => k.trim().replace(/\*$/, ""));
  return (
    <div>
      <label className="label">{label}</label>
      <input
        className="field font-mono !text-[12px]"
        value={value}
        placeholder={t("fácil, medio*, difícil")}
        onChange={(e) => onChange(e.target.value)}
      />
      {available.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {available.map((f) => {
            const active = used.includes(f.key);
            return (
              <button
                key={f.key}
                type="button"
                title={f.key}
                onClick={() => onChange(appendTier(value, f.key))}
                disabled={active}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                  active
                    ? "cursor-default border-line text-zinc-600"
                    : "border-line text-zinc-400 hover:border-line-strong hover:text-zinc-100"
                }`}
              >
                {f.name}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function SettingsModal({
  settings,
  health,
  router,
  appearance,
  onAppearanceChange,
  onUseCommand,
  initialTab = "general",
  onClose,
  onSaved,
  onConfirm,
  onRefreshHealth,
  onReopenOnboarding,
}: {
  settings: Settings;
  health: Health | null;
  router: RouterStatus;
  appearance: AppearanceState;
  onAppearanceChange: (next: AppearanceState) => void;
  onUseCommand?: (prompt: string) => void;
  initialTab?: SettingsTab;
  onClose: () => void;
  onSaved: (settings: Settings) => void;
  /** Confirmación con el diálogo de la app (acciones peligrosas). */
  onConfirm: (req: ConfirmRequest) => Promise<boolean>;
  onRefreshHealth: () => void;
  onReopenOnboarding: () => void;
}) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [uiZoom, setUiZoom] = useState<UiZoom>(readUiZoom);
  const [draft, setDraft] = useState<Settings>(settings);
  const [agyFamilies, setAgyFamilies] = useState<ModelFamily[]>([]);
  const [pullModel, setPullModel] = useState("qwen2.5:1.5b");
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [claudeModels, setClaudeModels] = useState<AgyModel[]>([]);
  const isPresetClaude = !draft.claudeDefaultModel || claudeModels.some((m) => m.id === draft.claudeDefaultModel);
  const [customClaudeModel, setCustomClaudeModel] = useState(false);
  const [customAgyModel, setCustomAgyModel] = useState(false);
  const isPresetAgy =
    !draft.agyDefaultModel || agyFamilies.some((f) => f.variants.some((v) => v.id === draft.agyDefaultModel));

  useEffect(() => {
    api.claudeModels().then((r) => setClaudeModels(r.models)).catch(() => setClaudeModels([]));
  }, []);

  const changed = useMemo(() => {
    const patch: Partial<Settings> = {};
    for (const key of Object.keys(draft) as (keyof Settings)[]) {
      if (draft[key] !== settings[key]) (patch as Record<string, unknown>)[key] = draft[key];
    }
    return patch;
  }, [draft, settings]);

  const dirty = Object.keys(changed).length > 0;

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  async function loadModels(refresh: boolean) {
    setLoadingModels(true);
    setModelsError(null);
    try {
      setAgyFamilies((await api.agyModels(refresh)).families);
    } catch (e) {
      setModelsError(e instanceof ApiError ? e.message : t("No se pudieron cargar los modelos de agy."));
    } finally {
      setLoadingModels(false);
    }
  }

  useEffect(() => {
    if (health?.agy.found) void loadModels(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function save() {
    if (changed.permissionPolicy === "auto") {
      const ok = await onConfirm({
        title: t("¿Aprobar todo automáticamente?"),
        message: t("Claude y Gemini ejecutarán comandos y editarán archivos sin preguntarte, también fuera de la carpeta del proyecto. Actívalo solo en proyectos de confianza."),
        okLabel: t("Activar aprobación automática"),
        danger: true,
      });
      if (!ok) return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await api.saveSettings(changed);
      onSaved(saved);
      onRefreshHealth();
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("No se pudieron guardar los ajustes."));
    } finally {
      setSaving(false);
    }
  }

  const num = (v: string, fallback: number) =>
    Number.isFinite(Number(v)) && v !== "" ? Number(v) : fallback;

  const o = health?.ollama;
  const routerOk = router.kind === "router";
  const selectedClaudeMode = CLAUDE_MODES().find((m) => m.value === draft.claudePermissionMode);
  const selectedAgyMode = AGY_MODES().find((m) => m.value === draft.agyMode);

  const screen = NAV().flatMap((g) => g.items).find((i) => i.id === tab);
  // Apariencia, Pantalla y Extensiones se guardan solas: no pasan por "Guardar cambios".
  const instant = tab === "themes" || tab === "display" || tab === "extensions";

  const dot = (color: string) => <span className={`mr-2 inline-block h-2 w-2 rounded-full ${color}`} />;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-modal flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      onMouseDown={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.98, y: 4 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        className="flex h-[calc(86vh/var(--ui-zoom,1.33))] w-full max-w-[940px] flex-col overflow-hidden rounded-2xl border border-line bg-panel"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t("Ajustes")}
      >
        {/* Cabecera */}
        <div className="flex shrink-0 items-center justify-between border-b border-line px-5 py-3">
          <h2 className="text-[14px] font-semibold tracking-tight text-zinc-100">{t("Ajustes")}</h2>
          <button type="button" className="btn !p-1.5" onClick={onClose} aria-label={t("Cerrar ajustes")}>
            <X size={15} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          {/* Menú lateral (en ventanas estrechas, una fila con scroll) */}
          <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-bg/50 p-2 sm:w-[184px] sm:flex-col sm:overflow-y-auto sm:overflow-x-hidden sm:border-b-0 sm:border-r">
            {NAV().map((g) => (
              <div key={g.group} className="flex shrink-0 gap-1 sm:flex-col sm:pb-2">
                <div className="hidden px-2.5 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-zinc-600 sm:block">
                  {g.group}
                </div>
                {g.items.map((t) => {
                  const active = tab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTab(t.id)}
                      aria-current={active ? "page" : undefined}
                      className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-left text-[12px] font-medium transition-colors ${
                        active
                          ? "border-line bg-raised text-zinc-100"
                          : "border-white/[0.08] text-zinc-500 hover:border-white/[0.14] hover:text-zinc-300"
                      }`}
                    >
                      <span className="flex items-center">{t.icon}</span>
                      <span>{t.label}</span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          {/* Pantalla activa. La key devuelve el scroll arriba al cambiar. */}
          <div key={tab} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-5">
            <header className="mb-5">
              <h3 className="text-[18px] font-semibold tracking-tight text-zinc-100">{screen?.title}</h3>
              <p className="mt-0.5 text-[12px] text-zinc-500">{screen?.desc}</p>
            </header>

            {error && (
              <div className="mb-4 rounded-xl border border-red-500/20 bg-red-500/[0.06] px-3.5 py-2.5 text-[12px] text-red-300">
                {error}
              </div>
            )}

            <div className="space-y-6">
              {tab === "general" && (
                <>
                  <Section title={t("Idioma")}>
                    <Row title={t("Idioma de la interfaz")} description={t("Inglés por defecto. Se aplica al guardar.")}>
                      <Choice
                        label={t("Idioma de la interfaz")}
                        value={draft.uiLanguage}
                        options={[
                          { id: "en", label: "English" },
                          { id: "es", label: "Español" },
                        ]}
                        onChange={(v) => set("uiLanguage", v)}
                      />
                    </Row>
                  </Section>

                  <Section title={t("Permisos")}>
                    <Row
                      stacked
                      title={t("Cuando un agente quiera ejecutar algo")}
                      description={
                        draft.permissionPolicy === "ask"
                          ? t("Cuando Claude o Gemini quieran ejecutar un comando o una acción que pide permiso, saldrá una tarjeta para aprobarla o denegarla.")
                          : (
                            <span className="flex items-start gap-2 rounded-lg border border-red-400/30 bg-red-500/10 px-2.5 py-2 text-red-200">
                              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-red-300" />
                              <span>{t("Cuidado: ambos CLI ejecutan lo que quieran sin preguntar (--dangerously-skip-permissions), también comandos de shell y fuera de la carpeta del proyecto.")}</span>
                            </span>
                          )
                      }
                    >
                      <Choice
                        label={t("Permisos")}
                        value={draft.permissionPolicy}
                        options={[
                          { id: "ask", label: t("Preguntarme (tarjeta)") },
                          { id: "auto", label: t("Aprobar todo automáticamente") },
                        ]}
                        onChange={(v) => set("permissionPolicy", v)}
                      />
                    </Row>
                  </Section>

                  <Section title={t("Forma de trabajar")}>
                    <Row title={t("Perfil de trabajo")}>
                      <select
                        aria-label={t("Perfil de trabajo")}
                        className="field !w-[260px]"
                        value={draft.userProfile}
                        onChange={(e) => set("userProfile", e.target.value as UserProfile)}
                      >
                        <option value="fullstack">{t("Full-stack & Arquitectura")}</option>
                        <option value="frontend">Frontend & UI</option>
                        <option value="scripting">{t("Scripting & Automatización")}</option>
                        <option value="custom">{t("Personalizado")}</option>
                      </select>
                    </Row>
                    <Row title={t("Prioridad por defecto")}>
                      <select
                        aria-label={t("Prioridad por defecto")}
                        className="field !w-[260px]"
                        value={draft.userPriority}
                        onChange={(e) => set("userPriority", e.target.value as UserPriority)}
                      >
                        <option value="quality">{t("Máxima calidad")}</option>
                        <option value="speed">{t("Velocidad y ahorro de cuota")}</option>
                      </select>
                    </Row>
                    <Row title={t("Tiempo máximo por turno")} description={t("En segundos. Vale para Claude y Gemini.")}>
                      <input
                        aria-label={t("Tiempo máximo por turno en segundos")}
                        className="field !w-[120px] font-mono !text-[12px]"
                        type="number"
                        min={5}
                        max={7200}
                        value={draft.runTimeoutSec}
                        onChange={(e) => set("runTimeoutSec", num(e.target.value, draft.runTimeoutSec))}
                      />
                    </Row>
                  </Section>

                  <Section title={t("Configuración inicial")}>
                    <Row title={t("Asistente de bienvenida")} description={t("Vuelve a abrir los 3 pasos iniciales: perfil, memoria y Ollama.")}>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onReopenOnboarding();
                        }}
                        className="btn btn-outline shrink-0"
                      >
                        <RotateCcw size={12} />
                        <span>{t("Repetir configuración inicial")}</span>
                      </button>
                    </Row>
                  </Section>
                </>
              )}

              {tab === "memory" && (
                <Section title={t("Memoria global")}>
                  <Row stacked title="Instrucciones permanentes" description={t("Se envían tanto a Claude como a Gemini al inicio de cada turno.")}>
                    <textarea
                      aria-label={t("Memoria global del usuario")}
                      value={draft.userMemory}
                      onChange={(e) => set("userMemory", e.target.value)}
                      rows={10}
                      placeholder={t("Instrucciones permanentes que se inyectan en cada prompt junto a SUMMARY.md…")}
                      className="field min-h-[200px] resize-y font-mono !text-[12px] leading-relaxed"
                    />
                  </Row>
                </Section>
              )}

              {tab === "themes" && <ThemesModsTab view="appearance" appearance={appearance} onChange={onAppearanceChange} />}

              {tab === "extensions" && (
                <ThemesModsTab
                  view="extensions"
                  appearance={appearance}
                  onChange={onAppearanceChange}
                  onUseCommand={(prompt) => {
                    onUseCommand?.(prompt);
                    onClose();
                  }}
                />
              )}

              {tab === "display" && (
                <>
                  <Section title={t("Tamaño")}>
                    <Row
                      stacked
                      title={t("Zoom de la interfaz")}
                      description={t("Escala toda la interfaz a la vez. Recomendado: {zoom} %. Se guarda en este equipo.", { zoom: UI_ZOOM_DEFAULT })}
                    >
                      <Choice
                        label={t("Zoom de la interfaz")}
                        value={uiZoom}
                        options={UI_ZOOM_OPTIONS.map((v) => ({ id: v, label: `${v}%` }))}
                        onChange={(v) => {
                          setUiZoom(v);
                          saveUiZoom(v);
                        }}
                      />
                    </Row>
                  </Section>

                  <Section title="Movimiento">
                    <Row
                      title={t("Forzar animaciones visuales")}
                      description={t("Mantiene las transiciones y el Border Beam aunque el sistema tenga activado prefers-reduced-motion. Hay que guardar.")}
                    >
                      <Switch label={t("Forzar animaciones visuales")} checked={draft.forceAnimations} onChange={(v) => set("forceAnimations", v)} />
                    </Row>
                    <Row
                      title={t("Mostrar coste por turno")}
                      description={t("Enseña el coste en USD al final de cada respuesta. Apagado por defecto.")}
                    >
                      <Switch label={t("Mostrar coste por turno")} checked={draft.showTurnCost} onChange={(v) => set("showTurnCost", v)} />
                    </Row>
                  </Section>
                </>
              )}

              {tab === "router" && (
                <>
                  <Section title={t("Estado")}>
                    <Row
                      title={
                        <>
                          {dot(routerOk ? "bg-emerald-400" : "bg-amber-400")}
                          {router.title}
                        </>
                      }
                      description={router.detail}
                    >
                      <button type="button" className="btn btn-outline shrink-0" onClick={onRefreshHealth}>
                        <RefreshCw size={11.5} />
                        <span>{t("Comprobar")}</span>
                      </button>
                    </Row>
                  </Section>

                  <Section title={t("Cómo decide")}>
                    <Row
                      stacked
                      title={t("Quién clasifica en modo Auto")}
                      description={t("Haiku hace una llamada corta a `claude` por turno en Auto: consume cuota de Claude.")}
                    >
                      <Choice
                        label={t("Clasificador")}
                        value={draft.routerBackend}
                        options={[
                          { id: "haiku", label: "Haiku (CLI, esfuerzo bajo)" },
                          { id: "ollama", label: "Ollama local" },
                        ]}
                        onChange={(v) => set("routerBackend", v)}
                      />
                    </Row>
                    {draft.routerBackend === "ollama" ? (
                      <Row title={t("Agente de respaldo")} description={t("Se usa cuando Ollama no responde o devuelve algo inválido.")}>
                        <select
                          aria-label={t("Agente de respaldo")}
                          className="field !w-[260px]"
                          value={draft.fallbackAgent}
                          onChange={(e) => set("fallbackAgent", e.target.value as AgentId)}
                        >
                          <option value="agy">Gemini (Google Antigravity · agy)</option>
                          <option value="claude">Claude Code (claude)</option>
                        </select>
                      </Row>
                    ) : (
                      <Row title={t("Agente de respaldo")} description={t("Con Haiku, si el clasificador falla Auto usa Gemini (agy).")} />
                    )}
                    <Row
                      stacked
                      title={t("Esfuerzo del modelo que lanza el router")}
                      description={t("Si una familia no tiene ese esfuerzo se usa Medium, o la primera variante disponible.")}
                    >
                      <Choice
                        label="Esfuerzo"
                        value={draft.routerEffort}
                        options={EFFORT_OPTIONS.map((e) => ({ id: e, label: e === "xhigh" ? "XHigh" : e.charAt(0).toUpperCase() + e.slice(1) }))}
                        onChange={(v) => set("routerEffort", v)}
                      />
                    </Row>
                  </Section>
                </>
              )}

              {/* El router lee los escalones en cada consulta: no hay nombres de modelo fijos en el código. */}
              {tab === "tiers" && (
                <>
                  <p className="text-[11.5px] leading-relaxed text-zinc-500">
                    {t("Orden de más fácil a más difícil, separado por comas; un")} <code className="font-mono">*</code> {t("marca el modelo")}
                    {t("por defecto. Pulsa un modelo para añadirlo. El router solo conoce lo que pongas aquí.")}
                  </p>
                  <Section title="Claude">
                    <Row stacked>
                      <TierEditor
                        label={t("Modelos, de fácil a difícil")}
                        value={draft.routerTiersClaude}
                        available={claudeModels.map((m) => ({ key: m.id, name: m.name }))}
                        onChange={(v) => set("routerTiersClaude", v)}
                      />
                    </Row>
                    <Row stacked title={t("Cuándo usar Claude")}>
                      <textarea
                        aria-label={t("Cuándo usar Claude")}
                        className="field min-h-[72px] resize-y !text-[12px]"
                        value={draft.routerNotesClaude}
                        onChange={(e) => set("routerNotesClaude", e.target.value)}
                      />
                    </Row>
                  </Section>
                  <Section title="Gemini (agy)">
                    <Row stacked>
                      <TierEditor
                        label={t("Modelos, de fácil a difícil")}
                        value={draft.routerTiersAgy}
                        available={agyFamilies.map((f) => ({ key: f.key, name: f.name }))}
                        onChange={(v) => set("routerTiersAgy", v)}
                      />
                    </Row>
                    <Row stacked title={t("Cuándo usar Gemini")}>
                      <textarea
                        aria-label={t("Cuándo usar Gemini")}
                        className="field min-h-[72px] resize-y !text-[12px]"
                        value={draft.routerNotesAgy}
                        onChange={(e) => set("routerNotesAgy", e.target.value)}
                      />
                    </Row>
                  </Section>
                </>
              )}

              {tab === "ollama" && (
                <>
                  <Section title={t("Instalación")}>
                    <Row
                      title={o && o.models.length > 0 ? t("Modelos locales") : t("Sin modelos locales detectados")}
                      description={o && o.models.length > 0 ? o.models.join(" · ") : undefined}
                    >
                      <button type="button" className="btn btn-outline shrink-0" onClick={onRefreshHealth}>
                        <RefreshCw size={11.5} />
                        <span>{t("Comprobar")}</span>
                      </button>
                    </Row>
                    {!routerOk && (
                      <Row stacked title={t("Instalación y descarga automática")}>
                        <OllamaInstaller
                          model={draft.ollamaModel || "qwen3:4b"}
                          buttonLabel={t("Instalar Ollama + {model}", { model: draft.ollamaModel || "qwen3:4b" })}
                          onCompleted={(updated) => {
                            if (updated) {
                              setDraft(updated);
                              onSaved(updated);
                            }
                            onRefreshHealth();
                          }}
                        />
                      </Row>
                    )}
                    <Row
                      stacked
                      title={t("Descargar modelo clasificador")}
                      description={t("Lo descarga con Ollama y lo deja como clasificador. Usa modelos sin modo thinking (p. ej. qwen2.5:1.5b).")}
                    >
                      <input
                        aria-label={t("Modelo a descargar")}
                        className="field mb-2.5 font-mono !text-[12px]"
                        value={pullModel}
                        placeholder="qwen2.5:1.5b"
                        onChange={(e) => setPullModel(e.target.value)}
                      />
                      <OllamaInstaller
                        model={pullModel.trim() || "qwen2.5:1.5b"}
                        buttonLabel={`Descargar ${pullModel.trim() || "qwen2.5:1.5b"} y usarlo`}
                        onCompleted={(updated) => {
                          if (updated) {
                            setDraft(updated);
                            onSaved(updated);
                          }
                          onRefreshHealth();
                        }}
                      />
                    </Row>
                  </Section>

                  <Section title={t("Conexión")}>
                    <Row title={t("URL de Ollama")} description="Solo direcciones locales (loopback).">
                      <input
                        aria-label={t("URL de Ollama")}
                        className="field !w-[280px] font-mono !text-[12px]"
                        value={draft.ollamaUrl}
                        onChange={(e) => set("ollamaUrl", e.target.value)}
                      />
                    </Row>
                    <Row title={t("Modelo clasificador")}>
                      <input
                        aria-label={t("Modelo clasificador")}
                        className="field !w-[280px] font-mono !text-[12px]"
                        value={draft.ollamaModel}
                        onChange={(e) => set("ollamaModel", e.target.value)}
                      />
                    </Row>
                    <Row title={t("Timeout de clasificación")} description="En milisegundos.">
                      <input
                        aria-label={t("Timeout de clasificación en milisegundos")}
                        className="field !w-[120px] font-mono !text-[12px]"
                        type="number"
                        min={500}
                        value={draft.ollamaTimeoutMs}
                        onChange={(e) => set("ollamaTimeoutMs", num(e.target.value, draft.ollamaTimeoutMs))}
                      />
                    </Row>
                  </Section>
                </>
              )}

              {tab === "claude" && (
                <>
                  <Section title={t("Estado")}>
                    <Row
                      title={
                        <>
                          {dot(health?.claude.found ? "bg-emerald-400" : "bg-red-400")}
                          Claude Code CLI
                          {health?.claude.version && (
                            <span className="ml-2 rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300">
                              {health.claude.version}
                            </span>
                          )}
                        </>
                      }
                      description={
                        <span className="break-all font-mono text-[11px]">
                          {health?.claude.found
                            ? health.claude.path ?? "Detectado en PATH"
                            : health?.claude.error ?? t("No detectado en el PATH del sistema")}
                        </span>
                      }
                    >
                      <button type="button" className="btn btn-outline shrink-0" onClick={onRefreshHealth}>
                        <RefreshCw size={11.5} />
                        <span>{t("Verificar CLI")}</span>
                      </button>
                    </Row>
                  </Section>

                  <Section title={t("Modelo")}>
                    <Row
                      stacked
                      title={t("Modelo por defecto")}
                      description={t("En Automático, el router elige entre haiku, sonnet y opus según la complejidad del prompt.")}
                    >
                      <div className="space-y-2">
                        <select
                          aria-label={t("Modelo por defecto para Claude")}
                          className="field font-mono !text-[12px]"
                          value={customClaudeModel || !isPresetClaude ? "__custom__" : draft.claudeDefaultModel}
                          onChange={(e) => {
                            if (e.target.value === "__custom__") {
                              setCustomClaudeModel(true);
                            } else {
                              setCustomClaudeModel(false);
                              set("claudeDefaultModel", e.target.value);
                            }
                          }}
                        >
                          <option value="">{t("Automático (según router: haiku / sonnet / opus)")}</option>
                          {claudeModels.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                          <option value="__custom__">{t("Personalizado…")}</option>
                        </select>
                        {customClaudeModel && (
                          <input
                            aria-label={t("ID de modelo personalizado")}
                            className="field font-mono !text-[12px]"
                            value={draft.claudeDefaultModel}
                            placeholder="Ej. sonnet o un ID completo"
                            onChange={(e) => set("claudeDefaultModel", e.target.value)}
                          />
                        )}
                      </div>
                    </Row>
                  </Section>

                  <Section title={t("Ejecución")}>
                    <Row stacked title={t("Modo de permisos (--permission-mode)")} description={selectedClaudeMode?.desc}>
                      <select
                        aria-label={t("Modo de permisos")}
                        className="field font-mono !text-[12px]"
                        value={draft.claudePermissionMode}
                        onChange={(e) => set("claudePermissionMode", e.target.value as Settings["claudePermissionMode"])}
                      >
                        {CLAUDE_MODES().map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.title}
                          </option>
                        ))}
                      </select>
                    </Row>
                    <Row title="Streaming parcial" description={t("Muestra la respuesta palabra a palabra (--include-partial-messages).")}>
                      <Switch
                        label="Streaming parcial"
                        checked={draft.claudeIncludePartialMessages}
                        onChange={(v) => set("claudeIncludePartialMessages", v)}
                      />
                    </Row>
                  </Section>
                </>
              )}

              {tab === "agy" && (
                <>
                  <Section title={t("Estado y modelos")}>
                    <Row
                      title={
                        <>
                          {dot(health?.agy.found ? "bg-emerald-400" : "bg-red-400")}
                          Antigravity CLI
                        </>
                      }
                      description={
                        !health?.agy.found
                          ? t("El binario `agy` no se detectó en el PATH del sistema.")
                          : agyFamilies.length > 0
                            ? t("{n} modelos detectados en tu cuenta, agrupados por familia.", { n: agyFamilies.length })
                            : t("Consulta `agy models` para ver los modelos de tu cuenta.")
                      }
                    >
                      <button
                        type="button"
                        className="btn btn-outline shrink-0"
                        onClick={() => void loadModels(true)}
                        disabled={loadingModels || !health?.agy.found}
                      >
                        {loadingModels ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={11.5} />}
                        <span>{t("Cargar modelos")}</span>
                      </button>
                    </Row>
                    {modelsError && <Row description={<span className="text-red-300">{modelsError}</span>} />}
                    {agyFamilies.length > 0 && (
                      <div className="max-h-[220px] space-y-1.5 overflow-y-auto p-3.5">
                        {agyFamilies.map((f) => (
                          <div key={f.key} className="flex items-baseline justify-between gap-3 text-[12px]">
                            <span className="truncate text-zinc-300">{f.name}</span>
                            <span className="shrink-0 font-mono text-[10.5px] text-zinc-600">
                              {f.variants.map((v) => v.effort ?? t("único")).join(" · ")}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </Section>

                  <Section title={t("Modelo")}>
                    <Row
                      stacked
                      title={t("Modelo por defecto")}
                      description={t("Automático deja que el router elija entre los escalones de Modo Auto → Modelos. Si eliges uno, se usa siempre.")}
                    >
                      <div className="space-y-2">
                        <select
                          aria-label={t("Modelo por defecto para Gemini")}
                          className="field font-mono !text-[12px]"
                          value={customAgyModel || !isPresetAgy ? "__custom__" : draft.agyDefaultModel}
                          onChange={(e) => {
                            if (e.target.value === "__custom__") {
                              setCustomAgyModel(true);
                            } else {
                              setCustomAgyModel(false);
                              set("agyDefaultModel", e.target.value);
                            }
                          }}
                        >
                          <option value="">{t("Automático (según router)")}</option>
                          {agyFamilies.map((f) => (
                            <optgroup key={f.key} label={f.name}>
                              {f.variants.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.effort ? `${f.name} · ${v.effort}` : f.name}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                          <option value="__custom__">{t("Personalizado…")}</option>
                        </select>
                        {(customAgyModel || !isPresetAgy) && (
                          <input
                            aria-label={t("ID de modelo personalizado de Gemini")}
                            className="field font-mono !text-[12px]"
                            value={draft.agyDefaultModel}
                            placeholder="Ej. gemini-4-neon-medium"
                            onChange={(e) => set("agyDefaultModel", e.target.value)}
                          />
                        )}
                      </div>
                    </Row>
                  </Section>

                  <Section title={t("Ejecución")}>
                    <Row stacked title={t("Modo (--mode)")} description={selectedAgyMode?.desc}>
                      <select
                        aria-label={t("Modo Antigravity")}
                        className="field font-mono !text-[12px]"
                        value={draft.agyMode}
                        onChange={(e) => set("agyMode", e.target.value as Settings["agyMode"])}
                      >
                        {AGY_MODES().map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.title}
                          </option>
                        ))}
                      </select>
                    </Row>
                    <Row title={t("Sin streaming parcial")} description={t("Antigravity devuelve la respuesta completa; el ajuste de streaming es solo de Claude Code.")} />
                  </Section>
                </>
              )}

              {tab === "contact" && (
                <Section title={t("Dónde encontrarme")}>
                  <a
                    href="https://github.com/ballestitaa"
                    target="_blank"
                    rel="noreferrer noopener"
                    className="flex items-center gap-3 p-3.5 text-zinc-200 transition-colors hover:bg-bg"
                  >
                    <GithubMark size={20} />
                    <span className="flex flex-col">
                      <span className="text-[13px] font-medium">GitHub</span>
                      <span className="font-mono text-[11.5px] text-zinc-500">github.com/ballestitaa</span>
                    </span>
                  </a>
                  <a
                    href="mailto:plvsvltra@ballestitaa.dev"
                    className="flex items-center gap-3 p-3.5 text-zinc-200 transition-colors hover:bg-bg"
                  >
                    <Mail size={20} />
                    <span className="flex flex-col">
                      <span className="text-[13px] font-medium">{t("Correo")}</span>
                      <span className="font-mono text-[11.5px] text-zinc-500">plvsvltra@ballestitaa.dev</span>
                    </span>
                  </a>
                </Section>
              )}
            </div>
          </div>
        </div>

        {/* Pie */}
        <div className="flex shrink-0 items-center justify-between border-t border-line bg-bg/40 px-5 py-3">
          <span className="font-mono text-[11px] text-zinc-600">
            {dirty
              ? t("{n} cambio(s) pendiente(s)", { n: Object.keys(changed).length })
              : instant
                ? t("Los cambios se aplican al momento")
                : t("Sin cambios pendientes")}
          </span>
          <div className="flex items-center gap-2">
            <button type="button" className="btn" onClick={onClose}>
              {dirty ? t("Cancelar") : t("Cerrar")}
            </button>
            <button type="button" className="btn btn-primary !px-3.5" disabled={!dirty || saving} onClick={() => void save()}>
              {saving ? t("Guardando…") : t("Guardar cambios")}
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
