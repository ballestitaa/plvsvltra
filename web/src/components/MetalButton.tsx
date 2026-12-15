import { MetalFx } from "metal-fx";
import type { ButtonHTMLAttributes, ReactNode } from "react";

/**
 * Botón con anillo de metal líquido (metal-fx, estilo cult-ui "Metal Button").
 * Debajo del anillo WebGL va un aro cónico que gira con CSS puro: así siempre hay
 * movimiento visible aunque el bucle WebGL esté throttled o en pausa.
 */
export function MetalButton({
  children,
  disabled,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <span className="relative inline-flex">
      <span
        aria-hidden="true"
        className={`metal-spin pointer-events-none absolute -inset-[3px] rounded-full transition-opacity duration-300 ${
          disabled ? "opacity-30" : "opacity-90"
        }`}
      />
      <MetalFx
        variant="circle"
        preset="chromatic"
        theme="auto"
        strength={disabled ? 0.35 : 0.9}
        normalizeHostStyles
        className="relative inline-flex w-fit"
      >
        <button
          type="button"
          disabled={disabled}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/80 disabled:bg-[#17171a] disabled:text-zinc-600 ${className}`}
          {...props}
        >
          {children}
        </button>
      </MetalFx>
    </span>
  );
}
