import type { MdnsService } from "nsh-mdns";
import { WELL_KNOWN_HOST_PATH } from "@eta/client-contracts";
import { platform } from "nsh";

/** A host that said on the local network that it is there (`_eta._tcp`, while its LAN access is on). */
export interface NearbyHost {
  /** The computer's name, as the host advertised it. */
  name: string;
  /** The address to dial: one it answers at from here, and its LAN port. */
  origin: string;
  /** The host's id, from its TXT record. */
  hostId?: string;
}

/** The platforms the discovery module is linked on (`nsh.json` `"targets"`). */
const DISCOVERY = new Set(["macos", "windows", "linux", "ios", "android"]);

export function canFindNearbyHosts(): boolean {
  return DISCOVERY.has(platform.os);
}

/** How long a host is given to answer at one address. */
export const HOST_ANSWER_MS = 3000;

/** How many of a host's advertised addresses are tried: the network says them, so they are bounded. */
const MAX_ADDRESSES = 16;

/** The id the host at `origin` says it has (`/.well-known/eta/host`, which needs no token). */
export async function readHostId(
  origin: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | undefined> {
  const response = await fetchImpl(
    new URL(WELL_KNOWN_HOST_PATH, origin).toString(),
    {
      method: "GET",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(HOST_ANSWER_MS),
    },
  );
  if (!response.ok) return undefined;
  const body = (await response.json()) as { hostId?: unknown } | null;
  return body !== null &&
    typeof body === "object" &&
    typeof body.hostId === "string"
    ? body.hostId
    : undefined;
}

/**
 * An advertised host at the first of its addresses that answers with its id, or undefined when
 * none does. A host advertises every network it has, and other devices reach only some of them:
 * a Windows computer lists its WSL and VMware adapters beside its Wi-Fi.
 */
export async function reachableHost(
  service: MdnsService,
  fetchImpl: typeof fetch = fetch,
): Promise<NearbyHost | undefined> {
  const { hostId } = service.txt;
  const answers = service.addresses
    .slice(0, MAX_ADDRESSES)
    .map(async (address) => {
      const host = address.includes(":") ? `[${address}]` : address;
      const origin = `http://${host}:${service.port}`;
      const answered = await readHostId(origin, fetchImpl);
      if (answered === undefined || (hostId && answered !== hostId))
        throw new Error(`${origin} is not ${service.name}`);
      return { name: service.name, origin, hostId: answered };
    });
  return await Promise.any(answers).catch(() => undefined);
}

/** The hosts advertised on the local network within `timeoutMs` that can be reached from here. */
export async function findNearbyHosts(timeoutMs = 3000): Promise<NearbyHost[]> {
  if (!canFindNearbyHosts()) return [];
  const { Mdns } = await import("nsh-mdns");
  const services = await Mdns.browse("_eta._tcp", { timeoutMs });
  const hosts = await Promise.all(
    services.map((service) => reachableHost(service)),
  );
  return hosts.filter((host): host is NearbyHost => host !== undefined);
}
