/**
 * How a process is told to stop where there are no signals. Windows has no SIGTERM: what ends a
 * process from outside there ends it on the spot. So the service shell (`apps/eta/service-shell`)
 * makes up a name for a pipe, says it in `ETA_STOP_PIPE`, and this listens: a line on it is a
 * SIGTERM, and the handlers that already exist for one do the rest. Only the shell knows the name,
 * and out of the environment it goes, or everything the host starts would.
 *
 * Elsewhere, or by hand, the variable is not there and this does nothing.
 */
import type { ProcessEnv } from "node:process";
import { listen } from "sockets";
import process from "node:process";

export async function listenForStop(
  env: ProcessEnv = process.env,
): Promise<void> {
  const pipe = env.ETA_STOP_PIPE;
  if (pipe === undefined || pipe === "") return;
  delete env.ETA_STOP_PIPE;

  const server = listen({ path: pipe });

  // Don't wait for opened; just start accepting in the background.
  (async () => {
    try {
      // Keep accepting until something kills us or the listener closes.
      while (true) {
        const conn = await server.accept();
        if (conn === null) {
          // Listener closed.
          break;
        }
        // The stop signal arrives as data on the socket. When we see it, emit SIGTERM.
        const reader = conn.readable.getReader();
        try {
          while (true) {
            const { done } = await reader.read();
            if (done) break;
            // Any data means: stop.
            if (process.listenerCount("SIGTERM") === 0) {
              process.exit(143);
            }
            process.emit("SIGTERM", "SIGTERM");
            break;
          }
        } finally {
          reader.releaseLock();
        }
        await conn.close();
      }
    } catch {
      // Errors are fine; just stop the loop.
    }
  })();
}
