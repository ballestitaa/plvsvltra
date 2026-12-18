import { t } from "../lib/i18n";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, ChevronDown, Clock, RefreshCw, Terminal } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { AgentRunTotals, ProviderQuota, UsageResponse } from "../types";
import { ClaudeLogo, GeminiLogo } from "./BrandLogos";
import { CopyButton } from "./CopyButton";

interface UsagePopoverProps {
  usage: UsageResponse | null;
  loading: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRefresh: () => void;
}

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatRelativeSeconds(checkedAt: number | null, now: number): string {
  if (!checkedAt) return t("Sin consultar aún");
  const sec = Math.max(0, Math.floor((now - checkedAt) / 1000));
  if (sec < 3) return t("Actualizado ahora mismo");
  if (sec < 60) return t("Actualizado hace {n}s", { n: sec });
  const min = Math.floor(sec / 60);
  if (min < 60) return t("Actualizado hace {n}m", { n: min });
  const hr = Math.floor(min / 60);
  return t("Actualizado hace {n}h", { n: hr });
}

/** Mini anillo circular de 14px para la píldora de la barra superior. */
function MiniRadialRing({
  percent,
  color,
  loading,
  agent,
}: {
  percent: number | null;
  color: string;
  loading: boolean;
  agent: "claude" | "agy";
}) {
  const size = 24;
  const stroke = 2.4;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const clamped = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  const offset = c * (1 - clamped / 100);
  const ringColor =
    percent !== null && percent <= 10 ? "#ef4444" : percent !== null && percent <= 20 ? "#f59e0b" : color;

  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden="true"
        className={`absolute inset-0 -rotate-90 ${loading && percent === null ? "animate-spin" : ""}`}
      >
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border-strong)" strokeWidth={stroke} />
        {percent !== null && (
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={ringColor}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            initial={false}
            animate={{ strokeDashoffset: offset }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
          />
        )}
      </svg>
      {agent === "claude" ? <ClaudeLogo size={13} /> : <GeminiLogo size={13} />}
    </span>
  );
}

/** Ruletilla radial SVG animada principal dentro del popover. */
function RadialGauge({
  agent,
  percent,
  loading,
}: {
  agent: "claude" | "agy";
  percent: number | null;
  loading: boolean;
}) {
  const gradId = useId();
  const size = 88;
  const stroke = 6.5;
  const r = (size - stroke * 2) / 2;
  const circumference = 2 * Math.PI * r;
  const clamped = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  const dashOffset = circumference * (1 - clamped / 100);

  const isCritical = percent !== null && percent <= 10;
  const isLow = percent !== null && percent > 10 && percent <= 22;

  const strokeValue = isCritical
    ? "#ef4444"
    : isLow
      ? "#f59e0b"
      : agent === "claude"
        ? "var(--accent-claude)"
        : `url(#${gradId})`;

  const glowColor = isCritical
    ? "rgba(239, 68, 68, 0.32)"
    : isLow
      ? "rgba(245, 158, 11, 0.28)"
      : agent === "claude"
        ? "color-mix(in srgb, var(--accent-claude) 36%, transparent)"
        : "color-mix(in srgb, var(--accent-gemini) 36%, transparent)";

  return (
    <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" style={{ stopColor: "var(--accent-gemini)" }} />
            <stop offset="100%" style={{ stopColor: "var(--accent-gemini-alt)" }} />
          </linearGradient>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="var(--border-subtle)"
          strokeWidth={stroke}
        />
        {percent !== null ? (
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={strokeValue}
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            initial={{ strokeDashoffset: circumference }}
            animate={{ strokeDashoffset: dashOffset }}
            transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
            style={{ filter: `drop-shadow(0 0 6px ${glowColor})` }}
          />
        ) : (
          loading && (
            <motion.circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={agent === "claude" ? "var(--accent-claude)" : "var(--accent-gemini)"}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={`${circumference * 0.24} ${circumference * 0.76}`}
              animate={{ rotate: 360 }}
              transition={{ duration: 1.35, repeat: Infinity, ease: "linear" }}
              style={{ transformOrigin: "50% 50%", opacity: 0.65 }}
            />
          )
        )}
      </svg>

      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span
          className={`font-mono text-[18px] font-semibold leading-none tracking-tight ${
            isCritical ? "text-red-400" : isLow ? "text-amber-300" : "text-zinc-100"
          }`}
        >
          {percent !== null ? `${percent}%` : loading ? "…" : "—"}
        </span>
        <span className="mt-1 text-[9px] font-medium uppercase tracking-[0.08em] text-zinc-500">
          {percent !== null ? t("restante") : t("cuota")}
        </span>
      </div>
    </div>
  );
}

/** Traduce las etiquetas que llegan del servidor (parseadas de la salida de los CLI). */
function quotaLabel(s: string): string {
  return t(s);
}

function resetLabel(s: string): string {
  const m = s.match(/^en (.+)$/);
  return m ? t("en {x}", { x: m[1] ?? "" }) : s;
}

function WindowBar({
  label,
  remainingPercent,
  usedPercent,
  resetText,
  accent,
}: {
  label: string;
  remainingPercent: number;
  usedPercent: number;
  resetText: string | null;
  accent: string;
}) {
  const barColor = remainingPercent <= 10 ? "#ef4444" : remainingPercent <= 22 ? "#f59e0b" : accent;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="truncate text-zinc-400">{quotaLabel(label)}</span>
        <span className="shrink-0 font-mono text-[11px] text-zinc-200" title={t("{n}% usado", { n: usedPercent })}>
          {remainingPercent}% <span className="text-[10px] text-zinc-500">{t("libre")}</span>
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
        <motion.div
          className="h-full rounded-full"
          style={{ backgroundColor: barColor }}
          initial={{ width: 0 }}
          animate={{ width: `${Math.max(2, remainingPercent)}%` }}
          transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
        />
      </div>
      {resetText && (
        <div className="flex items-center gap-1 text-[10px] text-zinc-500">
          <Clock size={9.5} className="shrink-0 opacity-75" />
          <span className="truncate" title={resetText}>
            {t("Reset")} {resetLabel(resetText)}
          </span>
        </div>
      )}
    </div>
  );
}

function ProviderQuotaCard({
  quota,
  runTotals,
  loading,
}: {
  quota: ProviderQuota;
  runTotals: AgentRunTotals;
  loading: boolean;
}) {
  const isClaude = quota.agent === "claude";
  const accent = isClaude ? "var(--accent-claude)" : "var(--accent-gemini)";
  const extraGroups = !isClaude ? quota.groups.filter((g) => g.name !== quota.groups[0]?.name) : [];

  return (
    <div className="flex flex-col justify-between rounded-xl border border-line bg-white/[0.02] p-3.5">
      <div>
        {/* Cabecera del proveedor */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {isClaude ? <ClaudeLogo size={15} /> : <GeminiLogo size={15} />}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[12.5px] font-semibold text-zinc-100">
                  {isClaude ? "Claude Code" : "Antigravity"}
                </span>
                {quota.stale && (
                  <span
                    className="rounded border border-amber-500/30 bg-amber-500/10 px-1 py-0.2 font-mono text-[9px] text-amber-300"
                    title={quota.error ?? t("Mostrando última lectura válida en caché")}
                  >
                    {t("caché")}
                  </span>
                )}
              </div>
              <p className="truncate font-mono text-[10px] text-zinc-500" title={quota.planOrModel ?? undefined}>
                {quota.planOrModel ?? (isClaude ? "claude /usage" : "agy usage")}
              </p>
            </div>
          </div>
        </div>

        {/* Ruletilla radial central */}
        <div className="my-3.5 flex justify-center">
          <RadialGauge agent={quota.agent} percent={quota.remainingPercent} loading={loading} />
        </div>

        {/* Desglose por ventana o mensaje de estado */}
        {quota.buckets.length > 0 ? (
          <div className="space-y-2.5 border-t border-line pt-2.5">
            {quota.buckets.map((b) => (
              <WindowBar
                key={b.id}
                label={b.label}
                remainingPercent={b.remainingPercent}
                usedPercent={b.usedPercent}
                resetText={b.resetText}
                accent={accent}
              />
            ))}

            {extraGroups.length > 0 && (
              <div className="space-y-1 border-t border-line pt-2">
                {extraGroups.map((g) => (
                  <div key={g.name} className="flex items-center justify-between gap-2 text-[10.5px]">
                    <span className="truncate text-zinc-500" title={g.modelsLabel ?? g.name}>
                      {g.name}
                    </span>
                    <span className="shrink-0 font-mono text-zinc-300">
                      {g.remainingPercent !== null ? `${g.remainingPercent}%` : "—"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : quota.error ? (
          <div className="mt-1 flex items-start gap-1.5 rounded-lg border border-amber-500/20 bg-amber-500/[0.06] p-2 text-[11px] leading-snug text-amber-200/90">
            <AlertTriangle size={12.5} className="mt-0.5 shrink-0 text-amber-400" />
            <span className="break-words">{quota.error}</span>
          </div>
        ) : (
          <p className="mt-1 text-center text-[11px] text-zinc-500">
            {loading ? t("Consultando CLI oficial…") : t("Pulsa refrescar para leer la cuota.")}
          </p>
        )}
      </div>

      {/* Pie complementario: runs y tokens acumulados localmente en SQLite */}
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2 font-mono text-[10px] text-zinc-500">
        <span>{runTotals.runs} {runTotals.runs === 1 ? t("turno local") : t("turnos locales")}</span>
        <span title={t("Entrada: {input} · Salida: {output}", { input: runTotals.inputTokens, output: runTotals.outputTokens })}>
          {runTotals.totalTokens > 0 ? `${formatCompactTokens(runTotals.totalTokens)} ${t("tok")}` : t("0 tok")}
          {runTotals.costUsd > 0 ? ` · $${runTotals.costUsd.toFixed(2)}` : ""}
        </span>
      </div>
    </div>
  );
}

export function UsagePopover({ usage, loading, open, onOpenChange, onRefresh }: UsagePopoverProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rawOpen, setRawOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // Actualiza solo el texto relativo "hace Xs" mientras el popover está abierto (cero peticiones de red).
  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, [open, usage?.checkedAt]);

  // Cerrar al hacer clic fuera o pulsar Escape.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onOpenChange(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onOpenChange(false);
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onOpenChange]);

  const claudePct = usage?.claude.remainingPercent ?? null;
  const agyPct = usage?.agy.remainingPercent ?? null;
  const hasRaw = Boolean(usage?.claude.rawOutput || usage?.agy.rawOutput);

  function handleTriggerClick() {
    if (open) {
      onOpenChange(false);
      return;
    }
    onOpenChange(true);
    onRefresh();
  }

  return (
    <div ref={containerRef} className="relative shrink-0">
      {/* Píldora compacta en la barra superior con dos mini indicadores circulares */}
      <button
        type="button"
        onClick={handleTriggerClick}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={t("Ver cuota en vivo de Claude Code y Antigravity (/usage)")}
        className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
          open
            ? "border-line-strong bg-panel text-zinc-100"
            : "border-line bg-transparent text-zinc-300 hover:border-line-strong hover:bg-panel hover:text-zinc-100"
        }`}
      >
        <span className="inline-flex items-center gap-1.5" title={claudePct === null ? t("Claude Code: sin datos de cuota todavía · pulsa para consultar") : t("Cuota restante en Claude Code")}>
          <MiniRadialRing percent={claudePct} color="var(--accent-claude)" loading={loading} agent="claude" />
          <span
            className={`font-mono text-[11px] ${
              claudePct !== null && claudePct <= 15 ? "text-amber-300" : "text-zinc-200"
            }`}
          >
            {claudePct !== null ? `${claudePct}%` : "—"}
          </span>
        </span>

        <span className="h-3 w-px bg-white/[0.09]" aria-hidden="true" />

        <span className="inline-flex items-center gap-1.5" title={agyPct === null ? t("Antigravity: sin datos de cuota todavía · pulsa para consultar") : t("Cuota restante en Antigravity (Gemini)")}>
          <MiniRadialRing percent={agyPct} color="var(--accent-gemini)" loading={loading} agent="agy" />
          <span
            className={`font-mono text-[11px] ${
              agyPct !== null && agyPct <= 15 ? "text-amber-300" : "text-zinc-200"
            }`}
          >
            {agyPct !== null ? `${agyPct}%` : "—"}
          </span>
        </span>
      </button>

      {/* Popover flotante animado estilo Raycast / coss.com */}
      <AnimatePresence>
        {open && (
          <motion.div
            role="dialog"
            aria-label={t("Cuota en vivo de agentes CLI")}
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.985 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            style={{ backgroundColor: "var(--bg-sidebar)" }}
            className="absolute right-0 top-full z-popover mt-2 w-[456px] max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl border border-line-strong shadow-2xl"
          >
            {/* Cabecera del popover */}
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-[12.5px] font-semibold tracking-tight text-zinc-100">{t("Cuota en vivo")}</h3>
                  {loading && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-zinc-300">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gemini" />
                      {t("Consultando `/usage`…")}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 font-mono text-[10.5px] text-zinc-500">
                  {formatRelativeSeconds(usage?.checkedAt ?? null, now)}
                </p>
              </div>

              <button
                type="button"
                onClick={onRefresh}
                disabled={loading}
                title={t("Refrescar cuota ejecutando /usage en ambos CLI")}
                className="btn btn-outline h-7 px-2.5 text-[11.5px]"
              >
                <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
                <span>{t("Refrescar")}</span>
              </button>
            </div>

            {/* Dos tarjetas con ruletillas radiales SVG */}
            <div className="grid grid-cols-1 gap-3 p-3.5 sm:grid-cols-2">
              {usage ? (
                <>
                  <ProviderQuotaCard quota={usage.claude} runTotals={usage.runs.claude} loading={loading} />
                  <ProviderQuotaCard quota={usage.agy} runTotals={usage.runs.agy} loading={loading} />
                </>
              ) : (
                <div className="col-span-2 py-8 text-center font-mono text-[11.5px] text-zinc-500">
                  {t("Consultando `/usage` en Claude Code y Antigravity…")}
                </div>
              )}
            </div>

            {/* Desplegable discreto de salida cruda parseada de cada CLI */}
            {hasRaw && (
              <div className="border-t border-line bg-white/[0.015]">
                <button
                  type="button"
                  onClick={() => setRawOpen((v) => !v)}
                  aria-expanded={rawOpen}
                  className="flex w-full items-center justify-between px-4 py-2 text-[11px] text-zinc-500 transition-colors hover:text-zinc-200"
                >
                  <span className="inline-flex items-center gap-1.5 font-mono">
                    <Terminal size={11.5} />
                    <span>{t("Salida cruda de los CLI (`claude /usage` · `agy usage`)")}</span>
                  </span>
                  <ChevronDown
                    size={13}
                    className={`transition-transform duration-150 ${rawOpen ? "rotate-180" : ""}`}
                  />
                </button>

                <AnimatePresence initial={false}>
                  {rawOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.18, ease: "easeOut" }}
                      className="overflow-hidden"
                    >
                      <div className="max-h-52 space-y-2.5 overflow-y-auto px-4 pb-3.5 pt-1">
                        {usage?.claude.rawOutput && (
                          <div className="rounded-lg border border-line bg-bg p-2.5">
                            <div className="mb-1.5 flex items-center justify-between">
                              <span className="font-mono text-[10px] font-medium text-claude">claude · /usage</span>
                              <CopyButton text={usage.claude.rawOutput} />
                            </div>
                            <pre className="whitespace-pre-wrap break-words font-mono text-[10.5px] leading-relaxed text-zinc-400">
                              {usage.claude.rawOutput}
                            </pre>
                          </div>
                        )}
                        {usage?.agy.rawOutput && (
                          <div className="rounded-lg border border-line bg-bg p-2.5">
                            <div className="mb-1.5 flex items-center justify-between">
                              <span className="font-mono text-[10px] font-medium text-gemini">agy · usage</span>
                              <CopyButton text={usage.agy.rawOutput} />
                            </div>
                            <pre className="whitespace-pre-wrap break-words font-mono text-[10.5px] leading-relaxed text-zinc-400">
                              {usage.agy.rawOutput}
                            </pre>
                          </div>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
