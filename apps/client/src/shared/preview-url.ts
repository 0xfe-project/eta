import type { ArtifactResults } from "@eta/client-contracts";
import { openExternalLink } from "./browsers";

export interface PreviewHostLike {
  address: () => { origin: string } | null;
  call: <T>(target: string, action: string, args?: unknown) => Promise<T>;
}

/**
 * Resolves the full preview URL for an artifact version from the host.
 */
export async function resolveArtifactPreviewUrl(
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
 * Resolves an artifact's preview URL and opens it in the system browser.
 */
export async function openArtifactInBrowser(
  host: PreviewHostLike,
  artifactId: string,
  version?: number,
): Promise<boolean> {
  const url = await resolveArtifactPreviewUrl(host, artifactId, version);
  if (!url) return false;
  await openExternalLink(url.href);
  return true;
}
