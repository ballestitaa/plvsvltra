import { t } from "../lib/i18n";
import { Check, ImageOff } from "lucide-react";
import { SCENES } from "../lib/ascii/scenes";
import { AsciiCanvas } from "./AsciiCanvas";

/** Selector de fondo ASCII con miniatura de cada escena y control de opacidad. */
export function AsciiScenePicker({
  scene,
  opacity,
  onSceneChange,
  onOpacityChange,
}: {
  scene: string | null;
  opacity: number;
  onSceneChange: (id: string | null) => void;
  onOpacityChange: (value: number) => void;
}) {
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-4">
        <label className="flex min-w-[220px] flex-1 items-center gap-3 text-[12px] text-zinc-400">
          <span className="shrink-0">{t("Opacidad")}</span>
          <input
            type="range"
            min={5}
            max={100}
            step={1}
            value={Math.round(opacity * 100)}
            onChange={(e) => onOpacityChange(Number(e.target.value) / 100)}
            className="h-1 w-full cursor-pointer accent-zinc-200"
            aria-label={t("Opacidad del fondo ASCII")}
          />
          <span className="w-9 shrink-0 text-right font-mono text-[11px] text-zinc-500">
            {Math.round(opacity * 100)}%
          </span>
        </label>
      </div>

      <div className="grid max-h-[360px] grid-cols-2 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => onSceneChange(null)}
          className={`flex aspect-[2/1] flex-col items-center justify-center gap-1.5 rounded-card border text-[12px] transition-colors ${
            scene === null ? "border-line-strong bg-raised text-zinc-100" : "border-line bg-bg/40 text-zinc-500 hover:text-zinc-300"
          }`}
        >
          <ImageOff size={16} />
          {t("Sin fondo")}
        </button>
        {SCENES.map((s) => {
          const active = scene === s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => onSceneChange(s.id)}
              title={s.name}
              className={`group relative overflow-hidden rounded-card border text-left transition-colors ${
                active ? "border-zinc-200" : "border-line hover:border-line-strong"
              }`}
            >
              <AsciiCanvas scene={s.id} still className="aspect-[2/1] w-full bg-black" />
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-2 pb-1 pt-4 text-[11px] capitalize text-zinc-200">
                {s.name}
              </span>
              {active && (
                <span className="absolute right-1.5 top-1.5 rounded-full bg-zinc-100 p-0.5 text-zinc-900">
                  <Check size={11} strokeWidth={3} />
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p className="mt-2 font-mono text-[10.5px] text-zinc-600">
        {t("Escenas de ascii.rest (MIT). Se ven en la pantalla de inicio, antes de escribir.")}
      </p>
    </div>
  );
}
