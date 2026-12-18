import { t } from "../lib/i18n";
import { AnimatePresence, motion } from "framer-motion";
import { useEffect } from "react";

export interface ConfirmRequest {
  title: string;
  message: string;
  okLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

/** Popup de confirmación con el estilo de la app (sustituye a window.confirm). */
export function ConfirmDialog({
  req,
  onAnswer,
}: {
  req: ConfirmRequest | null;
  onAnswer: (value: boolean) => void;
}) {
  useEffect(() => {
    if (!req) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onAnswer(false);
      // En acciones peligrosas Enter no confirma: hay que pulsar el botón a propósito.
      if (e.key === "Enter" && !req.danger) onAnswer(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [req, onAnswer]);

  return (
    <AnimatePresence>
      {req && (
        <motion.div
          key="confirm-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
          className="fixed inset-0 z-confirm flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
          onMouseDown={() => onAnswer(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            onMouseDown={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-line bg-panel p-5 shadow-2xl"
          >
            <h2 id="confirm-title" className="text-[15px] font-semibold text-zinc-100">
              {req.title}
            </h2>
            <p className="mt-2 whitespace-pre-line text-[13px] leading-relaxed text-zinc-400">{req.message}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => onAnswer(false)}
                className="rounded-full border border-line px-4 py-1.5 text-[12.5px] text-zinc-300 transition-colors hover:bg-raised"
              >
                {req.cancelLabel ?? t("Cancelar")}
              </button>
              <button
                type="button"
                onClick={() => onAnswer(true)}
                className={`rounded-full px-4 py-1.5 text-[12.5px] font-medium transition-colors ${
                  req.danger
                    ? "border border-red-500/30 bg-red-500/15 text-red-200 hover:bg-red-500/25"
                    : "bg-primary text-primary-foreground hover:bg-primary/80"
                }`}
              >
                {req.okLabel ?? "Aceptar"}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
