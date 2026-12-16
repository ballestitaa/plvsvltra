import { t } from "../lib/i18n";
import { motion } from "framer-motion";
import { CheckCircle2, Download, Loader2, Square, Terminal, XCircle } from "lucide-react";
import { useRef, useState } from "react";
import { api } from "../api";
import type { OllamaSetupEvent, Settings } from "../types";

export function OllamaInstaller({
  model = "qwen3:4b",
  buttonLabel = t("Instalar Ollama + qwen3:4b automáticamente"),
  onCompleted,
}: {
  model?: string;
  buttonLabel?: string;
  onCompleted: (updatedSettings?: Settings) => void;
}) {
  const [running, setRunning] = useState(false);
  const [stepMsg, setStepMsg] = useState<string | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  const [logs, setLogs] = useState<string>("");
  const [status, setStatus] = useState<"idle" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  async function start() {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;

    setRunning(true);
    setStatus("idle");
    setError(null);
    setPercent(null);
    setStepMsg(t("Preparando instalación de Ollama…"));
    setLogs("");

    try {
      await api.installOllama(model, {
        signal: ac.signal,
        onEvent: (ev: OllamaSetupEvent) => {
          if (ev.type === "step") {
            setStepMsg(ev.message);
          } else if (ev.type === "progress") {
            setPercent(ev.percent);
            if (ev.status) setStepMsg(ev.status);
          } else if (ev.type === "log") {
            setLogs((prev) => (prev + ev.text).slice(-4000));
          } else if (ev.type === "done") {
            if (ev.ok) {
              setStatus("done");
              setPercent(100);
              setStepMsg(t("Ollama y el modelo están listos."));
              onCompleted(ev.settings);
            } else {
              setStatus("error");
              setError(ev.error ?? t("Error durante la instalación."));
            }
          }
        },
      });
    } catch (err) {
      if (!ac.signal.aborted) {
        setStatus("error");
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setRunning(false);
    }
  }

  function cancel() {
    abortRef.current?.abort();
    setRunning(false);
    setStepMsg(t("Instalación cancelada."));
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        {!running ? (
          <button
            type="button"
            onClick={() => void start()}
            className="btn btn-primary !px-3.5 !py-2 text-[12px]"
          >
            <Download size={13.5} />
            <span>{buttonLabel}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={cancel}
            className="btn btn-danger !px-3 !py-2 text-[12px]"
          >
            <Square size={11} fill="currentColor" />
            <span>{t("Cancelar instalación")}</span>
          </button>
        )}

        {logs && (
          <button
            type="button"
            onClick={() => setShowLogs((v) => !v)}
            className="btn btn-outline !px-2.5 !py-1.5 text-[11px]"
          >
            <Terminal size={11.5} />
            <span>{showLogs ? t("Ocultar log") : t("Ver log")}</span>
          </button>
        )}
      </div>

      {(running || stepMsg || status !== "idle") && (
        <div className="rounded-xl border border-line bg-bg p-3 text-[12px]">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 font-medium text-zinc-200">
              {running ? (
                <Loader2 size={13} className="shrink-0 animate-spin text-gemini" />
              ) : status === "done" ? (
                <CheckCircle2 size={13.5} className="shrink-0 text-emerald-400" />
              ) : status === "error" ? (
                <XCircle size={13.5} className="shrink-0 text-red-400" />
              ) : null}
              <span className="truncate">{stepMsg ?? "Procesando…"}</span>
            </span>
            {percent !== null && (
              <span className="shrink-0 font-mono text-[11px] text-zinc-400">{percent}%</span>
            )}
          </div>

          {percent !== null && (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
              <motion.div
                className="h-full rounded-full bg-gradient-to-r from-gemini to-gemini-indigo"
                initial={{ width: 0 }}
                animate={{ width: `${percent}%` }}
                transition={{ duration: 0.25, ease: "easeOut" }}
              />
            </div>
          )}

          {error && (
            <p className="mt-2 text-[11.5px] leading-relaxed text-red-300">{error}</p>
          )}

          {showLogs && logs && (
            <pre className="mt-2.5 max-h-36 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-panel p-2.5 font-mono text-[10.5px] leading-relaxed text-zinc-400">
              {logs}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
