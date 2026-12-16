import { t } from "../lib/i18n";
import { Check, ShieldQuestion, X } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import type { PermissionItem } from "../lib/stream";

const RESOLVED_LABEL = (): Record<Exclude<PermissionItem["state"], "pending">, string> => ({
  allow: "Aprobado",
  deny: "Denegado",
  timeout: t("Denegado por falta de respuesta"),
  cancelled: "Cancelado",
});

/** Tarjetas de permiso del turno: el agente pide ejecutar algo y el usuario aprueba o deniega. */
export function PermissionCards({ turnId, items }: { turnId: string; items: PermissionItem[] }) {
  const [sending, setSending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (items.length === 0) return null;

  async function respond(id: string, decision: "allow" | "deny") {
    setSending(id);
    setError(null);
    try {
      await api.respondPermission(turnId, id, decision);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("No se pudo enviar la respuesta."));
    } finally {
      setSending(null);
    }
  }

  return (
    <div className="mb-3 space-y-2" aria-live="polite">
      {items.map((p) => (
        <div
          key={p.id}
          className={`rounded-card border px-3.5 py-3 text-[12.5px] ${
            p.state === "pending" ? "border-amber-400/40 bg-amber-400/[0.06]" : "border-line bg-panel opacity-80"
          }`}
        >
          <div className="flex items-start gap-2.5">
            <ShieldQuestion size={15} className="mt-0.5 shrink-0 text-amber-300" />
            <div className="min-w-0 flex-1">
              <div className="font-medium text-zinc-100">
                {p.state === "pending" ? t("¿Apruebas esto?") : RESOLVED_LABEL()[p.state]}
                <span className="ml-2 font-mono text-[11px] text-zinc-400">{p.tool}</span>
              </div>
              {p.summary && (
                <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md bg-black/30 px-2.5 py-1.5 font-mono text-[11.5px] leading-relaxed text-zinc-300">
                  {p.summary}
                </pre>
              )}
              {p.state === "pending" && (
                <div className="mt-2.5 flex gap-2">
                  <button
                    type="button"
                    disabled={sending === p.id}
                    onClick={() => void respond(p.id, "allow")}
                    className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-100 px-3 py-1 text-[12px] font-medium text-zinc-900 transition-colors hover:bg-white disabled:opacity-50"
                  >
                    <Check size={12.5} /> Aprobar
                  </button>
                  <button
                    type="button"
                    disabled={sending === p.id}
                    onClick={() => void respond(p.id, "deny")}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-[12px] text-zinc-300 transition-colors hover:border-line-strong hover:text-zinc-100 disabled:opacity-50"
                  >
                    <X size={12.5} /> Denegar
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ))}
      {error && <p className="text-[11.5px] text-red-300">{error}</p>}
    </div>
  );
}
