// Prepara lo que la app de escritorio (Tauri) empaqueta:
//  - src-tauri/binaries/node-<triple>.exe : el mismo Node con el que se instalan las dependencias nativas.
//  - src-tauri/resources/server/          : servidor compilado + dependencias de producción + web compilada.
// Sin asistentes ni preguntas: se puede lanzar desatendido.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const run = (cmd, args, cwd = root) =>
  execFileSync(cmd, args, { cwd, stdio: "inherit", shell: process.platform === "win32" && cmd === "npm" });

const triple =
  process.platform === "win32" ? "x86_64-pc-windows-msvc" : process.platform === "darwin" ? `${process.arch === "arm64" ? "aarch64" : "x86_64"}-apple-darwin` : "x86_64-unknown-linux-gnu";
const exe = process.platform === "win32" ? ".exe" : "";

console.log("[desktop] compilando db, server y web…");
run("npm", ["run", "build"]);

const stage = join(root, "src-tauri", "resources", "server");
rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });

// Servidor compilado (sin los tests) y web compilada.
cpSync(join(root, "server", "dist"), join(stage, "dist"), {
  recursive: true,
  filter: (src) => !/\.test\.(js|d\.ts|js\.map)$/.test(src) && !/testUtils/.test(src),
});
cpSync(join(root, "web", "dist"), join(stage, "web"), { recursive: true });

// Dependencias de producción: las del servidor y las nativas de db (better-sqlite3).
const serverPkg = read("server/package.json");
const dbPkg = read("db/package.json");
const deps = { ...dbPkg.dependencies, ...serverPkg.dependencies };
delete deps["@plvsvltra/db"];
writeFileSync(
  join(stage, "package.json"),
  JSON.stringify({ name: "plvsvltra-desktop-server", version: "0.1.0", private: true, type: "module", dependencies: deps }, null, 2),
);
console.log("[desktop] instalando dependencias de producción…");
run("npm", ["install", "--omit=dev", "--no-audit", "--no-fund", "--no-package-lock"], stage);

// @plvsvltra/db como carpeta real (no enlace) para que el empaquetado la copie tal cual.
const dbTarget = join(stage, "node_modules", "@plvsvltra", "db");
mkdirSync(dbTarget, { recursive: true });
cpSync(join(root, "db", "dist"), join(dbTarget, "dist"), {
  recursive: true,
  filter: (src) => !/\.test\.(js|d\.ts|js\.map)$/.test(src),
});
writeFileSync(
  join(dbTarget, "package.json"),
  JSON.stringify({ name: "@plvsvltra/db", version: dbPkg.version, type: "module", main: "./dist/index.js", exports: dbPkg.exports }, null, 2),
);

// Node que se empaqueta como sidecar: el mismo que instaló las dependencias nativas.
const bin = join(root, "src-tauri", "binaries");
mkdirSync(bin, { recursive: true });
const nodeTarget = join(bin, `node-${triple}${exe}`);
cpSync(process.execPath, nodeTarget);
console.log(`[desktop] node ${process.version} -> ${nodeTarget}`);

if (!existsSync(join(stage, "dist", "index.js"))) throw new Error("falta server/dist/index.js tras compilar");
console.log("[desktop] listo.");
