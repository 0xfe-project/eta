/**
 * A host that stopped at its database, kept on its port by the service that runs it.
 *
 * A host someone started exits (`DATABASE_EXIT`) and whoever started it reads why. A host its
 * service runs has nobody reading: the service starts it again every few seconds, and a client on
 * another computer only sees an address where nothing answers. So that host stays, and answers two
 * things: `/up`, to anyone, with 503 and the kind; and `DATABASE_FAILURE_PATH`, with its own words
 * and how to run it there. Everything else is refused.
 *
 * It leaves, for the service to start it again, when the database file changes: someone put a
 * backup back (`eta-host restore`) or replaced the file.
 */
import type { HostDatabaseFailure } from "@eta/client-contracts";
import type { DatabaseFailure } from "./database-failure";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { DATABASE_FAILURE_PATH } from "@eta/client-contracts";
import { createAccess } from "./access";
import { databasePath } from "./db";
import { serve } from "xmas:server";

const WATCH_MS = 2000;
/** What the host leaves with for its service to start it again: any failure does, as the daemon's. */
export const RESTART_EXIT = 75;

export interface StoppedHostOptions {
  dataDir: string;
  hostname: string;
  port: number;
  tokenFile?: string | undefined;
  /** The host was started to be reached through Tailscale HTTPS or a tunnel: gated, as it would be. */
  exposed?: boolean | undefined;
  allowOrigins?: readonly string[] | undefined;
  failure: DatabaseFailure;
  /** How to run this host from a terminal (`program.ts`). */
  program: string;
  /** The database file is no longer the one that failed. */
  onChanged: () => void;
  /** Here for a test. */
  watchMs?: number;
}

/** The file as it is now: another one, or one written to, reads differently. */
function stamp(path: string): string {
  try {
    const { ino, size, mtimeMs } = statSync(path);
    return `${ino}:${size}:${mtimeMs}`;
  } catch {
    return "";
  }
}

export function serveDatabaseFailure(options: StoppedHostOptions): {
  port: number;
  stop: () => void;
} {
  const { failure } = options;
  // Gated wherever the host would be: by how it was started, and by the setting that turns
  // Tailscale HTTPS on from the page. That one is in the database that does not open, but turning
  // it on wrote the token file, so a host with that file is gated.
  const access = createAccess({
    hostname: options.hostname,
    dataDir: options.dataDir,
    tokenFile: options.tokenFile,
    requireToken:
      options.exposed === true ||
      existsSync(join(options.dataDir, "access-token")),
    allowOrigins: options.allowOrigins,
  });
  const brief: HostDatabaseFailure = {
    failure: "database",
    kind: failure.kind,
  };
  const whole: HostDatabaseFailure = {
    ...brief,
    detail: failure.message,
    program: options.program,
  };
  const answer = (body: HostDatabaseFailure, status: number): Response =>
    Response.json(body, { status, headers: { "cache-control": "no-store" } });

  const server = serve({
    hostname: options.hostname,
    port: options.port,
    fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/up") return answer(brief, 503);
      const refused = access.authorize(request);
      if (refused !== undefined) return refused;
      if (pathname === DATABASE_FAILURE_PATH) return answer(whole, 200);
      return new Response("the host stopped at its database", { status: 503 });
    },
  });

  const path = databasePath(options.dataDir);
  const before = stamp(path);
  const watch = setInterval(() => {
    if (stamp(path) !== before) options.onChanged();
  }, options.watchMs ?? WATCH_MS);

  return {
    port: server.port ?? options.port,
    stop: () => {
      clearInterval(watch);
      void server.stop(true);
    },
  };
}
