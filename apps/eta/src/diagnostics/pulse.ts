/**
 * The host's pulse: that it is alive, and whether it gets to run.
 *
 * A host that is killed says nothing, and a quiet one may have written its last entry hours before.
 * So it notes every half minute that it lives and what it uses: one row written over, no entry. The
 * next start reads it. And a timer that comes late says that nothing else on the host's thread ran
 * either, which is what a client sees as a lost connection.
 *
 * Late for one of two reasons. Something on the thread held it, computing or waiting on a disk or a
 * lock: a second thread that only counts went on counting meanwhile. Or the process was not run at
 * all (the computer slept, the process was stopped, the processors were taken): then that thread
 * did not count either.
 */
import type { DiagnosticsStore, LogInput } from "./store";
import process from "node:process";
import { Worker } from "node:worker_threads";
import { workerUrl } from "../resources";

const ALIVE_MS = 30_000;
const TICK_MS = 500;
/** How often the second thread counts. */
export const BEAT_MS = 500;
/** Late by this much while the process ran: something in the host held the event loop. */
const BLOCKED_MS = 2000;
/** Late by this much while it did not: the host was not run. */
const IDLE_MS = 10_000;
/**
 * How much of the time has to be the process's own for it to be busy. Little: a crowded computer
 * shares its processors out. While the computer sleeps it is none.
 */
const BUSY = 0.2;
/** How much of the time the second thread has to have counted for the process to have run. */
const RAN = 0.5;

/**
 * What a tick that came `lateMs` late says, the process having used `cpuMs` of processor time
 * meanwhile and the second thread having counted `beats` times; undefined without that thread.
 */
export function stallOf(
  lateMs: number,
  cpuMs: number,
  beats?: number,
): LogInput | undefined {
  const seconds = (lateMs / 1000).toFixed(1);
  const attributes = {
    lateMs: Math.round(lateMs),
    cpuMs: Math.round(cpuMs),
    ...(beats === undefined ? {} : { beats }),
  };
  if (cpuMs >= lateMs * BUSY || (beats ?? 0) * BEAT_MS >= lateMs * RAN)
    return lateMs < BLOCKED_MS
      ? undefined
      : {
          level: "warn",
          source: "host",
          message: `the event loop was blocked for ${seconds} s`,
          attributes,
        };
  return lateMs < IDLE_MS
    ? undefined
    : {
        level: "info",
        source: "host",
        message: `the host did not run for ${seconds} s (the computer may have slept)`,
        attributes,
      };
}

/** The last time something held the event loop: when it let go, and for how long it had held. */
export interface Blocked {
  at: number;
  lateMs: number;
}

let blocked: Blocked | undefined;

/** Undefined while nothing has held the event loop since the host started. */
export const lastBlocked = (): Blocked | undefined => blocked;

/** Until the returned function is called. Keeps no process alive. */
export function startPulse(store: DiagnosticsStore): () => void {
  const alive = (): void => store.alive(process.memoryUsage.rss());
  alive();
  let count: Int32Array | undefined = new Int32Array(new SharedArrayBuffer(4));
  const entry = workerUrl("pulse");
  const counter = new Worker(
    entry === undefined
      ? new URL("./pulse-worker.ts", import.meta.url)
      : new URL(entry),
    { workerData: count.buffer },
  );
  counter.on("error", (error) => {
    count = undefined;
    store.log({
      level: "warn",
      source: "host",
      message: `the pulse's second thread stopped: ${error.message}`,
    });
  });
  counter.unref();
  let counted = 0;
  const beat = setInterval(alive, ALIVE_MS);
  let last = performance.now();
  let used = process.cpuUsage();
  const tick = setInterval(() => {
    const now = performance.now();
    const { user, system } = process.cpuUsage(used);
    used = process.cpuUsage();
    const lateMs = now - last - TICK_MS;
    const beats = count === undefined ? undefined : Atomics.load(count, 0);
    const stall = stallOf(
      lateMs,
      (user + system) / 1000,
      beats === undefined ? undefined : beats - counted,
    );
    counted = beats ?? 0;
    last = now;
    if (stall?.level === "warn") blocked = { at: Date.now(), lateMs };
    if (stall !== undefined) store.log(stall);
  }, TICK_MS);
  beat.unref();
  tick.unref();
  return () => {
    clearInterval(beat);
    clearInterval(tick);
    void counter.terminate();
  };
}
