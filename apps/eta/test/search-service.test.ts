import type { WorkerRequest } from "../src/search/protocol";
import type { SearchTiming } from "../src/search/service";
import { rmSync, writeFileSync } from "node:fs";
import { Database, SQLiteError } from "bun:sqlite";
import { describe, expect, it } from "vitest";
import { applyMigrations, loadMigrations } from "../src/db";
import { SearchService } from "../src/search/service";
import { SearchIndexWriter } from "../src/search/writer";
import { FakeClock, FakeThread, trackingOpener } from "./support/search-fakes";
import { damageFtsVersion, searchWorld } from "./support/search-world";

function harness(timing: Partial<SearchTiming> = {}) {
  const clock = new FakeClock();
  const threads: FakeThread[] = [];
  const warnings: string[] = [];
  const main = new Database(":memory:");
  applyMigrations(main, loadMigrations());
  const service = new SearchService({
    indexPath: "/nowhere/search.sqlite",
    mainPath: "/nowhere/eta.sqlite",
    main,
    warn: (message) => warnings.push(message),
    timing,
    clock,
    spawn: (data) => {
      const thread = new FakeThread(data);
      threads.push(thread);
      return thread;
    },
  });
  const last = () => threads.at(-1)!;
  const begin = () => {
    service.start();
    clock.advance(5_000);
    return last();
  };
  return { service, clock, threads, warnings, last, begin };
}

describe("the start of the search service", () => {
  it("sends the first wake five seconds after start", () => {
    const h = harness();
    h.service.start();
    h.clock.advance(4_999);
    expect(h.threads).toHaveLength(0);
    h.clock.advance(1);
    expect(h.threads).toHaveLength(1);
    expect(h.last().requests).toEqual([{ type: "sync", full: true }]);
  });

  it("holds a wake that comes before the first one, and serves it with the first", () => {
    const h = harness();
    h.service.start();
    h.service.wake();
    expect(h.threads).toHaveLength(0);
    h.clock.advance(5_000);
    expect(h.threads).toHaveLength(1);
    expect(h.last().requests).toEqual([{ type: "sync", full: true }]);
    h.last().report({ type: "done" });
    expect(h.last().requests).toEqual([{ type: "sync", full: true }]);
  });

  it("starts no thread when it is closed inside the delay", async () => {
    const h = harness();
    h.service.start();
    await h.service.close();
    h.clock.advance(5_000);
    expect(h.threads).toHaveLength(0);
    expect(h.clock.pending).toBe(0);
  });
});

describe("waking the thread", () => {
  it("starts a thread when there is none, and asks it for a sync", () => {
    const h = harness();
    h.begin();
    expect(h.threads).toHaveLength(1);
    expect(h.last().requests).toEqual([{ type: "sync", full: true }]);
  });

  it("asks an idle thread to sync again, on the same thread", () => {
    const h = harness();
    h.begin();
    h.last().report({ type: "done" });
    h.service.wake();
    expect(h.threads).toHaveLength(1);
    expect(h.last().requests).toEqual([
      { type: "sync", full: true },
      { type: "sync", full: false },
    ]);
  });

  it("collapses any number of wakes during a sync into exactly one more sync", () => {
    const h = harness();
    h.begin();
    for (let i = 0; i < 5; i++) h.service.wake();
    expect(h.last().requests).toHaveLength(1);
    h.last().report({ type: "done" });
    expect(h.last().requests).toHaveLength(2);
    h.last().report({ type: "done" });
    expect(h.last().requests).toHaveLength(2);
    h.service.wake();
    expect(h.last().requests).toHaveLength(3);
  });

  it("answers a search from the index as it is, and wakes the thread for it without waiting", () => {
    const h = harness();
    h.begin();
    h.last().report({ type: "done" });
    const result = h.service.search({ query: "anything" });
    expect(result).toEqual({ hits: [], indexing: { indexed: 0, total: 0 } });
    expect(h.last().requests).toEqual([
      { type: "sync", full: true },
      { type: "sync", full: false },
    ]);
  });
});

describe("a thread that fails", () => {
  it("is warned about, and the next wake waits one second before it starts another", () => {
    const h = harness();
    h.begin();
    h.last().report({ type: "failed", message: "disk gone" });
    expect(h.warnings).toHaveLength(1);
    expect(h.warnings[0]).toContain("disk gone");
    h.service.wake();
    h.clock.advance(999);
    expect(h.threads).toHaveLength(1);
    h.clock.advance(1);
    expect(h.threads).toHaveLength(2);
    expect(h.last().requests).toEqual([{ type: "sync", full: true }]);
  });

  it("waits twice as long after each failure in a row, and five minutes at most", () => {
    const h = harness();
    h.begin();
    const waits = [
      1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 64_000, 128_000, 256_000,
      300_000, 300_000,
    ];
    for (const wait of waits) {
      const before = h.threads.length;
      h.last().report({ type: "failed", message: "boom" });
      h.service.wake();
      h.clock.advance(wait - 1);
      expect(h.threads).toHaveLength(before);
      h.clock.advance(1);
      expect(h.threads).toHaveLength(before + 1);
    }
    expect(h.warnings).toHaveLength(waits.length);
  });

  it("starts the wait over from one second once a sync has worked again", () => {
    const h = harness();
    h.begin();
    h.last().report({ type: "failed", message: "boom" });
    h.service.wake();
    h.clock.advance(1_000);
    h.last().report({ type: "done" });
    h.last().report({ type: "failed", message: "boom again" });
    h.service.wake();
    h.clock.advance(999);
    expect(h.threads).toHaveLength(2);
    h.clock.advance(1);
    expect(h.threads).toHaveLength(3);
  });

  it("holds every wake that comes during the wait, and starts one thread when it ends", () => {
    const h = harness();
    h.begin();
    h.last().report({ type: "failed", message: "boom" });
    h.service.wake();
    h.service.wake();
    h.service.wake();
    h.clock.advance(1_000);
    expect(h.threads).toHaveLength(2);
    expect(h.last().requests).toEqual([{ type: "sync", full: true }]);
  });

  it("counts a thread that crashes as a failure", () => {
    const h = harness();
    h.begin();
    h.last().crash(new Error("segfault"));
    expect(h.warnings).toHaveLength(1);
    expect(h.warnings[0]).toContain("segfault");
    h.service.wake();
    h.clock.advance(1_000);
    expect(h.threads).toHaveLength(2);
  });

  it("counts a thread that exits while a sync is asked of it as a failure", () => {
    const h = harness();
    h.begin();
    h.last().exit(1);
    expect(h.warnings).toHaveLength(1);
    h.service.wake();
    h.clock.advance(1_000);
    expect(h.threads).toHaveLength(2);
  });

  it("does not count a thread that stops itself after being idle as a failure", () => {
    const h = harness();
    h.begin();
    h.last().report({ type: "done" });
    h.last().report({ type: "idle" });
    expect(h.warnings).toHaveLength(0);
    h.service.wake();
    expect(h.threads).toHaveLength(2);
    expect(h.last().requests).toEqual([{ type: "sync", full: false }]);
  });

  it("starts the sync again after the wait when a wake came during a sync that failed", () => {
    const h = harness();
    h.begin();
    h.service.wake();
    h.last().report({ type: "failed", message: "boom" });
    expect(h.threads).toHaveLength(1);
    h.clock.advance(1_000);
    expect(h.threads).toHaveLength(2);
    expect(h.last().requests).toEqual([{ type: "sync", full: true }]);
  });

  it("sends again a sync that an idle stop lost, on a new thread", () => {
    const h = harness();
    h.begin();
    h.last().report({ type: "idle" });
    expect(h.threads).toHaveLength(2);
    expect(h.last().requests).toEqual([{ type: "sync", full: true }]);
    expect(h.warnings).toHaveLength(0);
  });
});

describe("a thread that cannot be started", () => {
  it("is warned about as a failure, and a later wake starts one after the wait", () => {
    const clock = new FakeClock();
    const threads: FakeThread[] = [];
    const warnings: string[] = [];
    let attempts = 0;
    const main = new Database(":memory:");
    applyMigrations(main, loadMigrations());
    const service = new SearchService({
      indexPath: "/nowhere/search.sqlite",
      mainPath: "/nowhere/eta.sqlite",
      main,
      warn: (message) => warnings.push(message),
      clock,
      spawn: (data) => {
        attempts += 1;
        if (attempts === 1) throw new Error("cannot start");
        const thread = new FakeThread(data);
        threads.push(thread);
        return thread;
      },
    });
    service.start();
    clock.advance(5_000);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("cannot start");
    expect(() => service.wake()).not.toThrow();
    clock.advance(999);
    expect(threads).toHaveLength(0);
    clock.advance(1);
    expect(threads).toHaveLength(1);
    expect(threads[0]!.requests).toEqual([{ type: "sync", full: true }]);
  });
});

describe("closing the search service", () => {
  it("stops the thread, and resolves only once the thread has exited", async () => {
    const h = harness();
    h.begin();
    const closing = h.service.close();
    const settled = Promise.race([
      closing.then(() => "closed" as const),
      new Promise<"open">((resolve) => setTimeout(resolve, 0, "open")),
    ]);
    expect(h.last().requests).toEqual([
      { type: "sync", full: true },
      { type: "stop" },
    ]);
    expect(await settled).toBe("open");
    h.last().exit(0);
    await closing;
    expect(h.warnings).toHaveLength(0);
  });

  it("sets the flag a running sync checks between batches", async () => {
    const h = harness();
    h.begin();
    const closing = h.service.close();
    expect(Array.from(new Int32Array(h.last().data.stop))).toEqual([1]);
    h.last().exit(0);
    await closing;
  });

  it("refuses wakes and searches once closed", async () => {
    const h = harness();
    h.begin();
    const closing = h.service.close();
    h.last().exit(0);
    await closing;
    h.service.wake();
    expect(h.threads).toHaveLength(1);
    expect(() => h.service.search({ query: "x" })).toThrow(/closed/);
  });

  it("cancels a retry that was waiting for its time", async () => {
    const h = harness();
    h.begin();
    h.last().report({ type: "failed", message: "boom" });
    h.last().exit(1);
    h.service.wake();
    await h.service.close();
    h.clock.advance(60_000);
    expect(h.threads).toHaveLength(1);
    expect(h.clock.pending).toBe(0);
  });

  it("resolves at once when no thread is running", async () => {
    const h = harness();
    await h.service.close();
    expect(h.threads).toHaveLength(0);
  });
});

describe("closing a thread that does not exit in time", () => {
  const settledBy = (closing: Promise<void>) =>
    Promise.race([
      closing.then(() => "closed" as const),
      new Promise<"open">((resolve) => setTimeout(resolve, 0, "open")),
    ]);

  it("does not terminate a thread that exits before the deadline, and leaves no deadline pending", async () => {
    const h = harness();
    h.begin();
    const closing = h.service.close();
    h.clock.advance(1_999);
    h.last().exit(0);
    await closing;
    expect(h.last().terminations).toBe(0);
    expect(h.clock.pending).toBe(0);
  });

  it("terminates a thread still running two seconds after close, and resolves then", async () => {
    const h = harness();
    h.begin();
    h.clock.advance(10_000);
    const closing = h.service.close();
    h.clock.advance(1_999);
    expect(await settledBy(closing)).toBe("open");
    expect(h.last().terminations).toBe(0);
    h.clock.advance(1);
    await closing;
    expect(h.last().terminations).toBe(1);
  });

  it("goes through the shutdown once when close is called twice", async () => {
    const h = harness();
    h.begin();
    const first = h.service.close();
    const second = h.service.close();
    expect(second).toBe(first);
    expect(
      h.last().requests.filter((request) => request.type === "stop"),
    ).toHaveLength(1);
    expect(h.clock.pending).toBe(1);
    h.clock.advance(2_000);
    await first;
    expect(h.last().terminations).toBe(1);
  });

  it.each([
    ["reported idle", (thread: FakeThread) => thread.report({ type: "idle" })],
    [
      "reported a failure",
      (thread: FakeThread) =>
        thread.report({ type: "failed", message: "boom" }),
    ],
  ])(
    "terminates a thread that %s and has not exited by the deadline",
    async (_, end) => {
      const h = harness();
      h.begin();
      end(h.last());
      const closing = h.service.close();
      h.clock.advance(2_000);
      await closing;
      expect(h.last().terminations).toBe(1);
    },
  );
});

describe("which thread makes the full sync", () => {
  it("leaves a thread started after a sync finished to make only incremental ones", () => {
    const h = harness();
    h.begin();
    h.last().report({ type: "done" });
    h.last().report({ type: "idle" });
    h.service.wake();
    expect(h.threads).toHaveLength(2);
    expect(h.last().requests).toEqual([{ type: "sync", full: false }]);
  });

  it.each([
    [
      "reports a failure",
      (thread: FakeThread) =>
        thread.report({ type: "failed", message: "boom" }),
    ],
    ["crashes", (thread: FakeThread) => thread.crash(new Error("segfault"))],
    ["exits", (thread: FakeThread) => thread.exit(1)],
  ])(
    "leaves the full sync to the next thread when the first one %s before finishing a sync",
    (_, end) => {
      const h = harness();
      h.begin();
      end(h.last());
      h.service.wake();
      h.clock.advance(1_000);
      expect(h.threads).toHaveLength(2);
      expect(h.last().requests).toEqual([{ type: "sync", full: true }]);
    },
  );

  it("keeps the threads after it incremental when a sync fails once one has finished", () => {
    const h = harness();
    h.begin();
    h.last().report({ type: "done" });
    h.service.wake();
    h.last().report({ type: "failed", message: "boom" });
    h.service.wake();
    h.clock.advance(1_000);
    expect(h.threads).toHaveLength(2);
    expect(h.last().requests).toEqual([{ type: "sync", full: false }]);
  });
});

function indexedHarness(timing: Partial<SearchTiming> = {}) {
  const world = searchWorld();
  const clock = new FakeClock();
  const threads: FakeThread[] = [];
  const opener = trackingOpener();
  const unreleasedAtSpawn: number[] = [];
  const warnings: string[] = [];
  const service = new SearchService({
    indexPath: world.indexPath,
    mainPath: world.mainPath,
    main: world.db,
    warn: (message) => warnings.push(message),
    timing,
    clock,
    openIndex: opener.open,
    spawn: (data) => {
      unreleasedAtSpawn.push(
        opener.opened.filter((entry) => !entry.closed).length,
      );
      const thread = new FakeThread(data);
      threads.push(thread);
      return thread;
    },
  });
  const say = (text: string): string =>
    world.timeline.append({
      conversationId: world.group("服务"),
      kind: "message",
      author: "user",
      text,
    }).id;
  const rebuild = (): void => {
    const writer = new SearchIndexWriter(world.indexPath, world.mainPath);
    try {
      writer.sync({ full: true });
    } finally {
      writer.close();
    }
  };
  const removeIndex = (): void => {
    for (const suffix of ["", "-wal", "-shm"])
      rmSync(`${world.indexPath}${suffix}`, { force: true });
  };
  const begin = (): FakeThread => {
    service.start();
    clock.advance(5_000);
    return threads.at(-1)!;
  };
  return {
    world,
    service,
    threads,
    opener,
    unreleasedAtSpawn,
    warnings,
    clock,
    say,
    rebuild,
    removeIndex,
    begin,
    last: (): FakeThread => threads.at(-1)!,
  };
}

type IndexedHarness = ReturnType<typeof indexedHarness>;

async function withIndexedService(
  run: (h: IndexedHarness) => void | Promise<void>,
): Promise<void> {
  const h = indexedHarness();
  try {
    await run(h);
  } finally {
    const closing = h.service.close();
    h.threads.at(-1)?.exit(0);
    await closing;
    h.world.close();
  }
}

const hitIds = (result: { hits: { messageId: string }[] }): string[] =>
  result.hits.map((hit) => hit.messageId);

describe("the index connection the service leaves to the reader", () => {
  it("serves the searches that one thread answers over one connection", async () => {
    await withIndexedService((h) => {
      h.say("甲 svcword");
      h.rebuild();
      h.begin();
      h.last().report({ type: "done" });
      expect(h.service.search({ query: "svcword" }).hits).toHaveLength(1);
      expect(h.service.search({ query: "svcword" }).hits).toHaveLength(1);
      expect(h.opener.opened).toHaveLength(1);
      expect(h.opener.opened[0]!.closed).toBe(false);
    });
  });

  it("releases the connection before each new thread starts", async () => {
    await withIndexedService((h) => {
      h.say("甲 svcword");
      h.rebuild();
      h.begin();
      h.last().report({ type: "done" });
      h.service.search({ query: "svcword" });
      expect(h.opener.opened).toHaveLength(1);
      expect(h.opener.opened[0]!.closed).toBe(false);
      h.last().report({ type: "idle" });
      h.service.wake();
      expect(h.threads).toHaveLength(2);
      expect(h.unreleasedAtSpawn).toEqual([0, 0]);
    });
  });

  it.each([
    [
      "reports a failure",
      (thread: FakeThread) =>
        thread.report({ type: "failed", message: "boom" }),
    ],
    ["crashes", (thread: FakeThread) => thread.crash(new Error("segfault"))],
    ["exits", (thread: FakeThread) => thread.exit(1)],
  ])(
    "releases the connection when the thread %s, and the next search opens the file again",
    async (_, end) => {
      await withIndexedService((h) => {
        const old = h.say("甲 svcword");
        h.rebuild();
        h.begin();
        h.last().report({ type: "done" });
        expect(hitIds(h.service.search({ query: "svcword" }))).toEqual([old]);
        expect(h.opener.opened).toHaveLength(1);
        expect(h.opener.opened[0]!.closed).toBe(false);
        end(h.last());
        expect(h.opener.opened[0]!.closed).toBe(true);
        expect(hitIds(h.service.search({ query: "svcword" }))).toEqual([old]);
        expect(h.opener.opened).toHaveLength(2);
        expect(h.opener.opened[1]!.closed).toBe(false);
      });
    },
  );

  it("reads the rebuilt index file once a new thread has started", async () => {
    await withIndexedService((h) => {
      const old = h.say("旧 svcword");
      h.rebuild();
      h.begin();
      h.last().report({ type: "done" });
      expect(hitIds(h.service.search({ query: "svcword" }))).toEqual([old]);
      h.last().report({ type: "idle" });
      h.service.wake();
      h.removeIndex();
      const fresh = h.say("新 svcword");
      h.rebuild();
      expect(hitIds(h.service.search({ query: "svcword" }))).toEqual([
        fresh,
        old,
      ]);
    });
  });

  it("releases the connection when it closes, and refuses searches after that", async () => {
    await withIndexedService(async (h) => {
      h.say("甲 svcword");
      h.rebuild();
      h.begin();
      h.last().report({ type: "done" });
      h.service.search({ query: "svcword" });
      expect(h.opener.opened).toHaveLength(1);
      expect(h.opener.opened[0]!.closed).toBe(false);
      const closing = h.service.close();
      h.last().exit(0);
      await closing;
      expect(h.opener.opened[0]!.closed).toBe(true);
      expect(() => h.service.search({ query: "x" })).toThrow(/closed/);
    });
  });
});

describe("a search that finds the index damaged", () => {
  function findDamage(h: IndexedHarness): string {
    const old = h.say("甲 rebuildword");
    h.rebuild();
    h.begin();
    h.last().report({ type: "done" });
    writeFileSync(h.world.indexPath, "x".repeat(4096));
    const result = h.service.search({ query: "rebuildword" });
    expect(result.hits).toEqual([]);
    expect(result.indexing).toBeDefined();
    return old;
  }

  const rebuildRequests = (h: IndexedHarness): WorkerRequest[] =>
    h.threads.flatMap((thread) =>
      thread.requests.filter(
        (request) => request.type === "sync" && request.rebuild === true,
      ),
    );

  it("asks the thread to rebuild once, answers as if there were no index file until the rebuild is done, then reads the new index", async () => {
    await withIndexedService((h) => {
      const old = findDamage(h);
      h.last().report({ type: "done" });
      expect(h.last().requests.at(-1)).toEqual({
        type: "sync",
        full: true,
        rebuild: true,
      });
      expect(h.service.search({ query: "rebuildword" }).indexing).toBeDefined();
      expect(h.opener.opened).toHaveLength(1);
      expect(rebuildRequests(h)).toHaveLength(1);

      h.removeIndex();
      h.rebuild();
      h.last().report({ type: "done" });
      expect(hitIds(h.service.search({ query: "rebuildword" }))).toEqual([old]);
      expect(h.opener.opened).toHaveLength(2);
      expect(rebuildRequests(h)).toHaveLength(1);
    });
  });

  it("warns about a rebuild that fails, and waits the usual backoff before the next sync", async () => {
    await withIndexedService((h) => {
      findDamage(h);
      h.last().report({ type: "done" });
      h.last().report({ type: "failed", message: "rebuild broke" });
      expect(h.warnings).toHaveLength(1);
      expect(h.warnings[0]).toContain("rebuild broke");
      h.service.wake();
      h.clock.advance(999);
      expect(h.threads).toHaveLength(1);
      h.clock.advance(1);
      expect(h.threads).toHaveLength(2);
      expect(h.last().requests).toEqual([{ type: "sync", full: false }]);
    });
  });

  it.each([
    [
      "fails",
      (thread: FakeThread) =>
        thread.report({ type: "failed", message: "boom" }),
    ],
    ["crashes", (thread: FakeThread) => thread.crash(new Error("segfault"))],
    ["exits", (thread: FakeThread) => thread.exit(1)],
  ])("reads the index again once the rebuild thread %s", async (_, end) => {
    await withIndexedService((h) => {
      findDamage(h);
      h.last().report({ type: "done" });
      end(h.last());
      const before = h.opener.opened.length;
      h.service.search({ query: "rebuildword" });
      expect(h.opener.opened.length).toBe(before + 1);
    });
  });
});

describe("damage that may be damage, seen by the search or reported by the writer", () => {
  const rebuildRequestsOf = (h: IndexedHarness): WorkerRequest[] =>
    h.threads.flatMap((thread) =>
      thread.requests.filter(
        (request) => request.type === "sync" && request.rebuild === true,
      ),
    );

  function errorOf(run: () => unknown): unknown {
    try {
      run();
    } catch (error) {
      return error;
    }
    throw new Error("expected the call to throw");
  }

  function findConfigDamage(h: IndexedHarness): string {
    const old = h.say("甲 configword");
    h.rebuild();
    h.begin();
    h.last().report({ type: "done" });
    damageFtsVersion(h.world.indexPath);
    const result = h.service.search({ query: "configword" });
    expect(result.hits).toEqual([]);
    expect(result.indexing).toBeDefined();
    return old;
  }

  it("asks the thread to rebuild once when a search finds the FTS5 config damaged, answers as if there were no index file until the rebuild is done, then reads the new index", async () => {
    await withIndexedService((h) => {
      const old = findConfigDamage(h);
      h.last().report({ type: "done" });
      expect(h.last().requests.at(-1)).toEqual({
        type: "sync",
        full: true,
        rebuild: true,
      });
      expect(h.service.search({ query: "configword" }).indexing).toBeDefined();
      expect(h.opener.opened).toHaveLength(1);
      expect(rebuildRequestsOf(h)).toHaveLength(1);

      h.removeIndex();
      h.rebuild();
      h.last().report({ type: "done" });
      expect(hitIds(h.service.search({ query: "configword" }))).toEqual([old]);
      expect(h.opener.opened).toHaveLength(2);
      expect(rebuildRequestsOf(h)).toHaveLength(1);
    });
  });

  it("waits the usual backoff after a suspect failure of a sync, answers as if there were no index file meanwhile, and asks one rebuild on the next sync", async () => {
    await withIndexedService((h) => {
      const old = h.say("甲 suspectword");
      h.rebuild();
      h.begin();
      h.last().report({ type: "done" });
      h.last().report({
        type: "failed",
        message: "invalid fts5 file format",
        suspect: true,
      });
      expect(h.warnings).toHaveLength(1);
      expect(h.warnings[0]).toContain("invalid fts5 file format");
      expect(h.service.search({ query: "suspectword" }).indexing).toBeDefined();

      h.clock.advance(999);
      expect(h.threads).toHaveLength(1);
      h.clock.advance(1);
      expect(h.threads).toHaveLength(2);
      expect(h.last().requests).toEqual([
        { type: "sync", full: true, rebuild: true },
      ]);

      h.removeIndex();
      h.rebuild();
      h.last().report({ type: "done" });
      expect(hitIds(h.service.search({ query: "suspectword" }))).toEqual([old]);
    });
  });

  it("is a plain failure, with no second rebuild, when a suspect failure comes while the rebuild a search asked is running", async () => {
    await withIndexedService((h) => {
      findConfigDamage(h);
      h.last().report({ type: "done" });
      expect(h.last().requests.at(-1)).toEqual({
        type: "sync",
        full: true,
        rebuild: true,
      });
      h.last().report({
        type: "failed",
        message: "rebuild broke",
        suspect: true,
      });
      expect(h.warnings).toHaveLength(1);
      expect(h.warnings[0]).toContain("rebuild broke");
      h.service.wake();
      h.clock.advance(999);
      expect(h.threads).toHaveLength(1);
      h.clock.advance(1);
      expect(h.threads).toHaveLength(2);
      expect(h.last().requests).toEqual([{ type: "sync", full: false }]);
    });
  });

  it("throws the SQLite error, with no second rebuild, when a search meets damage after a suspect failure already asked one", async () => {
    await withIndexedService((h) => {
      h.say("甲 spentword");
      h.rebuild();
      h.begin();
      h.last().report({ type: "done" });
      h.last().report({
        type: "failed",
        message: "invalid fts5 file format",
        suspect: true,
      });
      h.service.wake();
      h.clock.advance(1_000);
      expect(h.last().requests).toEqual([
        { type: "sync", full: true, rebuild: true },
      ]);

      h.removeIndex();
      h.rebuild();
      damageFtsVersion(h.world.indexPath);
      h.last().report({ type: "done" });
      const error = errorOf(() => h.service.search({ query: "spentword" }));
      expect(error).toBeInstanceOf(SQLiteError);
      expect((error as SQLiteError).code).toBe("SQLITE_ERROR");
      expect(rebuildRequestsOf(h)).toHaveLength(1);
    });
  });
});
