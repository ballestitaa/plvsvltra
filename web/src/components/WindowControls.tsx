import { t } from "../lib/i18n";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Square, X } from "lucide-react";
import { useEffect, useState } from "react";

/** Minimizar, maximizar y cerrar de la app de escritorio, integrados en la barra superior. */
export function WindowControls() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    let off: (() => void) | undefined;
    const sync = () => void win.isMaximized().then(setMaximized).catch(() => undefined);
    sync();
    void win.onResized(sync).then((fn) => (off = fn)).catch(() => undefined);
    return () => off?.();
  }, []);

  const base =
    "inline-flex h-12 w-11 items-center justify-center text-zinc-400 transition-colors hover:bg-white/[0.07] hover:text-zinc-100 focus-visible:bg-white/[0.07] focus-visible:outline-none";
  return (
    <div className="relative z-10 flex shrink-0 items-stretch">
      <button type="button" aria-label="Minimizar" className={base} onClick={() => void getCurrentWindow().minimize()}>
        <Minus size={15} />
      </button>
      <button
        type="button"
        aria-label={maximized ? "Restaurar" : "Maximizar"}
        className={base}
        onClick={() => void getCurrentWindow().toggleMaximize()}
      >
        {maximized ? <Copy size={12.5} /> : <Square size={12.5} />}
      </button>
      <button
        type="button"
        aria-label={t("Cerrar")}
        className={`${base} hover:!bg-red-600 hover:!text-white`}
        onClick={() => void getCurrentWindow().close()}
      >
        <X size={16} />
      </button>
    </div>
  );
}
