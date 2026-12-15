import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

/** Ejecuta git sin shell y con argumentos en array. Nunca lanza: devuelve ok=false. */
export function git(cwd: string, args: readonly string[], timeoutMs = 15_000): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-c", "core.quotepath=false", ...args],
      { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({ ok: !error, stdout: String(stdout), stderr: String(stderr) || (error?.message ?? "") });
      },
    );
  });
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  const r = await git(cwd, ["rev-parse", "--is-inside-work-tree"]);
  return r.ok && r.stdout.trim() === "true";
}

export async function hasCommits(cwd: string): Promise<boolean> {
  return (await git(cwd, ["rev-parse", "--verify", "HEAD"])).ok;
}

export async function currentBranch(cwd: string): Promise<string | null> {
  const r = await git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  return r.ok ? r.stdout.trim() || null : null;
}

export interface ChangedFile {
  /** Código de dos letras de `git status --porcelain` (p. ej. " M", "??", "A "). */
  status: string;
  path: string;
}

export interface GitSnapshot {
  isRepo: boolean;
  branch: string | null;
  files: ChangedFile[];
  /** Salida de `git diff --stat` contra HEAD (vacía si no hay cambios en archivos con seguimiento). */
  diffStat: string;
}

/** Parsea `git status --porcelain=v1 -z`. */
export function parsePorcelainZ(output: string): ChangedFile[] {
  const files: ChangedFile[] = [];
  const entries = output.split("\0");
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry || entry.length < 4) continue;
    const status = entry.slice(0, 2);
    const path = entry.slice(3);
    // En renombrados/copias, el siguiente campo es la ruta de origen: se descarta.
    if (status.includes("R") || status.includes("C")) i++;
    files.push({ status, path });
  }
  return files;
}

export async function snapshot(cwd: string): Promise<GitSnapshot> {
  if (!(await isGitRepo(cwd))) {
    return { isRepo: false, branch: null, files: [], diffStat: "" };
  }
  const [status, branch, committed] = await Promise.all([
    git(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
    currentBranch(cwd),
    hasCommits(cwd),
  ]);
  const stat = await git(cwd, committed ? ["diff", "--stat", "HEAD"] : ["diff", "--stat"]);
  return {
    isRepo: true,
    branch,
    files: status.ok ? parsePorcelainZ(status.stdout) : [],
    diffStat: stat.ok ? stat.stdout.trimEnd() : "",
  };
}

/** Añade `.plvsvltra/` a `.git/info/exclude` (local, no modifica el .gitignore del usuario). */
export async function excludeLocally(repoCwd: string, pattern: string): Promise<void> {
  const r = await git(repoCwd, ["rev-parse", "--git-path", "info/exclude"]);
  if (!r.ok) return;
  const { readFile, writeFile, appendFile } = await import("node:fs/promises");
  const path = r.stdout.trim();
  const absolute = /^([A-Za-z]:)?[\\/]/.test(path) ? path : `${repoCwd}/${path}`;
  await mkdir(dirname(absolute), { recursive: true });
  let current = "";
  try {
    current = await readFile(absolute, "utf8");
  } catch {
    await writeFile(absolute, "", "utf8");
  }
  if (current.split(/\r?\n/).includes(pattern)) return;
  await appendFile(absolute, `${current && !current.endsWith("\n") ? "\n" : ""}${pattern}\n`, "utf8");
}

export async function addWorktree(repo: string, path: string, branch: string): Promise<void> {
  if (!(await hasCommits(repo))) {
    throw new Error("El repositorio no tiene commits; git worktree necesita al menos uno.");
  }
  await mkdir(dirname(path), { recursive: true });
  const r = await git(repo, ["worktree", "add", "-b", branch, path], 60_000);
  if (!r.ok) throw new Error(`git worktree add falló: ${r.stderr.trim()}`);
}

export async function removeWorktree(repo: string, path: string, force: boolean): Promise<void> {
  const r = await git(repo, ["worktree", "remove", ...(force ? ["--force"] : []), path], 60_000);
  if (!r.ok) throw new Error(`git worktree remove falló: ${r.stderr.trim()}`);
}
