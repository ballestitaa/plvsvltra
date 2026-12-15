/**
 * Monograma geométrico PlvsVltra:
 * Dos columnas estilizadas (Columnas de Hércules) integradas en el trazo arquitectónico PV.
 * Adapta automáticamente fondo, borde y trazo a las variables CSS del tema activo.
 */
export function Logo({ size = 20, className = "" }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-label="PlvsVltra"
      role="img"
      className={`shrink-0 ${className}`}
    >
      <rect
        x="0.75"
        y="0.75"
        width="26.5"
        height="26.5"
        rx="6.5"
        style={{ fill: "var(--bg-sidebar)", stroke: "var(--border-strong)" }}
        strokeWidth="1"
      />
      <path
        d="M7.5 6.75V21.25M6 6.75H12.25C14.3211 6.75 16 8.35 16 10.375C16 12.4 14.3211 14 12.25 14H7.5M6 21.25H9"
        style={{ stroke: "var(--accent-primary)" }}
        strokeWidth="1.75"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
      <path
        d="M16.75 6.75L19.65 21.25L22.55 6.75M15.75 6.75H17.75M21.55 6.75H23.55"
        style={{ stroke: "var(--text-primary)" }}
        strokeOpacity="0.88"
        strokeWidth="1.65"
        strokeLinecap="square"
        strokeLinejoin="round"
      />
    </svg>
  );
}
