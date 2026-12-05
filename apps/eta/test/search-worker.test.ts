import type { WorkerReport, WorkerRequest } from "../src/search/protocol";
import type { SyncTarget } from "../src/search/sync-loop";
import { describe, expect, it } from "xmas:test";
import { SuspectDamageError } from "../src/search/corruption";
import { SyncLoop } from "../src/search/sync-loop";
import { SearchIndexWriter } from "../src/search/writer";
import { FakeClock } from "./support/search-fakes";
import { searchWorld } from "./support/search-world";

const IDLE_MS = 30_000;

interface Script {
  batches?: number;
  failWith?: string;
  failsAsSuspect?: string;
  openFails?: boolean;
  stopAfterBatch?: number;
}

function harness(script: Script = {}) {
  const clock = new FakeClock();
  const events: string[] = [];
  const reports: WorkerReport[] = [];
  const syncs: { full: boolean }[] = [];
  const counts = { gcs: 0, opens: 0 };
  const opens: boolean[] = [];
  let stopping = false;
  let batchesSeen = 0;

  const writer: SyncTarget = {
    sync({ full, onBatch }) {
      syncs.push({ full });
      for (let i = 0; i < (script.batches ?? 0); i++) {
        batchesSeen += 1;
        if (script.stopAfterBatch === batchesSeen) stopping = true;
        onBatch();
      }
      if (script.failWith !== undefined) throw new Error(script.failWith);
      if (script.failsAsSuspect !== undefined)
        throw new SuspectDamageError(new Error(script.failsAsSuspect));
      return { processed: 0 };
    },
    close() {
      events.push("close");
    },
  };

  const loop = new SyncLoop({
    open(rebuild) {
      counts.opens += 1;
      opens.push(rebuild);
      if (script.openFails) throw new Error("cannot open");
      return writer;
    },
    afterBatch() {
      counts.gcs += 1;
    },
    stopRequested: () => stopping,
    report(report) {
      reports.push(report);
      events.push(`report:${report.type}`);
    },
    exit() {
      events.push("exit");
    },
    idleMs: IDLE_MS,
    clock,
  });

  return {
    clock,
    events,
    reports,
    syncs,
    counts,
    opens,
    handle: (request: WorkerRequest) => loop.handle(request),
  };
}

describe("the search thread's sync loop", () => {
  it("makes each sync the kind its request asks for, on one writer", () => {
    const h = harness();
    h.handle({ type: "sync", full: true });
    h.handle({ type: "sync", full: false });
    expect(h.syncs).toEqual([{ full: true }, { full: false }]);
    expect(h.counts.opens).toBe(1);
    expect(h.reports).toEqual([{ type: "done" }, { type: "done" }]);
  });

  it("makes an incremental first sync when its request asks for one, since it does not decide that itself", () => {
    const h = harness();
    h.handle({ type: "sync", full: false });
    expect(h.syncs).toEqual([{ full: false }]);
    expect(h.reports).toEqual([{ type: "done" }]);
  });

  it("runs the full collection after every batch", () => {
    const h = harness({ batches: 3 });
    h.handle({ type: "sync", full: true });
    expect(h.counts.gcs).toBe(3);
    h.handle({ type: "sync", full: true });
    expect(h.counts.gcs).toBe(6);
  });

  it("exits by itself after thirty seconds with nothing to do, closing the writer first", () => {
    const h = harness();
    h.handle({ type: "sync", full: true });
    h.clock.advance(IDLE_MS - 1);
    expect(h.events).toEqual(["report:done"]);
    h.clock.advance(1);
    expect(h.events).toEqual(["report:done", "close", "report:idle", "exit"]);
    expect(h.clock.pending).toBe(0);
  });

  it("starts the thirty seconds again with every request", () => {
    const h = harness();
    h.handle({ type: "sync", full: true });
    h.clock.advance(20_000);
    h.handle({ type: "sync", full: true });
    h.clock.advance(20_000);
    expect(h.events).not.toContain("exit");
    h.clock.advance(10_000);
    expect(h.events.at(-1)).toBe("exit");
  });

  it("reports a failed sync, closes the writer and exits, with no idle wait left behind", () => {
    const h = harness({ failWith: "disk gone" });
    h.handle({ type: "sync", full: true });
    expect(h.reports).toEqual([{ type: "failed", message: "disk gone" }]);
    expect(h.events).toEqual(["close", "report:failed", "exit"]);
    expect(h.clock.pending).toBe(0);
  });

  it("reports a sync that fails on a SQLite error that may be damage as a failed sync marked suspect", () => {
    const h = harness({ failsAsSuspect: "invalid fts5 file format" });
    h.handle({ type: "sync", full: true });
    expect(h.reports).toEqual([
      { type: "failed", message: "invalid fts5 file format", suspect: true },
    ]);
    expect(h.events).toEqual(["close", "report:failed", "exit"]);
  });

  it("reports a writer that cannot be opened as a failed sync", () => {
    const h = harness({ openFails: true });
    h.handle({ type: "sync", full: true });
    expect(h.reports).toEqual([{ type: "failed", message: "cannot open" }]);
    expect(h.events).toEqual(["report:failed", "exit"]);
  });

  it("closes the writer and exits without a report when asked to stop", () => {
    const h = harness();
    h.handle({ type: "sync", full: true });
    h.handle({ type: "stop" });
    expect(h.events).toEqual(["report:done", "close", "exit"]);
    expect(h.clock.pending).toBe(0);
  });

  it("closes the writer it has and opens a fresh one for a request that asks for a rebuild", () => {
    const h = harness();
    h.handle({ type: "sync", full: true });
    h.handle({ type: "sync", full: true, rebuild: true });
    expect(h.opens).toEqual([false, true]);
    expect(h.syncs).toEqual([{ full: true }, { full: true }]);
    expect(h.events).toEqual(["report:done", "close", "report:done"]);
  });

  it("ends a sync between two batches when a stop was asked for during it, without reporting a failure", () => {
    const h = harness({ batches: 5, stopAfterBatch: 2 });
    h.handle({ type: "sync", full: true });
    expect(h.reports).toEqual([]);
    expect(h.events).toEqual(["close", "exit"]);
    expect(h.counts.gcs).toBe(2);
  });
});

describe("the search thread's sync loop over the real writer", () => {
  it("ends a full sync on a built index at its first batch when a stop was asked for, without reporting done", () => {
    const world = searchWorld();
    try {
      const conversationId = world.group("g");
      for (let i = 1; i <= 450; i++)
        world.timeline.append({
          conversationId,
          kind: "message",
          author: "user",
          text: `停止 stopword${i}`,
        });
      const built = new SearchIndexWriter(world.indexPath, world.mainPath);
      built.sync({ full: true });
      built.close();

      const reports: WorkerReport[] = [];
      let batches = 0;
      let exits = 0;
      let stopping = false;
      const loop = new SyncLoop({
        open: (rebuild) =>
          new SearchIndexWriter(world.indexPath, world.mainPath, { rebuild }),
        afterBatch() {
          batches += 1;
          stopping = true;
        },
        stopRequested: () => stopping,
        report: (report) => reports.push(report),
        exit: () => {
          exits += 1;
        },
        idleMs: IDLE_MS,
        clock: new FakeClock(),
      });
      loop.handle({ type: "sync", full: true });
      expect(batches).toBe(1);
      expect(reports).toEqual([]);
      expect(exits).toBe(1);
    } finally {
      world.close();
    }
  });
});
