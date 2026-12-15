import { runCapture } from "./launch.js";

export interface AgyModel {
  id: string;
  name: string;
}

const MODEL_ID = /^[A-Za-z0-9._:/-]{1,100}$/;

/**
 * Parsea la salida de `agy models`: líneas `id<TAB>Nombre` en stdout.
 * (El aviso "Fetching available models..." sale por stderr.) Líneas sin tabulador o con un id
 * que no cumple el formato permitido se descartan.
 */
export function parseAgyModels(stdout: string): AgyModel[] {
  const seen = new Set<string>();
  const models: AgyModel[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const [id, ...rest] = line.split("\t");
    const clean = id?.trim();
    if (!clean || !MODEL_ID.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    models.push({ id: clean, name: rest.join("\t").trim() || clean });
  }
  return models;
}

/** Ejecuta `agy models` (solo lectura, sin consumir cuota de prompts). */
export async function listAgyModels(binaryPath: string): Promise<AgyModel[]> {
  const r = await runCapture(binaryPath, ["models"], 20_000);
  if (r.timedOut) throw new Error("`agy models` tardó demasiado.");
  if (r.exitCode !== 0) throw new Error(r.stderr.trim().split(/\r?\n/).pop() || "`agy models` falló.");
  const models = parseAgyModels(r.stdout);
  if (models.length === 0) throw new Error("`agy models` no devolvió modelos reconocibles.");
  return models;
}
