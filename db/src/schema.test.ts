import assert from "node:assert/strict";
import { test } from "node:test";
import { LATEST_SCHEMA_VERSION, migrate, openDatabase } from "./index.js";

test("las migraciones crean el esquema y son idempotentes", () => {
  const db = openDatabase(":memory:");
  assert.equal(db.pragma("user_version", { simple: true }), LATEST_SCHEMA_VERSION);
  assert.equal(migrate(db), LATEST_SCHEMA_VERSION);

  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all() as { name: string }[];
  assert.deepEqual(
    tables.map((t) => t.name),
    ["messages", "projects", "runs", "settings", "threads"],
  );
});

test("borrar un proyecto elimina hilos, mensajes y métricas en cascada", () => {
  const db = openDatabase(":memory:");
  const now = Date.now();

  db.prepare("INSERT INTO projects VALUES (?, ?, ?, ?, ?)").run("p1", "demo", "C:\\demo", now, now);
  db.prepare(
    "INSERT INTO threads (id, project_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
  ).run("t1", "p1", "hilo", now, now);
  db.prepare(
    "INSERT INTO messages (id, thread_id, role, content, agent, model, route_source, route_reason, created_at) VALUES (?, ?, 'assistant', 'hola', 'agy', 'flash', 'router', 'tarea rápida', ?)",
  ).run("m1", "t1", now);
  db.prepare(
    "INSERT INTO runs (id, message_id, thread_id, agent, started_at) VALUES ('r1', 'm1', 't1', 'agy', ?)",
  ).run(now);

  db.prepare("DELETE FROM projects WHERE id = 'p1'").run();

  for (const table of ["threads", "messages", "runs"]) {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
    assert.equal(row.n, 0, `${table} debería estar vacía`);
  }
});

test("las restricciones rechazan datos inválidos", () => {
  const db = openDatabase(":memory:");
  const now = Date.now();
  db.prepare("INSERT INTO projects VALUES ('p1', 'demo', 'C:\\demo', ?, ?)").run(now, now);

  // agente desconocido
  assert.throws(() =>
    db
      .prepare(
        "INSERT INTO threads (id, project_id, title, mode, created_at, updated_at) VALUES ('t1', 'p1', 'x', 'gpt', ?, ?)",
      )
      .run(now, now),
  );

  // worktree sin ruta ni rama
  assert.throws(() =>
    db
      .prepare(
        "INSERT INTO threads (id, project_id, title, isolation, created_at, updated_at) VALUES ('t2', 'p1', 'x', 'worktree', ?, ?)",
      )
      .run(now, now),
  );

  // un mensaje de usuario no puede llevar agente
  db.prepare(
    "INSERT INTO threads (id, project_id, title, created_at, updated_at) VALUES ('t3', 'p1', 'x', ?, ?)",
  ).run(now, now);
  assert.throws(() =>
    db
      .prepare(
        "INSERT INTO messages (id, thread_id, role, agent, created_at) VALUES ('m1', 't3', 'user', 'claude', ?)",
      )
      .run(now),
  );
});
