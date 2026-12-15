/** What happens on the host's connections, as entries. */
import type { TransportEvent } from "@eta/server";
import type { LinkEvent } from "../machines/hub";
import type { Blocked } from "./pulse";
import type { LogInput } from "./store";
import { HEARTBEAT_TIMEOUT_MS } from "@eta/client-contracts/wire";
import { UnknownOpError } from "@eta/server";
import { errorDetail } from "./errors";

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/** How long after the event loop was let go a close is still put down to it. */
const AFTER_BLOCKED_MS = 30_000;

/** Close codes that say the connection broke a rule, or the host failed it. */
const FAULT_CODES = new Set([1002, 1003, 1007, 1008, 1009, 1010, 1011]);

/**
 * Whether what a handler threw is the host's own fault. Only what nothing throws on purpose: a
 * name that is not defined, and a database error that is not a constraint. A `TypeError` is not
 * among them, since handlers throw it for an argument of the wrong type.
 */
function fault(thrown: unknown): boolean {
  if (thrown instanceof ReferenceError) return true;
  return (
    thrown instanceof Error &&
    thrown.name === "SQLiteError" &&
    !String((thrown as { code?: unknown }).code).startsWith("SQLITE_CONSTRAINT")
  );
}

/** A refusal that names itself has nothing more to say; anything else keeps where it came from. */
const named = (thrown: unknown): boolean =>
  thrown instanceof UnknownOpError ||
  (typeof thrown === "object" && thrown !== null && "problem" in thrown);

/**
 * A client that comes is noise until one keeps coming back, so it is a debug entry. A refused call
 * is usually the client asking for what cannot be done, so neither it nor a close is a problem:
 * a call is one when the host itself failed it, and a close when it broke a rule or came after
 * the event loop was held longer than a client waits for an answer.
 */
export function transportEntry(
  event: TransportEvent,
  blocked?: Blocked,
  now: number = Date.now(),
): LogInput {
  switch (event.kind) {
    case "opened":
      return {
        level: "debug",
        source: "client",
        message: "a client connected",
        attributes: { socket: event.socket, clients: event.clients },
      };
    case "closed": {
      const held =
        blocked !== undefined &&
        blocked.lateMs >= HEARTBEAT_TIMEOUT_MS &&
        now - blocked.at <= AFTER_BLOCKED_MS &&
        // Open while it was held: one that connected since did not wait through it.
        event.durationMs >= now - blocked.at;
      return {
        level: held || FAULT_CODES.has(event.code) ? "warn" : "info",
        source: "client",
        message: `a client disconnected after ${seconds(event.durationMs)} (${[event.code, event.reason].filter(Boolean).join(" ")})${held ? `, after the event loop was blocked for ${seconds(blocked.lateMs)}` : ""}`,
        attributes: {
          socket: event.socket,
          code: event.code,
          clients: event.clients,
        },
      };
    }
    case "failed":
      return {
        level: fault(event.thrown) ? "error" : "info",
        source: "call",
        message: `${event.target}.${event.action} failed: ${event.error}`,
        detail: named(event.thrown) ? undefined : errorDetail(event.thrown),
        attributes: {
          socket: event.socket,
          durationMs: Math.round(event.durationMs),
        },
      };
  }
}

/** A machine's link, which a daemon behind it lives or goes quiet by. */
export function linkEntry(event: LinkEvent, name: string): LogInput {
  return {
    level: "info",
    source: "machine",
    message: event.online
      ? `${name} is online`
      : `${name} went offline: ${event.reason}`,
    attributes: {
      machine: event.machineId,
      ...(event.online || event.code === undefined ? {} : { code: event.code }),
    },
  };
}
