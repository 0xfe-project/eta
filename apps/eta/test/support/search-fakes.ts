import type { Clock } from "../../src/search/clock";
import type {
  SearchThread,
  ThreadEvents,
  WorkerData,
  WorkerReport,
  WorkerRequest,
} from "../../src/search/protocol";
import { Database } from "xmas:sqlite";

export interface TrackedIndex {
  readonly path: string;
  closed: boolean;
}

export function trackingOpener(): {
  readonly opened: TrackedIndex[];
  open: (path: string) => Database;
} {
  const opened: TrackedIndex[] = [];
  return {
    opened,
    open(path) {
      const db = new Database(path, { readonly: true });
      const record: TrackedIndex = { path, closed: false };
      const close = db.close.bind(db);
      db.close = () => {
        record.closed = true;
        close();
      };
      opened.push(record);
      return db;
    },
  };
}

export class FakeClock implements Clock {
  #now = 0;
  #next = 1;
  readonly #timers = new Map<number, { at: number; run: () => void }>();

  now(): number {
    return this.#now;
  }

  schedule(run: () => void, ms: number): () => void {
    const id = this.#next;
    this.#next += 1;
    this.#timers.set(id, { at: this.#now + ms, run });
    return () => {
      this.#timers.delete(id);
    };
  }

  get pending(): number {
    return this.#timers.size;
  }

  advance(ms: number): void {
    const end = this.#now + ms;
    for (;;) {
      let next: [number, { at: number; run: () => void }] | undefined;
      for (const entry of this.#timers) {
        if (
          entry[1].at <= end &&
          (next === undefined || entry[1].at < next[1].at)
        )
          next = entry;
      }
      if (next === undefined) break;
      this.#timers.delete(next[0]);
      this.#now = next[1].at;
      next[1].run();
    }
    this.#now = end;
  }
}

export class FakeThread implements SearchThread {
  readonly requests: WorkerRequest[] = [];
  terminations = 0;
  readonly #listeners: { [E in keyof ThreadEvents]: ThreadEvents[E][] } = {
    message: [],
    error: [],
    exit: [],
  };

  readonly data: WorkerData;

  constructor(data: WorkerData) {
    this.data = data;
  }

  on<E extends keyof ThreadEvents>(event: E, listener: ThreadEvents[E]): this {
    this.#listeners[event].push(listener);
    return this;
  }

  postMessage(request: WorkerRequest): void {
    this.requests.push(request);
  }

  report(report: WorkerReport): void {
    for (const listener of this.#listeners.message) listener(report);
  }

  crash(error: Error): void {
    for (const listener of this.#listeners.error) listener(error);
  }

  exit(code = 0): void {
    for (const listener of this.#listeners.exit) listener(code);
  }

  terminate(): void {
    this.terminations += 1;
  }
}
