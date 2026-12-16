import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSystemPrompt, parseDecision, RouterService, type TierSets } from "./router.js";
import { DEFAULT_SETTINGS } from "./settings.js";

const settings = { ...DEFAULT_SETTINGS, routerBackend: "ollama" as const };

function ollamaReply(content: string): typeof fetch {
  return (async () =>
    new Response(JSON.stringify({ message: { content } }), { status: 200 })) as unknown as typeof fetch;
}

test("modo forzado no consulta Ollama", async () => {
  const router = new RouterService((async () => {
    throw new Error("no debería llamarse");
  }) as unknown as typeof fetch);
  const d = await router.decide({ prompt: "x", mode: "claude", settings });
  assert.equal(d.target, "claude");
  assert.equal(d.source, "forced");
  assert.equal(d.routerMs, null);
});

test("auto usa la decisión de Ollama", async () => {
  const router = new RouterService(ollamaReply('{"target":"claude","modelHint":"opus","reason":"refactor grande"}'));
  const d = await router.decide({ prompt: "refactoriza todo", mode: "auto", settings });
  assert.deepEqual([d.target, d.modelHint, d.source, d.reason], ["claude", "opus", "router", "refactor grande"]);
  assert.equal(typeof d.routerMs, "number");
});

test("auto cae a agy por defecto si Ollama no está en marcha", async () => {
  const refused = (async () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  }) as unknown as typeof fetch;
  const d = await new RouterService(refused).decide({ prompt: "hola", mode: "auto", settings });
  assert.equal(d.target, "agy");
  assert.equal(d.modelHint, "gemini-4-hydrogen");
  assert.equal(d.source, "fallback");
  assert.match(d.reason, /no se pudo conectar con Ollama/);
});

test("el fallback respeta el agente configurado", async () => {
  const down = (async () => {
    throw new TypeError("fetch failed");
  }) as unknown as typeof fetch;
  const d = await new RouterService(down).decide({
    prompt: "hola",
    mode: "auto",
    settings: { ...settings, fallbackAgent: "claude" },
  });
  assert.deepEqual([d.target, d.modelHint, d.source], ["claude", "sonnet", "fallback"]);
});

test("respuestas inválidas de Ollama también usan el fallback", async () => {
  for (const content of ["no es json", '{"target":"gpt","modelHint":"x","reason":"y"}']) {
    const d = await new RouterService(ollamaReply(content)).decide({ prompt: "hola", mode: "auto", settings });
    assert.equal(d.source, "fallback");
    assert.equal(d.target, "agy");
  }
  const http500 = (async () => new Response("boom", { status: 500 })) as unknown as typeof fetch;
  const d = await new RouterService(http500).decide({ prompt: "hola", mode: "auto", settings });
  assert.equal(d.source, "fallback");
});

const sets: TierSets = {
  claude: {
    tiers: [
      { key: "haiku", name: "Haiku", modelId: "haiku", variants: [] },
      { key: "sonnet", name: "Sonnet", modelId: "sonnet", variants: [] },
    ],
    defaultKey: "sonnet",
  },
  agy: {
    tiers: [
      {
        key: "gemini-4-hydrogen",
        name: "Gemini 4 Hydrogen",
        modelId: "gemini-4-hydrogen-medium",
        variants: [
          { id: "gemini-4-hydrogen-low", name: "Gemini 4 Hydrogen (Low)", effort: "low" },
          { id: "gemini-4-hydrogen-medium", name: "Gemini 4 Hydrogen (Medium)", effort: "medium" },
          { id: "gemini-4-hydrogen-high", name: "Gemini 4 Hydrogen (High)", effort: "high" },
        ],
      },
      { key: "gemini-4-neon", name: "Gemini 4 Neon", modelId: "gemini-4-neon-medium", variants: [] },
    ],
    defaultKey: "gemini-4-hydrogen",
  },
};

test("un hint incompatible con el agente se corrige", () => {
  const d = parseDecision('{"target":"agy","modelHint":"opus","reason":"ok"}', sets, settings);
  assert.deepEqual([d.target, d.modelHint, d.model], ["agy", "gemini-4-hydrogen", "gemini-4-hydrogen-medium"]);
  const think = parseDecision(
    '<think>hmm</think>{"target":"claude","modelHint":"sonnet","reason":"ok"}',
    sets,
    settings,
  );
  assert.equal(think.target, "claude");
});

test("el router elige también el esfuerzo", () => {
  // Gemini: el esfuerzo decide la variante del modelo.
  const agy = parseDecision('{"target":"agy","modelHint":"gemini-4-hydrogen","effort":"high","reason":"ok"}', sets, settings);
  assert.deepEqual([agy.model, agy.effort], ["gemini-4-hydrogen-high", "high"]);
  // Claude: el esfuerzo se pasa al CLI como --effort; el modelo no cambia.
  const claude = parseDecision('{"target":"claude","modelHint":"haiku","effort":"low","reason":"ok"}', sets, settings);
  assert.deepEqual([claude.model, claude.effort], ["haiku", "low"]);
  // Un esfuerzo inválido o ausente no rompe: Claude usa el del CLI, Gemini el de los ajustes.
  const bad = parseDecision('{"target":"claude","modelHint":"haiku","effort":"max","reason":"ok"}', sets, settings);
  assert.equal(bad.effort, null);
  const missing = parseDecision('{"target":"agy","modelHint":"gemini-4-hydrogen","reason":"ok"}', sets, settings);
  assert.deepEqual([missing.model, missing.effort], ["gemini-4-hydrogen-medium", "medium"]);
  assert.match(buildSystemPrompt(sets, settings), /"effort"/);
});

test("el prompt y el esquema salen de los escalones vigentes, no de texto fijo", () => {
  const prompt = buildSystemPrompt(sets, settings);
  for (const key of ["haiku", "sonnet", "gemini-4-hydrogen", "gemini-4-neon"]) assert.match(prompt, new RegExp(key));
  assert.doesNotMatch(prompt, /opus|carbon/);
  // Un agente sin escalones desaparece del prompt.
  const onlyClaude = buildSystemPrompt({ ...sets, agy: { tiers: [], defaultKey: null } }, settings);
  assert.doesNotMatch(onlyClaude, /gemini/);
});

test("un modelo fijado para Claude en los ajustes manda sobre el escalón", () => {
  const d = parseDecision('{"target":"claude","modelHint":"haiku","reason":"ok"}', sets, {
    ...settings,
    claudeDefaultModel: "claude-opus-5-5",
  });
  assert.deepEqual([d.modelHint, d.model], ["haiku", "claude-opus-5-5"]);
});

test("un modelo fijado para Gemini en los ajustes manda sobre el escalón", () => {
  const d = parseDecision('{"target":"agy","modelHint":"gemini-4-neon","reason":"ok"}', sets, {
    ...settings,
    agyDefaultModel: "gemini-4-carbon-high",
  });
  assert.deepEqual([d.target, d.modelHint, d.model], ["agy", "gemini-4-neon", "gemini-4-carbon-high"]);
});

test("el router usa los escalones que le da el catálogo", async () => {
  const provider = async (agent: "claude" | "agy") => sets[agent];
  const router = new RouterService(
    ollamaReply('{"target":"agy","modelHint":"gemini-4-neon","reason":"medio"}'),
    provider,
  );
  const d = await router.decide({ prompt: "x", mode: "auto", settings });
  assert.deepEqual([d.target, d.modelHint, d.model], ["agy", "gemini-4-neon", "gemini-4-neon-medium"]);
});

test("cancelar durante el routing propaga el abort en lugar de usar el fallback", async () => {
  const controller = new AbortController();
  const slow = ((_url: string, init: RequestInit) =>
    new Promise((_, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    })) as unknown as typeof fetch;
  const promise = new RouterService(slow).decide({ prompt: "x", mode: "auto", settings, signal: controller.signal });
  controller.abort();
  await assert.rejects(promise);
});

test("backend haiku: clasifica con el CLI y extrae el JSON aunque venga con prosa", async () => {
  let seen = "";
  const cli = async (system: string, user: string) => {
    seen = system + user;
    return 'Claro:\n{"target":"agy","modelHint":"gemini-4-neon","reason":"txt simple"}\nFin.';
  };
  const router = new RouterService(
    (async () => {
      throw new Error("no debería llamarse");
    }) as unknown as typeof fetch,
    async (agent) => sets[agent],
    cli,
  );
  const d = await router.decide({ prompt: "crea un txt", mode: "auto", settings: { ...settings, routerBackend: "haiku" } });
  assert.deepEqual([d.source, d.target, d.modelHint], ["router", "agy", "gemini-4-neon"]);
  assert.match(seen, /crea un txt/);
});

test("backend haiku sin CLI cae al fallback", async () => {
  const router = new RouterService(fetch, async (agent) => sets[agent], async () => {
    throw new Error("`claude` no está en el PATH.");
  });
  const d = await router.decide({ prompt: "x", mode: "auto", settings: { ...settings, routerBackend: "haiku" } });
  assert.equal(d.source, "fallback");
});
