import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "@plvsvltra/db";
import { parseAgyModels } from "./agyModels.js";
import { buildApp } from "./app.js";
import { Store } from "./store.js";
import { getFreePort, makeFakeCli, makeTempDir } from "./testUtils.js";

test("parseAgyModels lee id<TAB>nombre y descarta ruido", () => {
  const out = parseAgyModels(
    "gemini-4-neon-high\tGemini 4 Neon (High)\nclaude-opus-5-5-low\tClaude Opus 5.5 (Low)\nFetching available models...\nmal id\tX\ngemini-4-neon-high\tduplicado\n",
  );
  assert.deepEqual(out, [
    { id: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
    { id: "claude-opus-5-5-low", name: "Claude Opus 5.5 (Low)" },
  ]);
});

test("GET /api/agy/models ejecuta `agy models` y devuelve la lista", async () => {
  const fakeAgy = makeFakeCli(
    makeTempDir(),
    "agy",
    `if (process.argv[2] === "models") { process.stderr.write("Fetching available models...\\n"); process.stdout.write("m-flash\\tFlash\\nm-pro\\tPro\\n"); }`,
  );
  const port = await getFreePort();
  const { app } = buildApp({
    store: new Store(openDatabase(":memory:")),
    dataDir: makeTempDir(),
    port,
    webPort: 5173,
    resolveBinary: (name) => (name === "agy" ? fakeAgy : null),
  });
  await app.listen({ host: "127.0.0.1", port });
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/agy/models`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      families: [
        { key: "m-flash", name: "Flash", variants: [{ id: "m-flash", name: "Flash", effort: null }] },
        { key: "m-pro", name: "Pro", variants: [{ id: "m-pro", name: "Pro", effort: null }] },
      ],
      models: [
        { id: "m-flash", name: "Flash" },
        { id: "m-pro", name: "Pro" },
      ],
    });
  } finally {
    await app.close();
  }
});

test("sin agy en el PATH el endpoint responde 404", async () => {
  const port = await getFreePort();
  const { app } = buildApp({
    store: new Store(openDatabase(":memory:")),
    dataDir: makeTempDir(),
    port,
    webPort: 5173,
    resolveBinary: () => null,
  });
  await app.listen({ host: "127.0.0.1", port });
  try {
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/agy/models`)).status, 404);
  } finally {
    await app.close();
  }
});
