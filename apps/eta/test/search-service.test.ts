import type { WorkerRequest } from "../src/search/protocol";
import type { SearchTiming } from "../src/search/service";
import { rmSync, writeFileSync } from "node:fs";
import { Database } from "xmas:sqlite";
import { describe, expect, it } from "xmas:test";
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
});

describe("closing a thread that does not exit in time", () => {
  const settledBy = (closing: Promise<void>) =>
    Promise.race([
      closing.then(() => "closed" as const),
      new Promise<"open">((resolve) => setTimeout(resolve, 0, "open")),
    ]);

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
});

describe("which thread makes the full sync", () => {
  it.each([
    [
      "reports a failure",
      (thread: FakeThread) =>
        thread.report({ type: "failed", message: "boom" }),
    ] as const,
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

  it.each([
    [
      "fails",
      (thread: FakeThread) =>
        thread.report({ type: "failed", message: "boom" }),
    ] as const,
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
});
