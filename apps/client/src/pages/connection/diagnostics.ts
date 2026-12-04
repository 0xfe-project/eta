import type { HostAddress } from "../../services/host";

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
}

const said = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause);

/**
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
