/**
 * Mode 2 (`esm`) watches in WatchRealm (#1285, sections 3.1 and 3.2):
 * - static validation and zero-side-effect `realm.parses(script)` syntax check;
 * - closed mounts (`eta:watch` and `eta:watch-user` only — forbidden imports fail);
 * - read-only `ctx` and `EffectScope` coverage via the driver-module trick;
 * - 2 s sync timeout (CPU loop killed) and 15 s async AbortController + `realm.kill()` (async hang killed);
 * - 5-call per-tick adapter quota via `authorize`;
 * - `vars` <= 16 KiB persisted in SQLite across ticks and a host restart;
 * - `wait_external` integration: dry-run rejects bad imports / undeclared `to`, short-circuits ready states,
 *   and parks + wakes across a host restart.
 */
import type { Server } from "node:http";
import type { WatchBoardAdapter } from "../src/tasks/watch-realm";
import type { WatchProbe } from "../src/tasks/watch-tree";
import type { Request } from "./support/models";
import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import { TaskStore } from "../src/tasks/store";
import {
  createWatchBoardAdapter,
  dryRunEsmWatch,
  dryRunRoutineWatch,
  runRoutineWatchRealm,
  runWatchRealm,
  validateEsmWatchMachine,
  validateWatchScript,
  WATCH_REALM_ASYNC_TIMEOUT_MS,
  WATCH_REALM_MAX_CALLS,
  WATCH_REALM_SYNC_TIMEOUT_MS,
  WATCH_REALM_VARS_CAP,
} from "../src/tasks/watch-realm";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const baseSpec = (
  script: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  mode: "esm",
  script,
  initial: "waiting",
  states: {
    waiting: { label: "Waiting", intervalMs: 15_000 },
    ready: { label: "Ready", wake: true },
    failed: { label: "Failed", wake: true },
  },
  handoff: "Continue after watch wakes.",
  timeoutMs: 3_600_000,
  onTimeout: "wake",
  maxProbeFailures: 3,
  ...extra,
});

const okHttpProbe =
  (body = "OK"): WatchProbe =>
  async (spec) =>
    spec.adapter === "http"
      ? {
          adapter: "http",
          ok: true,
          truncated: false,
          elapsedMs: 5,
          data: {
            url: spec.url,
            status: 200,
            contentType: "text/plain",
            body,
          },
        }
      : {
          adapter: "github_pr",
          via: "api",
          ok: true,
          truncated: false,
          elapsedMs: 5,
          data: {
            repo: spec.repo,
            number: spec.number,
            title: "PR",
            state: "open",
            draft: false,
            mergeable: true,
            mergeableState: "clean",
            headSha: "abc123",
            url: `https://github.com/${spec.repo}/pull/${spec.number}`,
            summary: {
              total: 1,
              pass: 1,
              fail: 0,
              pending: 0,
              skipping: 0,
              cancel: 0,
            },
            checks: [],
          },
        };

// ---- Unit tests -------------------------------------------------------------------------------

describe("validateEsmWatchMachine", () => {
  it("exports the configured timeout, quota and vars cap defaults", () => {
    expect(WATCH_REALM_SYNC_TIMEOUT_MS).toBe(2_000);
    expect(WATCH_REALM_ASYNC_TIMEOUT_MS).toBe(15_000);
    expect(WATCH_REALM_MAX_CALLS).toBe(5);
    expect(WATCH_REALM_VARS_CAP).toBe(16 * 1024);
  });

  it("rejects syntax errors via realm.parses without running the script", () => {
    const result = validateEsmWatchMachine(
      baseSpec(
        "export default async function check( { return { to: 'ready' };",
      ),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === "syntax")).toBe(true);
    }
  });

  it("rejects states with no wake: true node", () => {
    const result = validateEsmWatchMachine(
      baseSpec("export default () => ({ to: 'waiting' });", {
        states: {
          waiting: { label: "Waiting", intervalMs: 15_000 },
        },
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === "unreachable_wake")).toBe(
        true,
      );
    }
  });

  it("rejects initial vars over 16 KiB", () => {
    const result = validateEsmWatchMachine(
      baseSpec("export default () => ({ to: 'waiting' });", {
        vars: { big: "x".repeat(17 * 1024) },
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === "vars_too_large")).toBe(true);
    }
  });
});

describe("watchRealm isolation, timeouts, quota and vars", () => {
  it("rejects forbidden static and dynamic imports (fs, child_process, llm)", async () => {
    for (const specifier of [
      "node:fs",
      "node:fs/promises",
      "node:child_process",
      "eta:platform",
      "zx",
    ]) {
      const staticRes = await dryRunEsmWatch(
        baseSpec(
          `import x from "${specifier}";\nexport default async () => ({ to: "waiting", vars: { x: Boolean(x) } });`,
        ),
        okHttpProbe(),
      );
      expect(staticRes.ok).toBe(false);
      if (!staticRes.ok) {
        expect(staticRes.errors[0]!.message).toContain("not mounted");
      }

      const dynamicRes = await dryRunEsmWatch(
        baseSpec(
          `export default async () => { await import("${specifier}"); return { to: "waiting" }; };`,
        ),
        okHttpProbe(),
      );
      expect(dynamicRes.ok).toBe(false);
      if (!dynamicRes.ok) {
        expect(dynamicRes.errors[0]!.message).toContain("not mounted");
      }
    }
  });

  it("runs check(ctx) with wrapped github/http adapters, read-only ctx, and EffectScope coverage", async () => {
    const script = `
      import { github, http } from "eta:watch";
      export default async function check({ state, vars, now }) {
        const pr = await github.pr("0xfe-project/eta", 1285);
        const res = await http.get("https://example.com/health");
        return {
          to: "ready",
          label: "All green",
          vars: { ...vars, seen: pr.data.headSha, at: now },
          extract: { body: res.data.body, fromState: state },
        };
      }
    `;
    const checked = validateEsmWatchMachine(baseSpec(script));
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;

    const tick = await runWatchRealm(
      checked.machine,
      "waiting",
      { prev: 1 },
      okHttpProbe("HEALTHY"),
      { now: 1_700_000_000_000 },
    );
    expect(tick.ok).toBe(true);
    if (!tick.ok) return;
    expect(tick.state).toBe("ready");
    expect(tick.wake).toBe(true);
    expect(tick.phaseLabel).toBe("All green");
    expect(tick.moves).toEqual([
      { from: "waiting", to: "ready", label: "All green" },
    ]);
    expect(tick.vars).toEqual({
      prev: 1,
      seen: "abc123",
      at: 1_700_000_000_000,
    });
    expect(tick.extract).toEqual({ body: "HEALTHY", fromState: "waiting" });
    expect(tick.effects).toHaveLength(2);
    expect(tick.effects[0]!.name).toBe("watch.github.pr");
    expect(tick.effects[0]!.status).toBe("ok");
    expect(tick.effects[0]!.detail).toBe("0xfe-project/eta#1285");
    expect(tick.effects[1]!.name).toBe("watch.http.get");
    expect(tick.effects[1]!.status).toBe("ok");
    expect(tick.effects[1]!.detail).toBe("https://example.com/health");
  });

  it("enforces read-only ctx so mutating ctx or ctx.vars throws", async () => {
    const res = await dryRunEsmWatch(
      baseSpec(
        `export default async function check(ctx) {
          ctx.vars.mutated = true;
          return { to: "waiting" };
        }`,
      ),
      okHttpProbe(),
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors[0]!.code).toBe("runtime_error");
    }
  });

  it("kills a synchronous CPU loop at the sync timeout", async () => {
    const checked = validateEsmWatchMachine(
      baseSpec(`export default function check() { while (true) {} }`),
    );
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;

    const started = Date.now();
    const tick = await runWatchRealm(
      checked.machine,
      "waiting",
      {},
      okHttpProbe(),
      { syncTimeoutMs: 120, asyncTimeoutMs: 2_000 },
    );
    const elapsed = Date.now() - started;

    expect(tick.ok).toBe(false);
    if (!tick.ok) {
      expect(tick.code).toBe("timeout");
      expect(tick.timedOut).toBe(true);
    }
    expect(elapsed).toBeLessThan(1_500);
  });

  it("kills an async hang with AbortController + realm.kill() and seals in-flight effects", async () => {
    let signalAborted = false;
    const hangingProbe: WatchProbe = (_spec, options) =>
      new Promise((_resolve, reject) => {
        options.signal?.addEventListener(
          "abort",
          () => {
            signalAborted = true;
            reject(new Error("aborted"));
          },
          { once: true },
        );
      });

    const checked = validateEsmWatchMachine(
      baseSpec(`
        import { http } from "eta:watch";
        export default async function check() {
          await http.get("https://example.com/hang");
          return { to: "ready" };
        }
      `),
    );
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;

    const started = Date.now();
    const tick = await runWatchRealm(
      checked.machine,
      "waiting",
      {},
      hangingProbe,
      { syncTimeoutMs: 1_000, asyncTimeoutMs: 150 },
    );
    const elapsed = Date.now() - started;

    expect(tick.ok).toBe(false);
    if (!tick.ok) {
      expect(tick.code).toBe("timeout");
      expect(tick.timedOut).toBe(true);
      expect(tick.effects.some((e) => e.status === "aborted")).toBe(true);
    }
    expect(signalAborted).toBe(true);
    expect(elapsed).toBeLessThan(1_500);
  });

  it("kills a never-settling promise with no adapter calls", async () => {
    const checked = validateEsmWatchMachine(
      baseSpec(
        `export default async function check() { await new Promise(() => {}); return { to: "ready" }; }`,
      ),
    );
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;

    const tick = await runWatchRealm(
      checked.machine,
      "waiting",
      {},
      okHttpProbe(),
      { syncTimeoutMs: 1_000, asyncTimeoutMs: 120 },
    );
    expect(tick.ok).toBe(false);
    if (!tick.ok) {
      expect(tick.code).toBe("timeout");
      expect(tick.timedOut).toBe(true);
    }
  });

  it("enforces the 5-call per-tick adapter quota via authorize", async () => {
    let calls = 0;
    const countingProbe: WatchProbe = async (spec, opts) => {
      calls += 1;
      return okHttpProbe(`hit-${calls}`)(spec, opts);
    };

    // Exactly 5 calls succeed.
    const fiveScript = `
      import { http } from "eta:watch";
      export default async function check() {
        for (let i = 0; i < 5; i++) {
          await http.get("https://example.com/" + i);
        }
        return { to: "waiting", vars: { count: 5 } };
      }
    `;
    const five = await dryRunEsmWatch(baseSpec(fiveScript), countingProbe);
    expect(five.ok).toBe(true);
    expect(calls).toBe(5);
    if (five.ok) {
      expect(five.effects).toHaveLength(5);
      expect(five.effects.every((e) => e.status === "ok")).toBe(true);
    }

    // A 6th call in one tick is refused by authorize and recorded as blocked.
    calls = 0;
    const sixScript = `
      import { http } from "eta:watch";
      export default async function check() {
        for (let i = 0; i < 6; i++) {
          await http.get("https://example.com/" + i);
        }
        return { to: "waiting" };
      }
    `;
    const six = await dryRunEsmWatch(baseSpec(sixScript), countingProbe);
    expect(six.ok).toBe(false);
    expect(calls).toBe(5);
    if (!six.ok) {
      expect(six.errors[0]!.message).toContain("quota exceeded");
      expect(six.effects?.filter((e) => e.status === "ok")).toHaveLength(5);
      expect(six.effects?.filter((e) => e.status === "blocked")).toHaveLength(
        1,
      );
    }
  });

  it("rejects returned `to` values outside declared states and vars over 16 KiB", async () => {
    const badTo = await dryRunEsmWatch(
      baseSpec(`export default async () => ({ to: "nonexistent" });`),
      okHttpProbe(),
    );
    expect(badTo.ok).toBe(false);
    if (!badTo.ok) {
      expect(badTo.errors[0]!.code).toBe("invalid_return");
      expect(badTo.errors[0]!.message).toContain("nonexistent");
    }

    const bigVars = await dryRunEsmWatch(
      baseSpec(
        `export default async () => ({ to: "waiting", vars: { pad: "a".repeat(17 * 1024) } });`,
      ),
      okHttpProbe(),
    );
    expect(bigVars.ok).toBe(false);
    if (!bigVars.ok) {
      expect(bigVars.errors[0]!.code).toBe("vars_too_large");
    }
  });

  it('exposes read-only board adapter on "eta:watch" and never exports eta', async () => {
    const db = openDatabase(":memory:");
    applyMigrations(db, loadMigrations());
    const store = new TaskStore(db);
    const now = Date.parse("2026-12-17T00:00:00Z");

    const t1 = store.create({
      title: "Review PR #1500",
      description:
        "Token ghp_secret1234567890abcdef and PR https://github.com/0xfe-project/eta/pull/1500",
      status: "in_review",
    });
    store.record(
      t1.id,
      "comment",
      { kind: "agent", agentId: "a1" },
      { body: "First comment" },
    );
    store.record(
      t1.id,
      "comment",
      { kind: "agent", agentId: "a1" },
      {
        body: "Final summary: check https://github.com/0xfe-project/eta/pull/1501",
      },
    );

    const t2 = store.create({
      title: "Archived review task",
      description: "https://github.com/0xfe-project/eta/pull/1502",
      status: "in_review",
    });
    store.archive(t2.id, "user", { kind: "user", agentId: null }, {});

    const t3 = store.create({
      title: "Long done task",
      description: `${"x".repeat(4_500)}\nhttps://github.com/0xfe-project/eta/pull/1503`,
      status: "done",
    });

    db.query("UPDATE task SET updated_at = ? WHERE id = ?").run(
      now - 3 * 86_400_000,
      t1.id,
    );
    db.query("UPDATE task SET updated_at = ? WHERE id = ?").run(
      now - 4 * 86_400_000,
      t2.id,
    );
    db.query("UPDATE task SET updated_at = ? WHERE id = ?").run(
      now - 60_000,
      t3.id,
    );

    const board = createWatchBoardAdapter(store);

    const inspectRes = await dryRunRoutineWatch(
      {
        script: `
          import * as watchMod from "eta:watch";
          const { board } = watchMod;
          export default async function check({ now }) {
            const keys = Object.keys(watchMod).sort();
            const hasEta = "eta" in watchMod || watchMod.eta !== undefined;
            const inReview = await board.listTasks({ status: "in_review" });
            const archivedOnly = await board.listTasks({ archived: true });
            const byNum = await board.getTask(${t3.number});
            const missing = await board.getTask(99999);
            let mutateThrew = false;
            try {
              inReview[0].title = "hacked";
            } catch {
              mutateThrew = true;
            }
            let arrayMutateThrew = false;
            try {
              inReview[0].prUrls.push("https://evil.example/pull/1");
            } catch {
              arrayMutateThrew = true;
            }
            return {
              trigger: true,
              payload: {
                keys,
                hasEta,
                inReview,
                archivedCount: archivedOnly.length,
                archivedFlag: archivedOnly[0].archived,
                byNumPrUrls: byNum.prUrls,
                byNumHasUrlInText: byNum.text.includes("https://github.com/0xfe-project/eta/pull/1503"),
                missing,
                mutateThrew,
                arrayMutateThrew,
                now,
              },
            };
          }
        `,
      },
      okHttpProbe(),
      { board, now },
    );

    expect(inspectRes.ok).toBe(true);
    if (!inspectRes.ok) return;
    const payload = inspectRes.payload as {
      keys: string[];
      hasEta: boolean;
      inReview: Array<{
        id: string;
        number: number;
        title: string;
        status: string;
        description: string;
        lastSummary: string | null;
        prUrls: string[];
        text: string;
        archived: boolean;
      }>;
      archivedCount: number;
      archivedFlag: boolean;
      byNumPrUrls: string[];
      byNumHasUrlInText: boolean;
      missing: null;
      mutateThrew: boolean;
      arrayMutateThrew: boolean;
      now: number;
    };
    expect(payload.keys).toEqual(["board", "ctx", "github", "http"]);
    expect(payload.hasEta).toBe(false);
    expect(payload.inReview).toHaveLength(1);
    expect(payload.inReview[0]!).toMatchObject({
      id: t1.id,
      number: t1.number,
      title: "Review PR #1500",
      status: "in_review",
      lastSummary:
        "Final summary: check https://github.com/0xfe-project/eta/pull/1501",
      prUrls: [
        "https://github.com/0xfe-project/eta/pull/1500",
        "https://github.com/0xfe-project/eta/pull/1501",
      ],
      archived: false,
    });
    expect(payload.inReview[0]!.description).not.toContain(
      "ghp_secret1234567890abcdef",
    );
    expect(payload.inReview[0]!.description).toContain("[redacted]");
    expect(payload.archivedCount).toBe(1);
    expect(payload.archivedFlag).toBe(true);
    expect(payload.byNumPrUrls).toEqual([
      "https://github.com/0xfe-project/eta/pull/1503",
    ]);
    expect(payload.byNumHasUrlInText).toBe(true);
    expect(payload.missing).toBeNull();
    expect(payload.mutateThrew).toBe(true);
    expect(payload.arrayMutateThrew).toBe(true);
    expect(payload.now).toBe(now);

    // board calls count toward WATCH_REALM_MAX_CALLS (6th call is blocked).
    const quotaRes = await dryRunRoutineWatch(
      {
        script: `
          import { board } from "eta:watch";
          export async function check() {
            for (let i = 0; i < 6; i++) {
              await board.listTasks({ limit: 1 });
            }
            return { trigger: false };
          }
        `,
      },
      okHttpProbe(),
      { board },
    );
    expect(quotaRes.ok).toBe(false);
    if (!quotaRes.ok) {
      expect(quotaRes.errors[0]!.message).toContain("quota exceeded");
      expect(quotaRes.effects?.filter((e) => e.status === "ok")).toHaveLength(
        5,
      );
      expect(
        quotaRes.effects?.filter((e) => e.status === "blocked"),
      ).toHaveLength(1);
    }

    // Hanging board adapter is killed at asyncTimeoutMs.
    const hangingBoard: WatchBoardAdapter = {
      listTasks: () => new Promise(() => {}),
      getTask: () => null,
    };
    const timeoutRes = await runRoutineWatchRealm(
      `import { board } from "eta:watch";
       export default async function check() {
         await board.listTasks();
         return { trigger: false };
       }`,
      {},
      okHttpProbe(),
      { board: hangingBoard, syncTimeoutMs: 500, asyncTimeoutMs: 100 },
    );
    expect(timeoutRes.ok).toBe(false);
    if (!timeoutRes.ok) {
      expect(timeoutRes.code).toBe("timeout");
      expect(timeoutRes.timedOut).toBe(true);
    }

    db.close();
  });

  it("validates routine watch script imports, syntax, named exports, and vars cap", async () => {
    expect(
      validateWatchScript(
        'import fs from "node:fs"; export default () => ({ trigger: false });',
      ),
    ).toMatchObject({ ok: false, code: "forbidden_import" });
    expect(
      validateWatchScript("export default async function ( { return {};"),
    ).toMatchObject({ ok: false, code: "syntax" });
    expect(
      validateWatchScript(
        'import { board } from "eta:watch"; export async function check() { return { trigger: false }; }',
      ),
    ).toMatchObject({ ok: true });

    const namedDry = await dryRunRoutineWatch(
      {
        script: `
          export async function check({ vars }) {
            return { trigger: false, vars: { count: (vars.count ?? 0) + 1 } };
          }
        `,
        vars: { count: 2 },
      },
      okHttpProbe(),
    );
    expect(namedDry).toMatchObject({
      ok: true,
      trigger: false,
      vars: { count: 3 },
    });

    const badReturn = await dryRunRoutineWatch(
      { script: `export default async () => ({ trigger: "yes" });` },
      okHttpProbe(),
    );
    expect(badReturn.ok).toBe(false);
    if (!badReturn.ok) {
      expect(badReturn.errors[0]!.code).toBe("invalid_return");
    }

    const oversizedVars = await dryRunRoutineWatch(
      {
        script: `export default async () => ({ trigger: false, vars: { pad: "x".repeat(17 * 1024) } });`,
      },
      okHttpProbe(),
    );
    expect(oversizedVars.ok).toBe(false);
    if (!oversizedVars.ok) {
      expect(oversizedVars.errors[0]!.code).toBe("vars_too_large");
    }
  });
});

// ---- End-to-end integration tests (wait_external, ticks, and host restart) --------------------

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

async function outsideWorld(body = "STEP_0") {
  const state = { body, hits: 0 };
  const server = createServer((_request, response) => {
    state.hits++;
    response.writeHead(200, { "content-type": "text/plain" });
    response.end(state.body);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}/status`,
    state,
    set: (next: string) => {
      state.body = next;
    },
  };
}

const isRun = (request: Request): boolean =>
  request.system.includes("In this task you are");

const WAKE = "Your external wait on task";

describe("mode: esm wired into wait_external and WatchScheduler", () => {
  it("persists vars across ticks and a host restart, then wakes the same session", async () => {
    const outside = await outsideWorld("BOOTING");
    const dataDir = await tempDir("eta-watch-esm-restart-");

    const script = `
      import { http } from "eta:watch";
      export default async function check({ vars }) {
        const res = await http.get(${JSON.stringify(outside.url)});
        const ticks = (vars.ticks ?? 0) + 1;
        const seen = [...(vars.seen ?? []), res.data.body];
        if (res.data.body === "READY") {
          return {
            to: "ready",
            label: "Ready after " + ticks + " ticks",
            vars: { ticks, seen },
            extract: { ticks, seen },
          };
        }
        return {
          to: "waiting",
          label: "Tick " + ticks + ": " + res.data.body,
          vars: { ticks, seen },
        };
      }
    `;

    // Host 1: executor calls wait_external with mode: "esm" and parks.
    const { models: models1 } = scriptedModels((request) => {
      if (!isRun(request)) return say("ok");
      if (request.lastRole === "toolResult") {
        return say("Parked on esm watch.");
      }
      return call("wait_external", {
        summary: "the esm deploy check",
        watch: baseSpec(script, { vars: { ticks: 0, seen: [] } }),
      });
    });

    const w1 = await world({ models: models1, captain: false, dataDir });
    const ada = await w1.agent("Ada");
    const project = await w1.project();
    const group = await w1.group(project.id, [ada.id], "esm-deploys");
    await w1.watch(group.id);

    const task = w1.host.product.board.create(
      {
        title: "Deploy with esm watch",
        description: "Wait for deploy via esm script",
        status: "todo",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );

    await until(() => {
      const watches = w1.host.product.watches.store.ofTask(task.id);
      const runs = w1.host.db
        .query<{ status: string }, [string]>(
          "SELECT status FROM task_run WHERE task_id = ?",
        )
        .all(task.id);
      return (
        runs.length === 1 &&
        runs[0]!.status === "completed" &&
        watches.some((w) => w.status === "active")
      );
    });

    // Dry-run already ran tick 1 ("BOOTING") and stored vars in SQLite.
    const [afterPark] = w1.host.product.watches.store.ofTask(task.id);
    expect(afterPark!.mode).toBe("esm");
    expect(afterPark!.vars).toEqual({ ticks: 1, seen: ["BOOTING"] });

    // Tick 2 before restart: outside moves to "WARMING".
    outside.set("WARMING");
    w1.host.db.run(
      "UPDATE task_watch SET next_check_at = 0 WHERE status = 'active'",
    );
    await w1.host.product.watches.scheduler.tick();

    const [afterTick2] = w1.host.product.watches.store.ofTask(task.id);
    expect(afterTick2!.status).toBe("active");
    expect(afterTick2!.vars).toEqual({
      ticks: 2,
      seen: ["BOOTING", "WARMING"],
    });
    expect(afterTick2!.phaseLabel).toBe("Tick 2: WARMING");

    const firstSessionId = w1.host.db
      .query<{ session_id: string }, [string]>(
        "SELECT session_id FROM task_run WHERE task_id = ?",
      )
      .get(task.id)!.session_id;

    // Shut down Host 1 completely.
    await w1.host.close();

    // Host 2: restart against the same dataDir / SQLite database.
    outside.set("READY");
    const { models: models2, requests: requests2 } = scriptedModels(
      (request) => {
        if (!isRun(request)) return say("ok");
        if (request.last.includes(WAKE)) {
          return call("finish_task", { summary: "ESM watch woke cleanly." });
        }
        return say("ok");
      },
    );

    const w2 = await world({ models: models2, captain: false, dataDir });

    // Trigger the due check on the restarted host.
    w2.host.db.run(
      "UPDATE task_watch SET next_check_at = 0 WHERE status = 'active'",
    );
    await w2.host.product.watches.scheduler.tick();

    await until(
      () => w2.host.product.board.detail(task.id)!.status === "in_review",
    );

    const [afterRestart] = w2.host.product.watches.store.ofTask(task.id);
    expect(afterRestart!.status).toBe("woken");
    expect(afterRestart!.currentState).toBe("ready");
    expect(afterRestart!.vars).toEqual({
      ticks: 3,
      seen: ["BOOTING", "WARMING", "READY"],
    });
    expect(afterRestart!.lastResult).toEqual({
      data: { ticks: 3, seen: ["BOOTING", "WARMING", "READY"] },
    });

    // Same session was resumed and wake message includes the extracted data.
    const runsAfter = w2.host.db
      .query<{ session_id: string; status: string }, [string]>(
        "SELECT session_id, status FROM task_run WHERE task_id = ? ORDER BY created_at, rowid",
      )
      .all(task.id);
    expect(runsAfter).toHaveLength(2);
    expect(runsAfter[1]!.session_id).toBe(firstSessionId);
    const wakeTurn = requests2.find(
      (r) => isRun(r) && r.lastRole === "user" && r.last.includes(WAKE),
    );
    expect(wakeTurn?.last).toContain("WARMING");
    expect(wakeTurn?.last).toContain("READY");
  });

  it("wait_external rejects forbidden imports and undeclared `to` in dry-run so the live run can self-heal", async () => {
    const outside = await outsideWorld("READY");
    let attempt = 0;
    const errorsSeen: string[] = [];

    const { models } = scriptedModels((request) => {
      if (!isRun(request)) return say("ok");
      if (request.lastRole === "toolResult") {
        if (request.last.startsWith("The watch was not kept")) {
          errorsSeen.push(request.last);
        } else if (request.last.startsWith("Nothing to wait for")) {
          return call("finish_task", { summary: "Short-circuited on ready." });
        }
      }
      attempt += 1;
      if (attempt === 1) {
        return call("wait_external", {
          summary: "bad import",
          watch: baseSpec(
            `import fs from "node:fs"; export default () => ({ to: "waiting" });`,
          ),
        });
      }
      if (attempt === 2) {
        return call("wait_external", {
          summary: "bad state",
          watch: baseSpec(`export default () => ({ to: "ghost" });`),
        });
      }
      return call("wait_external", {
        summary: "good esm watch",
        watch: baseSpec(
          `import { http } from "eta:watch";
           export default async function check() {
             const res = await http.get(${JSON.stringify(outside.url)});
             return { to: "ready", extract: { body: res.data.body } };
           }`,
        ),
      });
    });

    const w = await world({ models, captain: false });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "esm-heal");
    await w.watch(group.id);

    const task = w.host.product.board.create(
      {
        title: "Self-healing esm watch",
        description: "Fix bad watch on dry-run",
        status: "todo",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );

    await until(
      () => w.host.product.board.detail(task.id)!.status === "in_review",
    );

    expect(errorsSeen).toHaveLength(2);
    expect(errorsSeen[0]).toContain("not mounted");
    expect(errorsSeen[1]).toContain("ghost");
    // Short-circuited on ready: no watch row was kept.
    expect(w.host.product.watches.store.ofTask(task.id)).toHaveLength(0);
  });
});
