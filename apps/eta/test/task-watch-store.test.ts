/**
 * The task watch store (#1285): a watch is created active, ends once, and of two that try to end it
 * at the same time one wins; a task has at most one active watch; what a watch carries between
 * checks is capped at 16 KiB. Two stores on two connections to one database file stand in for two
 * parts of the host (the scheduler, a comment) racing for the same watch.
 */
import type { Database } from "bun:sqlite";
import type { NewWatch } from "../src/watches/store";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import {
  WATCH_CHECKPOINT_CAP,
  WatchError,
  WatchStore,
} from "../src/watches/store";
import { tempDir } from "./support/host";

const open: Database[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

/** Two connections to one migrated database file, with a task `t` and a task `u`. */
async function databases(): Promise<[Database, Database]> {
  const path = databasePath(join(await tempDir(), "eta.sqlite"));
  const a = openDatabase(path);
  applyMigrations(a, loadMigrations());
  const b = openDatabase(path);
  open.push(a, b);
  const now = Date.now();
  for (const id of ["t", "u"])
    a.query(
      "INSERT INTO task (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
    ).run(id, id, now, now);
  return [a, b];
}

const asked = (over: Partial<NewWatch> = {}): NewWatch => ({
  taskId: "t",
  runId: "run-1",
  machineId: "local",
  mode: "declarative",
  summary: "Waiting for CI on #12",
  handoff: "Merge when green",
  spec: { initial: "pending", states: { pending: {}, green: { wake: true } } },
  initialState: "pending",
  phaseLabel: "CI running",
  nextCheckAt: 1_000,
  expiresAt: 100_000,
  ...over,
});

/** A JSON object whose stored form is exactly `bytes` long. */
const varsOf = (bytes: number) => ({
  x: "a".repeat(bytes - '{"x":""}'.length),
});

const caught = (fn: () => unknown): WatchError => {
  try {
    fn();
  } catch (error) {
    if (error instanceof WatchError) return error;
    throw error;
  }
  throw new Error("did not throw");
};

describe("task watch store", () => {
  it("creates an active watch and reads it back as it was asked", async () => {
    const [db] = await databases();
    const store = new WatchStore(db);
    const watch = store.create(asked({ vars: { attempt: 1 } }));
    expect(watch).toMatchObject({
      taskId: "t",
      runId: "run-1",
      machineId: "local",
      mode: "declarative",
      status: "active",
      summary: "Waiting for CI on #12",
      handoff: "Merge when green",
      spec: { initial: "pending" },
      currentState: "pending",
      phaseLabel: "CI running",
      vars: { attempt: 1 },
      history: [],
      lastEffects: [],
      lastError: null,
      consecutiveFailures: 0,
      consecutiveTimeouts: 0,
      nextCheckAt: 1_000,
      expiresAt: 100_000,
      finishedAt: null,
    });
    expect(store.activeOf("t")?.id).toBe(watch.id);
    expect(store.ofTask("t").map((w) => w.id)).toEqual([watch.id]);
  });

  describe("one active watch per task", () => {
    it("refuses a second active watch of a task, from either connection", async () => {
      const [a, b] = await databases();
      new WatchStore(a).create(asked());
      const error = caught(() => new WatchStore(b).create(asked()));
      expect(error.code).toBe("active_exists");
      expect(new WatchStore(a).ofTask("t")).toHaveLength(1);
    });

    it("lets another task have its own, and the task a new one once the last has ended", async () => {
      const [db] = await databases();
      const store = new WatchStore(db);
      const first = store.create(asked());
      store.create(asked({ taskId: "u" }));
      expect(store.finish(first.id, "woken")?.status).toBe("woken");
      const second = store.create(asked());
      expect(store.activeOf("t")?.id).toBe(second.id);
      expect(store.ofTask("t").map((w) => w.status)).toEqual([
        "woken",
        "active",
      ]);
    });
  });

  describe("ending is a compare-and-set", () => {
    it.each([
      ["woken", "cancelled"],
      ["timed_out", "woken"],
      ["failed", "timed_out"],
      ["cancelled", "failed"],
    ] as const)(
      "of %s and %s at once, the first wins and the second is told it lost",
      async (first, second) => {
        const [a, b] = await databases();
        const scheduler = new WatchStore(a);
        const comment = new WatchStore(b);
        const watch = scheduler.create(asked());
        // Both saw it active before either wrote.
        expect(scheduler.get(watch.id)?.status).toBe("active");
        expect(comment.get(watch.id)?.status).toBe("active");
        const won = scheduler.finish(watch.id, first, {
          currentState: "green",
        });
        const lost = comment.finish(watch.id, second, {
          lastError: "too late",
        });
        expect(won?.status).toBe(first);
        expect(lost).toBeUndefined();
        const after = comment.get(watch.id)!;
        expect(after).toMatchObject({
          status: first,
          currentState: "green",
          lastError: null,
        });
        expect(after.finishedAt).not.toBeNull();
      },
    );

    it("lets exactly one of many concurrent finishers win", async () => {
      const [a, b] = await databases();
      const stores = [a, b, a, b].map((db) => new WatchStore(db));
      const watch = stores[0]!.create(asked());
      const ends = ["woken", "timed_out", "failed", "cancelled"] as const;
      const results = await Promise.all(
        stores.map(async (store, i) => store.finish(watch.id, ends[i]!)),
      );
      expect(results.filter((r) => r !== undefined)).toHaveLength(1);
    });

    it("drops a check that lands after the watch ended", async () => {
      const [a, b] = await databases();
      const watch = new WatchStore(a).create(asked());
      expect(new WatchStore(b).cancelOf("t", "user commented")).toMatchObject({
        status: "cancelled",
        lastError: "user commented",
      });
      expect(
        new WatchStore(a).checkpoint(watch.id, {
          currentState: "green",
          consecutiveFailures: 1,
        }),
      ).toBeUndefined();
      expect(new WatchStore(a).get(watch.id)).toMatchObject({
        status: "cancelled",
        currentState: "pending",
        consecutiveFailures: 0,
      });
      expect(new WatchStore(a).cancelOf("t")).toBeUndefined();
    });

    it("never moves an ended watch to another end, nor back to active", async () => {
      const [db] = await databases();
      const store = new WatchStore(db);
      const watch = store.create(asked());
      store.finish(watch.id, "failed");
      expect(store.finish(watch.id, "woken")).toBeUndefined();
      expect(caught(() => store.finish(watch.id, "active" as never)).code).toBe(
        "invalid",
      );
      expect(store.get(watch.id)?.status).toBe("failed");
    });
  });

  describe("checkpoints", () => {
    it("writes only what a check names, while the watch is active", async () => {
      const [db] = await databases();
      const store = new WatchStore(db);
      const watch = store.create(asked({ vars: { keep: true } }));
      const transition = {
        from: "pending",
        to: "running",
        label: "Tests",
        at: 5,
      };
      const effect = {
        name: "github.pr",
        at: { identifier: "watch.mjs", line: 3, column: 9 },
        status: "ok" as const,
        ms: 12,
        detail: "#12",
      };
      const next = store.checkpoint(watch.id, {
        currentState: "running",
        phaseLabel: "Tests",
        history: [transition],
        lastEffects: [effect],
        consecutiveFailures: 2,
        nextCheckAt: 31_000,
      });
      expect(next).toMatchObject({
        status: "active",
        currentState: "running",
        phaseLabel: "Tests",
        vars: { keep: true },
        history: [transition],
        lastEffects: [effect],
        consecutiveFailures: 2,
        consecutiveTimeouts: 0,
        nextCheckAt: 31_000,
      });
      expect(
        store.checkpoint(watch.id, { lastError: null })?.lastError,
      ).toBeNull();
    });

    it("refuses a negative or fractional count", async () => {
      const [db] = await databases();
      const store = new WatchStore(db);
      const watch = store.create(asked());
      expect(
        caught(() => store.checkpoint(watch.id, { consecutiveFailures: -1 }))
          .code,
      ).toBe("invalid");
      expect(
        caught(() => store.checkpoint(watch.id, { consecutiveTimeouts: 1.5 }))
          .code,
      ).toBe("invalid");
    });
  });

  describe("16 KiB caps", () => {
    it("takes vars of exactly the cap and refuses one byte more at creation", async () => {
      const [db] = await databases();
      const store = new WatchStore(db);
      const over = caught(() =>
        store.create(asked({ vars: varsOf(WATCH_CHECKPOINT_CAP + 1) })),
      );
      expect(over.code).toBe("too_large");
      expect(over.message).toMatch(/16385 bytes/);
      expect(store.ofTask("t")).toEqual([]);
      const watch = store.create(asked({ vars: varsOf(WATCH_CHECKPOINT_CAP) }));
      expect(JSON.stringify(watch.vars)).toHaveLength(WATCH_CHECKPOINT_CAP);
    });

    it("counts bytes, not characters", async () => {
      const [db] = await databases();
      const store = new WatchStore(db);
      // 6 000 three-byte characters: 6 000 long, 18 000 bytes.
      const error = caught(() =>
        store.create(asked({ vars: { x: "界".repeat(6_000) } })),
      );
      expect(error.code).toBe("too_large");
    });

    it.each(["vars", "history", "lastEffects"] as const)(
      "refuses a checkpoint whose %s is over the cap, and writes none of it",
      async (field) => {
        const [db] = await databases();
        const store = new WatchStore(db);
        const watch = store.create(asked());
        const big =
          field === "vars"
            ? varsOf(WATCH_CHECKPOINT_CAP + 1)
            : [{ x: "a".repeat(WATCH_CHECKPOINT_CAP) }];
        const error = caught(() =>
          store.checkpoint(watch.id, {
            currentState: "running",
            [field]: big,
          }),
        );
        expect(error.code).toBe("too_large");
        expect(store.get(watch.id)).toMatchObject({
          currentState: "pending",
          vars: {},
          history: [],
          lastEffects: [],
        });
      },
    );

    it("refuses an over-cap final checkpoint, and the watch stays active", async () => {
      const [db] = await databases();
      const store = new WatchStore(db);
      const watch = store.create(asked());
      expect(
        caught(() =>
          store.finish(watch.id, "woken", {
            vars: varsOf(WATCH_CHECKPOINT_CAP + 1),
          }),
        ).code,
      ).toBe("too_large");
      expect(store.get(watch.id)?.status).toBe("active");
    });

    it("refuses vars that are not a JSON object", async () => {
      const [db] = await databases();
      const store = new WatchStore(db);
      expect(
        caught(() => store.create(asked({ vars: [] as never }))).code,
      ).toBe("invalid");
      const cyclic: Record<string, unknown> = {};
      cyclic.self = cyclic;
      expect(caught(() => store.create(asked({ vars: cyclic }))).code).toBe(
        "invalid",
      );
    });
  });

  describe("due and recovery", () => {
    it("lists the active watches whose check is due or that expired, soonest first", async () => {
      const [db] = await databases();
      const store = new WatchStore(db);
      const later = store.create(asked({ nextCheckAt: 5_000 }));
      const soon = store.create(asked({ taskId: "u", nextCheckAt: 2_000 }));
      expect(store.due(1_000)).toEqual([]);
      expect(store.due(2_000).map((w) => w.id)).toEqual([soon.id]);
      expect(store.due(9_000).map((w) => w.id)).toEqual([soon.id, later.id]);
      expect(store.due(9_000, 1).map((w) => w.id)).toEqual([soon.id]);
      store.finish(soon.id, "woken");
      expect(store.due(9_000).map((w) => w.id)).toEqual([later.id]);
    });

    it("counts a watch past its expiry as due even when its next check is later", async () => {
      const [db] = await databases();
      const store = new WatchStore(db);
      const watch = store.create(
        asked({ nextCheckAt: 50_000, expiresAt: 3_000 }),
      );
      expect(store.due(3_000).map((w) => w.id)).toEqual([watch.id]);
    });

    it("finds every active watch again on a fresh connection, where it was", async () => {
      const [a, b] = await databases();
      const before = new WatchStore(a);
      const going = before.create(asked({ vars: { sha: "abc" } }));
      before.checkpoint(going.id, {
        currentState: "running",
        vars: { sha: "def" },
        consecutiveFailures: 1,
      });
      const ended = before.create(asked({ taskId: "u" }));
      before.finish(ended.id, "timed_out");
      a.close();
      open.splice(open.indexOf(a), 1);
      const after = new WatchStore(b).recover();
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({
        id: going.id,
        status: "active",
        currentState: "running",
        vars: { sha: "def" },
        consecutiveFailures: 1,
      });
    });
  });

  describe("host-level owners, dedupeKey, caps, and cascade cancel", () => {
    it("supports conversation watches, atomic dedupeKey replacement, and active caps", async () => {
      const [db] = await databases();
      const store = new WatchStore(db);

      const first = store.createOrReplace({
        ownerKind: "conversation",
        ownerId: "conv-1",
        agentId: "ada",
        dedupeKey: "pr:1536",
        mode: "declarative",
        summary: "PR #1536 first",
        spec: {
          initial: "pending",
          states: { pending: {}, green: { wake: true } },
        },
        initialState: "pending",
        nextCheckAt: 1_000,
        expiresAt: 100_000,
      });
      expect(first.replaced).toBeUndefined();
      expect(first.watch).toMatchObject({
        ownerKind: "conversation",
        ownerId: "conv-1",
        taskId: null,
        agentId: "ada",
        dedupeKey: "pr:1536",
        notifyOnTimeout: false,
      });

      // Another agent in the same conversation can share the same dedupeKey independently.
      const otherAgent = store.createOrReplace({
        ownerKind: "conversation",
        ownerId: "conv-1",
        agentId: "bea",
        dedupeKey: "pr:1536",
        maxActiveForOwner: 2,
        mode: "declarative",
        summary: "PR #1536 Bea",
        spec: {
          initial: "pending",
          states: { pending: {}, green: { wake: true } },
        },
        initialState: "pending",
        nextCheckAt: 1_000,
        expiresAt: 100_000,
      });
      expect(otherAgent.replaced).toBeUndefined();

      // At cap (2 active in conv-1), replacing an existing dedupeKey still succeeds atomically.
      const replaced = store.createOrReplace({
        ownerKind: "conversation",
        ownerId: "conv-1",
        agentId: "ada",
        dedupeKey: "pr:1536",
        maxActiveForOwner: 2,
        mode: "declarative",
        summary: "PR #1536 second",
        spec: {
          initial: "pending",
          states: { pending: {}, green: { wake: true } },
        },
        initialState: "pending",
        nextCheckAt: 2_000,
        expiresAt: 100_000,
      });
      expect(replaced.replaced?.id).toBe(first.watch.id);
      expect(store.get(first.watch.id)).toMatchObject({
        status: "cancelled",
        lastError: "Replaced by a newer watch with the same dedupeKey.",
      });
      expect(store.activeForOwner("conversation", "conv-1")).toHaveLength(2);

      // Adding a brand new watch over the cap throws limit_exceeded.
      const overflow = caught(() =>
        store.createOrReplace({
          ownerKind: "conversation",
          ownerId: "conv-1",
          agentId: "ada",
          dedupeKey: "pr:9999",
          maxActiveForOwner: 2,
          mode: "declarative",
          summary: "PR #9999",
          spec: {
            initial: "pending",
            states: { pending: {}, green: { wake: true } },
          },
          initialState: "pending",
          nextCheckAt: 2_000,
          expiresAt: 100_000,
        }),
      );
      expect(overflow.code).toBe("limit_exceeded");

      // Cascade cancel without physical row deletion.
      const cancelledMember = store.cancelAllForOwner(
        "conversation",
        "conv-1",
        "Member left",
        "ada",
      );
      expect(cancelledMember.map((w) => w.id)).toEqual([replaced.watch.id]);
      expect(store.activeForOwner("conversation", "conv-1")).toHaveLength(1);

      const cancelledAgent = store.cancelAllForAgent("bea", "Agent deleted");
      expect(cancelledAgent.map((w) => w.id)).toEqual([otherAgent.watch.id]);
      expect(store.activeForOwner("conversation", "conv-1")).toEqual([]);
      expect(
        store.listForOwner("conversation", "conv-1", { includeEnded: true }),
      ).toHaveLength(3);
    });
  });
});
