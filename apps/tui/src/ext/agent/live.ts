import type { ConnectionController, WireClient } from "../../connection/types";

const DEFAULT_WAIT_MS = 10_000;

/**
 * A target's sections as the host has them now, for code outside React. Subscribes to the
 * target, waits until the held copy is one that follows the host (version above 0, see
 * `TargetState.version`) and `ready` holds, and releases the subscription either way. Rejects with
 * `failure` when that does not happen within the wait, or the host has no such target.
 */
export async function readLive(
  wire: WireClient,
  target: string,
  options: {
    ready: (sections: Record<string, unknown>) => boolean;
    failure: string;
    timeoutMs?: number;
    /** Stop waiting for a guide snapshot when its host is replaced. */
    connection?: ConnectionController;
  },
): Promise<Record<string, unknown>> {
  const { connection } = options;
  const ready = Promise.withResolvers<Record<string, unknown>>();
  const fail = () => ready.reject(new Error(options.failure));
  const check = () => {
    if (connection && connection.getState().wire !== wire) return fail();
    const state = wire.store.getState();
    if (state.missing[target]) return fail();
    const held = state.targets[target];
    if (held && held.version > 0 && options.ready(held.sections))
      ready.resolve(held.sections);
  };
  const release = wire.subscribe(target);
  const timer = setTimeout(fail, options.timeoutMs ?? DEFAULT_WAIT_MS);
  const stopWatching = wire.store.subscribe(check);
  const stopConnection = connection?.subscribe(check);
  try {
    check();
    return await ready.promise;
  } finally {
    clearTimeout(timer);
    stopConnection?.();
    stopWatching();
    release();
  }
}
