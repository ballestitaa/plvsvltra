import { t } from "../lib/i18n";
import { motion } from "framer-motion";
import { AlertCircle, Check, FileText, GitBranch, PanelRightClose, RefreshCw, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AGENT_LABEL, formatDuration, timeAgo } from "../lib/agents";
import type { BridgeState, GitSnapshot } from "../types";

type Tab = "context" | "git";

interface ParsedStatRow {
  path: string;
  count: number | null;
  added: number;
  removed: number;
  binary: boolean;
}

interface ParsedDiffStat {
  totalAdded: number;
  totalRemoved: number;
  rows: Map<string, ParsedStatRow>;
  extraRows: ParsedStatRow[];
}

function parseDiffStat(raw: string): ParsedDiffStat {
  const rows = new Map<string, ParsedStatRow>();
  const extraRows: ParsedStatRow[] = [];
  let totalAdded = 0;
  let totalRemoved = 0;
  let summaryMatched = false;

  if (!raw.trim()) {
    return { totalAdded: 0, totalRemoved: 0, rows, extraRows };
  }

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (/files? changed/.test(trimmed)) {
      const ins = /(\d+)\s+insertions?\(\+\)/.exec(trimmed);
      const del = /(\d+)\s+deletions?\(-\)/.exec(trimmed);
      if (ins?.[1]) totalAdded = Number(ins[1]);
      if (del?.[1]) totalRemoved = Number(del[1]);
      summaryMatched = true;
      continue;
    }

    const pipeIdx = line.lastIndexOf("|");
    if (pipeIdx > 0) {
      const rawPath = line.slice(0, pipeIdx).trim();
      const rhs = line.slice(pipeIdx + 1).trim();
      const binary = /^Bin\b/i.test(rhs);
      const numMatch = /^(\d+)\s*([+-]*)/.exec(rhs);
      const count = numMatch?.[1] ? Number(numMatch[1]) : null;
      const symbols = numMatch?.[2] ?? "";
      const plusIcons = (symbols.match(/\+/g) ?? []).length;
      const minusIcons = (symbols.match(/-/g) ?? []).length;
      const iconTotal = plusIcons + minusIcons;

      // Escala proporcional cuando git trunca la barra visual de +/- pero indica el número real
      let added = plusIcons;
      let removed = minusIcons;
      if (count !== null && iconTotal > 0 && count !== iconTotal) {
        added = Math.round((plusIcons / iconTotal) * count);
        removed = Math.max(0, count - added);
      }

      const entry: ParsedStatRow = { path: rawPath, count, added, removed, binary };
      rows.set(rawPath, entry);
      extraRows.push(entry);
    }
  }

  if (!summaryMatched) {
    for (const r of extraRows) {
      totalAdded += r.added;
      totalRemoved += r.removed;
    }
  }

  return { totalAdded, totalRemoved, rows, extraRows };
}

function statusBadge(status: string): { label: string; cls: string } {
  const s = status.trim();
  if (s === "??" || s.includes("A")) {
    return { label: s === "??" ? "U" : "A", cls: "border-emerald-500/25 bg-emerald-500/10 text-emerald-400" };
  }
  if (s.includes("D")) {
    return { label: "D", cls: "border-red-500/25 bg-red-500/10 text-red-400" };
  }
  if (s.includes("R")) {
    return { label: "R", cls: "border-sky-500/25 bg-sky-500/10 text-sky-400" };
  }
  return { label: s || "M", cls: "border-amber-500/25 bg-amber-500/10 text-amber-300" };
}

export function ContextPanel({
  summary,
  state,
  git,
  loading,
  onRefresh,
  onSaveSummary,
  onClose,
  disabled,
  worktreeBranch,
}: {
  summary: string | null;
  state: BridgeState | null;
  git: GitSnapshot | null;
  loading: boolean;
  onRefresh: () => void;
  onSaveSummary: (content: string) => Promise<boolean>;
  onClose: () => void;
  disabled: boolean;
  worktreeBranch: string | null;
}) {
  const [tab, setTab] = useState<Tab>("context");
  const [draft, setDraft] = useState("");
  const synced = useRef("");
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  // Sincroniza con disco solo si el usuario no tiene edición pendiente; si la tiene, avisa sin pisar.
  useEffect(() => {
    if (summary === null) {
      setDraft("");
      synced.current = "";
      setConflict(false);
      return;
    }
    if (draft === synced.current) {
      setDraft(summary);
      synced.current = summary;
      setConflict(false);
    } else if (summary !== synced.current) {
      setConflict(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary]);

  const dirty = draft !== synced.current;
  const parsedStat = useMemo(() => parseDiffStat(git?.diffStat ?? ""), [git?.diffStat]);

  async function save() {
    setSaving(true);
    const ok = await onSaveSummary(draft);
    setSaving(false);
    if (ok) {
      synced.current = draft;
      setConflict(false);
      setJustSaved(true);
      window.setTimeout(() => setJustSaved(false), 1600);
    }
  }

  function discard() {
    setDraft(summary ?? "");
    synced.current = summary ?? "";
    setConflict(false);
  }

  return (
    <motion.aside
      initial={{ opacity: 0, width: 0 }}
      animate={{ opacity: 1, width: 360 }}
      exit={{ opacity: 0, width: 0 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      className="h-full shrink-0 overflow-hidden border-l border-line bg-panel"
    >
      <div className="flex h-full w-[360px] flex-col">
      {/* Cabecera del Drawer */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-line pl-4 pr-2.5">
        <div className="flex items-center gap-1 rounded-lg border border-line bg-bg p-0.5">
          {(["context", "git"] as const).map((tabKey) => {
            const active = tab === tabKey;
            return (
              <button
                key={tabKey}
                type="button"
                onClick={() => setTab(tabKey)}
                className={`relative rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  active ? "text-zinc-100" : "text-zinc-500 hover:text-zinc-300"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="context-drawer-tab"
                    transition={{ type: "spring", stiffness: 520, damping: 38 }}
                    className="pointer-events-none absolute inset-0 rounded-md bg-raised"
                  />
                )}
                <span className="relative z-10 flex items-center gap-1.5">
                  <span>{tabKey === "context" ? t("Contexto") : "Git"}</span>
                  {tabKey === "git" && git && git.files.length > 0 && (
                    <span className="rounded bg-white/[0.08] px-1 font-mono text-[10px] text-zinc-300">
                      {git.files.length}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            className="btn !p-1.5"
            onClick={onRefresh}
            title={t("Refrescar contexto y estado git")}
            aria-label={t("Refrescar")}
          >
            <RefreshCw size={13} className={loading ? "animate-spin text-zinc-200" : ""} />
          </button>
          <button
            type="button"
            className="btn !p-1.5"
            onClick={onClose}
            title={t("Cerrar panel")}
            aria-label={t("Cerrar panel")}
          >
            <PanelRightClose size={14} />
          </button>
        </div>
      </div>

      {/* Pestaña: Contexto compartido (SUMMARY.md) */}
      {tab === "context" && (
        <div className="flex min-h-0 flex-1 flex-col">
          {summary === null ? (
            <div className="flex flex-1 items-center justify-center p-6 text-center text-[12.5px] text-zinc-500">
              {t("Selecciona un proyecto para editar su memoria compartida.")}
            </div>
          ) : (
            <>
              {state && (state.goal || state.lastRun) && (
                <div className="space-y-2 border-b border-line px-4 py-3 text-[11.5px]">
                  {state.goal && (
                    <div className="flex items-baseline gap-2.5">
                      <span className="w-14 shrink-0 font-mono text-[10.5px] uppercase tracking-wider text-zinc-600">
                        Meta
                      </span>
                      <span className="min-w-0 flex-1 text-zinc-300">{state.goal}</span>
                    </div>
                  )}
                  {state.lastRun && (
                    <div className="flex items-center gap-2.5">
                      <span className="w-14 shrink-0 font-mono text-[10.5px] uppercase tracking-wider text-zinc-600">
                        {t("Último")}
                      </span>
                      <span className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-zinc-400">
                        <span
                          className={
                            state.lastRun.agent === "claude" ? "text-claude" : "text-gemini"
                          }
                        >
                          {AGENT_LABEL[state.lastRun.agent]}
                        </span>
                        <span className="text-zinc-700">·</span>
                        <span>{state.lastRun.status}</span>
                        <span className="text-zinc-700">·</span>
                        <span>{formatDuration(state.lastRun.durationMs)}</span>
                        <span className="text-zinc-600">({timeAgo(state.lastRun.at)})</span>
                      </span>
                    </div>
                  )}
                </div>
              )}

              {conflict && (
                <div className="mx-4 mt-3 flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] p-2.5 text-[11.5px] leading-relaxed text-amber-200">
                  <AlertCircle size={13.5} className="mt-0.5 shrink-0 text-amber-400" />
                  <div>
                    <p>{t("El archivo cambió en disco mientras editabas.")}</p>
                    <button
                      type="button"
                      onClick={discard}
                      className="mt-1 font-medium text-amber-300 underline underline-offset-2 hover:text-amber-100"
                    >
                      {t("Descartar borrador y recargar")}
                    </button>
                  </div>
                </div>
              )}

              {/* Cabecera inline del editor SUMMARY.md */}
              <div className="flex items-center justify-between px-4 pb-2 pt-3.5">
                <div className="flex items-center gap-1.5">
                  <FileText size={12.5} className="text-zinc-500" />
                  <span className="font-mono text-[11.5px] font-medium text-zinc-300">SUMMARY.md</span>
                  {dirty ? (
                    <span className="rounded-full bg-amber-400/15 px-1.5 py-0.5 font-mono text-[9.5px] text-amber-300">
                      editado
                    </span>
                  ) : justSaved ? (
                    <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-emerald-400">
                      <Check size={10.5} /> guardado
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center gap-1">
                  {dirty && (
                    <button
                      type="button"
                      onClick={discard}
                      className="btn !px-2 !py-1 text-[11px]"
                      title={t("Revertir cambios sin guardar")}
                    >
                      <RotateCcw size={11} />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!dirty || saving || disabled}
                    onClick={() => void save()}
                    className="btn btn-primary !px-2.5 !py-1 text-[11.5px]"
                  >
                    {saving ? t("Guardando…") : t("Guardar")}
                  </button>
                </div>
              </div>

              {/* Editor inline limpio */}
              <div className="flex min-h-0 flex-1 flex-col px-4 pb-3">
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  spellCheck={false}
                  placeholder={t("# Memoria compartida del proyecto…")}
                  className="min-h-0 flex-1 resize-none rounded-xl border border-line bg-bg p-3.5 font-mono text-[12px] leading-[1.65] text-zinc-200 outline-none [font-variant-ligatures:none] transition-colors placeholder:text-zinc-700 focus:border-line-strong"
                />
                <p className="mt-2.5 text-[11px] leading-relaxed text-zinc-600">
                  {t("Compartido entre Claude y Gemini en cada turno. Tus notas fuera del bloque automático se preservan.")}
                </p>
              </div>
            </>
          )}
        </div>
      )}

      {/* Pestaña: Git & diff --stat */}
      {tab === "git" && (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {!git ? (
            <p className="text-[12.5px] text-zinc-500">{t("Selecciona un proyecto.")}</p>
          ) : !git.isRepo ? (
            <div className="rounded-xl border border-line bg-bg p-4 text-[12.5px] leading-relaxed text-zinc-500">
              {t("Esta carpeta no es un repositorio Git inicializado.")}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Cabecera de rama + resumen global +N / -M */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <GitBranch size={13} className={worktreeBranch ? "shrink-0 text-gemini" : "shrink-0 text-zinc-400"} />
                  <span className="truncate font-mono text-[12px] font-medium text-zinc-200">
                    {git.branch ?? "(HEAD desacoplado)"}
                  </span>
                  {worktreeBranch && (
                    <span className="rounded border border-gemini/25 bg-gemini/10 px-1.5 py-0.5 font-mono text-[10px] text-gemini">
                      worktree
                    </span>
                  )}
                </div>

                {(parsedStat.totalAdded > 0 || parsedStat.totalRemoved > 0) && (
                  <div className="flex items-center gap-1.5 font-mono text-[11px]">
                    <span className="rounded-md border border-emerald-500/20 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-400">
                      +{parsedStat.totalAdded}
                    </span>
                    <span className="rounded-md border border-red-500/20 bg-red-500/10 px-1.5 py-0.5 text-red-400">
                      -{parsedStat.totalRemoved}
                    </span>
                  </div>
                )}
              </div>

              {/* Lista de archivos modificados con badges de estado y líneas +/- */}
              {git.files.length === 0 ? (
                <div className="py-8 text-center text-[12.5px] text-zinc-600">
                  {t("Árbol de trabajo limpio · sin cambios pendientes.")}
                </div>
              ) : (
                <div>
                  <div className="mb-2 flex items-center justify-between text-[10.5px] font-medium uppercase tracking-wider text-zinc-500">
                    <span>Archivos ({git.files.length})</span>
                    <span className="font-mono normal-case text-zinc-600">git diff --stat</span>
                  </div>

                  <ul className="divide-y divide-line rounded-xl border border-line bg-bg">
                    {git.files.map((f) => {
                      const b = statusBadge(f.status);
                      const stat =
                        parsedStat.rows.get(f.path) ??
                        parsedStat.extraRows.find((r) => f.path.endsWith(r.path.replace(/^\.\.\.\//, "")));

                      return (
                        <li
                          key={f.path}
                          className="flex items-center justify-between gap-2.5 px-3 py-2 font-mono text-[11.5px]"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[9.5px] font-semibold ${b.cls}`}
                              title={`Estado git: ${f.status.trim() || "?"}`}
                            >
                              {b.label}
                            </span>
                            <span className="truncate text-zinc-300" title={f.path}>
                              {f.path}
                            </span>
                          </div>

                          {stat && (
                            <div className="flex shrink-0 items-center gap-1 text-[10.5px]">
                              {stat.binary ? (
                                <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-zinc-400">bin</span>
                              ) : (
                                <>
                                  {stat.added > 0 && (
                                    <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-400">
                                      +{stat.added}
                                    </span>
                                  )}
                                  {stat.removed > 0 && (
                                    <span className="rounded bg-red-500/10 px-1.5 py-0.5 text-red-400">
                                      -{stat.removed}
                                    </span>
                                  )}
                                  {stat.added === 0 && stat.removed === 0 && stat.count !== null && (
                                    <span className="text-zinc-500">{stat.count}</span>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* Salida monoespaciada íntegra de git diff --stat como referencia técnica */}
              {git.diffStat && (
                <div>
                  <div className="mb-1.5 font-mono text-[10.5px] uppercase tracking-wider text-zinc-600">
                    {t("Resumen diff")}
                  </div>
                  <pre className="overflow-x-auto rounded-xl border border-line bg-bg p-3 font-mono text-[11px] leading-relaxed text-zinc-500">
                    {git.diffStat}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      </div>
    </motion.aside>
  );
}
