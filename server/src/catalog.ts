import type { AgentId } from "@plvsvltra/db";
import { listAgyModels, type AgyModel } from "./agyModels.js";
import type { AppSettings } from "./settings.js";

/** Niveles de esfuerzo conocidos, de menor a mayor. Un esfuerzo desconocido se ordena al final. */
export const EFFORTS = ["low", "medium", "high", "xhigh"] as const;

export interface ModelVariant {
  id: string;
  /** Nombre completo tal como lo muestra el CLI. */
  name: string;
  /** Esfuerzo (low, medium...) o null si el modelo no tiene variantes. */
  effort: string | null;
}

/** Un modelo con todas sus variantes de esfuerzo agrupadas ("Gemini 4 Neon": low, medium, high, xhigh). */
export interface ModelFamily {
  key: string;
  name: string;
  variants: ModelVariant[];
}

/** Escalón del router: una familia concreta con el modelo que se lanzará al elegirla. */
export interface Tier {
  key: string;
  name: string;
  /** Modelo con el esfuerzo por defecto de los ajustes. */
  modelId: string | null;
  /** Variantes por esfuerzo (agy); vacío si el modelo no las tiene o no hay catálogo. */
  variants: ModelVariant[];
}

export interface TierSet {
  /** De más fácil a más difícil, en el orden de los ajustes. */
  tiers: Tier[];
  defaultKey: string | null;
}

/**
 * Los alias de Claude. El CLI no ofrece un comando de listado, así que esta es la única lista
 * fija del sistema: añadir un alias nuevo es una línea aquí, sin tocar el router.
 */
const CLAUDE_ALIASES: { key: string; name: string }[] = [
  { key: "haiku", name: "Haiku" },
  { key: "sonnet", name: "Sonnet" },
  { key: "opus", name: "Opus" },
];

export function claudeFamilies(): ModelFamily[] {
  return CLAUDE_ALIASES.map((a) => ({
    key: a.key,
    name: a.name,
    variants: [{ id: a.key, name: a.name, effort: null }],
  }));
}

const NAME_EFFORT = /^(.*?)\s*\(([^)]+)\)\s*$/;

function effortRank(effort: string | null): number {
  const i = EFFORTS.indexOf((effort ?? "") as (typeof EFFORTS)[number]);
  return i === -1 ? EFFORTS.length : i;
}

/**
 * Agrupa la lista plana de `agy models` por familia: "Gemini 4 Neon (High)" y "Gemini 4 Neon (Low)"
 * son dos variantes de la familia "Gemini 4 Neon". El esfuerzo se lee del paréntesis del nombre
 * y la clave de la familia es el id sin su sufijo de esfuerzo. Nada de esto depende de nombres concretos.
 */
export function groupModels(models: AgyModel[]): ModelFamily[] {
  const families = new Map<string, ModelFamily>();
  for (const m of models) {
    const match = NAME_EFFORT.exec(m.name);
    const effort = match ? match[2]!.trim().toLowerCase().replace(/\s+/g, "") : null;
    const familyName = match ? match[1]!.trim() : m.name;
    const suffix = effort ? `-${effort}` : null;
    const key = suffix && m.id.toLowerCase().endsWith(suffix) ? m.id.slice(0, -suffix.length) : m.id;
    let family = families.get(key);
    if (!family) {
      family = { key, name: familyName, variants: [] };
      families.set(key, family);
    }
    family.variants.push({ id: m.id, name: m.name, effort });
  }
  for (const f of families.values()) f.variants.sort((a, b) => effortRank(a.effort) - effortRank(b.effort));
  return [...families.values()];
}

/** Variante de una familia para un esfuerzo: la exacta, si no `medium`, si no la primera. */
export function pickVariant(family: ModelFamily, effort: string): ModelVariant | null {
  return (
    family.variants.find((v) => v.effort === effort) ??
    family.variants.find((v) => v.effort === "medium") ??
    family.variants[0] ??
    null
  );
}

/** "haiku, sonnet*, opus" -> claves en orden; el `*` marca el escalón por defecto. */
export function parseTierSpec(spec: string): { keys: string[]; defaultKey: string | null } {
  const keys: string[] = [];
  let defaultKey: string | null = null;
  for (const raw of spec.split(",")) {
    const star = raw.trim().endsWith("*");
    const key = raw.trim().replace(/\*$/, "").trim();
    if (!key || keys.includes(key)) continue;
    keys.push(key);
    if (star) defaultKey = key;
  }
  return { keys, defaultKey };
}

/**
 * Escalones del router de un agente: los de los ajustes que existen en el catálogo, en ese orden.
 * Si no hay catálogo (el CLI no respondió) se conservan las claves de los ajustes sin modelo concreto:
 * se usa el modelo por defecto del CLI en vez de romper el routing.
 */
export function resolveTiers(agent: AgentId, families: ModelFamily[], settings: AppSettings): TierSet {
  const spec = agent === "claude" ? settings.routerTiersClaude : settings.routerTiersAgy;
  const { keys, defaultKey } = parseTierSpec(spec);
  const byKey = new Map(families.map((f) => [f.key, f]));
  const tiers: Tier[] = [];
  for (const key of keys) {
    const family = byKey.get(key);
    if (family) {
      tiers.push({
        key,
        name: family.name,
        modelId: pickVariant(family, settings.routerEffort)?.id ?? null,
        variants: family.variants.some((v) => v.effort) ? family.variants : [],
      });
    } else if (families.length === 0) {
      tiers.push({ key, name: key, modelId: null, variants: [] });
    }
  }
  return { tiers, defaultKey: tiers.some((t) => t.key === defaultKey) ? defaultKey : (tiers[0]?.key ?? null) };
}

interface CatalogDeps {
  resolveBinary: (name: AgentId) => string | null;
  listAgy?: (binary: string) => Promise<AgyModel[]>;
}

const CACHE_MS = 60_000;

/** Catálogo de modelos de cada CLI, leído en vivo (agy) con una caché corta. Solo lectura, sin consumir cuota. */
export class CatalogService {
  private agy: { at: number; families: ModelFamily[] } | null = null;

  constructor(private readonly deps: CatalogDeps) {}

  /** Lanza si agy no está o no responde y no hay una lectura anterior. */
  async families(agent: AgentId, refresh = false): Promise<ModelFamily[]> {
    if (agent === "claude") return claudeFamilies();
    if (!refresh && this.agy && Date.now() - this.agy.at < CACHE_MS) return this.agy.families;
    const binary = this.deps.resolveBinary("agy");
    if (!binary) throw new Error("`agy` no está en el PATH.");
    try {
      const models = await (this.deps.listAgy ?? listAgyModels)(binary);
      this.agy = { at: Date.now(), families: groupModels(models) };
      return this.agy.families;
    } catch (err) {
      // Sin respuesta nueva se sirve la última lectura buena, si la hay.
      if (this.agy) return this.agy.families;
      throw err;
    }
  }

  /** Escalones del router para un agente; con el catálogo caído se usan los de los ajustes sin resolver. */
  async tiers(agent: AgentId, settings: AppSettings): Promise<TierSet> {
    const families = await this.families(agent).catch(() => [] as ModelFamily[]);
    return resolveTiers(agent, families, settings);
  }
}
