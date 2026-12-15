/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  darkMode: "class",
  theme: {
    extend: {
      colors: {
        bg: "var(--bg-app)",
        panel: "var(--bg-sidebar)",
        raised: "var(--bg-surface)",
        line: "var(--border-subtle)",
        "line-strong": "var(--border-strong)",
        accent: "var(--accent-primary)",
        claude: "var(--accent-claude)",
        gemini: "var(--accent-gemini)",
        "gemini-indigo": "var(--accent-gemini-alt)",
      },
      borderRadius: {
        card: "var(--radius-card)",
      },
      // Escala de capas global. Orden: contenido < beam < prompt < popover < modal < confirm < toast.
      // z-10 y similares dentro de un componente son locales y no forman parte de esta escala.
      zIndex: {
        base: "0",
        raised: "10",
        beam: "20",
        prompt: "30",
        popover: "40",
        modal: "50",
        confirm: "60",
        toast: "70",
      },
      fontFamily: {
        display: ["var(--font-display)"],
        sans: ["var(--font-ui)"],
        mono: ["var(--font-mono)"],
      },
      keyframes: {
        pulseDot: {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.28" },
        },
        fadeIn: {
          from: { opacity: "0", transform: "translateY(3px)" },
          to: { opacity: "1", transform: "none" },
        },
        shimmer: {
          "0%": { backgroundPosition: "200% 50%" },
          "100%": { backgroundPosition: "-200% 50%" },
        },
        beamSpin: {
          from: { transform: "rotate(0deg)" },
          to: { transform: "rotate(360deg)" },
        },
      },
      animation: {
        pulseDot: "pulseDot 1.4s ease-in-out infinite",
        fadeIn: "fadeIn 0.18s ease-out",
        shimmer: "shimmer 7s ease-in-out infinite",
        beamSpin: "beamSpin 4.2s linear infinite",
      },
    },
  },
  plugins: [],
};
