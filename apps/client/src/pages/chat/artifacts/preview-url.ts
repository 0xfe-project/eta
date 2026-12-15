import type { ArtifactResults, ArtifactView } from "@eta/client-contracts";
import type { useHost } from "../../../services/host";
import type { BrowserPickerEvent } from "../../../shared/browsers";
import { openLinkOrPickBrowser } from "../../../shared/browsers";
import { hostArtifactUrl } from "../../../shared/preview-url";

type HostClient = ReturnType<typeof useHost>;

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
