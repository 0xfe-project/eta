import type { HostAddress } from "../services/host";
import type { NearbyHost } from "../services/nearby-hosts";
import type { SavedHostsStore } from "./saved-hosts";
import {
  HOST_RELOCATE_NONCE_BYTES,
  verifyHostRelocateProof,
  WELL_KNOWN_HOST_PATH,
} from "@eta/client-contracts";
import { uiText } from "../i18n";
import { findNearbyHosts } from "../services/nearby-hosts";
import { showToast } from "../shared/toast-store";
import {
  hostDisplayName,
  hostOriginLabel,
  normalizeHostOrigin,
  toHostAddress,
} from "./saved-hosts";

/** How long the host is given to say its id or answer a relocation challenge. */
const READ_MS = 3000;

function randomNonceHex(): string {
  const bytes = crypto.getRandomValues(
    new Uint8Array(HOST_RELOCATE_NONCE_BYTES),
  );
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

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
      signal: AbortSignal.timeout(READ_MS),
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
 * For a saved gated host that does not answer at `address`: looks for matching `hostId`
 * advertisements on this network, challenges every distinct candidate with a fresh random
 * 32-byte nonce over an unauthenticated `GET /.well-known/eta/host?nonce=<hex>` (no cookies,
 * no token headers, no redirects), and relocates only to the first candidate whose origin-bound
 * HMAC-SHA256 proof verifies with the saved token, and tells the user where it is now.
 */
export async function findSavedHostAgain(
  saved: SavedHostsStore,
  address: HostAddress,
  find: () => Promise<NearbyHost[]> = findNearbyHosts,
  fetchImpl: typeof fetch = fetch,
): Promise<HostAddress | undefined> {
  const origin = normalizeHostOrigin(address.origin);
  if (origin === null) return undefined;
  const host = saved.hosts().find((item) => item.origin === origin);
  const token = host?.token?.trim();
  if (host?.hostId === undefined || host.local === true || !token) {
    return undefined;
  }

  const seenOrigins = new Set<string>([origin]);
  for (const item of await find()) {
    if (item.hostId !== host.hostId) continue;
    const candidateOrigin = normalizeHostOrigin(item.origin);
    if (candidateOrigin === null || seenOrigins.has(candidateOrigin)) continue;
    seenOrigins.add(candidateOrigin);

    const nonce = randomNonceHex();
    const probeUrl = new URL(WELL_KNOWN_HOST_PATH, candidateOrigin);
    probeUrl.searchParams.set("nonce", nonce);

    try {
      const response = await fetchImpl(probeUrl.toString(), {
        method: "GET",
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(READ_MS),
      });
      if (!response.ok) continue;
      const body = (await response.json()) as {
        hostId?: unknown;
        proof?: unknown;
      } | null;
      if (
        body === null ||
        typeof body !== "object" ||
        body.hostId !== host.hostId ||
        !verifyHostRelocateProof({
          token,
          hostId: host.hostId,
          origin: candidateOrigin,
          nonce,
          proof: body.proof,
        })
      ) {
        continue;
      }
      const moved = saved.relocate(host.hostId, candidateOrigin);
      if (moved === undefined) return undefined;
      showToast({
        title: uiText("hostMoved", { name: hostDisplayName(host) }),
        body: uiText("hostMovedTo", {
          address: hostOriginLabel(moved.origin),
        }),
        tone: "blue",
      });
      return toHostAddress(moved);
    } catch {
      continue;
    }
  }
  return undefined;
}
