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

/** Public share links are opened on another device. Preview/download URLs can stay local. */
function publicShareAddress(link: URL): boolean {
  if (
    !["http:", "https:"].includes(link.protocol) ||
    link.username ||
    link.password
  )
    return false;
  const name = link.hostname
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^\[|\]$/g, "");
  if (name.includes(":")) {
    // URL canonicalizes IPv4-mapped IPv6 addresses to two hexadecimal words.
    const mapped = /^::ffff:([\da-f]{1,4}):[\da-f]{1,4}$/.exec(name);
    if (!mapped)
      return (
        name !== "::" &&
        name !== "::1" &&
        !/^(?:f[cd][\da-f]{2}|fe[89ab][\da-f]):/.test(name)
      );
    const high = Number.parseInt(mapped[1]!, 16);
    return publicIPv4(high >> 8, high & 255);
  }
  if (
    !name.includes(".") ||
    name.endsWith(".") ||
    /(?:^|\.)(?:localhost|local|lan|home\.arpa)$/.test(name)
  )
    return false;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(name)) return true;
  const [a, b] = name.split(".", 2);
  return publicIPv4(Number(a), Number(b));
}

function publicIPv4(a: number, b: number): boolean {
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

export function canShareArtifact(
  origin: string | undefined,
  shareUrl?: string | null,
): boolean {
  if (!origin) return false;
  try {
    return publicShareAddress(new URL(shareUrl ?? "/", origin));
  } catch {
    return false;
  }
}

/** Validates a version's public share link against the connected host origin. */
export function validateArtifactShareUrl(
  shareUrl: string,
  origin: string,
): URL {
  const link = new URL(shareUrl, origin);
  if (!publicShareAddress(link))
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
