/**
 * A process started to outlive this one, its output appended to a log.
 *
 * Xmas.JS's `spawn` has no `detached`, no file descriptors for stdio and no `unref()`, so on POSIX
 * a shell starts it in the background under `nohup` and is gone at once: the process is then no
 * child of this one, and the hangup of a closing terminal does not reach it. Windows has no such
 * shell; there it is a child whose output is dropped (a Windows host runs as a service, where the
 * service manager starts the worker).
 */
import { spawn } from "node:child_process";
import { once } from "node:events";
import process from "node:process";

/** `sh -c` with the log, then the command: `$1` is the log, the rest runs. */
const BACKGROUND = 'log=$1; shift; nohup "$@" >>"$log" 2>&1 </dev/null &';

export async function startDetached(
  argv: readonly string[],
  options: {
    log: string;
    cwd?: string;
    env?: Record<string, string | undefined>;
  },
): Promise<void> {
  const [program, ...args] = argv;
  if (program === undefined) throw new Error("nothing to start");
  const common = {
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    ...(options.env === undefined ? {} : { env: options.env }),
    stdio: "ignore" as const,
  };
  if (process.platform === "win32") {
    spawn(program, args, common);
    return;
  }
  const shell = spawn(
    "/bin/sh",
    ["-c", BACKGROUND, "sh", options.log, program, ...args],
    common,
  );
  const [code] = (await once(shell, "exit")) as [number | null];
  if (code !== 0) throw new Error(`could not start ${program} (sh: ${code})`);
}
