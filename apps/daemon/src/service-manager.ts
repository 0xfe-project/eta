/**
 * The kind of service this computer has, behind the one `PlatformServiceAdapter` registry.
 *
 * Linux has systemd, macOS has launchd, and Windows has two backends under the same interface:
 * a real Windows service (`windowsServiceAdapter`) and a per-user scheduled task
 * (`windowsTaskAdapter`, requiring no elevation).
 */
import type {
  DetachedRunner,
  PlatformServiceAdapter,
  ServiceCommand,
  ServiceDefinition,
  ServiceManager,
  ServiceUnit,
} from "./service";
import type { WindowsOptions } from "./service-windows";
import type { TaskOptions } from "./service-windows-task";
import { homedir } from "node:os";
import process from "node:process";
import { DAEMON_UNIT } from "./service";
import { launchdAdapter } from "./service-launchd";
import { systemdAdapter } from "./service-systemd";
import { windowsServiceAdapter } from "./service-windows";
import { windowsTaskAdapter } from "./service-windows-task";

type CombinedOptions = WindowsOptions & Partial<TaskOptions>;

const ADAPTERS: readonly PlatformServiceAdapter<CombinedOptions>[] = [
  {
    id: launchdAdapter.id,
    platform: launchdAdapter.platform,
    definition: launchdAdapter.definition,
    createManager: (unit, windows) =>
      launchdAdapter.createManager(
        unit,
        windows === undefined ? {} : { jobs: [windows.worker.name] },
      ),
    createRunner: () => launchdAdapter.createRunner(),
    detectsProcess: launchdAdapter.detectsProcess,
  },
  {
    id: systemdAdapter.id,
    platform: systemdAdapter.platform,
    definition: systemdAdapter.definition,
    createManager: (unit) => systemdAdapter.createManager(unit),
    createRunner: () => systemdAdapter.createRunner(),
    detectsProcess: systemdAdapter.detectsProcess,
  },
  windowsServiceAdapter,
  windowsTaskAdapter,
];

function adaptersFor(
  platform: NodeJS.Platform,
): readonly PlatformServiceAdapter<CombinedOptions>[] {
  return ADAPTERS.filter((adapter) => adapter.platform === platform);
}

/**
 * Serializes a service unit definition for `platform` via the registered platform adapter.
 */
export function serviceDefinition(
  command: ServiceCommand,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
  unit: ServiceUnit = DAEMON_UNIT,
): ServiceDefinition {
  const primary = adaptersFor(platform)[0];
  if (primary === undefined) {
    throw new Error(
      `no service support on ${platform}: only systemd (Linux), launchd (macOS) and Windows services, so start it by hand`,
    );
  }
  return primary.definition(command, home, unit);
}

/** Without `windows`, a program with no Windows service of its own: the daemon. */
export function serviceManager(
  unit: ServiceUnit,
  windows?: WindowsOptions,
): ServiceManager {
  const primary = adaptersFor(process.platform)[0];
  const manager = primary?.createManager(unit, windows);
  if (manager !== undefined) return manager;
  throw new Error(
    `no service support on ${process.platform}: only systemd (Linux), launchd (macOS) and, for the host, Windows services, so start it by hand`,
  );
}

export function detachedRunner(windows?: WindowsOptions): DetachedRunner {
  const primary = adaptersFor(process.platform)[0];
  const runner = primary?.createRunner(windows);
  if (runner !== undefined) return runner;
  throw new Error(`nothing to run a detached job on ${process.platform}`);
}

/**
 * Finds whichever registered backend on the current platform has `unit` installed
 * (e.g. on Windows, checks Windows Service first, then Windows Scheduled Task).
 */
export async function installedServiceManager(
  unit: ServiceUnit,
  windows?: CombinedOptions,
): Promise<{ manager: ServiceManager; argv: string[] } | undefined> {
  for (const adapter of adaptersFor(process.platform)) {
    const manager = adapter.createManager(unit, windows);
    if (manager === undefined) continue;
    const argv = await manager.installed();
    if (argv !== undefined) return { manager, argv };
  }
  return undefined;
}

/**
 * Returns a `DetachedRunner` backed by whichever registered platform backend
 * runs `unit` (selecting dynamically when a platform supports multiple backends).
 */
export function installedDetachedRunner(
  unit: ServiceUnit,
  windows?: CombinedOptions,
): DetachedRunner {
  const adapters = adaptersFor(process.platform);
  if (adapters.length <= 1) return detachedRunner(windows);

  const chosen = async (): Promise<DetachedRunner> => {
    for (const adapter of adapters) {
      const manager = adapter.createManager(unit, windows);
      if (manager !== undefined && (await manager.installed()) !== undefined) {
        const runner = adapter.createRunner(windows);
        if (runner !== undefined) return runner;
      }
    }
    const runner = adapters.at(-1)?.createRunner(windows);
    if (runner !== undefined) return runner;
    throw new Error(`nothing to run a detached job on ${process.platform}`);
  };

  return {
    start: async (job) => (await chosen()).start(job),
    stop: async (name) => (await chosen()).stop(name),
  };
}

/**
 * Whether `env` indicates this process was launched by any registered platform service backend
 * (systemd `INVOCATION_ID`, launchd `XPC_SERVICE_NAME`, or Windows shell `ETA_STOP_PIPE`).
 */
export function isManagedServiceProcess(
  env: NodeJS.ProcessEnv = process.env,
  unitName: string = DAEMON_UNIT.name,
): boolean {
  return ADAPTERS.some((adapter) => adapter.detectsProcess(env, unitName));
}
