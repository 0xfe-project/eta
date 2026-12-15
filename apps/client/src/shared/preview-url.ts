import type { ArtifactResults } from "@eta/client-contracts";
import type { BrowserPickerEvent } from "./browsers";
import { openLinkOrPickBrowser } from "./browsers";

export interface PreviewHostLike {
  address: () => { origin: string } | null;
  call: <T>(target: string, action: string, args?: unknown) => Promise<T>;
}

/** Validates a host-relative artifact URL against the connected host's origin and expected path prefix. */
export function hostArtifactUrl(
  host: Pick<PreviewHostLike, "address">,
  value: string,
  prefix: string,
): URL {
  const address = host.address();
  if (!address) throw new Error("Connect to an Eta host first.");
  const link = new URL(value, address.origin);
  if (
    link.origin !== new URL(address.origin).origin ||
    !link.pathname.startsWith(prefix) ||
    link.username ||
    link.password
  )
    throw new Error("The host returned an invalid artifact address.");
  return link;
}

/** Validates a version's public share link against the connected host origin. */
export function validateArtifactShareUrl(
  shareUrl: string,
  origin: string,
): URL {
  const link = new URL(shareUrl, origin);
  if (
    !["http:", "https:"].includes(link.protocol) ||
    link.username ||
    link.password
  )
    throw new Error("The host returned an invalid share link.");
  return link;
}

/**
 * Resolves the full preview URL for an artifact version from the host.
 */
async function resolveArtifactPreviewUrl(
  host: PreviewHostLike,
  artifactId: string,
  version?: number,
): Promise<URL | undefined> {
  const addr = host.address();
  if (!addr) return undefined;
  const result = await host.call<ArtifactResults["preview"]>(
    "artifacts",
    "preview",
    {
      artifactId,
      ...(version !== undefined ? { version } : {}),
    },
  );
  if (!result?.url) return undefined;
  return new URL(result.url, addr.origin);
}

/**
 * Resolves an artifact's preview URL and opens it in the browser (or pops up
 * the one-off browser picker when the picker modifier is held).
 */
export async function openArtifactInBrowser(
  host: PreviewHostLike,
  artifactId: string,
  version?: number,
  event?: BrowserPickerEvent,
  opts?: Parameters<typeof openLinkOrPickBrowser>[2],
): Promise<boolean> {
  const url = await resolveArtifactPreviewUrl(host, artifactId, version);
  if (!url) return false;
  await openLinkOrPickBrowser(url.href, event, opts);
  return true;
}
