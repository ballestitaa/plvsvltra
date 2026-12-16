/**
 * Zoom de la interfaz. Escala todo el árbol (#root) de forma proporcional, así que cada píxel
 * de la UI crece igual sin importar la resolución de la pantalla. El valor por defecto es 133 %,
 * que es el que mejor se ve en 1080p y 1440p. Se guarda en localStorage (preferencia de esta máquina).
 */

export const UI_ZOOM_STORAGE_KEY = "plvsvltra:ui-zoom";
export const UI_ZOOM_DEFAULT = 133;
export const UI_ZOOM_OPTIONS = [100, 110, 125, 133, 150, 175] as const;

export type UiZoom = (typeof UI_ZOOM_OPTIONS)[number];

export function readUiZoom(): UiZoom {
  try {
    const raw = Number(localStorage.getItem(UI_ZOOM_STORAGE_KEY));
    const match = UI_ZOOM_OPTIONS.find((v) => v === raw);
    return match ?? UI_ZOOM_DEFAULT;
  } catch {
    return UI_ZOOM_DEFAULT;
  }
}

/** Aplica el zoom en el documento. Las unidades vw/vh se compensan en el CSS con `var(--ui-zoom)`. */
export function applyUiZoom(value: UiZoom): void {
  document.documentElement.style.setProperty("--ui-zoom", String(value / 100));
}

export function saveUiZoom(value: UiZoom): void {
  try {
    localStorage.setItem(UI_ZOOM_STORAGE_KEY, String(value));
  } catch {
    // Sin almacenamiento disponible el zoom solo dura la sesión actual.
  }
  applyUiZoom(value);
}
