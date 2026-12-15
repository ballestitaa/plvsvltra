import { motion } from "framer-motion";
import { Loader2, Mail, Palette, RefreshCw, RotateCcw, Sliders, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api";
import type { RouterStatus } from "../lib/agents";
import type { AppearanceState } from "../lib/themes";
import type { AgyModel, AgentId, Health, ModelFamily, Settings, UserPriority, UserProfile } from "../types";
import { ClaudeIcon, GeminiIcon, RouterIcon } from "./AgentIcons";
import { OllamaInstaller } from "./OllamaInstaller";
import { GithubMark } from "./Sidebar";
import { ThemesModsTab } from "./ThemesModsTab";

export type SettingsTab = "themes" | "general" | "router" | "claude" | "agy" | "contact";

const CLAUDE_MODES: { value: Settings["claudePermissionMode"]; title: string; desc: string }[] = [
  {
    value: "acceptEdits",
    title: "acceptEdits",
    desc: "Permite editar y crear archivos automáticamente sin confirmar cada cambio; comandos de shell siguen bloqueados si requieren permiso.",
  },
  {
    value: "plan",
    title: "plan",
    desc: "Modo solo lectura y planificación: Claude analiza y propone cambios sin modificar archivos del disco.",
  },
  {
    value: "default",
    title: "default",
    desc: "Comportamiento estándar del CLI; en ejecución no interactiva las herramientas que pidan permiso se deniegan.",
  },
  {
    value: "auto",
    title: "auto",
    desc: "El CLI decide según su política automática sin prompt interactivo.",
  },
  {
    value: "dontAsk",
    title: "dontAsk",
    desc: "Deniega automáticamente cualquier acción fuera de las herramientas explícitamente permitidas.",
  },
];

const AGY_MODES: Settings["agyMode"][] = ["accept-edits", "plan", "auto"];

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
        placeholder="fácil, medio*, difícil"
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
  onRefreshHealth: () => void;
  onReopenOnboarding: () => void;
}) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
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
      setModelsError(e instanceof ApiError ? e.message : "No se pudieron cargar los modelos de agy.");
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
    setSaving(true);
    setError(null);
    try {
      const saved = await api.saveSettings(changed);
      onSaved(saved);
      onRefreshHealth();
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "No se pudieron guardar los ajustes.");
    } finally {
      setSaving(false);
    }
  }

  const num = (v: string, fallback: number) =>
    Number.isFinite(Number(v)) && v !== "" ? Number(v) : fallback;

  const o = health?.ollama;
  const routerOk = router.kind === "router";
  const selectedClaudeMode = CLAUDE_MODES.find((m) => m.value === draft.claudePermissionMode);

  const tabs: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
    { id: "themes", label: "Temas & Mods", icon: <Palette size={12.5} /> },
    { id: "general", label: "General & Memoria", icon: <Sliders size={12.5} /> },
    { id: "router", label: "Router & Ollama", icon: <RouterIcon size={12.5} /> },
    { id: "claude", label: "Claude Code", icon: <ClaudeIcon size={12.5} /> },
    { id: "agy", label: "Antigravity", icon: <GeminiIcon size={12.5} /> },
    { id: "contact", label: "Contacto", icon: <Mail size={12.5} /> },
  ];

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
        className="flex max-h-[88vh] w-full max-w-[740px] flex-col overflow-hidden rounded-2xl border border-line bg-panel"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Ajustes y Temas"
      >
        {/* Cabecera */}
        <div className="flex shrink-0 items-center justify-between border-b border-line px-5 py-3.5">
          <div>
            <h2 className="text-[14px] font-semibold tracking-tight text-zinc-100">
              {tab === "themes" ? "Apariencia, Temas & Mods" : "Ajustes"}
            </h2>
            <p className="text-[11.5px] text-zinc-500">
              {tab === "themes"
                ? "Personaliza paleta, tipografía display, mods CSS y paquetes de comandos"
                : "Memoria global, enrutador Ollama y configuración por agente"}
            </p>
          </div>
          <button type="button" className="btn !p-1.5" onClick={onClose} aria-label="Cerrar ajustes">
            <X size={15} />
          </button>
        </div>

        {/* Barra de 4 pestañas */}
        <div className="flex shrink-0 flex-wrap gap-1 border-b border-line bg-bg/50 px-5 py-2">
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`relative flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                  active ? "text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="settings-modal-tab"
                    transition={{ type: "spring", stiffness: 520, damping: 38 }}
                    className="pointer-events-none absolute inset-0 rounded-lg border border-line bg-raised"
                  />
                )}
                <span className="relative z-10 flex items-center">{t.icon}</span>
                <span className="relative z-10">{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Contenido */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {tab === "themes" && (
            <ThemesModsTab
              appearance={appearance}
              onChange={onAppearanceChange}
              onUseCommand={(prompt) => {
                onUseCommand?.(prompt);
                onClose();
              }}
            />
          )}

          {tab === "contact" && (
            <div className="space-y-3">
              <p className="text-[13px] leading-relaxed text-zinc-400">
                ¿Dudas, ideas o algo roto? Escríbeme o échale un ojo al código.
              </p>
              <a
                href="https://github.com/ballestitaa"
                target="_blank"
                rel="noreferrer noopener"
                className="flex items-center gap-3 rounded-card border border-line bg-bg/40 p-3.5 text-zinc-200 transition-colors hover:border-line-strong hover:bg-bg"
              >
                <GithubMark size={20} />
                <span className="flex flex-col">
                  <span className="text-[13px] font-medium">GitHub</span>
                  <span className="font-mono text-[11.5px] text-zinc-500">github.com/ballestitaa</span>
                </span>
              </a>
              <a
                href="mailto:plvsvltra@ballestitaa.dev"
                className="flex items-center gap-3 rounded-card border border-line bg-bg/40 p-3.5 text-zinc-200 transition-colors hover:border-line-strong hover:bg-bg"
              >
                <Mail size={20} />
                <span className="flex flex-col">
                  <span className="text-[13px] font-medium">Correo</span>
                  <span className="font-mono text-[11.5px] text-zinc-500">plvsvltra@ballestitaa.dev</span>
                </span>
              </a>
            </div>
          )}

          {tab === "general" && (
            <div className="space-y-5">
              <div>
                <label className="label">Permisos de los agentes</label>
                <div role="radiogroup" aria-label="Permisos" className="flex flex-wrap gap-1.5">
                  {[
                    { id: "ask" as const, label: "Preguntarme (tarjeta)" },
                    { id: "auto" as const, label: "Aprobar todo automáticamente" },
                  ].map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      role="radio"
                      aria-checked={draft.permissionPolicy === o.id}
                      onClick={() => set("permissionPolicy", o.id)}
                      className={`rounded-full border px-3 py-1 text-[12px] transition-colors ${
                        draft.permissionPolicy === o.id
                          ? "border-zinc-200 bg-zinc-100 text-zinc-900"
                          : "border-line text-zinc-400 hover:border-line-strong hover:text-zinc-100"
                      }`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-zinc-600">
                  {draft.permissionPolicy === "ask"
                    ? "Cuando Claude o Gemini quieran ejecutar un comando o una acción que pide permiso, saldrá una tarjeta para aprobarla o denegarla."
                    : "Cuidado: ambos CLI ejecutan lo que quieran sin preguntar (--dangerously-skip-permissions), también comandos de shell y fuera de la carpeta del proyecto."}
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="label">Perfil de trabajo</label>
                  <select
                    className="field"
                    value={draft.userProfile}
                    onChange={(e) => set("userProfile", e.target.value as UserProfile)}
                  >
                    <option value="fullstack">Full-stack & Arquitectura</option>
                    <option value="frontend">Frontend & UI</option>
                    <option value="scripting">Scripting & Automatización</option>
                    <option value="custom">Personalizado</option>
                  </select>
                </div>
                <div>
                  <label className="label">Prioridad por defecto</label>
                  <select
                    className="field"
                    value={draft.userPriority}
                    onChange={(e) => set("userPriority", e.target.value as UserPriority)}
                  >
                    <option value="quality">Máxima calidad</option>
                    <option value="speed">Velocidad y ahorro de cuota</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="label">Memoria global del usuario (USER_MEMORY)</label>
                <textarea
                  value={draft.userMemory}
                  onChange={(e) => set("userMemory", e.target.value)}
                  rows={5}
                  placeholder="Instrucciones permanentes que se inyectan en cada prompt junto a SUMMARY.md…"
                  className="field min-h-[120px] resize-y font-mono !text-[12px] leading-relaxed"
                />
                <p className="mt-1 text-[11px] text-zinc-600">
                  Se envía tanto a Claude como a Gemini al inicio de cada turno.
                </p>
              </div>

              <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg p-3.5">
                <div>
                  <div className="text-[12.5px] font-medium text-zinc-100">
                    Forzar animaciones visuales
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-zinc-500">
                    Mantiene activas las transiciones y el Border Beam aunque Windows/AtlasOS tenga activado{" "}
                    <code className="font-mono text-[10.5px] text-zinc-400">prefers-reduced-motion</code>.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.forceAnimations}
                  onClick={() => set("forceAnimations", !draft.forceAnimations)}
                  className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${
                    draft.forceAnimations
                      ? "border-emerald-400/40 bg-emerald-500/25"
                      : "border-line bg-panel"
                  }`}
                >
                  <span
                    className={`block h-3.5 w-3.5 rounded-full transition-transform ${
                      draft.forceAnimations
                        ? "translate-x-4 bg-emerald-300"
                        : "translate-x-0.5 bg-zinc-500"
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg p-3.5">
                <div>
                  <div className="text-[12.5px] font-medium text-zinc-100">Asistente de bienvenida</div>
                  <p className="mt-0.5 text-[11.5px] text-zinc-500">
                    Vuelve a abrir los 3 pasos iniciales para reconfigurar perfil, memoria y Ollama.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onReopenOnboarding();
                  }}
                  className="btn btn-outline shrink-0"
                >
                  <RotateCcw size={12} />
                  <span>Repetir configuración inicial</span>
                </button>
              </div>
            </div>
          )}

          {tab === "router" && (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-3 rounded-xl border border-line bg-bg p-3.5">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span
                    className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                      routerOk ? "bg-emerald-400" : "bg-amber-400"
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-zinc-100">{router.title}</div>
                    <p className="mt-0.5 text-[11.5px] leading-relaxed text-zinc-500">{router.detail}</p>
                    {o && o.models.length > 0 && (
                      <p className="mt-1.5 truncate font-mono text-[10.5px] text-zinc-600" title={o.models.join(", ")}>
                        Modelos locales: {o.models.join(" · ")}
                      </p>
                    )}
                  </div>
                </div>
                <button type="button" className="btn btn-outline shrink-0" onClick={onRefreshHealth}>
                  <RefreshCw size={11.5} />
                  <span>Comprobar</span>
                </button>
              </div>

              {!routerOk && (
                <div className="rounded-xl border border-line bg-bg/70 p-3.5">
                  <div className="mb-2 text-[12px] font-medium text-zinc-200">
                    Instalación y descarga automática
                  </div>
                  <OllamaInstaller
                    model={draft.ollamaModel || "qwen3:4b"}
                    buttonLabel={`Instalar Ollama + ${draft.ollamaModel || "qwen3:4b"}`}
                    onCompleted={(updated) => {
                      if (updated) {
                        setDraft(updated);
                        onSaved(updated);
                      }
                      onRefreshHealth();
                    }}
                  />
                </div>
              )}

              <div className="rounded-xl border border-line bg-bg/70 p-3.5">
                <label className="label">Descargar modelo clasificador</label>
                <p className="mb-2 text-[11.5px] text-zinc-500">
                  Descarga el modelo con Ollama y lo deja como clasificador. Usa modelos sin modo thinking (p. ej.{" "}
                  <code className="font-mono">qwen2.5:1.5b</code>).
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    className="field min-w-[180px] flex-1 font-mono !text-[12px]"
                    value={pullModel}
                    placeholder="qwen2.5:1.5b"
                    onChange={(e) => setPullModel(e.target.value)}
                  />
                </div>
                <div className="mt-2.5">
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
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className="label">URL de Ollama (loopback local)</label>
                  <input
                    className="field font-mono !text-[12px]"
                    value={draft.ollamaUrl}
                    onChange={(e) => set("ollamaUrl", e.target.value)}
                  />
                </div>
                <div>
                  <label className="label">Modelo clasificador</label>
                  <input
                    className="field font-mono !text-[12px]"
                    value={draft.ollamaModel}
                    onChange={(e) => set("ollamaModel", e.target.value)}
                  />
                </div>
                <div>
                  <label className="label">Timeout de clasificación (ms)</label>
                  <input
                    className="field font-mono !text-[12px]"
                    type="number"
                    min={500}
                    value={draft.ollamaTimeoutMs}
                    onChange={(e) => set("ollamaTimeoutMs", num(e.target.value, draft.ollamaTimeoutMs))}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="label">Agente de respaldo (cuando Ollama no responde en modo Auto)</label>
                  <select
                    className="field"
                    value={draft.fallbackAgent}
                    onChange={(e) => set("fallbackAgent", e.target.value as AgentId)}
                  >
                    <option value="agy">Gemini (Google Antigravity · agy)</option>
                    <option value="claude">Claude Code (claude)</option>
                  </select>
                </div>
              </div>

              {/* Escalones de modelos: el router lee esto en cada consulta, no hay nombres fijos en el código */}
              <div className="space-y-4 border-t border-line pt-5">
                <div>
                  <div className="text-[12.5px] font-medium text-zinc-100">Escalones de modelos</div>
                  <p className="mt-0.5 text-[11.5px] leading-relaxed text-zinc-500">
                    Orden de más fácil a más difícil, separado por comas; un <code className="font-mono">*</code> marca
                    el modelo por defecto. Pulsa un modelo para añadirlo. El router solo conoce lo que pongas aquí.
                  </p>
                </div>

                <div>
                  <label className="label">Quién clasifica en modo Auto</label>
                  <div role="radiogroup" aria-label="Clasificador" className="flex flex-wrap gap-1.5">
                    {[
                      { id: "haiku" as const, label: "Haiku (CLI, esfuerzo bajo)" },
                      { id: "ollama" as const, label: "Ollama local" },
                    ].map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        role="radio"
                        aria-checked={draft.routerBackend === o.id}
                        onClick={() => set("routerBackend", o.id)}
                        className={`rounded-full border px-3 py-1 text-[12px] transition-colors ${
                          draft.routerBackend === o.id
                            ? "border-zinc-200 bg-zinc-100 text-zinc-900"
                            : "border-line text-zinc-400 hover:border-line-strong hover:text-zinc-100"
                        }`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-600">
                    Haiku hace una llamada corta a `claude` por turno en Auto: consume cuota de Claude.
                  </p>
                </div>

                <TierEditor
                  label="Claude"
                  value={draft.routerTiersClaude}
                  available={claudeModels.map((m) => ({ key: m.id, name: m.name }))}
                  onChange={(v) => set("routerTiersClaude", v)}
                />
                <TierEditor
                  label="Gemini (agy)"
                  value={draft.routerTiersAgy}
                  available={agyFamilies.map((f) => ({ key: f.key, name: f.name }))}
                  onChange={(v) => set("routerTiersAgy", v)}
                />

                <div>
                  <label className="label">Esfuerzo del modelo que lanza el router</label>
                  <div role="radiogroup" aria-label="Esfuerzo" className="flex gap-1.5">
                    {EFFORT_OPTIONS.map((e) => (
                      <button
                        key={e}
                        type="button"
                        role="radio"
                        aria-checked={draft.routerEffort === e}
                        onClick={() => set("routerEffort", e)}
                        className={`rounded-full border px-3 py-1 text-[12px] transition-colors ${
                          draft.routerEffort === e
                            ? "border-zinc-200 bg-zinc-100 text-zinc-900"
                            : "border-line text-zinc-400 hover:border-line-strong hover:text-zinc-100"
                        }`}
                      >
                        {e === "xhigh" ? "XHigh" : e.charAt(0).toUpperCase() + e.slice(1)}
                      </button>
                    ))}
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-600">
                    Si una familia no tiene ese esfuerzo se usa Medium, o la primera variante disponible.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="label">Cuándo usar Claude</label>
                    <textarea
                      className="field min-h-[72px] resize-y !text-[12px]"
                      value={draft.routerNotesClaude}
                      onChange={(e) => set("routerNotesClaude", e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="label">Cuándo usar Gemini</label>
                    <textarea
                      className="field min-h-[72px] resize-y !text-[12px]"
                      value={draft.routerNotesAgy}
                      onChange={(e) => set("routerNotesAgy", e.target.value)}
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === "claude" && (
            <div className="space-y-5">
              {/* Estado y versión de claude CLI */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg p-3.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-zinc-100">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        health?.claude.found ? "bg-emerald-400" : "bg-red-400"
                      }`}
                    />
                    <span>Claude Code CLI</span>
                    {health?.claude.version && (
                      <span className="rounded border border-line bg-panel px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-300">
                        {health.claude.version}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-zinc-500">
                    {health?.claude.found
                      ? health.claude.path ?? "Detectado en PATH"
                      : health?.claude.error ?? "No detectado en el PATH del sistema"}
                  </p>
                </div>
                <button type="button" className="btn btn-outline shrink-0" onClick={onRefreshHealth}>
                  <RefreshCw size={11.5} />
                  <span>Verificar CLI</span>
                </button>
              </div>

              {/* Modelo por defecto */}
              <div>
                <label className="label">Modelo por defecto para Claude</label>
                <div className="space-y-2">
                  <select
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
                    <option value="">Automático (según router: haiku / sonnet / opus)</option>
                    {claudeModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                    <option value="__custom__">Personalizado…</option>
                  </select>

                  {customClaudeModel && (
                    <input
                      className="field font-mono !text-[12px]"
                      value={draft.claudeDefaultModel}
                      placeholder="Ej. sonnet o un ID completo"
                      onChange={(e) => set("claudeDefaultModel", e.target.value)}
                    />
                  )}
                </div>
                <p className="mt-1 text-[11px] text-zinc-600">
                  Si se deja en Automático, el router elige entre <code className="font-mono">haiku</code>,{" "}
                  <code className="font-mono">sonnet</code> y <code className="font-mono">opus</code> según la complejidad del prompt.
                </p>
              </div>

              {/* Modo de permisos */}
              <div>
                <label className="label">Modo de permisos (`--permission-mode`)</label>
                <select
                  className="field font-mono !text-[12px]"
                  value={draft.claudePermissionMode}
                  onChange={(e) =>
                    set("claudePermissionMode", e.target.value as Settings["claudePermissionMode"])
                  }
                >
                  {CLAUDE_MODES.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.title}
                    </option>
                  ))}
                </select>
                {selectedClaudeMode && (
                  <p className="mt-1.5 rounded-lg border border-line bg-bg/70 px-3 py-2 text-[11.5px] leading-relaxed text-zinc-400">
                    {selectedClaudeMode.desc}
                  </p>
                )}
              </div>

              {/* Streaming palabra a palabra + Timeout máximo */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg p-3.5">
                  <div>
                    <div className="text-[12px] font-medium text-zinc-100">Streaming parcial</div>
                    <p className="mt-0.5 font-mono text-[10.5px] text-zinc-500">
                      --include-partial-messages
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={draft.claudeIncludePartialMessages}
                    onClick={() => set("claudeIncludePartialMessages", !draft.claudeIncludePartialMessages)}
                    className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${
                      draft.claudeIncludePartialMessages
                        ? "border-claude/50 bg-claude/30"
                        : "border-line bg-panel"
                    }`}
                  >
                    <span
                      className={`block h-3.5 w-3.5 rounded-full transition-transform ${
                        draft.claudeIncludePartialMessages
                          ? "translate-x-4 bg-claude"
                          : "translate-x-0.5 bg-zinc-500"
                      }`}
                    />
                  </button>
                </div>

                <div>
                  <label className="label">Timeout máximo por turno (s)</label>
                  <input
                    className="field font-mono !text-[12px]"
                    type="number"
                    min={5}
                    max={7200}
                    value={draft.runTimeoutSec}
                    onChange={(e) => set("runTimeoutSec", num(e.target.value, draft.runTimeoutSec))}
                  />
                </div>
              </div>
            </div>
          )}

          {tab === "agy" && (
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg p-3.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-zinc-100">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        health?.agy.found ? "bg-emerald-400" : "bg-red-400"
                      }`}
                    />
                    <span>CLI Antigravity (`agy models`)</span>
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-zinc-500">
                    {!health?.agy.found
                      ? "El binario `agy` no se detectó en el PATH del sistema."
                      : agyFamilies.length > 0
                        ? `${agyFamilies.length} modelos detectados en tu cuenta, agrupados por familia.`
                        : "Consulta `agy models` para ver los modelos de tu cuenta."}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-outline shrink-0"
                  onClick={() => void loadModels(true)}
                  disabled={loadingModels || !health?.agy.found}
                >
                  {loadingModels ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={11.5} />}
                  <span>Cargar modelos</span>
                </button>
              </div>

              {modelsError && (
                <div className="rounded-xl border border-red-500/20 bg-red-500/[0.06] px-3.5 py-2.5 text-[12px] text-red-300">
                  {modelsError}
                </div>
              )}

              {agyFamilies.length > 0 && (
                <div className="max-h-[220px] space-y-1.5 overflow-y-auto rounded-xl border border-line bg-bg p-3">
                  {agyFamilies.map((f) => (
                    <div key={f.key} className="flex items-baseline justify-between gap-3 text-[12px]">
                      <span className="truncate text-zinc-300">{f.name}</span>
                      <span className="shrink-0 font-mono text-[10.5px] text-zinc-600">
                        {f.variants.map((v) => v.effort ?? "único").join(" · ")}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-[11.5px] text-zinc-600">
                Qué modelos usa el router en modo Auto se configura en Router &amp; Ollama → Escalones de modelos.
              </p>

              <div>
                <label className="label">Modo Antigravity (`--mode`)</label>
                <select
                  className="field font-mono !text-[12px]"
                  value={draft.agyMode}
                  onChange={(e) => set("agyMode", e.target.value as Settings["agyMode"])}
                >
                  {AGY_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {error && (
            <div className="mt-4 rounded-xl border border-red-500/20 bg-red-500/[0.06] px-3.5 py-2.5 text-[12px] text-red-300">
              {error}
            </div>
          )}
        </div>

        {/* Pie */}
        <div className="flex shrink-0 items-center justify-between border-t border-line bg-bg/40 px-5 py-3">
          <span className="font-mono text-[11px] text-zinc-600">
            {dirty ? `${Object.keys(changed).length} cambio(s) pendiente(s)` : "Sin cambios pendientes"}
          </span>
          <div className="flex items-center gap-2">
            <button type="button" className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-primary !px-3.5"
              disabled={!dirty || saving}
              onClick={() => void save()}
            >
              {saving ? "Guardando…" : "Guardar cambios"}
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
