import type { Clock } from "./clock";
import type { WorkerReport, WorkerRequest } from "./protocol";
import { SuspectDamageError } from "./corruption";
import { messageOf } from "./protocol";

export interface SyncTarget {
  sync: (options: { full: boolean; onBatch: () => void }) => unknown;
  close: () => void;
}

export interface SyncLoopOptions {
  open: (rebuild: boolean) => SyncTarget;
  afterBatch: () => void;
  stopRequested: () => boolean;
  report: (report: WorkerReport) => void;
  exit: () => void;
  idleMs: number;
  clock: Clock;
}

class SyncStopped extends Error {}

function failureOf(error: unknown): WorkerReport {
  const message = messageOf(error);
  return error instanceof SuspectDamageError
    ? { type: "failed", message, suspect: true }
    : { type: "failed", message };
}

export class SyncLoop {
  readonly #options: SyncLoopOptions;
  #target: SyncTarget | undefined;
  #cancelIdle: (() => void) | undefined;

  constructor(options: SyncLoopOptions) {
    this.#options = options;
  }

  handle(request: WorkerRequest): void {
    this.#cancelIdle?.();
    this.#cancelIdle = undefined;
    if (request.type === "stop") {
      this.#finish();
      return;
    }
    this.#sync(request.full, request.rebuild === true);
  }

  #sync(full: boolean, rebuild: boolean): void {
    try {
      if (rebuild) this.#close();
      this.#target ??= this.#options.open(rebuild);
      this.#target.sync({ full, onBatch: () => this.#batch() });
      this.#options.report({ type: "done" });
      this.#cancelIdle = this.#options.clock.schedule(
        () => this.#idle(),
        this.#options.idleMs,
      );
    } catch (error) {
      this.#close();
      if (!(error instanceof SyncStopped))
        this.#options.report(failureOf(error));
      this.#options.exit();
    }
  }

  #batch(): void {
    this.#options.afterBatch();
    if (this.#options.stopRequested()) throw new SyncStopped("stop requested");
  }

  #idle(): void {
    this.#cancelIdle = undefined;
    this.#close();
    this.#options.report({ type: "idle" });
    this.#options.exit();
  }

  #finish(): void {
    this.#close();
    this.#options.exit();
  }

  #close(): void {
    this.#target?.close();
    this.#target = undefined;
  }
}
