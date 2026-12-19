import type { HostAddress } from "../services/host";
import type { NearbyHost } from "../services/nearby-hosts";
import type { SavedHostsStore } from "./saved-hosts";
import { WELL_KNOWN_HOST_PATH } from "@eta/client-contracts";
import { findNearbyHosts } from "../services/nearby-hosts";
import { normalizeHostOrigin, toHostAddress } from "./saved-hosts";

/** How long the host is given to say its id. */
const READ_MS = 3000;

/** The id the host at `origin` says it has (`/.well-known/eta/host`, which needs no token). */
export async function readHostId(
  origin: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | undefined> {
  const response = await fetchImpl(new URL(WELL_KNOWN_HOST_PATH, origin), {
    signal: AbortSignal.timeout(READ_MS),
  });
  if (!response.ok) return undefined;
  const body = (await response.json()) as { hostId?: unknown };
  return typeof body.hostId === "string" ? body.hostId : undefined;
}

/**
 * For a saved host that does not answer at `address`: looks for it on this network by its id
 * and, when it answers at another address now (a new DHCP lease, another network), saves it there,
 * keeping its name and token. The address to connect to, or undefined when it was not found.
 * Only the same id moves a host: no other host takes its place.
 */
export async function findSavedHostAgain(
  saved: SavedHostsStore,
  address: HostAddress,
  find: () => Promise<NearbyHost[]> = findNearbyHosts,
): Promise<HostAddress | undefined> {
  const origin = normalizeHostOrigin(address.origin);
  const host = saved.hosts().find((item) => item.origin === origin);
  if (host?.hostId === undefined || host.local === true) return undefined;
  const nearby = (await find()).find(
    (item) =>
      item.hostId === host.hostId &&
      normalizeHostOrigin(item.origin) !== origin,
  );
  if (nearby === undefined) return undefined;
  const moved = saved.relocate(host.hostId, nearby.origin);
  return moved === undefined ? undefined : toHostAddress(moved);
}
