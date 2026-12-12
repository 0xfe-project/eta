import type { ArtifactResults } from "@eta/client-contracts";
import type {
  BrowserInfo,
  BrowserPickerEvent,
  OpenExternalLinkOptions,
} from "./browsers";
import type { BrowserMenuPopup } from "./system-browsers";
import { openLinkOrPickBrowser } from "./browsers";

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
 * Resolves an artifact's preview URL and opens it in the browser (or pops up
 * the one-off browser picker when the picker modifier is held).
 */
export async function openArtifactInBrowser(
  host: PreviewHostLike,
  artifactId: string,
  version?: number,
  event?: BrowserPickerEvent,
  opts?: OpenExternalLinkOptions & {
    list?: () => BrowserInfo[];
    popup?: BrowserMenuPopup;
  },
): Promise<boolean> {
  const url = await resolveArtifactPreviewUrl(host, artifactId, version);
  if (!url) return false;
  await openLinkOrPickBrowser(url.href, event, opts);
  return true;
}
