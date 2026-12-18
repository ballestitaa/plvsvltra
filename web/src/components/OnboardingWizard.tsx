import { currentLang, setLang, t } from "../lib/i18n";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  Brain,
  CheckCircle2,
  Code2,
  Cpu,
  Gauge,
  Layout,
  Sparkles,
  Terminal,
  Zap,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import type { Health, Settings, UserPriority, UserProfile } from "../types";
import { ClaudeIcon, GeminiIcon, RouterIcon } from "./AgentIcons";
import { Logo } from "./Logo";
import { Choice } from "./settingsUi";
import { OllamaInstaller } from "./OllamaInstaller";

const PROFILES = (): { id: UserProfile; title: string; desc: string; icon: typeof Code2 }[] => [
  {
    id: "fullstack",
    title: t("Full-stack & Arquitectura"),
    desc: t("Diseño de APIs, esquemas de datos, refactors y debugging transversal."),
    icon: Code2,
  },
  {
    id: "frontend",
    title: "Frontend & UI",
    desc: t("Componentes React, sistemas de diseño, animaciones y accesibilidad."),
    icon: Layout,
  },
  {
    id: "scripting",
    title: t("Scripting & Automatización"),
    desc: t("CLIs, scripts PowerShell/bash, tooling local y pipelines de datos."),
    icon: Terminal,
  },
  {
    id: "custom",
    title: t("Personalizado"),
    desc: t("Flujo libre adaptando manualmente el enrutado y la memoria."),
    icon: Sparkles,
  },
];

const MEMORY_CHIPS = () => [
  t("Sistema operativo: Windows (PowerShell)"),
  t("Idioma preferido: Español técnico y conciso"),
  t("TypeScript estricto, sin `any` ni duplicación"),
  t("Priorizar ediciones mínimas y verificar con tests"),
];

export function OnboardingWizard({
  settings,
  health,
  onCompleted,
  onRefreshHealth,
}: {
  settings: Settings;
  health: Health | null;
  onCompleted: (saved: Settings) => void;
  onRefreshHealth: () => void;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [profile, setProfile] = useState<UserProfile>(settings.userProfile);
  const [priority, setPriority] = useState<UserPriority>(settings.userPriority);
  const [memory, setMemory] = useState<string>(settings.userMemory);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ollamaReady = Boolean(health?.ollama.running && health?.ollama.modelAvailable !== false);

  function appendChip(chip: string) {
    setMemory((prev) => {
      if (prev.includes(chip)) return prev;
      return prev.trim() ? `${prev.trim()}\n- ${chip}` : `- ${chip}`;
    });
  }

  const [language, setLanguage] = useState<Settings["uiLanguage"]>(currentLang());
  function chooseLanguage(next: Settings["uiLanguage"]) {
    setLanguage(next);
    setLang(next); // la pantalla de inicio se traduce al momento
  }

  async function finish(overridePatch?: Partial<Settings>) {
    setSaving(true);
    setError(null);
    try {
      const recommended: Partial<Settings> = {
        onboardingCompleted: true,
        userProfile: profile,
        userPriority: priority,
        userMemory: memory.trim(),
        uiLanguage: language,
        fallbackAgent: priority === "quality" ? "claude" : "agy",
        runTimeoutSec: priority === "quality" ? 600 : 300,
        ...overridePatch,
      };
      const saved = await api.saveSettings(recommended);
      onRefreshHealth();
      onCompleted(saved);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("No se pudo guardar la configuración inicial."));
    } finally {
      setSaving(false);
    }
  }

  // Escape = "Omitir asistente" (guarda los valores recomendados), igual que el botón.
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) void finishRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saving]);

  return (
    <div className="fixed inset-0 z-modal flex items-center justify-center bg-bg/95 p-4 backdrop-blur-sm">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute h-[420px] w-[520px] rounded-full bg-[radial-gradient(ellipse,rgba(217,119,87,0.09)_0%,rgba(56,189,248,0.07)_45%,transparent_75%)] blur-3xl"
      />

      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 flex w-full max-w-[600px] flex-col overflow-hidden rounded-2xl border border-line bg-panel"
      >
        {/* Cabecera del asistente */}
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <div className="flex items-center gap-3">
            <Logo size={26} />
            <div>
              <h2 className="text-[14.5px] font-semibold tracking-tight text-zinc-100">
                {t("Bienvenido a PlvsVltra")}
              </h2>
              <p className="text-[11.5px] text-zinc-500">
                {t("Configuración inicial · Paso {step} de 3", { step })}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {[1, 2, 3].map((n) => (
              <span
                key={n}
                className={`h-1.5 rounded-full transition-all duration-200 ${
                  n === step ? "w-6 bg-zinc-100" : n < step ? "w-2.5 bg-zinc-400" : "w-2.5 bg-zinc-700"
                }`}
              />
            ))}
          </div>
        </div>

        {/* Contenido por paso */}
        <div className="min-h-[340px] px-6 py-5">
          <AnimatePresence mode="wait">
            {step === 1 && (
              <motion.div
                key="step1"
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.18 }}
                className="space-y-5"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[12px] text-zinc-500">{t("Idioma")}</span>
                  <Choice
                    label={t("Idioma")}
                    value={language}
                    options={[
                      { id: "en", label: "English" },
                      { id: "es", label: "Español" },
                    ]}
                    onChange={chooseLanguage}
                  />
                </div>
                <div>
                  <h3 className="text-[13px] font-medium text-zinc-100">
                    {t("1. Tu perfil y estilo de trabajo")}
                  </h3>
                  <p className="mt-0.5 text-[12px] text-zinc-500">
                    {t("Adapta las tarjetas de inicio rápido y los valores recomendados.")}
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {PROFILES().map((p) => {
                    const Icon = p.icon;
                    const active = profile === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setProfile(p.id)}
                        className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors ${
                          active
                            ? "border-white/25 bg-raised text-zinc-100"
                            : "border-line bg-bg/60 text-zinc-400 hover:border-line-strong hover:text-zinc-200"
                        }`}
                      >
                        <div className="mb-2 flex items-center gap-2">
                          <Icon size={14} className={active ? "text-zinc-100" : "text-zinc-500"} />
                          <span className="text-[12.5px] font-medium text-zinc-100">{p.title}</span>
                        </div>
                        <p className="text-[11.5px] leading-relaxed text-zinc-500">{p.desc}</p>
                      </button>
                    );
                  })}
                </div>

                <div>
                  <span className="label">{t("Prioridad por defecto")}</span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPriority("quality")}
                      className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                        priority === "quality"
                          ? "border-claude/40 bg-claude/[0.08] text-zinc-100"
                          : "border-line bg-bg/60 text-zinc-400 hover:border-line-strong"
                      }`}
                    >
                      <Gauge size={14} className={priority === "quality" ? "text-claude" : "text-zinc-500"} />
                      <div>
                        <div className="text-[12px] font-medium">{t("Máxima calidad")}</div>
                        <div className="text-[10.5px] text-zinc-500">{t("Respaldo Claude · 600 s")}</div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPriority("speed")}
                      className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                        priority === "speed"
                          ? "border-gemini/40 bg-gemini/[0.08] text-zinc-100"
                          : "border-line bg-bg/60 text-zinc-400 hover:border-line-strong"
                      }`}
                    >
                      <Zap size={14} className={priority === "speed" ? "text-gemini" : "text-zinc-500"} />
                      <div>
                        <div className="text-[12px] font-medium">{t("Velocidad y cuota")}</div>
                        <div className="text-[10.5px] text-zinc-500">{t("Respaldo Gemini · 300 s")}</div>
                      </div>
                    </button>
                  </div>
                </div>
              </motion.div>
            )}

            {step === 2 && (
              <motion.div
                key="step2"
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.18 }}
                className="space-y-4"
              >
                <div className="flex items-start gap-2.5">
                  <Brain size={16} className="mt-0.5 shrink-0 text-zinc-400" />
                  <div>
                    <h3 className="text-[13px] font-medium text-zinc-100">
                      {t("2. Memoria base del usuario")}
                    </h3>
                    <p className="mt-0.5 text-[12px] text-zinc-500">
                      {t("Instrucciones permanentes sobre tu entorno y estilo. El ContextBridge las inyecta en todos tus proyectos junto a")}{" "}
                      <code className="font-mono text-[11px] text-zinc-300">SUMMARY.md</code>.
                    </p>
                  </div>
                </div>

                <textarea
                  value={memory}
                  onChange={(e) => setMemory(e.target.value)}
                  rows={6}
                  placeholder={t("- Trabajo en Windows con PowerShell\n- Prefiero respuestas directas y código TypeScript estricto\n- Ejecuta siempre los tests tras editar")}
                  className="field min-h-[150px] resize-none font-mono !text-[12px] leading-relaxed [font-variant-ligatures:none]"
                />

                <div>
                  <span className="label">{t("Atajos rápidos (clic para añadir)")}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {MEMORY_CHIPS().map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => appendChip(chip)}
                        className="rounded-full border border-line bg-bg px-2.5 py-1 text-[11px] text-zinc-400 transition-colors hover:border-line-strong hover:text-zinc-200"
                      >
                        + {chip}
                      </button>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}

            {step === 3 && (
              <motion.div
                key="step3"
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={{ duration: 0.18 }}
                className="space-y-4"
              >
                <div className="flex items-start gap-2.5">
                  <Cpu size={16} className="mt-0.5 shrink-0 text-zinc-400" />
                  <div>
                    <h3 className="text-[13px] font-medium text-zinc-100">
                      3. Motor de enrutamiento local (Ollama)
                    </h3>
                    <p className="mt-0.5 text-[12px] text-zinc-500">
                      {t("En modo")} <strong className="font-medium text-zinc-300">Auto</strong>{t(", Ollama clasifica cada prompt en local para elegir entre Claude y Gemini sin enviar datos fuera.")}
                    </p>
                  </div>
                </div>

                {/* Estado actual de los motores */}
                <div className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-bg p-3 text-[11.5px]">
                  <div className="flex items-center gap-2">
                    <ClaudeIcon size={13} />
                    <span className="text-zinc-300">Claude</span>
                    <span
                      className={`ml-auto h-1.5 w-1.5 rounded-full ${
                        health?.claude.found ? "bg-emerald-400" : "bg-red-400"
                      }`}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <GeminiIcon size={13} />
                    <span className="text-zinc-300">Gemini</span>
                    <span
                      className={`ml-auto h-1.5 w-1.5 rounded-full ${
                        health?.agy.found ? "bg-emerald-400" : "bg-red-400"
                      }`}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <RouterIcon size={13} className="text-zinc-400" />
                    <span className="text-zinc-300">Ollama</span>
                    <span
                      className={`ml-auto h-1.5 w-1.5 rounded-full ${
                        ollamaReady ? "bg-emerald-400" : "bg-amber-400"
                      }`}
                    />
                  </div>
                </div>

                {ollamaReady ? (
                  <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3.5 text-[12.5px] text-emerald-200">
                    <CheckCircle2 size={16} className="shrink-0 text-emerald-400" />
                    <div>
                      <div className="font-medium">Ollama listo ({settings.ollamaModel})</div>
                      <div className="text-[11.5px] text-emerald-300/75">
                        {t("El enrutamiento automático local funcionará desde el primer turno.")}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3 rounded-xl border border-line bg-bg/60 p-3.5">
                    <p className="text-[12px] leading-relaxed text-zinc-400">
                      {health?.ollama.installed
                        ? t("Ollama está instalado pero falta iniciar el servicio o descargar {model}.", { model: settings.ollamaModel })
                        : t("Ollama no está instalado todavía. Puedes instalarlo y descargar qwen3:4b en un clic:")}
                    </p>
                    <OllamaInstaller
                      model="qwen3:4b"
                      buttonLabel={t("Instalar Ollama + qwen3:4b automáticamente")}
                      onCompleted={() => {
                        onRefreshHealth();
                      }}
                    />
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {error && (
            <p className="mt-4 rounded-xl border border-red-500/25 bg-red-500/[0.06] px-3 py-2 text-[12px] text-red-300">
              {error}
            </p>
          )}
        </div>

        {/* Pie del asistente */}
        <div className="flex items-center justify-between border-t border-line bg-bg/40 px-6 py-3.5">
          <div className="flex items-center gap-3">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="btn"
                disabled={saving}
              >
                <ArrowLeft size={13} />
                <span>{t("Anterior")}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void finish()}
                className="btn text-zinc-500"
                disabled={saving}
              >
                {t("Omitir asistente")}
              </button>
            )}

            <a
              href="https://github.com/ballestitaa"
              target="_blank"
              rel="noreferrer noopener"
              className="hidden font-mono text-[11px] text-zinc-500 transition-colors hover:text-zinc-200 sm:inline"
            >
              made by ballestitaa
            </a>
          </div>

          <div className="flex items-center gap-2">
            {step < 3 ? (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                className="btn btn-primary !px-4"
              >
                <span>{t("Siguiente")}</span>
                <ArrowRight size={13} />
              </button>
            ) : (
              <>
                {!ollamaReady && (
                  <button
                    type="button"
                    onClick={() => void finish()}
                    disabled={saving}
                    className="btn btn-outline"
                  >
                    Usar modo manual / fallback por ahora
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void finish()}
                  disabled={saving}
                  className="btn btn-primary !px-4"
                >
                  {saving ? t("Guardando…") : "Entrar al workspace"}
                </button>
              </>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
