import type { MdnsService } from "nsh-mdns";
import { platform } from "nsh";

/** A host that said on the local network that it is there (`_eta._tcp`, while its LAN access is on). */
export interface NearbyHost {
  /** The computer's name, as the host advertised it. */
  name: string;
  /** The address to dial: its first address (IPv4 first) and its LAN port. */
  origin: string;
  /** The host's id, from its TXT record. */
  hostId?: string;
}

/** The platforms the discovery module is linked on (`nsh.json` `"targets"`). */
const DISCOVERY = new Set(["macos", "windows", "linux", "ios", "android"]);

export function canFindNearbyHosts(): boolean {
  return DISCOVERY.has(platform.os);
}

export function nearbyHostOf(service: MdnsService): NearbyHost | undefined {
  const address = service.addresses[0];
  if (address === undefined) return undefined;
  const host = address.includes(":") ? `[${address}]` : address;
  return {
    name: service.name,
    origin: `http://${host}:${service.port}`,
    ...(service.txt.hostId ? { hostId: service.txt.hostId } : {}),
  };
}

/** The hosts that answered on the local network within `timeoutMs`. */
export async function findNearbyHosts(timeoutMs = 3000): Promise<NearbyHost[]> {
  if (!canFindNearbyHosts()) return [];
  const { Mdns } = await import("nsh-mdns");
  const services = await Mdns.browse("_eta._tcp", { timeoutMs });
  return services
    .map(nearbyHostOf)
    .filter((host): host is NearbyHost => host !== undefined);
}
