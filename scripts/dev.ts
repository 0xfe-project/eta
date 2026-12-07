/**
 * Start the host and a frontend development server together without asking either platform's shell to
 * expand variables. Windows `cmd.exe` and macOS `/bin/sh` do not share the
 * syntax, so the package script runs this file directly and this file passes
 * argv and environment explicitly.
 */
import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { dirname } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { which } from "./which";

const root = dirname(import.meta.dirname);
const desktop = process.argv.includes("--desktop");

function port(name: string, fallback: number): string {
  const raw = process.env[name]?.trim();
  if (raw === undefined || raw === "") return String(fallback);

  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65_535) {
    throw new Error(
      `${name} must be a port from 1 to 65535, got ${JSON.stringify(raw)}`,
    );
  }
  return String(value);
}

const hostPort = port("ETA_PORT", 8787);
const webPort = port("ETA_WEB_PORT", 3000);
const hostOrigin =
  process.env.ETA_HOST_ORIGIN?.trim() || `http://127.0.0.1:${hostPort}`;
const webOrigin = `http://127.0.0.1:${webPort}`;
const webUrl = new URL(webOrigin);
webUrl.searchParams.set("host", hostOrigin);
const env = {
  ...process.env,
  ETA_HOST_ORIGIN: hostOrigin,
  ETA_PORT: hostPort,
  ETA_WEB_PORT: webPort,
};

interface ManagedChild {
  readonly process: ChildProcess;
  readonly exited: Promise<number | null>;
}

function startChild(argv: [string, ...string[]]): ManagedChild {
  const [command, ...args] = argv;
  const child = spawn(command, args, {
    cwd: root,
    env,
    stdio: "inherit",
  });
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code));
  });
  return { process: child, exited };
}

console.log(`[dev] host ${hostOrigin}`);
console.log(`[dev] web  ${webUrl.href}`);
if (desktop) console.log("[dev] desktop enabled");

// The host runs on Xmas.JS (`xmas:sqlite`, `xmas:image`), which Bun cannot load, so it is not
// started with this script's own runtime. Xmas has no watch mode: restart after a host change.
const xmas = which("xmas");
if (xmas === null) {
  console.error(
    "[dev] no `xmas` on PATH: install the Xmas.JS release named in .xmas-version",
  );
  process.exit(1);
}

const host = startChild([
  xmas,
  "apps/eta/src/main.ts",
  "--port",
  hostPort,
  "--allow-origin",
  webOrigin,
]);

let web: ManagedChild;
try {
  web = startChild([
    process.execPath,
    "run",
    "--cwd",
    "apps/client",
    "dev",
    "--port",
    webPort,
  ]);
} catch (error) {
  host.process.kill();
  throw error;
}

const children = [
  { name: "host", child: host },
  { name: "web", child: web },
];
let stopping = false;

async function waitForHost(): Promise<boolean> {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (stopping) return false;
    try {
      const answer = await fetch(`${hostOrigin}/up`, {
        signal: AbortSignal.timeout(1_000),
      });
      if (answer.ok) return true;
    } catch {
      // The listener may not exist yet; keep trying until the deadline.
    }
    await sleep(100);
  }
  return false;
}

async function stop(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;

  for (const { child } of children) {
    if (child.process.exitCode === null && child.process.signalCode === null) {
      child.process.kill();
    }
  }

  const closed = Promise.all(
    children.map(({ child }) => child.exited.catch(() => null)),
  ).then(() => true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), 3_000);
  });
  const done = await Promise.race([closed, timedOut]);
  clearTimeout(timer);
  if (done) return;

  for (const { child } of children) {
    if (child.process.exitCode === null && child.process.signalCode === null) {
      try {
        child.process.kill("SIGKILL");
      } catch {
        // Child may already have exited before the exit event settled.
      }
    }
  }
}

function watch(entry: (typeof children)[number]): void {
  const { name, child } = entry;
  void child.exited.then(
    (code) => {
      if (stopping) return;
      console.error(`[dev] ${name} exited with code ${String(code)}; stopping`);
      void stop(code ?? 1);
    },
    (error: unknown) => {
      if (stopping) return;
      console.error(`[dev] ${name} failed: ${String(error)}; stopping`);
      void stop(1);
    },
  );
}

for (const entry of children) watch(entry);

process.once("SIGINT", () => void stop(0));
process.once("SIGTERM", () => void stop(0));

if (desktop) {
  if ((await waitForHost()) && !stopping) {
    const target =
      process.platform === "darwin"
        ? "macos"
        : process.platform === "win32"
          ? "windows"
          : "linux";
    const shell = startChild([
      process.execPath,
      "run",
      "--cwd",
      "apps/client",
      "dev:native",
      "--target",
      target,
    ]);
    const entry = { name: "desktop", child: shell };
    children.push(entry);
    watch(entry);
  } else if (!stopping) {
    console.error("[dev] host did not become ready within 20s");
    await stop(1);
  }
}

await Promise.all(children.map(({ child }) => child.exited.catch(() => null)));
