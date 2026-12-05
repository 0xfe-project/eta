/**
 * The local host as a service the app keeps, and the port that lets the host's upgrade use it.
 *
 * A host is kept running by a systemd unit, a launchd agent or a Windows service, or by this app:
 * the fourth kind, and the only one an upgrade has to ask over a port. `LocalHost` starts the host,
 * stops it, starts it again on the port it had, and says how it is; `startServiceServer` puts that
 * on a loopback port, behind a token, for `apps/eta/src/upgrade/desktop.ts`. The host is told both
 * in its environment (`ETA_DESKTOP_SERVICE`, `ETA_DESKTOP_SERVICE_TOKEN`), and the upgrade then
 * runs the way it does under any service: download, check, back up the database, stop, swap the
 * file, start, watch, and go back if the new build does not hold.
 *
 * The upgrade itself is the host's code, in a process of its own (`eta-host upgrade --worker`). It
 * cannot be the host's child, since it stops the host, so the host asks this app to start it, and it
 * is this app's child: it lives through the host's restart and ends with it. Only that command is
 * started: argv has to be the host's own file and `upgrade`.
 *
 * The port is the same every time the host is started again, because the page is served from it:
 * the window stays where it is, and the page's own upgrade screen waits for the host to come back
 * at the address it knows, then reloads.
 */
import type { ChildProcess } from "node:child_process";
import type { IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import type { ProcessEnv } from "node:process";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { realpathSync } from "node:fs";
import { copyFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { connect } from "node:net";
import { join } from "node:path";
import process from "node:process";
import { StringDecoder } from "node:string_decoder";
import { setTimeout as sleep } from "node:timers/promises";

/** What `ETA_DESKTOP_SERVICE` and its token are called in the host's environment. */
export const SERVICE_ENV = "ETA_DESKTOP_SERVICE";
export const SERVICE_TOKEN_ENV = "ETA_DESKTOP_SERVICE_TOKEN";

/** The host has this long to close its sessions and database before it is killed. */
const STOP_GRACE_MS = 10_000;
const READY_MS = 20_000;
/** How long migrations may take, from when the host says they run: cut short, they run again. */
const MIGRATING_MS = 30 * 60_000;
const isWindows = process.platform === "win32";

export interface LocalHostOptions {
  /** What runs the host, flags included, without `--port`. */
  command: string[];
  cwd: string;
  env: ProcessEnv;
  /** Named to the host as `ETA_DESKTOP_SUMMARY`: it is how the host knows this app runs it. */
  summary: string;
  /** Told when the host says its migrations run, before it is ready. */
  onMigrating?: () => void;
  /** How long to wait for it to be ready, and while it migrates; for a test. */
  readyMs?: number;
  migratingMs?: number;
}

export interface HostState {
  running: boolean;
  /** It exited without being stopped. */
  crashed: boolean;
  pid: number;
}

interface ManagedChild {
  readonly process: ChildProcess;
  readonly exited: Promise<void>;
}

function trackChild(child: ChildProcess): ManagedChild {
  const exited = new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    child.once("exit", () => resolve());
    child.once("error", () => resolve());
  });
  return { process: child, exited };
}

/**
 * A process stopped the polite way: a signal, or on Windows a line on its stop pipe. Killed after
 * `graceMs`; without it, waited for as long as it takes.
 */
async function stopProcess(
  managed: ManagedChild,
  pipe: string | undefined,
  graceMs?: number,
): Promise<void> {
  const child = managed.process;
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (pipe === undefined) child.kill("SIGTERM");
  else
    await new Promise<void>((resolve) => {
      const socket = connect(pipe, () => {
        socket.end("stop\n", resolve);
      });
      socket.on("error", () => {
        child.kill();
        resolve();
      });
    });
  if (graceMs === undefined) {
    await managed.exited;
    return;
  }
  let timer: ReturnType<typeof setInterval> | undefined;
  const deadline = Date.now() + graceMs;
  const gaveUp = new Promise<"timeout">((resolve) => {
    timer = setInterval(() => {
      if (Date.now() < deadline) return;
      clearInterval(timer);
      resolve("timeout");
    }, 50);
  });
  const outcome = await Promise.race([
    managed.exited.then(() => "exited" as const),
    gaveUp,
  ]);
  clearInterval(timer);
  if (
    outcome === "timeout" &&
    child.exitCode === null &&
    child.signalCode === null
  ) {
    try {
      child.kill("SIGKILL");
    } catch {
      // Child may already have exited before the exit event settled.
    }
    await managed.exited;
  }
}

/** A name for a stop pipe on Windows; elsewhere a signal does it. */
const stopPipe = (): string | undefined =>
  isWindows
    ? `\\\\.\\pipe\\eta-desktop-stop-${randomBytes(16).toString("hex")}`
    : undefined;

/** The line a host writes while its migrations run: `{"phase":"migrating"}`. */
function isMigrating(line: string): boolean {
  try {
    return (JSON.parse(line) as { phase?: unknown }).phase === "migrating";
  } catch {
    return false;
  }
}

export class LocalHost {
  readonly #options: LocalHostOptions;
  #child: ManagedChild | undefined;
  #pipe: string | undefined;
  #stopping = false;
  #port = 0;
  #readyLine = "";
  /** When the host said its migrations run, while it is not ready. */
  #migratingSince: number | undefined;

  constructor(options: LocalHostOptions) {
    this.#options = options;
  }

  /** The port it listens on: 0 until the first start has said. */
  get port(): number {
    return this.#port;
  }

  /** Start it on the port it had, any free one the first time. */
  async spawn(): Promise<void> {
    const { command, cwd, env, summary } = this.#options;
    const [program, ...args] = command;
    if (program === undefined) throw new Error("missing host command");
    await rm(summary, { force: true });
    this.#pipe = stopPipe();
    this.#stopping = false;
    this.#readyLine = "";
    this.#migratingSince = undefined;
    const child = spawn(program, [...args, "--port", String(this.#port)], {
      cwd,
      env: {
        ...env,
        ETA_DESKTOP_SUMMARY: summary,
        // Asks the host to say when its migrations run, before the ready line.
        ETA_HOST_PHASES: "1",
        ...(this.#pipe === undefined ? {} : { ETA_STOP_PIPE: this.#pipe }),
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const managed = trackChild(child);
    this.#child = managed;
    const decoder = new StringDecoder("utf8");
    let buffer = "";
    const pushText = (text: string): void => {
      if (this.#child !== managed || text === "") return;
      if (this.#readyLine) {
        process.stdout.write(text);
        return;
      }
      buffer += text;
      // Before the ready line the host may say that its migrations run.
      for (
        let end = buffer.indexOf("\n");
        end !== -1;
        end = buffer.indexOf("\n")
      ) {
        const line = buffer.slice(0, end + 1);
        buffer = buffer.slice(end + 1);
        if (isMigrating(line)) {
          this.#migratingSince = Date.now();
          this.#options.onMigrating?.();
          continue;
        }
        this.#readyLine = line;
        process.stdout.write(buffer);
        break;
      }
    };
    child.stdout.on("data", (chunk: Buffer | string) => {
      pushText(typeof chunk === "string" ? chunk : decoder.write(chunk));
    });
    child.stdout.once("end", () => {
      pushText(decoder.end());
    });
  }

  /** The port it bound, once it has said; an error if it exited or took too long first. */
  async ready(): Promise<number> {
    const child = this.#child;
    if (child === undefined) throw new Error("the host is not running");
    const readyMs = this.#options.readyMs ?? READY_MS;
    const deadline = Date.now() + readyMs;
    for (;;) {
      const text = this.#readyLine;
      if (text.includes("\n")) {
        const { port } = JSON.parse(text.slice(0, text.indexOf("\n"))) as {
          port: number;
        };
        this.#port = port;
        return port;
      }
      if (child.process.exitCode !== null || child.process.signalCode !== null)
        throw new Error(
          `the host exited with ${String(child.process.exitCode ?? child.process.signalCode)} before it was ready`,
        );
      const migrating = this.#migratingSince;
      if (
        migrating === undefined
          ? Date.now() > deadline
          : Date.now() > migrating + (this.#options.migratingMs ?? MIGRATING_MS)
      )
        throw new Error(
          migrating === undefined
            ? `the host was not ready after ${readyMs / 1000}s`
            : "the host's migrations did not end in time",
        );
      await sleep(100);
    }
  }

  /** Stop it and wait: it holds the database until it has gone. */
  async stop(): Promise<void> {
    const child = this.#child;
    if (child === undefined) return;
    this.#stopping = true;
    await stopProcess(child, this.#pipe, STOP_GRACE_MS);
  }

  state(): HostState {
    const child = this.#child;
    if (child === undefined) return { running: false, crashed: false, pid: 0 };
    const exited =
      child.process.exitCode !== null || child.process.signalCode !== null;
    return {
      running: !exited,
      crashed: exited && !this.#stopping,
      pid: child.process.pid ?? 0,
    };
  }
}

/** Whether two paths are one file; Windows's names have no case. */
function sameFile(one: string, other: string): boolean {
  try {
    const [first, second] = [realpathSync(one), realpathSync(other)];
    return isWindows
      ? first.toLowerCase() === second.toLowerCase()
      : first === second;
  } catch {
    return false;
  }
}

export interface ServiceServerOptions {
  host: LocalHost;
  /** The file the host runs: the only program a job may be. */
  program: string;
  /** Where a job's copy of the program goes on Windows. */
  dir: string;
  /** The environment a job starts from; what the host passes along goes over it. */
  env: ProcessEnv;
}

export interface ServiceServer {
  /** What the host is given, so it can find this. Never log the token. */
  env: Record<string, string>;
  /** Whether a job is running. */
  busy: () => boolean;
  /** Ask the job to stop, and wait for it as long as it takes: past the stop it does not listen. */
  finishJob: () => Promise<void>;
  close: () => void;
}

interface Job {
  name: string;
  child: ManagedChild;
  pipe: string | undefined;
}

const json = (value: unknown): Response =>
  Response.json(value, { headers: { "cache-control": "no-store" } });

const stringRecord = (value: unknown): value is Record<string, string> =>
  typeof value === "object" &&
  value !== null &&
  Object.values(value).every((item) => typeof item === "string");

export async function startServiceServer(
  options: ServiceServerOptions,
): Promise<ServiceServer> {
  const { host, program } = options;
  const token = randomBytes(24).toString("base64url");
  const expected = Buffer.from(token);
  let job: Job | undefined;
  /** This port's own address, known once it listens. */
  let address = "";

  const jobRunning = (): boolean =>
    job !== undefined &&
    job.child.process.exitCode === null &&
    job.child.process.signalCode === null;

  const endJob = async (): Promise<void> => {
    if (job === undefined) return;
    const { child, pipe } = job;
    // A job past the point of no return ignores this and finishes; that is what it should do.
    await stopProcess(child, pipe);
  };

  async function startJob(body: unknown): Promise<Response> {
    const { argv, env, name } = (body ?? {}) as Record<string, unknown>;
    if (
      typeof name !== "string" ||
      !Array.isArray(argv) ||
      !argv.every((word) => typeof word === "string") ||
      !stringRecord(env)
    )
      return new Response("invalid", { status: 400 });
    const [file, subcommand, ...rest] = argv as string[];
    if (
      file === undefined ||
      !sameFile(file, program) ||
      subcommand !== "upgrade"
    )
      return new Response("only the host's own upgrade runs here", {
        status: 403,
      });
    // The one run of this name: a second one replaces what is left of the first.
    if (jobRunning()) await endJob();
    // On Windows a running file cannot be replaced, so the job runs from a copy of it.
    let run = file;
    if (isWindows) {
      run = join(options.dir, `${name}.exe`);
      await copyFile(file, run);
    }
    const pipe = stopPipe();
    const child = spawn(run, [subcommand, ...rest], {
      env: {
        ...options.env,
        ...env,
        [SERVICE_ENV]: address,
        [SERVICE_TOKEN_ENV]: token,
        ...(pipe === undefined ? {} : { ETA_STOP_PIPE: pipe }),
      },
      stdio: ["ignore", "inherit", "inherit"],
    });
    const managed = trackChild(child);
    job = { name, child: managed, pipe };
    if (run !== file) void managed.exited.then(() => rm(run, { force: true }));
    return json({ ok: true });
  }

  async function handleRequest(request: Request): Promise<Response> {
    const supplied = Buffer.from(
      request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "",
    );
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    )
      return new Response("authentication_failed", { status: 401 });
    // A page cannot send that header across origins without asking first, and nothing here
    // answers the asking; this is for the host and its job, never for a page.
    if (request.headers.get("origin") !== null)
      return new Response("origin_denied", { status: 403 });

    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/service")
      return json({ program, port: host.port, ...host.state() });
    if (request.method !== "POST")
      return new Response("not_found", { status: 404 });
    const body: unknown = await request.json().catch(() => undefined);
    switch (pathname) {
      case "/service/stop":
        await host.stop();
        return json({ ok: true });
      case "/service/start":
        if (host.state().running) return json({ ok: true });
        await host.spawn();
        return json({ ok: true });
      case "/worker/start":
        return await startJob(body);
      case "/worker/stop": {
        const { name } = (body ?? {}) as { name?: unknown };
        if (job !== undefined && job.name === name && jobRunning())
          void endJob();
        return json({ ok: true });
      }
      default:
        return new Response("not_found", { status: 404 });
    }
  }

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    });
    req.once("end", () => {
      const controller = new AbortController();
      res.once("close", () => {
        if (!res.writableEnded) controller.abort();
      });
      void (async () => {
        const rawBody = Buffer.concat(chunks);
        const method = req.method ?? "GET";
        const hostHeader =
          req.headers.host ?? address.replace(/^http:\/\//, "");
        const url = `http://${hostHeader}${req.url ?? "/"}`;
        const headers = new Headers();
        for (const [key, val] of Object.entries(
          req.headers as IncomingHttpHeaders,
        )) {
          if (val === undefined) continue;
          if (Array.isArray(val)) {
            for (const item of val) headers.append(key, item);
          } else {
            headers.set(key, val);
          }
        }
        const canHaveBody = method !== "GET" && method !== "HEAD";
        const request = new Request(url, {
          method,
          headers,
          signal: controller.signal,
          ...(canHaveBody && rawBody.byteLength > 0 ? { body: rawBody } : {}),
        });
        const response = await handleRequest(request);
        if (controller.signal.aborted) return;
        const outHeaders: Record<string, string | string[]> = {};
        response.headers.forEach((value, key) => {
          outHeaders[key] = value;
        });
        const cookies = response.headers.getSetCookie?.() ?? [];
        if (cookies.length > 0) outHeaders["set-cookie"] = cookies;
        res.writeHead(response.status, outHeaders);
        const body = Buffer.from(await response.arrayBuffer());
        res.end(body);
      })().catch((error) => {
        if (res.writableEnded) return;
        if (!res.headersSent) res.writeHead(500);
        res.end(error instanceof Error ? error.message : String(error));
      });
    });
  });
  // Stopping the host waits for it to close, which can be longer than a short default timeout.
  server.requestTimeout = 120_000;

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  address = `http://127.0.0.1:${String(port)}`;
  return {
    env: { [SERVICE_ENV]: address, [SERVICE_TOKEN_ENV]: token },
    busy: jobRunning,
    finishJob: async () => {
      if (jobRunning()) await endJob();
    },
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
