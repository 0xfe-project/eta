/* eslint-disable no-console -- the worker is a command line; what it prints is its output */
/**
 * Putting a backup back and starting over from the page: what `eta-host restore` and `eta-host
 * reset` do, with the host stopped before and started again after.
 *
 * Neither may run while a host has the database open, and a host cannot start itself again once
 * it has stopped, so it hands the work to a worker, `eta-host maintain --worker <id>`, that
 * outlives it:
 *
 * - A host its own running service runs (systemd, launchd, a Windows service, the desktop app):
 *   the worker runs under the service manager, as the upgrade's does (`upgrade/worker.ts`), and
 *   stops and starts the service.
 * - Any other host (started from a terminal, or from source): the worker is a process apart from
 *   the host's; the host stops itself once the worker runs, and the worker starts it again with
 *   the words, folder and environment it was started with, its output going to
 *   `<dataDir>/host-output.log`. A host started in a terminal comes back without it.
 *
 * The worker says how it is going in `<dataDir>/maintenance-status.json`, which the host publishes
 * when it is back. It takes the upgrade's lock: one of the two at a time.
 */
import type {
  MaintenanceAction,
  MaintenancePhase,
  MaintenanceStatus,
} from "@eta/client-contracts";
import type { DetachedRunner } from "@eta/daemon";
import type { HostService } from "./upgrade/service";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { keyFingerprint, listBackups } from "./backups";
import { hostArgv } from "./program";
import { listResets } from "./reset";
import { resetCommand } from "./reset-command";
import { COMPILED } from "./resources";
import { restoreCommand } from "./restore-command";
import { findRunningHost } from "./running";
import {
  findHostService,
  hostRunner,
  sameFile,
  WORKER_NAME,
} from "./upgrade/service";
import { readStatus as readUpgradeStatus } from "./upgrade/status";
import { takeLock } from "./upgrade/upgrade";

/** The host gets this long to close before the worker ends it. */
const STOP_MS = 60_000;
/** A start runs the migrations a restored database lacks. */
const START_MS = 120_000;
const POLL_MS = 200;
/** The worker gets this long to start and say its pid. */
const START_GRACE_MS = 30_000;
/** What the worker keeps of the command's output. */
const OUTPUT_LINES = 50;

/** How the host comes back. */
type Restart = { kind: "service" } | ({ kind: "respawn" } & HandStarted);

/** A host nothing runs, as it was started. */
export interface HandStarted {
  argv: string[];
  cwd: string;
  /** The host to wait for. */
  pid: number;
}

interface Stored extends MaintenanceStatus {
  restart: Restart;
  /** The worker; 0 until it has started. */
  pid: number;
}

const statusPath = (dataDir: string): string =>
  join(dataDir, "maintenance-status.json");
/** What a host the worker started says. */
export const outputPath = (dataDir: string): string =>
  join(dataDir, "host-output.log");

function write(dataDir: string, status: Stored): void {
  mkdirSync(dataDir, { recursive: true });
  const path = statusPath(dataDir);
  const part = `${path}.${process.pid}.part`;
  writeFileSync(part, JSON.stringify(status), { mode: 0o600 });
  renameSync(part, path);
}

function readStored(dataDir: string): Stored | undefined {
  try {
    const stored = JSON.parse(
      readFileSync(statusPath(dataDir), "utf8"),
    ) as Stored;
    return typeof stored.id === "string" ? stored : undefined;
  } catch {
    return undefined;
  }
}

export function alive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The last one, if there was one. One that says it runs with no worker doing it has failed. */
export function readMaintenance(
  dataDir: string,
  now: number = Date.now(),
): MaintenanceStatus | undefined {
  const stored = readStored(dataDir);
  if (stored === undefined) return undefined;
  const { restart: _restart, pid, ...status } = stored;
  const gone =
    status.state === "running" &&
    (pid === 0 ? now - status.startedAt > START_GRACE_MS : !alive(pid));
  return gone
    ? {
        ...status,
        state: "failed",
        error: "the worker stopped before it finished",
        endedAt: status.endedAt ?? now,
      }
    : status;
}

/** Environment a host took out of its own at start, to start it again with. */
export const startEnv: Record<string, string> = {};

/** Keep a value the host took out of its environment, for a start the worker makes. */
export function keepForRestart(name: string, value: string | undefined): void {
  if (value !== undefined) startEnv[name] = value;
}

/** Why the page may not do this: a name that is not a backup, or one that cannot be put back. */
function refusal(
  dataDir: string,
  action: MaintenanceAction,
): string | undefined {
  if (action.kind === "reset") return undefined;
  if (listResets(dataDir).some((one) => one.name === action.name))
    return undefined;
  const backup = listBackups(dataDir).find((one) => one.name === action.name);
  if (backup === undefined) return `there is no backup ${action.name}`;
  if (backup.check !== null && backup.check !== "ok")
    return `${action.name} did not pass its check`;
  const key = keyFingerprint(dataDir);
  if (key !== null && backup.key !== null && backup.key !== key)
    return `${action.name} was sealed under another key`;
  return undefined;
}

export interface MaintenanceStart {
  dataDir: string;
  action: MaintenanceAction;
  /** The rest is here for a test. */
  compiled?: boolean;
  execPath?: string;
  findService?: () => Promise<HostService | undefined>;
  runner?: DetachedRunner;
  /** The words that started this host, for starting it again. */
  argv?: string[];
  /** Ends this host the way a stop does. */
  stopHost?: () => void;
}

/** A worker of this file apart from this process, with its environment. */
export function startWorker(dataDir: string, words: string[]): void {
  const log = openSync(outputPath(dataDir), "a", 0o600);
  try {
    const [program, ...rest] = [...hostArgv(), ...words];
    spawn(program!, rest, {
      detached: true,
      windowsHide: true,
      stdio: ["ignore", log, log],
      env: { ...process.env, ...startEnv },
    }).unref();
  } finally {
    closeSync(log);
  }
}

/** Waits for the host that is stopping itself, and ends it when it does not. */
export async function waitForExit(pid: number): Promise<void> {
  if (await waitFor(() => !alive(pid), STOP_MS)) return;
  process.kill(pid, "SIGTERM");
  if (!(await waitFor(() => !alive(pid), STOP_MS)))
    throw new Error(`the host (pid ${pid}) did not stop`);
}

/** Starts it again with the words, folder and environment it had. */
export function startAgain(dataDir: string, host: HandStarted): void {
  const log = openSync(outputPath(dataDir), "a", 0o600);
  try {
    const [program, ...rest] = host.argv;
    spawn(program!, rest, {
      cwd: host.cwd,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", log, log],
      env: process.env,
    }).unref();
  } finally {
    closeSync(log);
  }
}

/** Hand the work to a worker; its id. The host stops soon after, when no service does it. */
export async function startMaintenance(
  options: MaintenanceStart,
): Promise<string> {
  const { dataDir, action } = options;
  const refused = refusal(dataDir, action);
  if (refused !== undefined) throw new Error(`data.maintain: ${refused}`);
  if (readUpgradeStatus(dataDir)?.state === "running")
    throw new Error("data.maintain: an upgrade is running");
  if (readMaintenance(dataDir)?.state === "running")
    throw new Error("data.maintain: one is running already");

  const execPath = options.execPath ?? process.execPath;
  const service =
    (options.compiled ?? COMPILED)
      ? await (options.findService ?? findHostService)()
      : undefined;
  const serviced =
    service !== undefined &&
    (await service.status()).running &&
    sameFile(service.program, execPath);

  const id = randomUUID();
  const restart: Restart = serviced
    ? { kind: "service" }
    : {
        kind: "respawn",
        argv: options.argv ?? [...hostArgv(), ...process.argv.slice(2)],
        cwd: process.cwd(),
        pid: process.pid,
      };
  write(dataDir, {
    id,
    action,
    state: "running",
    phase: "stopping",
    error: null,
    startedAt: Date.now(),
    endedAt: null,
    output: [],
    restart,
    pid: 0,
  });

  const worker = ["maintain", "--worker", id];
  if (serviced) {
    // The upgrade's slot: a service manager runs one job of a name, and the lock keeps the two apart.
    await (options.runner ?? hostRunner()).start({
      name: WORKER_NAME,
      argv: [service.program, ...worker],
      passEnv: ["PATH"],
    });
    return id;
  }
  startWorker(dataDir, worker);
  // After the answer has gone out.
  setTimeout(
    options.stopHost ?? (() => process.emit("SIGTERM", "SIGTERM")),
    300,
  );
  return id;
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** A `systemctl` that dies is not a service that failed, and leaving here leaves the host down. */
const twice = (step: () => Promise<void>): Promise<void> => step().catch(step);

export async function waitFor(
  check: () => boolean | Promise<boolean>,
  ms: number,
): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await check()) return true;
    await sleep(POLL_MS);
  }
  return check();
}

/** Runs the command, keeping what it prints. */
async function run(
  dataDir: string,
  action: MaintenanceAction,
): Promise<{ code: number; output: string[] }> {
  const output: string[] = [];
  const keep =
    (print: (...words: unknown[]) => void) =>
    (...words: unknown[]) => {
      output.push(words.map(String).join(" "));
      print(...words);
    };
  const { log, error } = console;
  console.log = keep(log);
  console.error = keep(error);
  try {
    const code =
      action.kind === "restore"
        ? await restoreCommand([action.name, "--yes"], { dataDir })
        : await resetCommand(
            [...(action.factory ? ["--factory"] : []), "--yes"],
            { dataDir },
          );
    return { code, output: output.slice(-OUTPUT_LINES) };
  } finally {
    console.log = log;
    console.error = error;
  }
}

/** `eta-host maintain --worker <id>`: the worker. Not in the usage. */
export async function maintainCommand(
  args: string[],
  options: { dataDir: string },
): Promise<number> {
  const { dataDir } = options;
  const { values } = parseArgs({
    args,
    options: { worker: { type: "string" } },
    strict: true,
  });
  const stored = readStored(dataDir);
  if (stored === undefined || stored.id !== values.worker) {
    console.error("eta-host maintain: no such work");
    return 1;
  }
  let status: Stored = { ...stored, pid: process.pid };
  const say = (change: Partial<Stored>): void => {
    status = { ...status, ...change };
    write(dataDir, status);
  };
  const phase = (next: MaintenancePhase): void => {
    console.log(`maintain: ${next}`);
    say({ phase: next });
  };
  say({});

  let release: () => void;
  try {
    release = takeLock(dataDir);
  } catch (error) {
    say({ state: "failed", error: message(error), endedAt: Date.now() });
    return 1;
  }
  try {
    const { restart } = status;
    const service =
      restart.kind === "service" ? await findHostService() : undefined;
    if (restart.kind === "service" && service === undefined)
      throw new Error("the service that runs the host is gone");

    phase("stopping");
    if (service !== undefined) await twice(service.stop);
    else if (restart.kind === "respawn") await waitForExit(restart.pid);

    phase("working");
    const done = await run(dataDir, status.action).catch((error: unknown) => ({
      code: 1,
      output: [message(error)],
    }));
    say({ output: done.output });
    const failed =
      done.code === 0
        ? null
        : (done.output.at(-1) ?? `it ended with ${done.code}`);

    // Whatever happened: a failed command left the data as it was, and the host is wanted back.
    phase("starting");
    if (service !== undefined) await twice(service.start);
    else if (restart.kind === "respawn") startAgain(dataDir, restart);
    const up = await waitFor(
      async () => (await findRunningHost({ dataDir })) !== undefined,
      START_MS,
    );
    if (!up)
      throw new Error(
        `the host did not start again; what it said is in ${outputPath(dataDir)}`,
      );
    say({
      state: failed === null ? "done" : "failed",
      error: failed,
      endedAt: Date.now(),
    });
    return failed === null ? 0 : 1;
  } catch (error) {
    say({ state: "failed", error: message(error), endedAt: Date.now() });
    return 1;
  } finally {
    release();
  }
}
