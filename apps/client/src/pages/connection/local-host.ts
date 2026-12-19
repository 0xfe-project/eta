import type { DesktopHostCommand } from "@eta/client-contracts/host-launcher";
import type { ChildProcess } from "process";
import type { HostAddress } from "../../services/host";
import { run, spawn } from "process";
import {
  bootstrapExitKind,
  desktopHostLauncherCommand,
} from "@eta/client-contracts/host-launcher";
import { appInfo, platform, signal } from "nsh";
import { packagedHostBootstrap } from "../../../packaged-host-bootstrap";
import { isFlatpak } from "../../services/flatpak";
import { addressFrom } from "../../services/host";
import { startedHost } from "../../shared/local-host-state";

export const isDesktopPlatform = ["macos", "linux", "windows"].includes(
  platform.os,
);
export const canStartHost = isDesktopPlatform && !isFlatpak;
export const localProgress = signal<
  { version?: string; received?: number; total?: number } | undefined
>(undefined);

export class LocalHostError extends Error {
  constructor(
    readonly kind: string,
    message: string,
    /** For a host that stopped at its database: `notadb`, `corrupt`, `migration`, `disk` or `rolledback`. */
    readonly database?: string,
    /** How to run that host from a terminal, as it said; an older host does not say. */
    readonly program?: string,
    /** The same as words, for running its `restore` here. */
    readonly argv?: readonly string[],
  ) {
    super(message);
  }
}

interface DatabaseFailure {
  kind: string;
  detail: string;
  program?: string;
  argv?: string[];
}

/** The line a host ends with when it stops at its database (`apps/eta/src/database-failure.ts`). */
function databaseFailure(line: string): DatabaseFailure | undefined {
  try {
    const said = JSON.parse(line) as {
      failure?: unknown;
      kind?: unknown;
      detail?: unknown;
      program?: unknown;
      argv?: unknown;
    };
    return said.failure === "database" && typeof said.kind === "string"
      ? {
          kind: said.kind,
          detail: String(said.detail ?? ""),
          ...(typeof said.program === "string"
            ? { program: said.program }
            : {}),
          ...(Array.isArray(said.argv) &&
          said.argv.length > 0 &&
          said.argv.every((word) => typeof word === "string")
            ? { argv: said.argv as string[] }
            : {}),
        }
      : undefined;
  } catch {
    return undefined;
  }
}

let pending: Promise<HostAddress> | undefined;

function missing(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "ENOENT",
  );
}

function accessDenied(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      "code" in error &&
      (error.code === "EACCES" || error.code === "EPERM"),
  );
}

function bootstrap(): DesktopHostCommand[] {
  const version = appInfo().version ?? "0.1.0";
  if (appInfo().development) return [];
  const launcher = packagedHostBootstrap();
  const command = launcher
    ? desktopHostLauncherCommand(platform.os, launcher, version)
    : undefined;
  return command ? [command] : [];
}

async function prepare(): Promise<HostAddress> {
  if (isFlatpak) {
    throw new LocalHostError(
      "sandbox",
      "Install eta-host on your system and connect to it instead of starting a host inside Flatpak.",
    );
  }
  for (const launch of bootstrap()) {
    // Only a launcher that was not found is skipped so the installed host is
    // tried next; a launcher that was found but failed to start reports its
    // own error instead of being masked by a retry.
    const result = await spawnHost(launch, true).catch((cause: unknown) => {
      if (
        missing(cause) ||
        accessDenied(cause) ||
        (cause instanceof LocalHostError && cause.kind === "missing")
      )
        return undefined;
      throw cause;
    });
    if (result) return result;
  }
  const name = platform.os === "windows" ? "eta-host.exe" : "eta-host";
  let result;
  try {
    result = await run(name, ["running", "--connection"], {
      timeoutMs: 12_000,
    });
  } catch (error) {
    if (!missing(error)) throw error;
  }
  if (result) {
    if (result.code !== 0)
      throw new Error("Couldn't check the installed Eta host.");
    const running = JSON.parse(result.stdout) as {
      address: string;
      token?: string;
      tokenFile?: string;
    } | null;
    if (running) {
      if (running.tokenFile && !running.token)
        throw new Error(
          "Enter the local host's token under Change connection.",
        );
      return { origin: addressFrom(running.address), token: running.token };
    }
    return spawnHost(
      {
        command: name,
        args: ["--host", "127.0.0.1", "--port", "0"],
      },
      false,
    );
  }
  throw new Error("Install the Eta host for this computer, then retry.");
}

interface HostLine {
  phase?: "download" | "start" | "migrating";
  failure?: string;
  detail?: string;
  version?: string;
  total?: number;
  received?: number;
  address?: string;
  token?: string;
  host?: string;
  port?: number;
  /** Set when the host asks for a token (LAN access or Tailscale HTTPS left on). */
  tokenFile?: string | null;
}

/** The token of the host this computer runs, as `eta-host running --connection` reads it. */
async function runningToken(program: string): Promise<string | undefined> {
  const result = await run(program, ["running", "--connection"], {
    timeoutMs: 12_000,
  });
  if (result.code !== 0)
    throw new Error("Couldn't read the local host's token.");
  const running = JSON.parse(result.stdout) as { token?: string } | null;
  return running?.token;
}

function spawnHost(
  launch: DesktopHostCommand,
  bootstrap: boolean,
): Promise<HostAddress> {
  return new Promise((resolve, reject) => {
    const owned: ChildProcess = spawn(launch.command, launch.args, {
      lines: true,
    });
    let detail = "";
    let timer: number | undefined;
    function setDeadline(ms: number) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        owned.kill();
        reject(new Error("The host didn't start in time."));
      }, ms);
    }
    // The launcher says when it starts a host instead of opening a running one; a host run
    // directly is always started here.
    let starting = !bootstrap;
    function ready(address: HostAddress) {
      clearTimeout(timer);
      localProgress.set(undefined);
      if (starting) startedHost.set(address.origin);
      resolve(address);
    }
    setDeadline(30_000);
    /** What the host said when it stopped at its database: it wins over how the start ended. */
    let database: DatabaseFailure | undefined;
    owned.on("stderr", (line) => {
      database = databaseFailure(line.trim()) ?? database;
      if (line.trim()) detail = line.trim().slice(0, 180);
    });
    const fail = (kind: string, text: string) => {
      clearTimeout(timer);
      localProgress.set(undefined);
      reject(
        database === undefined
          ? new LocalHostError(kind, text)
          : new LocalHostError(
              "database",
              database.detail,
              database.kind,
              database.program,
              database.argv,
            ),
      );
    };
    owned.on("stdout", (line) => {
      let frame: HostLine;
      try {
        frame = JSON.parse(line) as HostLine;
      } catch {
        return;
      }
      if (frame?.phase === "download") {
        localProgress.set(frame);
        setDeadline(100_000);
      } else if (frame?.phase === "start") {
        starting = true;
        localProgress.set(undefined);
        setDeadline(30_000);
      } else if (frame?.phase === "migrating") {
        // Cut short, the migrations would run again from the start next time.
        setDeadline(30 * 60_000);
      } else if (frame?.failure) {
        fail(frame.failure, frame.detail ?? "The host couldn't start.");
      } else if (frame?.address) {
        ready({ origin: addressFrom(frame.address), token: frame.token });
      } else if (
        frame?.host === "127.0.0.1" &&
        Number.isInteger(frame.port) &&
        frame.port! > 0
      ) {
        const origin = `http://127.0.0.1:${frame.port}`;
        if (!frame.tokenFile) ready({ origin });
        else
          void runningToken(launch.command).then(
            (token) => ready({ origin, token }),
            (cause: unknown) =>
              fail(
                "start",
                cause instanceof Error ? cause.message : String(cause),
              ),
          );
      }
    });
    owned.on("exit", (result) => {
      fail(
        bootstrap ? bootstrapExitKind(platform.os, result.code) : "start",
        detail || "The host exited before it was ready.",
      );
    });
  });
}

export function startLocalHost(): Promise<HostAddress> {
  pending ??= prepare().finally(() => {
    pending = undefined;
  });
  return pending;
}
