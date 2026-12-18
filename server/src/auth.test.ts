import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "@plvsvltra/db";
import { buildApp } from "./app.js";
import { Store } from "./store.js";
import { getFreePort, makeTempDir } from "./testUtils.js";

test("con apiToken, /api exige el token (cabecera o cookie) y rechaza el resto", async () => {
  const port = await getFreePort();
  const { app } = buildApp({
    store: new Store(openDatabase(":memory:")),
    dataDir: makeTempDir(),
    port,
    webPort: 5173,
    apiToken: "secreto-de-prueba",
  });
  const host = `127.0.0.1:${port}`;
  const get = (headers: Record<string, string>) => app.inject({ method: "GET", url: "/api/projects", headers: { host, ...headers } });
  try {
    assert.equal((await get({})).statusCode, 401);
    assert.equal((await get({ "x-plvsvltra-token": "otro" })).statusCode, 401);
    assert.equal((await get({ cookie: "pv_token=otro" })).statusCode, 401);
    assert.equal((await get({ "x-plvsvltra-token": "secreto-de-prueba" })).statusCode, 200);
    assert.equal((await get({ cookie: "a=1; pv_token=secreto-de-prueba" })).statusCode, 200);
  } finally {
    await app.close();
  }
});
