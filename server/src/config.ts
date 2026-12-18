import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Raíz del monorepo. Funciona igual desde server/src (tsx) y server/dist (build). */
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));

export const config = {
  /** Solo escucha en loopback: la app es local y ejecuta agentes sobre tus carpetas. */
  host: "127.0.0.1",
  port: Number(process.env.PLVSVLTRA_PORT ?? 4317),
  /** Puerto del dev server de Vite (se permite como origen CORS). */
  webPort: Number(process.env.PLVSVLTRA_WEB_PORT ?? 5173),
  dataDir: process.env.PLVSVLTRA_DATA_DIR ?? join(repoRoot, "data"),
  /** Web compilada que sirve el propio servidor (la app de escritorio la fija; en desarrollo la sirve Vite). */
  webDist: process.env.PLVSVLTRA_WEB_DIST || undefined,
  /** Token de la API: lo genera la app de escritorio por arranque. Sin él (desarrollo) la API no pide token. */
  apiToken: process.env.PLVSVLTRA_API_TOKEN || undefined,
} as const;

export function dbFile(dataDir: string = config.dataDir): string {
  return join(dataDir, "plvsvltra.db");
}

export function worktreesDir(dataDir: string = config.dataDir): string {
  return join(dataDir, "worktrees");
}
