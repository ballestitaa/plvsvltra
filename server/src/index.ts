import { openDatabase } from "@plvsvltra/db";
import { buildApp } from "./app.js";
import { config, dbFile } from "./config.js";
import { Store } from "./store.js";

const db = openDatabase(dbFile());
const store = new Store(db);
const recovered = store.recoverStale();

const { app } = buildApp({
  store,
  dataDir: config.dataDir,
  port: config.port,
  webPort: config.webPort,
  webDist: config.webDist,
  apiToken: config.apiToken,
  logger: true,
});

if (recovered > 0) app.log.warn(`${recovered} mensaje(s) quedaron en curso por un cierre previo y se marcaron como error.`);

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info(`${signal} recibido: cerrando…`);
  try {
    await app.close(); // cancela el turno activo y espera al subproceso
  } finally {
    db.close();
    process.exit(0);
  }
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ host: config.host, port: config.port });
  app.log.info(`PlvsVltra API en http://${config.host}:${config.port}`);
  // Healthcheck inicial: deja en el log qué binarios están disponibles.
  const health = await app.inject({ method: "GET", url: "/api/health?refresh=1", headers: { host: `127.0.0.1:${config.port}`, "x-plvsvltra-token": config.apiToken ?? "" } });
  const report = health.json() as { claude: { found: boolean }; agy: { found: boolean }; ollama: { running: boolean } };
  app.log.info(
    `healthcheck: claude=${report.claude.found ? "ok" : "no"} agy=${report.agy.found ? "ok" : "no"} ollama=${report.ollama.running ? "ok" : "no"}`,
  );
} catch (err) {
  app.log.error(err);
  db.close();
  process.exit(1);
}
