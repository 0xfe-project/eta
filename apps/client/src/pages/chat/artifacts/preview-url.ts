import type { ArtifactResults, ArtifactView } from "@eta/client-contracts";
import type { useHost } from "../../../services/host";
import type { BrowserPickerEvent } from "../../../shared/browsers";
import { openLinkOrPickBrowser } from "../../../shared/browsers";

type HostClient = ReturnType<typeof useHost>;

/** Validates a host-relative artifact URL against the connected host's origin and expected path prefix. */
export function hostArtifactUrl(
  host: HostClient,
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

/** Resolves the sandboxed preview URL for an artifact version, or `undefined` when unavailable. */
async function resolveArtifactPreviewUrl(
  host: HostClient,
  artifact: ArtifactView,
  version?: number,
): Promise<URL | undefined> {
  const targetVersion = version ?? artifact.versions[0]?.number;
  if (targetVersion === undefined) return undefined;
  const entry = artifact.versions.find((v) => v.number === targetVersion);
  if (entry?.viewer !== "iframe") return undefined;
  if (!host.address()) return undefined;
  const result = await host.call<ArtifactResults["preview"]>(
    "artifacts",
    "preview",
    {
      artifactId: artifact.id,
      version: targetVersion,
    },
  );
  return hostArtifactUrl(host, result.url, "/preview/");
}

/** Resolves an artifact's preview URL and opens it in the external browser via `host.action`. */
export function openArtifactInBrowser(
  host: HostClient,
  artifact: ArtifactView,
  version?: number,
  event?: BrowserPickerEvent,
): void {
  void host.action(async () => {
    const link = await resolveArtifactPreviewUrl(host, artifact, version);
    if (link) await openLinkOrPickBrowser(link.href, event);
  });
}
