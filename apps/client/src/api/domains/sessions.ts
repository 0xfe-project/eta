import { mutationOf } from "../eta-query";

/**
 * How long a compaction someone asked for is waited for: a summary takes a model call, and an
 * external runtime is given nine minutes (the host's own wait) to say it is done.
 */
const COMPACT_TIMEOUT_MS = 10 * 60 * 1000;

export const sessionsApi = {
  mutations: {
    stopTask: mutationOf((trpc) => trpc.sessions.stopTask),

    compact: mutationOf((trpc) => trpc.sessions.compact),

    /** `compact` that waits as long as a compaction can take. */
    compactAwaited: mutationOf((trpc) => trpc.sessions.compact, {
      timeoutMs: COMPACT_TIMEOUT_MS,
    }),
  },
};
