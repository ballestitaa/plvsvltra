import { ClaudeLogo, GeminiLogo } from "./BrandLogos";

/** Logo oficial de Claude (Anthropic). `active` añade un halo del color de marca. */
export function ClaudeIcon({
  size = 15,
  active = false,
  className = "",
}: {
  size?: number;
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      className="inline-flex shrink-0"
      style={active ? { filter: "drop-shadow(0 0 6px #D97757)" } : undefined}
    >
      <ClaudeLogo size={size} className={className} />
    </span>
  );
}

/** Logo oficial de Gemini. `active` añade un halo azul-morado. */
export function GeminiIcon({
  size = 15,
  active = false,
  className = "",
}: {
  size?: number;
  active?: boolean;
  className?: string;
}) {
  return (
    <span
      className="inline-flex shrink-0"
      style={active ? { filter: "drop-shadow(0 0 7px #4285F4)" } : undefined}
    >
      <GeminiLogo size={size} className={className} />
    </span>
  );
}

/** Icono vectorial limpio para Ollama / Router local. */
export function RouterIcon({
  size = 13,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true" className={`shrink-0 ${className}`}>
      <circle cx="4.5" cy="10" r="2" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="15.5" cy="5.5" r="2" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="15.5" cy="14.5" r="2" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M6.5 10H10.2C11.3 10 11.8 9.4 12.2 8.2L13.6 6.2M6.5 10H10.2C11.3 10 11.8 10.6 12.2 11.8L13.6 13.8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}
