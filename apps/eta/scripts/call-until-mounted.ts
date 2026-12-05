import { setTimeout as wait } from "node:timers/promises";

/**
 * Call a host op, retrying while the host is still mounting its plugins.
 * `/up` and `hello` can answer before `product.mount(server)` finishes registering `projects`,
 * so early calls fail with `unknown op: <target>.<action>` (see `scripts/upgrade-e2e/seed.ts`).
 * An op that is not mounted has not run, so retrying is safe.
 */
export async function callUntilMounted<T>(
  call: (target: string, action: string, args: unknown) => Promise<T>,
  target: string,
  action: string,
  args: unknown,
  options: {
    timeoutMs?: number;
    intervalMs?: number;
    hostExitCode?: () => number | null | undefined;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
  } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 60_000;
  const intervalMs = options.intervalMs ?? 100;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => wait(ms));
  const missing = `unknown op: ${target}.${action}`;
  const deadline = now() + timeoutMs;

  const checkHostExited = (): void => {
    const code = options.hostExitCode?.();
    if (code !== null && code !== undefined) {
      throw new Error(
        `host exited with code ${code} before ${target}.${action} mounted`,
      );
    }
  };

  for (;;) {
    checkHostExited();
    try {
      return await call(target, action, args);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes(missing)) throw error;
      checkHostExited();
      const remaining = deadline - now();
      if (remaining <= 0) {
        throw new Error(
          `timed out waiting for ${target}.${action} to mount after ${timeoutMs}ms: ${message}`,
        );
      }
      await sleep(Math.min(intervalMs, remaining));
    }
  }
}
