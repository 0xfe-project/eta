import type { HostDatabaseFailure } from "@eta/client-contracts";
import type { HostAddress } from "../../services/host";
import { DATABASE_FAILURE_PATH } from "@eta/client-contracts";

export type ConnectionFailure =
  | "token"
  | "address"
  | "not-eta"
  | "unknown"
  | "local"
  | "database"
  | "offline"
  | "checksum"
  | "lost";

/** Why a connection failed, and what the host (or the network) actually answered. */
export interface Diagnosis {
  failure: ConnectionFailure;
  detail: string;
  /** A host that stopped at its database and stayed to say so: the kind, and how to run it there. */
  database?: { kind: string; program?: string };
}

const said = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

/** What a host that stopped at its database answers on `/up` (`DATABASE_FAILURE_PATH`). */
function stoppedAtDatabase(text: string): HostDatabaseFailure | undefined {
  try {
    const said = JSON.parse(text) as Partial<HostDatabaseFailure> | null;
    return said?.failure === "database" && typeof said.kind === "string"
      ? { failure: "database", kind: said.kind }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * How the host said to run it, when that is the path of an `eta-host` and nothing else: it is
 * shown as a command to paste, and what answers at an address is not always the host. One word
 * of path characters or in single quotes, with `HOME=` before it when the host has another home.
 */
function plainProgram(program: unknown): string | undefined {
  const path = String.raw`[\w@%+=:,./~\\-]*`;
  const word = (end: string) => `(?:${path}${end}|'[^']*${end}')`;
  return typeof program === "string" &&
    program.length <= 400 &&
    new RegExp(
      `^(?:HOME=${word("")} )?${word(String.raw`eta-host(?:\.exe)?`)}$`,
      "u",
    ).test(program)
    ? program
    : undefined;
}

/** Its own words and how to run it, which it keeps for whoever has its token. */
async function databaseDiagnosis(
  address: HostAddress,
  brief: HostDatabaseFailure,
  signal: AbortSignal,
): Promise<Diagnosis> {
  let whole: Partial<HostDatabaseFailure> = {};
  try {
    const reply = await fetch(`${address.origin}${DATABASE_FAILURE_PATH}`, {
      headers: address.token
        ? { Authorization: `Bearer ${address.token}` }
        : {},
      signal,
      redirect: "error",
    });
    if (reply.ok) whole = (await reply.json()) as Partial<HostDatabaseFailure>;
  } catch {
    // The kind is enough to say what happened.
  }
  const program = plainProgram(whole.program);
  return {
    failure: "database",
    detail: typeof whole.detail === "string" ? whole.detail : "",
    database: {
      kind: brief.kind,
      ...(program === undefined ? {} : { program }),
    },
  };
}

/**
 * `database`: a host answered `/up` that it stopped at its database.
 * `address`: nothing answered `/up`. `not-eta`: something answered `/up`, not as Eta does.
 * `token`: the socket was refused with 401. `unknown`: Eta answered `/up` and the socket was
 * refused some other way; the detail is the reply as received.
 */
export async function diagnose(address: HostAddress): Promise<Diagnosis> {
  const timeout = AbortSignal.timeout(3500);
  let up: Response;
  try {
    up = await fetch(`${address.origin}/up`, {
      signal: timeout,
      redirect: "error",
    });
  } catch (cause) {
    return { failure: "address", detail: said(cause) };
  }
  try {
    const text = (await up.text()).trim();
    const stopped = up.status === 503 ? stoppedAtDatabase(text) : undefined;
    if (stopped !== undefined)
      return await databaseDiagnosis(address, stopped, timeout);
    if (!up.ok || text !== "ok")
      return { failure: "not-eta", detail: `GET /up: HTTP ${up.status}` };
    const reply = await fetch(`${address.origin}/ws`, {
      headers: address.token
        ? { Authorization: `Bearer ${address.token}` }
        : {},
      signal: timeout,
      redirect: "error",
    });
    const answer = (await reply.text()).trim();
    return {
      failure: reply.status === 401 ? "token" : "unknown",
      detail: `GET /ws: HTTP ${reply.status}${answer ? ` ${answer}` : ""}`,
    };
  } catch (cause) {
    return { failure: "unknown", detail: said(cause) };
  }
}
