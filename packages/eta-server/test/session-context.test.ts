import type { ContextReading, GenerationRate } from "@eta/client-contracts";
import type {
  AssistantMessage,
  AssistantMessageEvent,
  RunDelegateContext,
  Usage,
} from "@eta/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { displayContext } from "@eta/client-contracts";
import { emptyUsage, kernelEmit, kernelOn, withUsageEvidence } from "@eta/core";
import { setValue, value } from "@eta/core/storage";
import { assistantMessage, fakeModels } from "@eta/core/testing";
import { JsonlStorage } from "@eta/storage-jsonl";
import { expect, it, vi } from "xmas:test";
import { FileSessionStore, JOURNAL_FILE } from "../src/file-store";
import { SessionManager } from "../src/manager";
import { MemorySessionStore } from "../src/memory-store";

interface FakeTimers {
  advanceBy: (ms: number) => Promise<void>;
  restore: () => void;
}

function createFakeTimers(): FakeTimers {
  const realDateNow = Date.now;
  let now = realDateNow();
  let nextId = 1;
  const timers = new Map<number, { fn: () => void; at: number }>();
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const fakeIds = new WeakMap<object, number>();

  const makeHandle = (id: number): ReturnType<typeof setTimeout> => {
    const handle = {
      ref() {
        return handle;
      },
      unref() {
        return handle;
      },
      hasRef() {
        return true;
      },
      refresh() {
        return handle;
      },
      close() {
        timers.delete(id);
        return handle;
      },
      [Symbol.toPrimitive]() {
        return id;
      },
    };
    fakeIds.set(handle, id);
    return handle as unknown as ReturnType<typeof setTimeout>;
  };

  Date.now = () => now;
  globalThis.setTimeout = (<TArgs extends unknown[]>(
    callback: (...args: TArgs) => void,
    delay?: number,
    ...args: TArgs
  ): ReturnType<typeof setTimeout> => {
    const id = nextId++;
    timers.set(id, {
      fn: () => callback(...args),
      at: now + Math.max(0, Number(delay) || 0),
    });
    return makeHandle(id);
  }) as typeof globalThis.setTimeout;

  globalThis.clearTimeout = ((
    handle?: ReturnType<typeof setTimeout> | number | null,
  ): void => {
    if (handle == null) return;
    const id =
      typeof handle === "number"
        ? handle
        : typeof handle === "object"
          ? fakeIds.get(handle)
          : undefined;
    if (id === undefined || !timers.delete(id)) realClearTimeout(handle);
  }) as typeof globalThis.clearTimeout;

  const flushMicrotasks = async (): Promise<void> => {
    for (let i = 0; i < 16; i++) await Promise.resolve();
  };

  return {
    advanceBy: async (ms: number): Promise<void> => {
      await flushMicrotasks();
      const target = now + ms;
      for (;;) {
        let nextEntry: [number, { fn: () => void; at: number }] | undefined;
        for (const entry of timers.entries()) {
          if (entry[1].at > target) continue;
          if (nextEntry === undefined || entry[1].at < nextEntry[1].at) {
            nextEntry = entry;
          }
        }
        if (nextEntry === undefined) break;
        const [id, timer] = nextEntry;
        timers.delete(id);
        now = timer.at;
        timer.fn();
        await flushMicrotasks();
      }
      now = target;
      await flushMicrotasks();
    },
    restore: (): void => {
      timers.clear();
      Date.now = realDateNow;
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
    },
  };
}

it("estimates managed history against the resolved model, clears it at a model boundary and recounts it after a compaction", async () => {
  const fake = fakeModels([]);
  const manager = new SessionManager({
    store: new MemorySessionStore(),
    modelsFor: () => ({
      ...fake,
      getModel: (provider, id) => ({
        ...fake.getModel(provider, id)!,
        contextWindow: 128000,
      }),
    }),
  });
  try {
    const { session, meta } = await manager.create({
      cwd: "/work",
      model: "fake:fake-model",
    });
    session.runner.adoptTranscript([
      { role: "user", content: "a".repeat(64000), timestamp: 1 },
    ]);
    const reading = () =>
      session.view.snapshot().sections.context as ContextReading;
    expect(displayContext(reading(), meta.id, "zh").label).toBe(
      "约 13% · 上次查询",
    );
    session.kernel.config.setModel("fake", "other");
    expect(reading()).toMatchObject({ reason: "model", used: null });
    kernelEmit(session.kernel.ctx)("compaction:end", {
      runId: "r",
      endedAt: 3,
      reason: "manual",
      status: "completed",
    });
    // eta's own compaction leaves a transcript it can count: the reading lands on it from the
    // text, rather than waiting on the next answer.
    expect(reading()).toMatchObject({
      reason: null,
      compactedAt: 3,
      used: 16000,
      window: 128000,
    });
  } finally {
    await manager.closeAll();
  }
});

it("counts the system prompt and tools back in after a compaction, not the messages alone", async () => {
  const fake = fakeModels([]);
  const manager = new SessionManager({
    store: new MemorySessionStore(),
    modelsFor: () => ({
      ...fake,
      getModel: (provider, id) => ({
        ...fake.getModel(provider, id)!,
        contextWindow: 128000,
      }),
    }),
  });
  try {
    const { session } = await manager.create({
      cwd: "/work",
      model: "fake:fake-model",
    });
    // The provider measured 20,000 tokens for a history whose text is about 1,000: the rest is
    // the system prompt and the tools.
    session.runner.adoptTranscript([
      { role: "user", content: "a".repeat(4000), timestamp: 1 },
      assistantMessage({
        content: [{ type: "text", text: "ok" }],
        usage: { ...emptyUsage(), input: 20000 },
      }),
    ]);
    const emit = kernelEmit(session.kernel.ctx);
    emit("compaction:start", { runId: "r", reason: "manual", startedAt: 2 });
    session.runner.replaceContext("s".repeat(400), { tokensBefore: 20000 });
    emit("compaction:end", {
      runId: "r",
      endedAt: 3,
      reason: "manual",
      status: "completed",
    });
    const used = (session.view.snapshot().sections.context as ContextReading)
      .used!;
    expect(used).toBeGreaterThan(19000);
    expect(used).toBeLessThan(20000);
  } finally {
    await manager.closeAll();
  }
});

it("reopens the per-field ledger, preserving explicit zeros and treating older normalized zeros as unknown", async () => {
  const manager = new SessionManager({
    store: new MemorySessionStore(),
    modelsFor: () => fakeModels([]),
  });
  try {
    const { session, meta } = await manager.create({ cwd: "/work" });
    await session.journaling.recordUsage({ ...emptyUsage(), input: 100 });
    expect(session.view.snapshot().sections.spend).toEqual({
      input: { value: 100, coverage: "complete" },
      output: null,
      cache: null,
    });
    await session.journaling.recordUsage(
      withUsageEvidence(emptyUsage(), {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
      }),
    );
    await manager.close(meta.id);
    const restored = await manager.session(meta.id);
    expect(restored?.session.view.snapshot().sections.spend).toEqual({
      input: { value: 100, coverage: "complete" },
      output: { value: 0, coverage: "partial" },
      cache: { value: 0, coverage: "partial" },
    });
  } finally {
    await manager.closeAll();
  }
});

/** Drives one generation through the frames a provider stream emits, on a clock the test sets. */
async function scriptedGeneration() {
  let now = 0;
  const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
  const manager = new SessionManager({
    store: new MemorySessionStore(),
    modelsFor: () => fakeModels([]),
  });
  const { session } = await manager.create({ cwd: "/work" });
  const emit = kernelEmit(session.kernel.ctx);
  const message = (text: string, usage: Usage = emptyUsage()) =>
    ({
      role: "assistant",
      content: [{ type: "text", text }],
      api: "fake",
      provider: "fake",
      model: "fake-model",
      usage,
      stopReason: "stop",
      timestamp: 0,
    }) satisfies AssistantMessage;
  const frame = (at: number, text: string) => {
    now = at;
    const partial = message(text);
    emit("message:update", {
      runId: "r",
      turnId: "t",
      message: partial,
      event: {
        type: "text_delta",
        contentIndex: 0,
        delta: text,
        partial,
      } satisfies AssistantMessageEvent,
    });
  };
  const start = () => emit("message:start", { runId: "r", turnId: "t" });
  start();
  return {
    start,
    frame,
    end(at: number, text: string, usage: Usage) {
      now = at;
      emit("message:end", { runId: "r", message: message(text, usage) });
    },
    rate: () => session.view.snapshot().sections.rate as GenerationRate | null,
    async close() {
      nowSpy.mockRestore();
      await manager.closeAll();
    },
  };
}

it("shows a first estimate a quarter second after the first output", async () => {
  const run = await scriptedGeneration();
  try {
    run.frame(0, "a".repeat(4));
    run.frame(249, "a".repeat(40));
    expect(run.rate()).toBeNull();
    // 10 estimated tokens 250 ms after the first output.
    run.frame(250, "a".repeat(40));
    expect(run.rate()).toEqual({ tokensPerSec: 40, basis: "estimate" });
  } finally {
    await run.close();
  }
});

it("waits as long as an estimate's own window before the next, at most a second", async () => {
  const run = await scriptedGeneration();
  try {
    run.frame(0, "a".repeat(4));
    run.frame(250, "a".repeat(200));
    expect(run.rate()).toEqual({ tokensPerSec: 200, basis: "estimate" });
    run.frame(499, "a".repeat(396));
    expect(run.rate()).toEqual({ tokensPerSec: 200, basis: "estimate" });
    run.frame(500, "a".repeat(600));
    expect(run.rate()).toEqual({ tokensPerSec: 300, basis: "estimate" });
    run.frame(999, "a".repeat(1000));
    expect(run.rate()).toEqual({ tokensPerSec: 300, basis: "estimate" });
    run.frame(1000, "a".repeat(1000));
    expect(run.rate()).toEqual({ tokensPerSec: 250, basis: "estimate" });
    run.frame(1999, "a".repeat(1600));
    expect(run.rate()).toEqual({ tokensPerSec: 250, basis: "estimate" });
    run.frame(2000, "a".repeat(1600));
    expect(run.rate()).toEqual({ tokensPerSec: 200, basis: "estimate" });
    run.frame(2999, "a".repeat(2000));
    expect(run.rate()).toEqual({ tokensPerSec: 200, basis: "estimate" });
    run.frame(3000, "a".repeat(2400));
    expect(run.rate()).toEqual({ tokensPerSec: 200, basis: "estimate" });
    // 450 reported output tokens over the three seconds from first to last output.
    run.end(3000, "a".repeat(2400), { ...emptyUsage(), output: 450 });
    expect(run.rate()).toEqual({ tokensPerSec: 150, basis: "measured" });
  } finally {
    await run.close();
  }
});

it("shows no rate when a generation starts until its first estimate", async () => {
  const run = await scriptedGeneration();
  try {
    run.frame(0, "a".repeat(4));
    run.frame(2000, "a".repeat(800));
    run.end(2000, "a".repeat(800), { ...emptyUsage(), output: 100 });
    expect(run.rate()).toEqual({ tokensPerSec: 50, basis: "measured" });
    // The next generation of the turn drops the last one's rate rather than showing it as its own.
    run.start();
    expect(run.rate()).toBeNull();
    run.frame(3000, "a".repeat(4));
    run.frame(3249, "a".repeat(40));
    expect(run.rate()).toBeNull();
    run.frame(3250, "a".repeat(200));
    expect(run.rate()).toEqual({ tokensPerSec: 200, basis: "estimate" });
  } finally {
    await run.close();
  }
});

it("keeps an ended generation an estimate when the provider reports no output", async () => {
  const run = await scriptedGeneration();
  try {
    run.frame(0, "a".repeat(4));
    run.frame(2000, "a".repeat(800));
    run.end(2000, "a".repeat(800), emptyUsage());
    expect(run.rate()).toEqual({ tokensPerSec: 100, basis: "estimate" });
  } finally {
    await run.close();
  }
});

function deferred<T>() {
  let signal!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    signal = resolve;
  });
  return { promise, signal };
}

const ADDRESS = value<{ reading: ContextReading }>("eta.session-context");

async function runtimeJournal(
  run: (context: RunDelegateContext) => Promise<void>,
  runtime = "codex",
) {
  const root = await mkdtemp(join(tmpdir(), "eta-context-"));
  const models = fakeModels([]);
  const warnings: string[] = [];
  let native = "thread-a";
  const open = () => {
    const store = new FileSessionStore({ root });
    const manager = new SessionManager({
      store,
      modelsFor: () => models,
      warn: (message) => warnings.push(message),
      runtimes: {
        open: (input) => ({
          models,
          delegate: {
            run: async (context) => {
              await input.remember(native);
              await run(context);
              return { status: "completed" };
            },
          },
          dispose: async () => {},
        }),
      },
    });
    return { store, manager };
  };
  let current = open();
  const created = await current.manager.create({
    cwd: root,
    runtime,
    model: `${runtime}:one`,
  });
  const id = created.meta.id;
  let session = created.session;
  const start = () => {
    session.kernel.nextRun("test");
    return session.runner.run();
  };
  const path = join(root, id, JOURNAL_FILE);
  return {
    id,
    path,
    start,
    warnings,
    get session() {
      return session;
    },
    get storage() {
      return current.store.open(id).then((stored) => stored!.storage);
    },
    read: () => session.view.snapshot().sections.context as ContextReading,
    changeNative: (id: string) => {
      native = id;
    },
    restart: async () => {
      await current.manager.closeAll();
      await current.store.close();
      current = open();
      session = (await current.manager.session(id))!.session;
    },
    stop: async () => {
      await current.manager.closeAll();
      await current.store.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

function sample(
  context: RunDelegateContext,
  used: number | null,
  patch: {
    runId?: string;
    nativeSessionId?: string;
    observedAt?: number;
    window?: number | null;
  } = {},
) {
  context.emit("context:observed", {
    runId: context.runId,
    nativeSessionId: "thread-a",
    model: "one",
    observedAt: Date.now(),
    used,
    window: 475_000,
    ...patch,
  });
}

async function readFromDisk(path: string) {
  const disk = await JsonlStorage.open(path);
  try {
    return (await disk.getValue(ADDRESS))?.value;
  } finally {
    await disk.close();
  }
}

it("publishes the final coalesced record only after an independent journal can read it", async () => {
  const fakeTimers = createFakeTimers();
  const started = deferred<RunDelegateContext>();
  const finish = deferred<void>();
  let runs = 0;
  const host = await runtimeJournal(async (context) => {
    if (++runs > 1) {
      sample(context, 99, { runId: (await started.promise).runId });
      sample(context, null, { window: null });
      return;
    }
    sample(context, 130_000);
    started.signal(context);
    await finish.promise;
  });
  try {
    const on = kernelOn(host.session.kernel.ctx);
    let atEnd: ReturnType<typeof readFromDisk> | undefined;
    on("turn:run-end", () => {
      atEnd = readFromDisk(host.path);
    });
    const running = host.start();
    const context = await started.promise;
    await host.session.journaling.flush();
    expect(await readFromDisk(host.path)).toBeUndefined();

    sample(context, 135_000);
    await fakeTimers.advanceBy(5000);
    await host.session.journaling.flush();
    expect((await readFromDisk(host.path))?.reading.used).toBe(135_000);
    const storage = await host.storage;
    const commits = vi.spyOn(storage, "commit");
    await fakeTimers.advanceBy(100);
    sample(context, 139_000);
    await fakeTimers.advanceBy(100);
    sample(context, 139_000);
    const final = host.read();
    expect(final).toMatchObject({ observation: "live", runId: context.runId });
    expect(displayContext(final, host.id, "zh-CN").label).toBe("29%");
    finish.signal();
    await expect(running).resolves.toMatchObject({ status: "completed" });
    expect((await atEnd)?.reading).toEqual(final);

    const valueWrites = () =>
      commits.mock.calls.flatMap(([writes]) =>
        writes.filter(
          (write) =>
            write.kind === "value" && write.namespace === ADDRESS.namespace,
        ),
      );
    expect(valueWrites()).toHaveLength(1);
    await host.session.journaling.flush(context.runId);
    await fakeTimers.advanceBy(5000);
    const previous = { ...final, observation: "last-observed" };
    await host.session.journaling.flush();
    expect(valueWrites()).toHaveLength(1);

    let atStart: unknown;
    on("turn:run-start", () => {
      atStart = host.read();
    });
    await host.start();
    expect(atStart).toEqual(previous);
    expect(host.read()).toEqual(previous);
    expect(valueWrites()).toHaveLength(1);
    await host.restart();
    expect(host.read()).toEqual(previous);
    expect(displayContext(host.read(), host.id, "zh-CN").detail).toContain(
      new Date(final.observedAt).toLocaleString("zh-CN"),
    );
  } finally {
    finish.signal();
    await host.stop();
    fakeTimers.restore();
  }
});

it.each(["model", "nativeSession", "compacted"] as const)(
  "keeps the %s invalidation durable after a run without a replacement reading",
  async (boundary) => {
    let runs = 0;
    const host = await runtimeJournal(async (context) => {
      if (++runs === 1) sample(context, 1_000);
      else if (boundary === "compacted") {
        const at = Date.now();
        context.emit("context:invalidated", {
          runId: context.runId,
          nativeSessionId: "thread-a",
          reason: "compacted",
          at,
          compactedAt: at,
        });
        sample(context, 8_000, { observedAt: at - 1 });
      } else if (boundary === "nativeSession") {
        sample(context, 9_000); // Still from the former native session.
      }
    });
    try {
      await host.start();
      if (boundary === "model")
        host.session.kernel.config.setModel("codex", "two");
      if (boundary === "nativeSession") host.changeNative("thread-b");
      await host.start();
      expect(host.read()).toMatchObject({ reason: boundary, used: null });
      expect((await readFromDisk(host.path))?.reading).toMatchObject({
        reason: boundary,
        used: null,
      });
      await host.restart();
      expect(host.read()).toMatchObject({ reason: boundary, used: null });
      expect(displayContext(host.read(), host.id, "zh").label).toBe("N/A");
    } finally {
      await host.stop();
    }
  },
);

it("drops a record belonging to a different member and reports a failed write without changing the run result", async () => {
  const host = await runtimeJournal(async (context) => sample(context, 100));
  try {
    const storage = await host.storage;
    const commit = storage.commit.bind(storage);
    const spy = vi
      .spyOn(storage, "commit")
      .mockImplementation(async (writes) => {
        if (
          writes.some(
            (write) =>
              write.kind === "value" && write.namespace === ADDRESS.namespace,
          )
        )
          throw new Error("write unavailable");
        return await commit(writes);
      });
    await expect(host.start()).resolves.toMatchObject({ status: "completed" });
    expect(host.warnings).toContain(
      "[eta-journal] value commit failed (eta.session-context)",
    );
    expect(await readFromDisk(host.path)).toBeUndefined();
    spy.mockRestore();
    await host.start();
    const saved = await readFromDisk(host.path);
    await host.session.journaling.writeValues([
      setValue(ADDRESS, {
        ...saved,
        reading: { ...saved!.reading, session: "different" },
      }),
    ]);
    await host.restart();
    expect(host.read()).toMatchObject({ reason: "missing", used: null });
    expect(await readFromDisk(host.path)).toBeUndefined();
  } finally {
    await host.stop();
  }
});

it("preserves a failing run's journal entry when its context KV write fails", async () => {
  const host = await runtimeJournal(async (context) => {
    sample(context, 100);
    throw new Error("runtime failed");
  });
  try {
    const storage = await host.storage;
    const commit = storage.commit.bind(storage);
    vi.spyOn(storage, "commit").mockImplementation(async (writes) => {
      if (
        writes.some(
          (write) =>
            write.kind === "value" && write.namespace === ADDRESS.namespace,
        )
      )
        throw new Error("write unavailable");
      return await commit(writes);
    });
    await expect(host.start()).resolves.toMatchObject({
      status: "failed",
      error: "runtime failed",
    });
    const disk = await JsonlStorage.open(host.path);
    try {
      expect(await disk.scanEntries({ type: "run_failed" })).toEqual([
        expect.objectContaining({
          payload: expect.objectContaining({ error: "runtime failed" }),
        }),
      ]);
    } finally {
      await disk.close();
    }
  } finally {
    await host.stop();
  }
});

it("rejects a saved reading on reopen when the journal has a newer compaction boundary", async () => {
  const host = await runtimeJournal(async (context) => sample(context, 100));
  try {
    await host.start();
    host.session.log.record({
      id: "new-boundary",
      parentId: null,
      type: "compaction",
      summary: "compacted",
      retainedTail: [],
      tokensBefore: 100,
    });
    await host.session.journaling.flush();
    expect((await readFromDisk(host.path))?.reading.used).toBe(100);
    await host.restart();
    expect(host.read()).toMatchObject({ reason: "compacted", used: null });
    expect((await readFromDisk(host.path))?.reading.reason).toBe("compacted");
  } finally {
    await host.stop();
  }
});

it.each(["claude", "codex", "pi"])(
  "reopens zero from %s according to the runtime's reporting semantics",
  async (runtime) => {
    const host = await runtimeJournal(
      async (context) => sample(context, 0),
      runtime,
    );
    try {
      await host.start();
      expect((await readFromDisk(host.path))?.reading.used).toBe(0);
      await host.restart();
      if (runtime === "claude") {
        expect(host.read()).toMatchObject({ used: null, reason: "missing" });
        expect((await readFromDisk(host.path))?.reading.reason).toBe("missing");
      } else {
        expect(host.read()).toMatchObject({
          used: 0,
          observation: "last-observed",
        });
      }
    } finally {
      await host.stop();
    }
  },
);
