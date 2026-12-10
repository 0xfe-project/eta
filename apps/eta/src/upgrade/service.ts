/**
 * The host as the user's service, seen from outside it: `eta-host upgrade` runs in a shell, not in
 * the service, so it asks the computer's service manager what is installed and what state it is
 * in. `serviceManager` knows the kinds of manager; what is the host's here is asking `/up`.
 *
 * With no service installed the upgrade only replaces the file. A host the desktop app runs has
 * the app for its service (`desktop.ts`), whatever else is installed.
 */
import type {
  DetachedRunner,
  ServiceManager,
  ServiceStatus,
  ServiceUnit,
  WindowsOptions,
} from "@eta/daemon";
import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { get } from "node:http";
import { isAbsolute, relative } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import {
  detachedRunner,
  serviceManager,
  windowsAccountProfile,
} from "@eta/daemon";
import { RUN_OPTIONS } from "../cli";
import { defaultDataDir } from "../data-dir";
import { Tailscale } from "../machines/tailscale";
import { hostProgram } from "../program";
import { desktopRunner, desktopService } from "./desktop";

/** The host as a user service: one per user, like the daemon. */
export const HOST_UNIT: ServiceUnit = {
  name: "io.eta.host",
  description: "eta host",
  args: [],
};

function reinstallHint(
  dataDir = defaultDataDir(),
  execPath = process.execPath,
): string {
  return `The ${HOST_UNIT.name} service does not pin its default data directory. Reinstall it with \`${hostProgram({ dataDir, execPath })} install-service\` and its usual flags.`;
}

/** What runs the upgrade, outside the service it restarts. */
export const WORKER_NAME = "io.eta.host-upgrade";

const UP_TIMEOUT_MS = 3000;

export interface HostService {
  /** The file the service runs. */
  readonly program: string;
  /** What a person types to start it. */
  readonly startCommand: string;
  status: () => Promise<ServiceStatus>;
  stop: () => Promise<void>;
  start: () => Promise<void>;
  /** Whether what listens on the service's port says it is up. */
  up: () => Promise<boolean>;
}

const windows: WindowsOptions = {
  worker: { name: WORKER_NAME, description: "eta host upgrade" },
};

export const hostManager = (unit: ServiceUnit = HOST_UNIT): ServiceManager =>
  serviceManager(unit, windows);

/** Whether two paths are one file; Windows's names have no case. */
export function sameFile(one: string, other: string): boolean {
  try {
    const [first, second] = [realpathSync(one), realpathSync(other)];
    return process.platform === "win32"
      ? first.toLowerCase() === second.toLowerCase()
      : first === second;
  } catch {
    return false;
  }
}

/** Works before a directory exists; also recognizes an existing directory reached via a link. */
function sameDirectory(one: string, other: string): boolean {
  return relative(one, other) === "" || sameFile(one, other);
}

/** The OS unit is a singleton for the account, not one per host binary or per HOME. */
export function ownsHostUnit(dataDir: string): boolean {
  if (process.platform === "win32") {
    const profile = windowsAccountProfile();
    return (
      profile !== undefined && sameDirectory(dataDir, defaultDataDir(profile))
    );
  }
  // ~name is the system account record, whereas homedir() follows a changed HOME.
  const said = spawnSync("sh", ["-c", 'eval printf %s "~$(id -un)"'], {
    encoding: "utf8",
    timeout: 2000,
  });
  const home =
    said.status === 0 && said.stdout.startsWith("/") ? said.stdout : undefined;
  return sameDirectory(dataDir, defaultDataDir(home));
}

/** A legacy updater cannot run the new preflight before it swaps the binary. On the
 * first start of that binary, detect the actual service child before creating any files.
 * A manual host (even a descendant of the service) is not identified by its executable. */
export async function checkAmbientServiceRoot(dataDir: string): Promise<void> {
  if (sameDirectory(dataDir, defaultDataDir())) return;
  const { env, pid, platform } = process;
  if (platform === "win32") {
    // The SCM shell supplies this private pipe at spawn, before its child PID is published.
    // The desktop/TUI launchers have distinct pipe names. listenForStop scrubs it before
    // a host can start any children of its own.
    if (env.ETA_STOP_PIPE?.startsWith(String.raw`\\.\pipe\eta-stop-`))
      throw new Error(reinstallHint());
    return;
  }
  let named = false;
  if (platform === "darwin") {
    named = env.XPC_SERVICE_NAME === HOST_UNIT.name;
    if (!named && process.ppid !== 1) return;
  } else if (platform === "linux") {
    try {
      named = readFileSync("/proc/self/cgroup", "utf8")
        .split("\n")
        .some((line) => line.split("/").includes(`${HOST_UNIT.name}.service`));
    } catch {
      // A private procfs may not expose a cgroup. Ask systemd using the invocation context.
    }
    if (!named && !env.INVOCATION_ID) return;
  } else return;

  const manager = hostManager();
  try {
    const state = await manager.status().catch(() => undefined);
    if (state?.pid && state.pid !== pid) return;
    // A terminal may inherit systemd's invocation ID even with no user manager or
    // installed host at all. Its own env-only selector is still valid.
    if (!state?.pid && !named && !(await manager.installed())) return;
  } catch {
    // No reliable answer in a manager context: an explicit selector is unambiguous.
  }
  throw new Error(
    `${reinstallHint()} If starting a separate host yourself, pass --data-dir before its flags.`,
  );
}

/** A custom root does not own either the shared executable or the singleton worker slot. */
export function canManageProgram(dataDir: string): boolean {
  return (
    ownsHostUnit(dataDir) ||
    (sameDirectory(dataDir, defaultDataDir()) && desktopRunner() !== undefined)
  );
}

export function hostRunner(dataDir: string): DetachedRunner {
  if (!canManageProgram(dataDir))
    throw new Error("an isolated host cannot manage the shared host program");
  return desktopRunner() ?? detachedRunner(windows);
}

/** Where to ask a service with these flags: loopback, for a host that listens everywhere. */
export async function upUrl(args: readonly string[]): Promise<string> {
  const { values } = parseArgs({
    args: [...args],
    options: RUN_OPTIONS,
    strict: false,
    allowPositionals: true,
  });
  const port = String(values.port);
  if (port === "0")
    throw new Error(
      "the service listens on any free port, so it cannot be asked",
    );
  let host = String(values.host);
  if (host === "tailscale") {
    const address = await new Tailscale().address();
    if (address === undefined)
      throw new Error("the service listens on Tailscale, which is not up here");
    host = address;
  }
  if (host === "0.0.0.0") host = "127.0.0.1";
  if (host === "::") host = "::1";
  if (host.includes(":")) host = `[${host}]`;
  return `http://${host}:${port}/up`;
}

/**
 * `node:http`, not `fetch`: Bun's `fetch` honours `http_proxy` for anything but loopback, and a
 * proxy cannot reach a tailnet address, which would read as a host that did not come up.
 */
export const askUp = (url: string): Promise<boolean> =>
  new Promise((resolve) => {
    const request = get(url, { timeout: UP_TIMEOUT_MS }, (answer) => {
      answer.resume();
      resolve(answer.statusCode === 200);
    });
    request.on("error", () => resolve(false));
    request.on("timeout", () => {
      request.destroy();
      resolve(false);
    });
  });

/** The installed service, whether it is running or not; undefined when there is none. */
export async function findHostService(
  dataDir: string,
  purpose: "maintenance" | "upgrade" = "maintenance",
): Promise<HostService | undefined> {
  const desktop = sameDirectory(dataDir, defaultDataDir())
    ? await desktopService()
    : undefined;
  return (
    desktop ??
    (ownsHostUnit(dataDir)
      ? await installedService(purpose === "upgrade" ? dataDir : undefined)
      : undefined)
  );
}

/**
 * Whether the computer's own service manager runs this process: not the desktop app, and not a
 * host someone started. A manager that cannot be asked counts as none.
 */
export async function runByInstalledService(
  dataDir: string,
  execPath: string = process.execPath,
): Promise<boolean> {
  if (!ownsHostUnit(dataDir)) return false;
  try {
    if ((await desktopService()) !== undefined) return false;
    const service = await installedService();
    return (
      service !== undefined &&
      (await service.status()).running &&
      sameFile(service.program, execPath)
    );
  } catch {
    return false;
  }
}

/** The service the computer's own manager runs, leaving the desktop app out. */
async function installedService(
  upgradeRoot?: string,
): Promise<HostService | undefined> {
  const manager = hostManager();
  const argv = await manager.installed();
  if (argv === undefined) return undefined;
  const [program] = argv;
  if (program === undefined)
    throw new Error(`${manager.name} is registered with no command`);
  if (upgradeRoot !== undefined) {
    // Installed argv is either [exe, ...flags] or [bun, main.ts, ...flags].
    const pos = argv[1] && isAbsolute(argv[1]) ? 2 : 1;
    const pinned = argv[pos] === "--data-dir" ? argv[pos + 1] : undefined;
    if (!pinned || !isAbsolute(pinned) || !sameDirectory(pinned, upgradeRoot))
      throw new Error(reinstallHint(upgradeRoot, program));
  }
  const url = await upUrl(argv.slice(1));
  return {
    program,
    startCommand: manager.startCommand,
    status: manager.status,
    stop: manager.stop,
    start: manager.start,
    up: () => askUp(url),
  };
}
