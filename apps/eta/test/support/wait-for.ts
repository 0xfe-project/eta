/** Polls `assertion` until it returns without throwing or `timeout` elapses. */
export async function waitFor(
  assertion: () => unknown | Promise<unknown>,
  options: { timeout?: number; interval?: number } = {},
): Promise<void> {
  const timeout = options.timeout ?? 5_000;
  const interval = options.interval ?? 10;
  const deadline = Date.now() + timeout;
  let lastError: unknown;
  for (;;) {
    try {
      await assertion();
      return;
    } catch (error) {
      lastError = error;
      if (Date.now() >= deadline) throw lastError;
      await new Promise<void>((resolve) => setTimeout(resolve, interval));
    }
  }
}
