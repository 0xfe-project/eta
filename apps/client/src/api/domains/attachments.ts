import type { AttachmentMediaResponse } from "@eta/client-contracts";
import type { ApiTransport } from "../transport";
import {
  attachmentMediaPath,
  attachmentPicturePath,
  isPictureType,
} from "@eta/client-contracts";
import { queryOptions } from "tanstack-query-nsh";
import { queryKeys } from "../keys";

const pictureTimeoutMs = 60_000;

export type AttachmentVideoSource =
  | { kind: "stream"; url: string; mime: string }
  | { kind: "bytes"; bytes: Uint8Array };

export const attachmentsApi = {
  queries: {
    video: (transport: ApiTransport, id: string) =>
      queryOptions({
        queryKey: queryKeys.attachments.video(id),
        queryFn: async ({ signal }): Promise<AttachmentVideoSource> => {
          try {
            const mediaResponse = await transport.http(
              attachmentMediaPath(id),
              {
                signal,
                timeoutMs: 30_000,
              },
            );
            const media =
              (await mediaResponse.json()) as AttachmentMediaResponse;
            if (typeof media?.url === "string" && media.url !== "") {
              const origin = transport.host.address()?.origin;
              const url = origin
                ? new URL(media.url, origin).toString()
                : media.url;
              return { kind: "stream", url, mime: media.mime };
            }
          } catch (error) {
            // Fall back to full-byte download only on 404 (older host without /media).
            if (
              !(error instanceof Error && error.message.endsWith(": HTTP 404"))
            ) {
              throw error;
            }
          }
          const response = await transport.http(attachmentPicturePath(id), {
            signal,
            timeoutMs: 120_000,
          });
          return {
            kind: "bytes",
            bytes: new Uint8Array(await response.arrayBuffer()),
          };
        },
        staleTime: Number.POSITIVE_INFINITY,
        gcTime: 0,
        retry: false,
        networkMode: "always" as const,
        meta: { errorPolicy: "inline" as const },
      }),
    picture: (
      transport: ApiTransport,
      id: string,
      toPictureUrl: (bytes: Uint8Array, type: string) => string,
    ) =>
      queryOptions({
        queryKey: queryKeys.attachments.picture(id),
        queryFn: async ({ signal }) => {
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
