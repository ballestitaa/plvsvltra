import { t } from "../lib/i18n";
import { Check, ChevronDown } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ModelFamily, ModelVariant } from "../types";

/** "xhigh" -> "XHigh", "medium" -> "Medium". */
function effortLabel(effort: string): string {
  return effort === "xhigh" ? "XHigh" : effort.charAt(0).toUpperCase() + effort.slice(1);
}

function variantLabel(family: ModelFamily, variant: ModelVariant): string {
  return variant.effort ? `${family.name} · ${effortLabel(variant.effort)}` : family.name;
}

/**
 * Selector de modelo propio (el <select> del navegador no encaja con el diseño).
 * Cada familia es un grupo con sus variantes de esfuerzo en una fila de chips; un modelo sin variantes es una sola fila.
 */
export function ModelPicker({
  families,
  value,
  onChange,
  autoLabel = t("Automático (router)"),
  ariaLabel,
  disabled,
}: {
  families: ModelFamily[];
  /** ID de la variante elegida; "" = automático. */
  value: string;
  onChange: (id: string) => void;
  autoLabel?: string;
  ariaLabel: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const current = useMemo(() => {
    for (const f of families) {
      const v = f.variants.find((x) => x.id === value);
      if (v) return variantLabel(f, v);
    }
    return value || null;
  }, [families, value]);

  const pick = (id: string) => {
    onChange(id);
    setOpen(false);
  };

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={ariaLabel}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex max-w-[220px] items-center gap-1.5 rounded-full border border-line bg-bg py-1 pl-3 pr-2 text-[12px] font-medium text-zinc-300 transition-colors hover:border-line-strong hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span className="truncate">{current ?? autoLabel}</span>
        <ChevronDown size={12} className={`shrink-0 text-zinc-500 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="absolute bottom-full left-0 z-popover mb-2 max-h-[340px] w-[300px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-line-strong bg-raised p-1.5 shadow-2xl"
        >
          <Row active={value === ""} onClick={() => pick("")}>
            {autoLabel}
          </Row>

          {families.map((family) => {
            const multi = family.variants.length > 1;
            if (!multi) {
              const only = family.variants[0];
              if (!only) return null;
              return (
                <Row key={family.key} active={value === only.id} onClick={() => pick(only.id)}>
                  <span className="truncate">{variantLabel(family, only)}</span>
                </Row>
              );
            }
            return (
              <div key={family.key} className="mt-1 rounded-xl px-2 pb-1.5 pt-1">
                <div className="mb-1 truncate text-[10.5px] font-medium uppercase tracking-wider text-zinc-500">
                  {family.name}
                </div>
                <div className="flex flex-wrap gap-1">
                  {family.variants.map((v) => {
                    const active = value === v.id;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        title={v.id}
                        onClick={() => pick(v.id)}
                        className={`rounded-full border px-2.5 py-0.5 text-[11.5px] transition-colors ${
                          active
                            ? "border-zinc-200 bg-zinc-100 text-zinc-900"
                            : "border-line text-zinc-400 hover:border-line-strong hover:text-zinc-100"
                        }`}
                      >
                        {v.effort ? effortLabel(v.effort) : v.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Row({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      onClick={onClick}
      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[12.5px] transition-colors ${
        active ? "bg-white/[0.06] text-zinc-100" : "text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-100"
      }`}
    >
      <span className="min-w-0 truncate">{children}</span>
      {active && <Check size={12} className="shrink-0 text-zinc-300" />}
    </button>
  );
}
