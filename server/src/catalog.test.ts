import assert from "node:assert/strict";
import { test } from "node:test";
import { CatalogService, groupModels, parseTierSpec, pickVariant, resolveTiers } from "./catalog.js";
import { DEFAULT_SETTINGS } from "./settings.js";

const MODELS = [
  { id: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
  { id: "gemini-4-neon-xhigh", name: "Gemini 4 Neon (XHigh)" },
  { id: "gemini-4-neon-low", name: "Gemini 4 Neon (Low)" },
  { id: "gemini-4-neon-medium", name: "Gemini 4 Neon (Medium)" },
  { id: "gemini-4-hydrogen-medium", name: "Gemini 4 Hydrogen (Medium)" },
  { id: "gemini-4-hydrogen-low", name: "Gemini 4 Hydrogen (Low)" },
  { id: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)" },
  { id: "plain-model", name: "Plain Model" },
];

test("groupModels agrupa las variantes de esfuerzo por familia y las ordena", () => {
  const families = groupModels(MODELS);
  assert.deepEqual(
    families.map((f) => f.key),
    ["gemini-4-neon", "gemini-4-hydrogen", "gemini-pro-orchestrator", "plain-model"],
  );
  const neon = families[0]!;
  assert.equal(neon.name, "Gemini 4 Neon");
  assert.deepEqual(
    neon.variants.map((v) => v.effort),
    ["low", "medium", "high", "xhigh"],
  );
  // Sin sufijo de esfuerzo en el id, la clave es el id completo; sin paréntesis no hay esfuerzo.
  assert.equal(families[2]!.variants[0]!.effort, "carbon");
  assert.equal(families[3]!.variants[0]!.effort, null);
});

test("pickVariant: esfuerzo exacto, si no medium, si no la primera", () => {
  const neon = groupModels(MODELS)[0]!;
  assert.equal(pickVariant(neon, "xhigh")?.id, "gemini-4-neon-xhigh");
  const hydrogen = groupModels(MODELS)[1]!;
  assert.equal(pickVariant(hydrogen, "xhigh")?.id, "gemini-4-hydrogen-medium");
});

test("parseTierSpec lee el orden y el escalón por defecto", () => {
  assert.deepEqual(parseTierSpec(" a, b* ,c,, a"), { keys: ["a", "b", "c"], defaultKey: "b" });
  assert.deepEqual(parseTierSpec(""), { keys: [], defaultKey: null });
});

test("resolveTiers usa solo las familias que existen, en el orden de los ajustes", () => {
  const families = groupModels(MODELS);
  const set = resolveTiers("agy", families, {
    ...DEFAULT_SETTINGS,
    routerTiersAgy: "gemini-4-hydrogen*, gemini-4-neon, gemini-4-carbon",
    routerEffort: "high",
  });
  assert.deepEqual(
    set.tiers.map((t) => [t.key, t.modelId]),
    [
      ["gemini-4-hydrogen", "gemini-4-hydrogen-medium"],
      ["gemini-4-neon", "gemini-4-neon-high"],
    ],
  );
  assert.equal(set.defaultKey, "gemini-4-hydrogen");
});

test("resolveTiers con el catálogo caído conserva las claves sin modelo concreto", () => {
  const set = resolveTiers("agy", [], DEFAULT_SETTINGS);
  assert.equal(set.tiers.length, 3);
  assert.ok(set.tiers.every((t) => t.modelId === null));
});

test("CatalogService cachea agy y sirve la última lectura buena si el CLI falla después", async () => {
  let calls = 0;
  let fail = false;
  const catalog = new CatalogService({
    resolveBinary: () => "agy",
    listAgy: async () => {
      calls++;
      if (fail) throw new Error("agy caído");
      return MODELS;
    },
  });
  assert.equal((await catalog.families("agy")).length, 4);
  await catalog.families("agy");
  assert.equal(calls, 1);
  fail = true;
  assert.equal((await catalog.families("agy", true)).length, 4);
  assert.deepEqual((await catalog.families("claude")).map((f) => f.key), ["haiku", "sonnet", "opus"]);
});
