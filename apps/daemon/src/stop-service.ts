/**
 * Stopping the daemon's own service from inside it, when the primary removes the machine.
 *
 * The reply has to reach the primary before the service manager stops this process, so the call
 * answers at once and the service is unregistered a moment later by a job of the service
 * manager's own (a launchd agent or a systemd transient unit): a plain child would be killed
 * with the service's process group or cgroup. That job runs `eta-daemon uninstall-service`,
 * which stops and disables the service and removes its unit file. The data directory
 * (`~/.eta`) and the executable stay on the machine. Only a daemon started by a service can do
 * this: one run from source or by hand refuses.
 */
import type { DaemonServiceResults } from "@eta/client-contracts";
import type { DetachedRunner, ServiceCommand } from "./service";
import process from "node:process";
import { detachedRunner } from "./service-manager";
import { installKind } from "./upgrade";

/** Time for the reply to leave before the service goes. */
export const STOP_SERVICE_DELAY_MS = 500;
/** The detached job that runs the uninstall; a second removal replaces what is left of it. */
export const UNINSTALL_JOB_NAME = "io.eta.daemon-uninstall";

export interface StopOwnServiceOptions {
  /** Read from this process by default. */
  env?: NodeJS.ProcessEnv | undefined;
  execPath?: string | undefined;
  /** The daemon's own command line; a compiled binary by default. */
  command?: ServiceCommand | undefined;
  runner?: Pick<DetachedRunner, "start"> | undefined;
  delayMs?: number | undefined;
  /** How the delayed run is arranged; `setTimeout` by default, a script in a test. */
  schedule?: ((run: () => Promise<void>, ms: number) => void) | undefined;
  warn?: ((message: string) => void) | undefined;
}

export async function stopOwnService(
  options: StopOwnServiceOptions = {},
): Promise<DaemonServiceResults["stopService"]> {
  const env = options.env ?? process.env;
  const execPath = options.execPath ?? process.execPath;
  const kind = installKind(env, execPath);
  if (kind !== "service")
    return {
      ok: false,
      unsupported: true,
      reason:
        kind === "source"
          ? "this daemon runs from source, so it is stopped where it was started"
          : "this daemon is not run by a service, so there is no service to stop",
    };
  const command = options.command ?? { program: execPath, args: [] };
  const runner = options.runner ?? detachedRunner();
  const warn = options.warn ?? ((message) => console.error(message));
  const schedule =
    options.schedule ??
    ((run: () => Promise<void>, ms: number): void => {
      setTimeout(() => void run(), ms);
    });
  schedule(async () => {
    try {
      await runner.start({
        name: UNINSTALL_JOB_NAME,
        argv: [command.program, ...command.args, "uninstall-service"],
        passEnv: [],
      });
    } catch (error) {
      warn(
        `could not stop the daemon service: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }, options.delayMs ?? STOP_SERVICE_DELAY_MS);
  return { ok: true };
}
