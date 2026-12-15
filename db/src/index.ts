import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from "./schema.js";

export type { Database as Db } from "better-sqlite3";
export { LATEST_SCHEMA_VERSION, MIGRATIONS } from "./schema.js";
export type { Migration } from "./schema.js";
export * from "./types.js";

/**
 * Aplica las migraciones pendientes dentro de una transacción por migración.
 * Devuelve la versión final del esquema.
 */
export function migrate(db: Database.Database): number {
  const current = db.pragma("user_version", { simple: true }) as number;

  if (current > LATEST_SCHEMA_VERSION) {
    throw new Error(
      `La base de datos tiene el esquema v${current}, pero esta versión de PlvsVltra solo conoce hasta v${LATEST_SCHEMA_VERSION}.`,
    );
  }

  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    const apply = db.transaction(() => {
      db.exec(migration.sql);
      db.pragma(`user_version = ${migration.version}`);
    });
    apply();
  }

  return db.pragma("user_version", { simple: true }) as number;
}

/**
 * Abre (y crea si no existe) la base de datos SQLite y aplica las migraciones.
 * Usa ":memory:" para tests.
 */
export function openDatabase(file: string): Database.Database {
  if (file !== ":memory:") {
    mkdirSync(dirname(file), { recursive: true });
  }
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  return db;
}
