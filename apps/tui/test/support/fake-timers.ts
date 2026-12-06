export type FakeTimerKind =
  | "Date"
  | "setTimeout"
  | "clearTimeout"
  | "setInterval"
  | "clearInterval";

export interface FakeTimers {
  setSystemTime(time: number | Date): void;
  advanceTimersByTime(ms: number): void;
  advanceTimersByTimeAsync(ms: number): Promise<void>;
  getTimerCount(): number;
  restore(): void;
}

interface ScheduledTimer {
  id: number;
  fn: () => void;
  at: number;
  intervalMs: number | undefined;
}

/**
 * Deterministic timer/clock harness compatible with `xmas:test` (which lacks `vi.useFakeTimers`).
 */
export function createFakeTimers(options?: {
  toFake?: ReadonlyArray<FakeTimerKind>;
}): FakeTimers {
  const faked = new Set<FakeTimerKind>(
    options?.toFake ?? [
      "Date",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
    ],
  );

  const realDateNow = Date.now;
  const realSetTimeout = globalThis.setTimeout;
  const realClearTimeout = globalThis.clearTimeout;
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;

  let now = realDateNow();
  let nextId = 1;
  const timers = new Map<number, ScheduledTimer>();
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

  const clearFakeOrReal = (
    handle: ReturnType<typeof setTimeout> | number | null | undefined,
    fallback: typeof realClearTimeout,
  ): void => {
    if (handle == null) return;
    const id =
      typeof handle === "number"
        ? handle
        : typeof handle === "object"
          ? fakeIds.get(handle)
          : undefined;
    if (id === undefined || !timers.delete(id)) fallback(handle);
  };

  if (faked.has("Date")) {
    Date.now = () => now;
  }

  if (faked.has("setTimeout")) {
    globalThis.setTimeout = (<TArgs extends unknown[]>(
      callback: (...args: TArgs) => void,
      delay?: number,
      ...args: TArgs
    ): ReturnType<typeof setTimeout> => {
      const id = nextId++;
      timers.set(id, {
        id,
        fn: () => callback(...args),
        at: now + Math.max(0, Number(delay) || 0),
        intervalMs: undefined,
      });
      return makeHandle(id);
    }) as typeof globalThis.setTimeout;
  }

  if (faked.has("clearTimeout")) {
    globalThis.clearTimeout = ((
      handle?: ReturnType<typeof setTimeout> | number | null,
    ): void =>
      clearFakeOrReal(
        handle,
        realClearTimeout,
      )) as typeof globalThis.clearTimeout;
  }

  if (faked.has("setInterval")) {
    globalThis.setInterval = (<TArgs extends unknown[]>(
      callback: (...args: TArgs) => void,
      delay?: number,
      ...args: TArgs
    ): ReturnType<typeof setInterval> => {
      const id = nextId++;
      const intervalMs = Math.max(1, Number(delay) || 0);
      timers.set(id, {
        id,
        fn: () => callback(...args),
        at: now + intervalMs,
        intervalMs,
      });
      return makeHandle(id);
    }) as typeof globalThis.setInterval;
  }

  if (faked.has("clearInterval")) {
    globalThis.clearInterval = ((
      handle?: ReturnType<typeof setInterval> | number | null,
    ): void =>
      clearFakeOrReal(
        handle,
        realClearInterval,
      )) as typeof globalThis.clearInterval;
  }

  const nextDueUpTo = (target: number): ScheduledTimer | undefined => {
    let best: ScheduledTimer | undefined;
    for (const entry of timers.values()) {
      if (entry.at > target) continue;
      if (best === undefined || entry.at < best.at) best = entry;
    }
    return best;
  };

  const runEntry = (entry: ScheduledTimer): void => {
    timers.delete(entry.id);
    now = entry.at;
    if (entry.intervalMs !== undefined) {
      timers.set(entry.id, {
        ...entry,
        at: now + entry.intervalMs,
      });
    }
    entry.fn();
  };

  const flushMicrotasks = async (): Promise<void> => {
    for (let i = 0; i < 16; i++) await Promise.resolve();
  };

  return {
    setSystemTime(time: number | Date): void {
      now = typeof time === "number" ? time : time.getTime();
    },
    advanceTimersByTime(ms: number): void {
      const target = now + ms;
      for (;;) {
        const next = nextDueUpTo(target);
        if (next === undefined) break;
        runEntry(next);
      }
      now = target;
    },
    async advanceTimersByTimeAsync(ms: number): Promise<void> {
      await flushMicrotasks();
      const target = now + ms;
      for (;;) {
        const next = nextDueUpTo(target);
        if (next === undefined) break;
        runEntry(next);
        await flushMicrotasks();
      }
      now = target;
      await flushMicrotasks();
    },
    getTimerCount(): number {
      return timers.size;
    },
    restore(): void {
      timers.clear();
      Date.now = realDateNow;
      globalThis.setTimeout = realSetTimeout;
      globalThis.clearTimeout = realClearTimeout;
      globalThis.setInterval = realSetInterval;
      globalThis.clearInterval = realClearInterval;
    },
  };
}
