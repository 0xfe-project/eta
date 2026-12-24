/* eslint-disable no-console -- the worker is a command line; what it prints is its output */
/**
 * From a host someone started in a window to one the Task Scheduler runs: the page's button on
 * Windows, which needs no password and no Administrator.
 *
 * The host registers the tasks while it still runs, so a refusal changes nothing, then hands over to
 * `eta-host background --worker <file>` and stops: two hosts cannot hold one data directory. The
 * worker starts the task and watches it. If that does not hold, it takes the tasks away and starts
 * the host the way it was started before.
 *
 * How it went is in `<dataDir>/background-status.json`, for the page once it has reconnected.
 */
import type { UpgradeBackgroundView } from "@eta/client-contracts";
import type { TaskManager } from "@eta/daemon";
import type { HandStarted } from "../maintenance";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { installedEnv, passedValues } from "@eta/daemon";
import {
  alive,
  outputPath,
  startAgain,
  startEnv,
  startWorker,
  waitFor,
  waitForExit,
} from "../maintenance";
import { accountHome, hostArgv } from "../program";
import { COMPILED } from "../resources";
import { desktopService } from "./desktop";
import {
  askUp,
  backgroundManager,
  HOST_UNIT,
  hostManager,
  upUrl,
} from "./service";
import { readStatus } from "./status";
import { takeLock } from "./upgrade";

/** A start runs the migrations a new build brings. */
const UP_MS = 120_000;
/** It has to stay up this long before it counts. */
const HOLD_MS = 5000;
const START_GRACE_MS = 30_000;
/** A failure is news to the page for this long. */
const TOLD_MS = 60 * 60 * 1000;

/** Set in that window alone they would be missed; what holds a login of its own is not written down. */
const CARRIED_ENV = [
  "ETA_DATA_DIR",
  "ETA_PUBLIC_URL",
  "ETA_SEARXNG_URL",
  "ETA_CHANNEL_CALLBACK_PORT",
  "ETA_RELEASES_URL",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
] as const;

/** A credential this host was given in its environment alone: a start at sign-in would lack it. */
function heldCredential(): string | undefined {
  if (startEnv.ETA_TUNNEL_TOKEN !== undefined) return "ETA_TUNNEL_TOKEN";
  // Any `@` in an address counts: proxies are written with and without a scheme. A path may have one.
  return CARRIED_ENV.find(
    (name) => name !== "ETA_DATA_DIR" && process.env[name]?.includes("@"),
  );
}

/** What there is to do while a switch runs, gone once it has ended: the flags may hold a token. */
interface Stored extends UpgradeBackgroundView {
  /** The worker; 0 until it has started. */
  pid: number;
  /** The host it was, and the flags it had. */
  host: HandStarted;
  args: string[];
}

const statusPath = (dataDir: string): string =>
  join(dataDir, "background-status.json");

function write(dataDir: string, status: Stored | UpgradeBackgroundView): void {
  mkdirSync(dataDir, { recursive: true });
  const part = `${statusPath(dataDir)}.${process.pid}.part`;
  writeFileSync(part, JSON.stringify(status), { mode: 0o600 });
  renameSync(part, statusPath(dataDir));
}

function read(dataDir: string): Stored | undefined {
  try {
    return JSON.parse(readFileSync(statusPath(dataDir), "utf8")) as Stored;
  } catch {
    return undefined;
  }
}

/** A switch under way, or one that failed lately; null otherwise. */
export function readBackground(
  dataDir: string,
  now: number = Date.now(),
): UpgradeBackgroundView | null {
  const stored = read(dataDir);
  if (stored === undefined || stored.state === "done") return null;
  if (now - stored.at > TOLD_MS) return null;
  if (stored.state === "failed")
    return { state: "failed", error: stored.error, at: stored.at };
  const gone =
    stored.pid === 0 ? now - stored.at > START_GRACE_MS : !alive(stored.pid);
  return gone
    ? {
        state: "failed",
        error: "the worker stopped before it finished",
        at: stored.at,
      }
    : { state: "running", error: null, at: stored.at };
}

const taskHost = (cwd: string): TaskManager =>
  backgroundManager(
    {
      ...HOST_UNIT,
      env: { ...installedEnv(), ...passedValues(CARRIED_ENV) },
    },
    cwd,
  );

export interface BackgroundStart {
  dataDir: string;
  /** The flags this host was started with. */
  args?: string[];
  /** The rest is here for a test. */
  compiled?: boolean;
  platform?: NodeJS.Platform;
  serviceInstalled?: () => Promise<boolean>;
  ownHome?: () => boolean;
  manager?: Pick<TaskManager, "register" | "uninstall">;
  work?: typeof startWorker;
  host?: HandStarted;
  /** Ends this host the way a stop does. */
  stopHost?: () => void;
}

/** In the account's own home: the tasks are the account's, and start with that one. */
const inOwnHome = (): boolean => {
  const own = accountHome(process.platform);
  const { USERPROFILE } = process.env;
  return (
    own === undefined ||
    USERPROFILE === undefined ||
    resolve(own).toLowerCase() === resolve(USERPROFILE).toLowerCase()
  );
};

/** Registers the tasks, hands over to a worker, and has this host stop. */
export async function runInBackground(options: BackgroundStart): Promise<void> {
  const { dataDir } = options;
  const args = options.args ?? process.argv.slice(2);
  if ((options.platform ?? process.platform) !== "win32")
    throw new Error("this is for a Host on Windows");
  if (!(options.compiled ?? COMPILED))
    throw new Error("this Host runs from source");
  if ((await desktopService()) !== undefined)
    throw new Error("the desktop app runs this Host");
  const installed =
    options.serviceInstalled ??
    (async () => (await hostManager().installed()) !== undefined);
  if (await installed())
    throw new Error(
      "the Windows service is installed already: start it, or remove it with uninstall-service",
    );
  if (!(options.ownHome ?? inOwnHome)())
    throw new Error("this Host was started with another home folder");
  const credential = heldCredential();
  if (credential !== undefined)
    throw new Error(
      `${credential} was set for this Host's window alone, and holds a credential that is not kept on disk`,
    );
  // Throws for a host on any free port: nobody could tell where it went.
  await upUrl(args);
  if (readBackground(dataDir)?.state === "running")
    throw new Error("the switch is under way already");
  if (readStatus(dataDir)?.state === "running")
    throw new Error("an upgrade is running");

  const cwd = process.cwd();
  const [program] = hostArgv();
  const command = { program: program!, args };
  const manager = options.manager ?? taskHost(cwd);
  try {
    await manager.register(command);
    write(dataDir, {
      state: "running",
      error: null,
      at: Date.now(),
      pid: 0,
      host: options.host ?? {
        argv: [...hostArgv(), ...args],
        cwd,
        pid: process.pid,
      },
      args,
    });
    (options.work ?? startWorker)(dataDir, ["background", "--worker", dataDir]);
  } catch (error) {
    await manager.uninstall(command).catch(() => undefined);
    throw error;
  }
  // After the answer has gone out.
  setTimeout(
    options.stopHost ?? (() => process.emit("SIGTERM", "SIGTERM")),
    300,
  );
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Throws unless the task's host answers and stays. */
async function hold(
  manager: Pick<TaskManager, "status">,
  up: () => Promise<boolean>,
  upMs: number,
  holdMs: number,
): Promise<void> {
  const running = async () => (await manager.status()).running && (await up());
  if (!(await waitFor(running, upMs)))
    throw new Error(`it did not answer in ${upMs / 1000}s`);
  const { pid } = await manager.status();
  await sleep(holdMs);
  if (!(await running()) || (await manager.status()).pid !== pid)
    throw new Error("it stopped after it had started");
}

/** `eta-host background --worker <data directory>`: the worker. Not in the usage. */
export async function backgroundCommand(
  words: string[],
  options: {
    manager?: Pick<TaskManager, "start" | "status" | "uninstall">;
    up?: (url: string) => Promise<boolean>;
    upMs?: number;
    holdMs?: number;
  } = {},
): Promise<number> {
  const { values } = parseArgs({
    args: words,
    options: { worker: { type: "string" } },
    strict: true,
  });
  const dataDir = values.worker;
  const stored = dataDir === undefined ? undefined : read(dataDir);
  if (dataDir === undefined || stored?.state !== "running") {
    console.error("eta-host background: no such work");
    return 1;
  }
  const { args, host } = stored;
  write(dataDir, { ...stored, pid: process.pid });
  const say = (state: "done" | "failed", error: string | null): void =>
    write(dataDir, { state, error, at: Date.now() });

  const manager = options.manager ?? backgroundManager();
  const up = async () => (options.up ?? askUp)(await upUrl(args));
  let release: (() => void) | undefined;
  try {
    release = takeLock(dataDir);
    await waitForExit(host.pid);
    console.log("background: starting the task");
    await manager.start();
    await hold(manager, up, options.upMs ?? UP_MS, options.holdMs ?? HOLD_MS);
    say("done", null);
    return 0;
  } catch (error) {
    const why = message(error);
    console.error(`background: ${why}. Going back.`);
    try {
      await manager.uninstall({ program: host.argv[0]!, args });
      await waitForExit(host.pid);
      startAgain(dataDir, host);
      if (!(await waitFor(up, options.upMs ?? UP_MS)))
        throw new Error(
          `the host did not start again; what it said is in ${outputPath(dataDir)}`,
        );
      say("failed", why);
    } catch (again) {
      say("failed", `${why}; and going back failed too: ${message(again)}`);
    }
    return 1;
  } finally {
    release?.();
  }
}
