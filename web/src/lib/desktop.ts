/** La web corre dentro de la app de escritorio (Tauri) cuando la ventana tiene el puente IPC. */
export const isDesktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
