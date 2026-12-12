import type { ApiTransport } from "../transport";
import { attachmentPicturePath, isPictureType } from "@eta/client-contracts";
import { queryOptions } from "../../query/use-query";
import { queryKeys } from "../keys";

const pictureTimeoutMs = 60_000;

export const attachmentsApi = {
  queries: {
    picture: (
      transport: ApiTransport,
      id: string,
      toPictureUrl: (bytes: Uint8Array, type: string) => string,
    ) =>
      queryOptions({
        queryKey: queryKeys.attachments.picture(id),
        queryFn: async ({ signal }: { signal: AbortSignal }) => {
          const path = attachmentPicturePath(id);
          const response = await transport.http(path, {
            timeoutMs: pictureTimeoutMs,
            signal,
          });
          if (!response.ok) throw new Error(`${path}: ${response.status}`);
          const type = response.headers.get("content-type")?.split(";")[0];
          if (!isPictureType(type)) throw new Error(`${path}: not a picture`);
          return toPictureUrl(
            new Uint8Array(await response.arrayBuffer()),
            type!,
          );
        },
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: Number.POSITIVE_INFINITY,
        retry: false,
        networkMode: "always" as const,
        meta: { errorPolicy: "silent" as const },
      }),
  },
};
