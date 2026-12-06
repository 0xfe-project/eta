/**
 * Synchronous sleep helper.
 */

/** Blocks the current thread for `ms` milliseconds, preferring `Atomics.wait` when available. */
export function sleepSync(ms: number): void {
  if (ms <= 0) return;
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    return;
  } catch {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      // Busy-wait fallback if SharedArrayBuffer/Atomics.wait is unavailable.
    }
  }
}
