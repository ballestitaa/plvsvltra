// Prepara lo que la app de escritorio (Tauri) empaqueta: solo la web compilada (web/dist).
// El servidor va enlazado dentro del ejecutable (crate server-rs): ya no hay Node ni node_modules.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
console.log("[desktop] compilando la web…");
execFileSync("npm", ["run", "build", "-w", "@plvsvltra/web"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
if (!existsSync(join(root, "web", "dist", "index.html"))) throw new Error("falta web/dist/index.html tras compilar");
console.log("[desktop] listo.");
