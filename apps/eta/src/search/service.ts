import type { SearchArgs, SearchResult } from "@eta/client-contracts";
import type { Database } from "xmas:sqlite";
import type { Clock } from "./clock";
import type { SearchThread, WorkerData, WorkerReport } from "./protocol";
import type { IndexOpener } from "./reader";
import { Worker } from "node:worker_threads";
import { workerUrl } from "../resources";
import { systemClock } from "./clock";
import { messageOf } from "./protocol";
import { SearchIndexReader } from "./reader";

export interface SearchTiming {
  startDelayMs: number;
  idleMs: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
  closeDeadlineMs: number;
}

const DEFAULT_TIMING: SearchTiming = {
  startDelayMs: 5_000,
  idleMs: 30_000,
  backoffBaseMs: 1_000,
  backoffMaxMs: 300_000,
  closeDeadlineMs: 2_000,
};

interface LastThread {
  readonly thread: SearchThread;
  readonly exited: Promise<void>;
}

export interface SearchServiceOptions {
  indexPath: string;
  mainPath: string;
  main: Database;
  warn: (message: string) => void;
  timing?: Partial<SearchTiming>;
  clock?: Clock;
  spawn?: (data: WorkerData) => SearchThread;
  openIndex?: IndexOpener;
}

/**
 * Xmas.JS (through v0.10.0-rc.6) has one realm per runtime, so this throws there: the service
 * warns and retries with its backoff, and the index stays empty (search answers from nothing).
 */
function spawnWorker(data: WorkerData): SearchThread {
  const entry = workerUrl("search");
  // xmas-types' Worker declares no `on`/`postMessage`/`terminate`; node's has them.
  return new Worker(
    entry === undefined
      ? new URL("./worker.ts", import.meta.url)
      : new URL(entry),
    { workerData: data },
  ) as unknown as SearchThread;
}

export class SearchService {
  readonly #indexPath: string;
  readonly #mainPath: string;
  readonly #warn: (message: string) => void;
  readonly #timing: SearchTiming;
  readonly #clock: Clock;
  readonly #spawn: (data: WorkerData) => SearchThread;
  readonly #reader: SearchIndexReader;
  readonly #flag = new Int32Array(new SharedArrayBuffer(4));

  #begun = false;
  #cancelStart: (() => void) | undefined;
  #thread: SearchThread | undefined;
  #lastThread: LastThread | undefined;
  #busy = false;
  #pending = false;
  #synced = false;
  #rebuildNeeded = false;
  #rebuildInFlight = false;
  #suspectSpent = false;
  #failures = 0;
  #retryAt = 0;
  #cancelRetry: (() => void) | undefined;
  #closed = false;
  #closing: Promise<void> | undefined;

  constructor(options: SearchServiceOptions) {
    this.#indexPath = options.indexPath;
    this.#mainPath = options.mainPath;
    this.#warn = options.warn;
    this.#timing = { ...DEFAULT_TIMING, ...options.timing };
    this.#clock = options.clock ?? systemClock;
    this.#spawn = options.spawn ?? spawnWorker;
    this.#reader = new SearchIndexReader(
      options.indexPath,
      options.main,
      undefined,
      options.openIndex,
      () => this.#damaged(),
      () => this.#claimSuspect(),
    );
  }

  start(): void {
    this.#cancelStart = this.#clock.schedule(() => {
      this.#cancelStart = undefined;
      this.#begun = true;
      this.wake();
    }, this.#timing.startDelayMs);
  }

  wake(): void {
    if (this.#closed) return;
    if (!this.#begun) {
      this.#pending = true;
      return;
    }
    const thread = this.#thread;
    if (thread === undefined) {
      if (this.#clock.now() < this.#retryAt) {
        this.#pending = true;
        this.#armRetry();
        return;
      }
      this.#attach();
      return;
    }
    if (this.#busy) {
      this.#pending = true;
      return;
    }
    this.#request(thread);
  }

  search(args: SearchArgs): SearchResult {
    if (this.#closed) throw new Error("the search index is closed");
    this.wake();
    return this.#reader.search(args);
  }

  close(): Promise<void> {
    this.#closing ??= this.#shutDown();
    return this.#closing;
  }

  async #shutDown(): Promise<void> {
    this.#closed = true;
    this.#cancelStart?.();
    this.#cancelStart = undefined;
    this.#cancelRetry?.();
    this.#cancelRetry = undefined;
    Atomics.store(this.#flag, 0, 1);
    this.#thread?.postMessage({ type: "stop" });
    if (this.#lastThread !== undefined)
      await this.#untilExitedOrTerminated(this.#lastThread);
    this.#reader.close();
  }

  async #untilExitedOrTerminated(last: LastThread): Promise<void> {
    let cancelDeadline!: () => void;
    const deadline = new Promise<false>((resolve) => {
      cancelDeadline = this.#clock.schedule(
        () => resolve(false),
        this.#timing.closeDeadlineMs,
      );
    });
    const exitedInTime = await Promise.race([
      last.exited.then(() => true),
      deadline,
    ]);
    cancelDeadline();
    if (!exitedInTime) last.thread.terminate();
  }

  #attach(): void {
    this.#reader.close();
    const data: WorkerData = {
      indexPath: this.#indexPath,
      mainPath: this.#mainPath,
      idleMs: this.#timing.idleMs,
      stop: this.#flag.buffer,
    };
    let thread: SearchThread;
    try {
      thread = this.#spawn(data);
    } catch (error) {
      this.#fail(messageOf(error));
      return;
    }
    let exited!: () => void;
    this.#lastThread = {
      thread,
      exited: new Promise<void>((resolve) => {
        exited = resolve;
      }),
    };
    this.#thread = thread;
    this.#busy = false;
    thread.on("message", (report) => {
      if (this.#thread === thread) this.#receive(thread, report);
    });
    thread.on("error", (error) => {
      if (this.#thread === thread) this.#fail(error.message);
    });
    thread.on("exit", () => {
      exited();
      if (this.#thread !== thread) return;
      this.#thread = undefined;
      if (!this.#closed) this.#fail("the thread stopped without a report");
    });
    this.#request(thread);
  }

  #request(thread: SearchThread): void {
    this.#busy = true;
    this.#pending = false;
    this.#rebuildInFlight = this.#rebuildNeeded;
    thread.postMessage(
      this.#rebuildNeeded
        ? { type: "sync", full: true, rebuild: true }
        : { type: "sync", full: !this.#synced },
    );
  }

  #receive(thread: SearchThread, report: WorkerReport): void {
    if (report.type === "done") {
      this.#busy = false;
      this.#synced = true;
      this.#failures = 0;
      if (this.#rebuildInFlight) this.#settleRebuild();
      if (this.#pending) this.#request(thread);
      return;
    }
    if (report.type === "idle") {
      const lost = this.#busy;
      this.#thread = undefined;
      this.#busy = false;
      this.#rebuildInFlight = false;
      if (lost || this.#pending) {
        this.#pending = false;
        this.wake();
      }
      return;
    }
    if (report.suspect === true) {
      this.#suspectFailure(report.message);
      return;
    }
    this.#fail(report.message);
  }

  #suspectFailure(message: string): void {
    this.#fail(message);
    this.#claimSuspect();
  }

  #fail(message: string): void {
    if (this.#rebuildInFlight) this.#settleRebuild();
    this.#reader.close();
    this.#thread = undefined;
    this.#busy = false;
    this.#failures += 1;
    this.#warn(`[eta] search index: ${message}`);
    this.#retryAt = this.#clock.now() + this.#backoff();
    if (this.#pending) this.#armRetry();
  }

  #damaged(): void {
    this.#rebuildNeeded = true;
    this.#reader.suspend();
    this.wake();
  }

  #claimSuspect(): boolean {
    if (this.#suspectSpent) return false;
    this.#suspectSpent = true;
    this.#damaged();
    return true;
  }

  #settleRebuild(): void {
    this.#rebuildNeeded = false;
    this.#rebuildInFlight = false;
    this.#reader.resume();
  }

  #backoff(): number {
    return Math.min(
      this.#timing.backoffBaseMs * 2 ** (this.#failures - 1),
      this.#timing.backoffMaxMs,
    );
  }

  #armRetry(): void {
    if (this.#cancelRetry !== undefined) return;
    this.#cancelRetry = this.#clock.schedule(
      () => {
        this.#cancelRetry = undefined;
        if (this.#pending) {
          this.#pending = false;
          this.wake();
        }
      },
      Math.max(0, this.#retryAt - this.#clock.now()),
    );
  }
}
