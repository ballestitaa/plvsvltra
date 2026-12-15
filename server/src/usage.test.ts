import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "@plvsvltra/db";
import { Store } from "./store.js";
import { emptyProviderQuota, parseAgyUsage, parseClaudeUsage, UsageService } from "./usage.js";

test("parseClaudeUsage extrae sesión, semana, plan y reset de la salida real de Claude Code", () => {
  const sample = `
[Screen Reader Mode: on via flag]
>0qClaude Code v2.1.337
Haiku 5.5 with low effort · Claude Pro
~\\Documents\\plvsvltra
←/→ to switch · Esc to closeCurrent session
18% used
Resets 11:19pm (Europe/Madrid) · 1h 39m of 5h
Current week (all models)
34% used
Resets Dec 19, 1:59pm (Europe/Madrid) · day 3 of 7
What's contributing to your usage?
`;
  const parsed = parseClaudeUsage(sample);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.planOrModel, "Claude Pro");
  assert.equal(parsed.sessionUsedPercent, 18);
  assert.equal(parsed.sessionRemainingPercent, 82);
  assert.match(parsed.sessionResetText ?? "", /11:19pm/);
  assert.equal(parsed.weeklyUsedPercent, 34);
  assert.equal(parsed.weeklyRemainingPercent, 66);
  assert.equal(parsed.remainingPercent, 66);
  assert.equal(parsed.buckets.length, 2);
});

test("parseClaudeUsage soporta barras TUI con bloques Unicode y secuencias ANSI", () => {
  const tuiSample =
    "\x1b[32mClaude Max 5x\x1b[0m\nCurrent session\n████████░░░░░░░░  40% used\nResets 4:00pm\nCurrent week (all models)\n██░░░░░░░░░░░░░░  12% used\nResets Mon 9:00am\n";
  const parsed = parseClaudeUsage(tuiSample);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.planOrModel, "Claude Max 5x");
  assert.equal(parsed.sessionUsedPercent, 40);
  assert.equal(parsed.weeklyUsedPercent, 12);
  assert.equal(parsed.remainingPercent, 60);
});

test("parseAgyUsage interpreta JSON estructurado de `agy usage --json` y respaldo TSV", () => {
  const jsonOut = JSON.stringify({
    status: "SUCCESS",
    response:
      "Gemini Models\tWeekly Limit Remaining\t82%\t2026-12-15T23:34:48Z\nGemini Models\tFive Hour Limit Remaining\t39%\t2026-12-14T22:29:10Z\n",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini Models",
            description: "Models within this group: Gemini 4 Neon, Gemini 4 Carbon",
            buckets: [
              {
                id: "gemini-weekly",
                name: "Weekly Limit Remaining",
                description: "You have used some of your weekly limit, it will fully refresh in 1 day, 4 hours.",
                window: "weekly",
                remaining_fraction: 0.822,
                reset_time: "2026-12-15T23:34:48Z",
              },
              {
                id: "gemini-5h",
                name: "Five Hour Limit Remaining",
                description: "You have used some of your 5-hour limit, it will fully refresh in 3 hours, 31 minutes.",
                window: "5h",
                remaining_fraction: 0.389,
                reset_time: "2026-12-14T22:29:10Z",
              },
            ],
          },
          {
            name: "Claude and GPT models",
            buckets: [{ id: "3p-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 1 }],
          },
        ],
      },
    },
  });

  const parsed = parseAgyUsage(jsonOut, "gemini-pro");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.remainingPercent, 39);
  assert.equal(parsed.sessionRemainingPercent, 39);
  assert.equal(parsed.weeklyRemainingPercent, 82);
  assert.match(parsed.planOrModel ?? "", /Gemini Models · gemini-pro/);
  assert.equal(parsed.groups.length, 2);

  const tsvParsed = parseAgyUsage("Gemini Models\tFive Hour Limit Remaining\t74%\t2026-12-14T22:29:10Z\n");
  assert.equal(tsvParsed.ok, true);
  assert.equal(tsvParsed.remainingPercent, 74);
});

test("UsageService solo ejecuta sondas bajo demanda, cachea en SQLite y adjunta tokens de runs", async () => {
  const db = openDatabase(":memory:");
  const store = new Store(db);

  // Insertar un proyecto/hilo/mensaje/run para comprobar tokens acumulados
  const proj = store.addProject("demo", "C:\\demo");
  const thread = store.createThread({
    projectId: proj.id,
    title: "t",
    mode: "auto",
    isolation: "project",
    worktreePath: null,
    worktreeBranch: null,
  });
  const msg = store.insertAssistantPlaceholder(thread.id);
  const runId = store.insertRun({ messageId: msg.id, threadId: thread.id, agent: "claude", model: "sonnet", routerMs: 12 });
  store.finishRun(runId, {
    first_byte_ms: 100,
    total_ms: 500,
    exit_code: 0,
    signal: null,
    stdout_bytes: 120,
    stderr_bytes: 0,
    input_tokens: 1400,
    output_tokens: 350,
    total_tokens: 1750,
    cost_usd: 0.012,
  });

  let claudeCalls = 0;
  let agyCalls = 0;

  const svc = new UsageService({
    store,
    resolveBinary: (name) => `C:\\fake\\${name}.exe`,
    probeClaude: async () => {
      claudeCalls++;
      return {
        ...emptyProviderQuota("claude"),
        available: true,
        ok: true,
        planOrModel: "Claude Pro",
        remainingPercent: 88,
        sessionUsedPercent: 12,
        sessionRemainingPercent: 88,
        weeklyUsedPercent: 5,
        weeklyRemainingPercent: 95,
        checkedAt: 1000,
      };
    },
    probeAgy: async () => {
      agyCalls++;
      return {
        ...emptyProviderQuota("agy"),
        available: true,
        ok: true,
        planOrModel: "Gemini Models",
        remainingPercent: 42,
        sessionUsedPercent: 58,
        sessionRemainingPercent: 42,
        weeklyUsedPercent: 15,
        weeklyRemainingPercent: 85,
        checkedAt: 1000,
      };
    },
  });

  // GET inicial no dispara ningún binario
  const initial = svc.getCached();
  assert.equal(initial.checkedAt, null);
  assert.equal(claudeCalls, 0);
  assert.equal(agyCalls, 0);
  assert.equal(initial.runs.claude.totalTokens, 1750);

  // Refresh lanza ambos en paralelo y guarda en SQLite
  const refreshed = await svc.refresh();
  assert.equal(claudeCalls, 1);
  assert.equal(agyCalls, 1);
  assert.equal(refreshed.claude.remainingPercent, 88);
  assert.equal(refreshed.agy.remainingPercent, 42);
  assert.notEqual(refreshed.checkedAt, null);

  // Nueva instancia recupera la caché persistida en SQLite sin re-ejecutar binarios
  const svcReloaded = new UsageService({
    store,
    resolveBinary: () => null,
  });
  const fromDisk = svcReloaded.getCached();
  assert.equal(fromDisk.claude.remainingPercent, 88);
  assert.equal(fromDisk.agy.remainingPercent, 42);
  assert.equal(fromDisk.runs.claude.runs, 1);
});
