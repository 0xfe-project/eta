/** The SSH server fields a person types into the deploy forms. */
import type { MachineResults } from "@eta/client-contracts";

/** Whether an SSH install can go ahead, needs LAN access first, or has no reachable address. */
export type SshInstallReachability = "ready" | "lan" | "unreachable";

/**
 * What an install still needs before a remote machine can dial the primary: a reachable URL
 * already chosen is ready; otherwise the host's addresses must offer one, or its LAN listener
 * can be opened (only when it is available and not already on).
 */
export function sshInstallReachability(
  url: string | undefined,
  addresses: MachineResults["addresses"] | undefined,
): SshInstallReachability {
  if (url !== undefined) return "ready";
  if (addresses === undefined) return "ready";
  if (
    addresses.preferredUrl !== null ||
    addresses.routes.some((route) => route.reachable)
  )
    return "ready";
  if (addresses.lan?.available && !addresses.lan.enabled) return "lan";
  return "unreachable";
}

/** A port that was typed but is not a TCP port. An empty field means ssh's own default. */
export function sshPortInvalid(value: string): boolean {
  const text = value.trim();
  if (text === "") return false;
  if (!/^\d+$/.test(text)) return true;
  const port = Number(text);
  return port < 1 || port > 65_535;
}

/** The typed port, or undefined when the field is empty (ssh's own default, 22 or the alias's). */
export function sshPortOf(value: string): number | undefined {
  const text = value.trim();
  return text === "" ? undefined : Number(text);
}

/** Whether `url` is this computer's loopback, which a remote machine cannot dial. */
export function loopbackUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
    return host === "localhost" || host === "::1" || /^127\./.test(host);
  } catch {
    return false;
  }
}

/**
 * The primary address to hand an SSH install: a typed reachable URL, else the connection's
 * origin when it is not loopback; undefined lets the host pick its reachable default (LAN,
 * Tailscale HTTPS or its public URL).
 */
export function sshInstallUrl(
  typed: string,
  origin: string | undefined,
): string | undefined {
  const address = typed.trim();
  if (address !== "") return loopbackUrl(address) ? undefined : address;
  return origin !== undefined && !loopbackUrl(origin) ? origin : undefined;
}

/**
 * What ssh is given: the address, with `user@` when a username was typed.
 * A typed username wins over a `user@` already in the address.
 */
export function sshDestination(host: string, user: string): string {
  const address = host.trim();
  const name = user.trim();
  if (name === "" || address === "") return address;
  const at = address.lastIndexOf("@");
  return `${name}@${at === -1 ? address : address.slice(at + 1)}`;
}
