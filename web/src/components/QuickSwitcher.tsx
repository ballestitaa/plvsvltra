import { t } from "../lib/i18n";
import { motion } from "framer-motion";
import { Folder, GitBranch, MessageSquare, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { timeAgo } from "../lib/agents";
import type { Project, Thread } from "../types";

type Item =
  | { kind: "project"; id: string; title: string; subtitle: string; project: Project }
  | { kind: "thread"; id: string; title: string; subtitle: string; thread: Thread };

export function QuickSwitcher({
  projects,
  threads,
  selectedProjectId,
  selectedThreadId,
  onSelectProject,
  onSelectThread,
  onClose,
}: {
  projects: Project[];
  threads: Thread[];
  selectedProjectId: string | null;
  selectedThreadId: string | null;
  onSelectProject: (id: string) => void;
  onSelectThread: (id: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);

  const items = useMemo<Item[]>(() => {
    const q = query.trim().toLowerCase();
    const threadItems: Item[] = threads
      .filter((th) => !q || th.title.toLowerCase().includes(q) || (th.worktree_branch ?? "").toLowerCase().includes(q))
      .map((th) => ({
        kind: "thread",
        id: `th:${th.id}`,
        title: th.title,
        subtitle: `${th.isolation === "worktree" ? `worktree · ${th.worktree_branch ?? ""}` : t("proyecto")} · ${timeAgo(th.updated_at)}`,
        thread: th,
      }));

    const projectItems: Item[] = projects
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.path.toLowerCase().includes(q))
      .map((p) => ({
        kind: "project",
        id: `p:${p.id}`,
        title: p.name,
        subtitle: p.path,
        project: p,
      }));

    return [...threadItems, ...projectItems];
  }, [projects, threads, query]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  function pick(item: Item) {
    if (item.kind === "project") {
      onSelectProject(item.project.id);
    } else {
      onSelectThread(item.thread.id);
    }
    onClose();
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setCursor((c) => (items.length === 0 ? 0 : (c + 1) % items.length));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setCursor((c) => (items.length === 0 ? 0 : (c - 1 + items.length) % items.length));
      } else if (e.key === "Enter") {
        const chosen = items[cursor];
        if (chosen) {
          e.preventDefault();
          pick(chosen);
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, cursor]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.14 }}
      className="fixed inset-0 z-modal flex items-start justify-center bg-black/70 px-4 pt-[calc(14vh/var(--ui-zoom,1.33))] backdrop-blur-[2px]"
      onMouseDown={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: -6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: -4 }}
        transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t("Selector rápido de proyectos e hilos")}
        className="w-full max-w-[500px] overflow-hidden rounded-2xl border border-line bg-panel"
      >
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
          <Search size={14} className="shrink-0 text-zinc-500" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("Saltar a un hilo o proyecto…")}
            className="w-full bg-transparent text-[13.5px] text-zinc-100 outline-none placeholder:text-zinc-600"
          />
          <button
            type="button"
            onClick={onClose}
            className="btn !p-1"
            aria-label={t("Cerrar")}
          >
            <X size={14} />
          </button>
        </div>

        <div className="max-h-[320px] overflow-y-auto p-2">
          {items.length === 0 ? (
            <div className="py-10 text-center text-[12.5px] text-zinc-500">
              {t("No hay coincidencias para {query}.", { query: `"${query}"` })}
            </div>
          ) : (
            <div className="space-y-0.5">
              {items.map((item, idx) => {
                const selected = idx === cursor;
                const isCurrent =
                  (item.kind === "thread" && item.thread.id === selectedThreadId) ||
                  (item.kind === "project" && item.project.id === selectedProjectId);

                return (
                  <button
                    key={item.id}
                    type="button"
                    onMouseEnter={() => setCursor(idx)}
                    onClick={() => pick(item)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left transition-colors ${
                      selected ? "bg-white/[0.06] text-zinc-100" : "text-zinc-400 hover:bg-white/[0.04]"
                    }`}
                  >
                    {item.kind === "project" ? (
                      <Folder size={13.5} className="shrink-0 text-zinc-400" />
                    ) : item.thread.isolation === "worktree" ? (
                      <GitBranch size={13.5} className="shrink-0 text-gemini" />
                    ) : (
                      <MessageSquare size={13.5} className="shrink-0 text-zinc-500" />
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[12.5px] font-medium text-zinc-100">
                          {item.title}
                        </span>
                        {isCurrent && (
                          <span className="rounded bg-white/[0.08] px-1.5 py-0.2 font-mono text-[9.5px] text-zinc-300">
                            actual
                          </span>
                        )}
                      </div>
                      <div className="truncate font-mono text-[10.5px] text-zinc-500">
                        {item.subtitle}
                      </div>
                    </div>

                    <span className="shrink-0 font-mono text-[10px] uppercase tracking-wider text-zinc-600">
                      {item.kind === "project" ? t("Proyecto") : t("Hilo")}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line bg-bg/50 px-4 py-2 font-mono text-[10.5px] text-zinc-600">
          <span>{t("↑↓ navegar · Enter abrir")}</span>
          <span>{t("Esc cerrar")}</span>
        </div>
      </motion.div>
    </motion.div>
  );
}
