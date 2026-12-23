import type { ArtifactArgs } from "@eta/client-contracts";
import type { ApiTransport } from "../transport";
import { hostArtifactUrl } from "../../shared/preview-url";
import { mutationOf } from "../eta-query";
import { queryKeys } from "../keys";

export const artifactsApi = {
  queries: {
    /** The sandboxed page of one version. A new `ask` asks the host again. */
    preview: (
      transport: ApiTransport,
      { ask, ...version }: ArtifactArgs["preview"] & { ask: string },
    ) => ({
      queryKey: queryKeys.artifacts.preview(
        version.artifactId,
        version.version,
        ask,
      ),
      queryFn: async () => {
        const result = await transport.trpc.artifacts.preview.mutate(version);
        return hostArtifactUrl(transport.host, result.url, "/preview/");
      },
    }),
  },

  mutations: {
    share: mutationOf((trpc) => trpc.artifacts.share),
    unshare: mutationOf((trpc) => trpc.artifacts.unshare),
  },
};
