/**
 * The watch scheduler on its own (#1285 stage 2): a store on a migrated database, a probe the test
 * holds, and the scheduler's own guards — at most four checks of one machine's watches at once, a
 * probe that never answers cut at its deadline, an expired watch ended without probing, a watch
 * checked once however many passes ask, and an event that only makes watches due.
 */
import type { Database } from "bun:sqlite";
import type { WatchProbeResult } from "../src/watches/adapters";
import type { WatchEnding } from "../src/watches/scheduler";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { validateEsmWatchMachine } from "../src/watches/realm";
import { WatchScheduler } from "../src/watches/scheduler";
import { WatchStore } from "../src/watches/store";
import { validateWatchMachine } from "../src/watches/tree";
import { tempDir } from "./support/host";

const open: Database[] = [];
const schedulers: WatchScheduler[] = [];
afterEach(async () => {
  await Promise.all(schedulers.splice(0).map((s) => s.stop()));
  for (const db of open.splice(0)) db.close();
});

const machine = (url: string) => {
  const checked = validateWatchMachine({
    mode: "declarative",
    probe: { adapter: "http", url },
    initial: "pending",
    states: {
      pending: {
        intervalMs: 15_000,
        on: [{ when: { eq: [{ path: "data.body" }, "READY"] }, to: "ready" }],
      },
      ready: { wake: true },
    },
    timeoutMs: 3_600_000,
    maxProbeFailures: 3,
  });
  if (!checked.ok) throw new Error("bad machine");
  return checked.machine;
};

const answer = (url: string, body: string): WatchProbeResult => ({
  adapter: "http",
  ok: true,
  truncated: false,
  elapsedMs: 1,
  data: { url, status: 200, contentType: "text/plain", body },
});

async function setup(
  tasks: number,
  probe: ConstructorParameters<typeof WatchScheduler>[0]["probe"],
  extra: { probeTimeoutMs?: number; machineOf?: (i: number) => string } = {},
) {
  const db = openDatabase(databasePath(join(await tempDir(), "eta.sqlite")));
  applyMigrations(db, loadMigrations());
  open.push(db);
  const store = new WatchStore(db);
  const now = Date.now();
  const ids: string[] = [];
  for (let i = 0; i < tasks; i++) {
    db.query(
      "INSERT INTO task (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
    ).run(`t${i}`, `t${i}`, now, now);
    ids.push(
      store.create({
        taskId: `t${i}`,
        machineId: extra.machineOf?.(i) ?? "m1",
        mode: "declarative",
        summary: `watch ${i}`,
        spec: machine(`http://example.test/${i}`),
        initialState: "pending",
        nextCheckAt: 0,
        expiresAt: now + 3_600_000,
      }).id,
    );
  }
  const ended: WatchEnding[] = [];
  const scheduler = new WatchScheduler({
    store,
    probe,
    ended: (ending) => ended.push(ending),
    warn: () => {},
    ...(extra.probeTimeoutMs === undefined
      ? {}
      : { probeTimeoutMs: extra.probeTimeoutMs }),
  });
  schedulers.push(scheduler);
  return { db, store, scheduler, ended, ids };
}

describe("the watch scheduler", () => {
  it("runs at most four checks of one machine's watches at once, and the rest as slots free", async () => {
    let inFlight = 0;
    let most = 0;
    const releases: (() => void)[] = [];
    const { scheduler, store, ids } = await setup(
      10,
      async (spec) => {
        inFlight++;
        most = Math.max(most, inFlight);
        await new Promise<void>((resolve) => releases.push(resolve));
        inFlight--;
        return answer((spec as { url: string }).url, "PENDING");
      },
      { machineOf: (i) => (i < 9 ? "m1" : "m2") },
    );
    scheduler.start();
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Four of m1's nine, and m2's one: its own pool.
    expect(scheduler.checking("m1")).toBe(4);
    expect(scheduler.checking("m2")).toBe(1);
    for (;;) {
      if (releases.length === 0 && scheduler.checking("m1") === 0) break;
      releases.splice(0).forEach((release) => release());
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(most).toBe(5);
    // Every watch was checked once and is waiting for its next check.
    for (const id of ids)
      expect(store.get(id)!.nextCheckAt).toBeGreaterThan(Date.now());
  });

  it("cuts a probe that never answers at its deadline and counts it as a failure", async () => {
    const { scheduler, store, ids } = await setup(
      1,
      (_spec, _machine, { signal }) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener("abort", () => reject(new Error("aborted"))),
        ),
      { probeTimeoutMs: 50 },
    );
    scheduler.start();
    await scheduler.tick();
    await new Promise((resolve) => setTimeout(resolve, 120));
    const watch = store.get(ids[0]!)!;
    expect(watch.consecutiveFailures).toBe(1);
    expect(watch.lastError).toContain("did not answer within 50 ms");
    expect(watch.lastEffects[0]!.status).toBe("aborted");
  });

  it("ends an expired watch as timed out without probing", async () => {
    let probes = 0;
    const { scheduler, db, ended } = await setup(1, async (spec) => {
      probes++;
      return answer((spec as { url: string }).url, "PENDING");
    });
    db.run("UPDATE task_watch SET expires_at = 1");
    scheduler.start();
    await scheduler.tick();
    expect(probes).toBe(0);
    expect(ended.map((e) => e.end)).toEqual(["timed_out"]);
  });

  it("wakes a watch once, however many passes find it due", async () => {
    const { scheduler, ended } = await setup(1, async (spec) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return answer((spec as { url: string }).url, "READY");
    });
    scheduler.start();
    await Promise.all([scheduler.tick(), scheduler.tick(), scheduler.tick()]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(ended).toHaveLength(1);
    expect(ended[0]!.end).toBe("woken");
    expect(ended[0]!.watch.status).toBe("woken");
  });

  it("an external event makes only the watches it concerns due", async () => {
    let probes: string[] = [];
    const { scheduler, db, store, ids } = await setup(2, async (spec) => {
      probes.push((spec as { url: string }).url);
      return answer((spec as { url: string }).url, "PENDING");
    });
    db.run("UPDATE task_watch SET next_check_at = 9999999999999");
    scheduler.start();
    probes = [];
    expect(
      scheduler.ingestExternalEvent({
        source: "http",
        url: "http://example.test/1",
      }),
    ).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(probes).toEqual(["http://example.test/1"]);
    expect(store.get(ids[0]!)!.nextCheckAt).toBe(9999999999999);
    expect(
      scheduler.ingestExternalEvent({
        source: "github_pr",
        repo: "o/r",
        number: 1,
      }),
    ).toBe(0);
  });

  it("dispatches ended events by ownerKind and cancels dead owners silently via isAlive", async () => {
    const db = openDatabase(databasePath(join(await tempDir(), "eta.sqlite")));
    applyMigrations(db, loadMigrations());
    open.push(db);
    const store = new WatchStore(db);
    const now = Date.now();
    db.query(
      "INSERT INTO task (id, title, created_at, updated_at) VALUES ('t1', 't1', ?, ?)",
    ).run(now, now);

    const taskWatch = store.create({
      taskId: "t1",
      mode: "declarative",
      summary: "task watch",
      spec: machine("http://example.test/task"),
      initialState: "pending",
      nextCheckAt: 0,
      expiresAt: now + 3_600_000,
    });
    const convAlive = store.create({
      ownerKind: "conversation",
      ownerId: "conv-1",
      agentId: "agent-a",
      mode: "declarative",
      summary: "conv watch",
      spec: machine("http://example.test/conv"),
      initialState: "pending",
      nextCheckAt: 0,
      expiresAt: now + 3_600_000,
    });
    const convDead = store.create({
      ownerKind: "conversation",
      ownerId: "conv-deleted",
      agentId: "agent-a",
      mode: "declarative",
      summary: "dead conv watch",
      spec: machine("http://example.test/dead"),
      initialState: "pending",
      nextCheckAt: 0,
      expiresAt: now + 3_600_000,
    });

    const taskEnded: WatchEnding[] = [];
    const convEnded: WatchEnding[] = [];
    let probedDead = false;
    const scheduler = new WatchScheduler({
      store,
      probe: async (spec) => {
        const url = (spec as { url: string }).url;
        if (url.endsWith("/dead")) probedDead = true;
        return answer(url, "READY");
      },
      isAlive: (watch) =>
        watch.ownerKind === "conversation" && watch.ownerId === "conv-deleted"
          ? "Conversation deleted."
          : undefined,
      handlers: {
        task: (ending) => taskEnded.push(ending),
        conversation: (ending) => convEnded.push(ending),
      },
      warn: () => {},
    });
    schedulers.push(scheduler);

    scheduler.start();
    await scheduler.tick();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(taskEnded.map((e) => e.watch.id)).toEqual([taskWatch.id]);
    expect(convEnded.map((e) => e.watch.id)).toEqual([convAlive.id]);
    expect(probedDead).toBe(false);
    expect(store.get(convDead.id)).toMatchObject({
      status: "cancelled",
      lastError: "Conversation deleted.",
    });
  });

  it("keeps fixed intervalMs on healthy declarative ticks, backs off only on probe errors, caps at backoffMaxMs/expiresAt, and resets on recovery", async () => {
    let clock = 1_000_000;
    let mode: "ok" | "fail" = "ok";
    const db = openDatabase(databasePath(join(await tempDir(), "eta.sqlite")));
    applyMigrations(db, loadMigrations());
    open.push(db);
    const store = new WatchStore(db);
    db.query(
      "INSERT INTO task (id, title, created_at, updated_at) VALUES ('t-decl', 't-decl', ?, ?)",
    ).run(clock, clock);
    const declChecked = validateWatchMachine({
      mode: "declarative",
      probe: { adapter: "http", url: "http://example.test/decl" },
      initial: "pending",
      states: {
        pending: {
          intervalMs: 15_000,
          on: [{ when: { eq: [{ path: "data.body" }, "READY"] }, to: "ready" }],
        },
        ready: { wake: true },
      },
      timeoutMs: 3_600_000,
      maxProbeFailures: 5,
    });
    if (!declChecked.ok) throw new Error("bad declarative machine");
    const expiresAt = clock + 100_000;
    const watch = store.create({
      taskId: "t-decl",
      machineId: "m1",
      mode: "declarative",
      summary: "decl backoff",
      spec: declChecked.machine,
      initialState: "pending",
      nextCheckAt: clock + 1,
      expiresAt,
    });
    const scheduler = new WatchScheduler({
      store,
      now: () => clock,
      backoffMaxMs: 90_000,
      probe: async (spec) =>
        mode === "ok"
          ? answer((spec as { url: string }).url, "PENDING")
          : {
              adapter: "http",
              ok: false,
              truncated: false,
              elapsedMs: 1,
              data: null,
              error: "HTTP probe failed",
            },
      warn: () => {},
    });
    schedulers.push(scheduler);
    scheduler.start();
    clock += 1;

    // Healthy ticks always schedule clock + 15_000 (no slowdown).
    for (let i = 0; i < 3; i++) {
      await scheduler.tick();
      const row = store.get(watch.id)!;
      expect(row.consecutiveFailures).toBe(0);
      expect(row.lastError).toBeNull();
      expect(row.nextCheckAt).toBe(clock + 15_000);
      clock = row.nextCheckAt;
    }

    // Consecutive probe errors back off exponentially (2x, 4x) and clamp to backoffMaxMs/expiresAt.
    mode = "fail";
    await scheduler.tick();
    expect(store.get(watch.id)!).toMatchObject({
      status: "active",
      consecutiveFailures: 1,
      lastError: "HTTP probe failed",
      nextCheckAt: clock + 30_000,
    });

    clock += 30_000;
    await scheduler.tick();
    // 15_000 * 4 = 60_000, which exceeds remaining expiresAt so clamps to expiresAt.
    expect(store.get(watch.id)!).toMatchObject({
      status: "active",
      consecutiveFailures: 2,
      nextCheckAt: expiresAt,
    });

    // Extend expiresAt to verify backoffMaxMs cap (90_000) and immediate recovery reset.
    db.query("UPDATE task_watch SET expires_at = ? WHERE id = ?").run(
      clock + 500_000,
      watch.id,
    );
    clock += 60_000;
    await scheduler.tick();
    // 15_000 * 8 = 120_000 -> capped at backoffMaxMs (90_000).
    expect(store.get(watch.id)!).toMatchObject({
      status: "active",
      consecutiveFailures: 3,
      nextCheckAt: clock + 90_000,
    });

    // Next healthy probe resets consecutiveFailures=0, lastError=null, and fixed 15_000 cadence.
    mode = "ok";
    clock += 90_000;
    await scheduler.tick();
    expect(store.get(watch.id)!).toMatchObject({
      status: "active",
      consecutiveFailures: 0,
      lastError: null,
      nextCheckAt: clock + 15_000,
    });

    // A later failure starts fresh at failures=1 -> 2x base (30_000).
    mode = "fail";
    clock += 15_000;
    await scheduler.tick();
    expect(store.get(watch.id)!).toMatchObject({
      status: "active",
      consecutiveFailures: 1,
      nextCheckAt: clock + 30_000,
    });
  });

  it("keeps fixed intervalMs on healthy ESM ticks, backs off on !tick.ok, and resets on recovery", async () => {
    let clock = 2_000_000;
    let shouldFail = false;
    const db = openDatabase(databasePath(join(await tempDir(), "eta.sqlite")));
    applyMigrations(db, loadMigrations());
    open.push(db);
    const store = new WatchStore(db);
    db.query(
      "INSERT INTO task (id, title, created_at, updated_at) VALUES ('t-esm', 't-esm', ?, ?)",
    ).run(clock, clock);
    const esmChecked = validateEsmWatchMachine({
      mode: "esm",
      script: `
        import { http } from "eta:watch";
        export default async function check() {
          const res = await http.get("http://example.test/esm");
          if (res.data === null) throw new Error(res.error ?? "probe failed");
          return res.data.body === "READY" ? { to: "ready" } : { to: "pending" };
        }
      `,
      initial: "pending",
      states: {
        pending: { intervalMs: 15_000 },
        ready: { wake: true },
      },
      timeoutMs: 3_600_000,
      maxProbeFailures: 5,
    });
    if (!esmChecked.ok) {
      throw new Error(JSON.stringify(esmChecked.errors));
    }
    const expiresAt = clock + 500_000;
    const watch = store.create({
      taskId: "t-esm",
      machineId: "m1",
      mode: "esm",
      summary: "esm backoff",
      spec: esmChecked.machine,
      initialState: "pending",
      nextCheckAt: clock + 1,
      expiresAt,
    });
    const scheduler = new WatchScheduler({
      store,
      now: () => clock,
      backoffMaxMs: 90_000,
      probe: async (spec) =>
        shouldFail
          ? {
              adapter: "http",
              ok: false,
              truncated: false,
              elapsedMs: 1,
              data: null,
              error: "ESM boom",
            }
          : answer((spec as { url: string }).url, "PENDING"),
      warn: () => {},
    });
    schedulers.push(scheduler);
    scheduler.start();
    clock += 1;

    // Healthy ticks remain fixed at 15_000.
    await scheduler.tick();
    expect(store.get(watch.id)!).toMatchObject({
      consecutiveFailures: 0,
      nextCheckAt: clock + 15_000,
    });
    clock += 15_000;
    await scheduler.tick();
    expect(store.get(watch.id)!).toMatchObject({
      consecutiveFailures: 0,
      nextCheckAt: clock + 15_000,
    });

    // Consecutive ESM probe failures back off: 30_000, 60_000, capped 90_000.
    shouldFail = true;
    clock += 15_000;
    await scheduler.tick();
    expect(store.get(watch.id)!).toMatchObject({
      consecutiveFailures: 1,
      nextCheckAt: clock + 30_000,
    });

    clock += 30_000;
    await scheduler.tick();
    expect(store.get(watch.id)!).toMatchObject({
      consecutiveFailures: 2,
      nextCheckAt: clock + 60_000,
    });

    clock += 60_000;
    await scheduler.tick();
    expect(store.get(watch.id)!).toMatchObject({
      consecutiveFailures: 3,
      nextCheckAt: clock + 90_000,
    });

    // Recovery resets immediately back to fixed 15_000.
    shouldFail = false;
    clock += 90_000;
    await scheduler.tick();
    expect(store.get(watch.id)!).toMatchObject({
      consecutiveFailures: 0,
      lastError: null,
      nextCheckAt: clock + 15_000,
    });
  });
});
