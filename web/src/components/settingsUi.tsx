/** Piezas comunes de la ventana de ajustes: bloques con título y filas "nombre a la izquierda, control a la derecha". */
import type { ReactNode } from "react";

/** Bloque con encabezado propio. Sus hijos directos quedan separados por líneas. */
export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex min-h-[22px] items-center justify-between gap-3">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-500">{title}</h3>
        {aside}
      </div>
      <div className="divide-y divide-line rounded-xl border border-line bg-bg/60">{children}</div>
    </section>
  );
}

/**
 * Una opción. Por defecto el control va a la derecha; con `stacked` ocupa todo el ancho debajo del
 * texto (listas de botones, áreas de texto, galerías).
 */
export function Row({
  title,
  description,
  stacked,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  stacked?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={stacked ? "p-3.5" : "flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5 p-3.5"}>
      {(title || description) && (
        <div className={stacked ? "mb-2.5" : "min-w-[200px] flex-1"}>
          {title && <div className="text-[12.5px] font-medium text-zinc-100">{title}</div>}
          {description && <p className="mt-0.5 text-[11.5px] leading-relaxed text-zinc-500">{description}</p>}
        </div>
      )}
      {children}
    </div>
  );
}

export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${
        checked ? "border-emerald-400/40 bg-emerald-500/25" : "border-line bg-panel"
      }`}
    >
      <span
        className={`block h-3.5 w-3.5 rounded-full transition-transform ${
          checked ? "translate-x-4 bg-emerald-300" : "translate-x-0.5 bg-zinc-500"
        }`}
      />
    </button>
  );
}

/** Elegir una entre pocas opciones. */
export function Choice<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { id: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`rounded-full border px-3 py-1 text-[12px] transition-colors ${
            value === o.id
              ? "border-zinc-200 bg-zinc-100 text-zinc-900"
              : "border-white/[0.08] text-zinc-400 hover:border-white/[0.14] hover:text-zinc-100"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
