import type { AttachmentView, MessageView } from "@eta/client-contracts";
import type { QueryClient } from "tanstack-query-nsh";
import type {
  ShownPicture,
  ViewedPicture,
} from "../shared/picture-viewer-state";
import type { HostAddress } from "./host";
import { isPictureType } from "@eta/client-contracts";
import { cleanup, effect, platform, signal, untracked } from "nsh";
import { notifyManager } from "tanstack-query-nsh";
import { attachmentsApi } from "../api/domains/attachments";
import {
  getQueryClientsForOrigin,
  registerOriginClientLifecycle,
  useEtaQueryClientAccessor,
} from "../api/eta-query";
import { queryKeys } from "../api/keys";
import { useTransport } from "../api/transport";
import { attachedFilesOf } from "../shared/chat-timeline";
import { useHost } from "./host";

// The pictures among the attachments, as something `<Image>` shows, by host and attachment id (an
// upload's id is the id of the attachment it becomes): the bytes the composer uploaded while this
// app has them, else the host's copy (`GET /attachments/<id>`), fetched once and kept via
// `@tanstack/query-core`. A chip, its preview and the lightbox read the same entry, so a picture
// is fetched and decoded once.
//
// In a browser that is a `blob:` URL. The native apps' `<Image>` takes a URL and nothing else: no
// headers, so no bearer token, and `blob:` URLs there are for `fetch` only. There the picture is
// fetched with the token the socket uses and shown as a `data:` URL, as run images already are.

const rememberedByOrigin = new Map<string, Map<string, string>>();
const pictureGenerations = new Map<string, number>();

const keyOf = (origin: string, id: string) => `${origin} ${id}`;

function bumpGeneration(origin: string, id: string): number {
  const key = keyOf(origin, id);
  const next = (pictureGenerations.get(key) ?? 0) + 1;
  pictureGenerations.set(key, next);
  return next;
}

function generationOf(origin: string, id: string): number {
  return pictureGenerations.get(keyOf(origin, id)) ?? 0;
}

function seedClientFromRemembered(origin: string, client: QueryClient): void {
  const map = rememberedByOrigin.get(origin);
  if (!map) return;
  for (const [id, src] of map) {
    client.setQueryData(queryKeys.attachments.picture(id), src);
  }
}

registerOriginClientLifecycle({
  onBind(origin, client) {
    seedClientFromRemembered(origin, client);
  },
  onClear(origin, client) {
    const remaining = getQueryClientsForOrigin(origin);
    const retainedUrls = new Set<string>();
    for (const other of remaining) {
      for (const query of other.getQueryCache().findAll({
        queryKey: queryKeys.attachments.all,
      })) {
        const data = query.state.data;
        if (typeof data === "string") retainedUrls.add(data);
      }
    }
    const remembered = rememberedByOrigin.get(origin);
    if (remembered) {
      for (const url of remembered.values()) retainedUrls.add(url);
    }

    for (const query of client.getQueryCache().findAll({
      queryKey: queryKeys.attachments.all,
    })) {
      const data = query.state.data;
      if (
        typeof data === "string" &&
        data.startsWith("blob:") &&
        !retainedUrls.has(data)
      ) {
        retainedUrls.add(data);
        URL.revokeObjectURL(data);
      }
    }
  },
});

/** Bytes as what `<Image>` shows: a `blob:` URL in a browser, a `data:` URL in the native apps. */
export function pictureUrl(bytes: Uint8Array, type: string): string {
  if (platform.os === "web")
    return URL.createObjectURL(new Blob([bytes], { type }));
  return `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
}

/** An attachment's size as its chip says it. */
export const fileSize = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

/** The composer uploaded `bytes` as attachment `id`: its picture is those bytes. */
export function rememberPicture(
  origin: string,
  id: string,
  bytes: Uint8Array,
  type: string | undefined,
) {
  if (!isPictureType(type)) return;
  forgetPicture(origin, id);
  const src = pictureUrl(bytes, type!);
  let map = rememberedByOrigin.get(origin);
  if (!map) {
    map = new Map();
    rememberedByOrigin.set(origin, map);
  }
  map.set(id, src);
  const queryKey = queryKeys.attachments.picture(id);
  for (const client of getQueryClientsForOrigin(origin)) {
    client.setQueryData(queryKey, src);
  }
}

/** The attachment was taken out of the draft: its picture goes with it. */
export function forgetPicture(origin: string, id: string) {
  bumpGeneration(origin, id);
  const urlsToRevoke = new Set<string>();
  const map = rememberedByOrigin.get(origin);
  const remembered = map?.get(id);
  if (remembered?.startsWith("blob:")) urlsToRevoke.add(remembered);
  map?.delete(id);
  if (map?.size === 0) rememberedByOrigin.delete(origin);

  const queryKey = queryKeys.attachments.picture(id);
  for (const client of getQueryClientsForOrigin(origin)) {
    const cached = client.getQueryData<string>(queryKey);
    if (cached?.startsWith("blob:")) urlsToRevoke.add(cached);
    void client.cancelQueries({ queryKey });
    client.removeQueries({ queryKey });
  }
  for (const url of urlsToRevoke) URL.revokeObjectURL(url);
}

function load(
  client: QueryClient,
  transport: ReturnType<typeof useTransport>,
  address: HostAddress,
  id: string,
) {
  const queryKey = queryKeys.attachments.picture(id);
  const remembered = rememberedByOrigin.get(address.origin)?.get(id);
  if (remembered) {
    if (client.getQueryData(queryKey) !== remembered) {
      client.setQueryData(queryKey, remembered);
    }
    return;
  }

  const state = client.getQueryState(queryKey);
  if (state?.status === "success" || state?.fetchStatus === "fetching") return;

  const gen = generationOf(address.origin, id);
  void client
    .fetchQuery(
      attachmentsApi.queries.picture(transport, id, (bytes, type) => {
        if (generationOf(address.origin, id) !== gen) {
          throw new Error("Attachment picture was forgotten.");
        }
        return pictureUrl(bytes, type);
      }),
    )
    .then(
      (src) => {
        if (
          generationOf(address.origin, id) !== gen &&
          src.startsWith("blob:")
        ) {
          URL.revokeObjectURL(src);
        }
      },
      () => {},
    );
}

/** Whether an attachment is one the host shows back as a picture. */
export const isPicture = (file: Pick<AttachmentView, "contentType">) =>
  isPictureType(file.contentType);

/**
 * The attachments' pictures of the connected host, as the preview and the lightbox show them.
 * `load` asks the host for one this app does not have; the transcript's rows exist only near the
 * viewport (`List`), so a chip that loads as it is made loads as it scrolls into view, not later,
 * on hover or on opening.
 */
export function useAttachmentPictures() {
  const host = useHost();
  const transport = useTransport();
  const getClient = useEtaQueryClientAccessor();
  const cacheTick = signal(0);

  const subscribeClient = (client: QueryClient) =>
    client.getQueryCache().subscribe((event) => {
      if (event.query.queryKey[0] === queryKeys.attachments.all[0]) {
        notifyManager.schedule(() => cacheTick.update((n) => n + 1));
      }
    });

  let currentClient = untracked(getClient);
  let unsub: (() => void) | undefined = subscribeClient(currentClient);

  effect(() => {
    const client = getClient();
    if (client === currentClient) return;
    unsub?.();
    currentClient = client;
    unsub = subscribeClient(client);
    notifyManager.schedule(() => cacheTick.update((n) => n + 1));
  });

  cleanup(() => {
    unsub?.();
    unsub = undefined;
  });

  return (
    file: Pick<AttachmentView, "id" | "name" | "size">,
  ): ViewedPicture & { load: () => void } => {
    const queryKey = queryKeys.attachments.picture(file.id);
    return {
      key: file.id,
      caption: `${file.name} · ${fileSize(file.size)}`,
      src: () => {
        cacheTick();
        const address = host.address();
        if (!address) return undefined;
        return (
          getClient().getQueryData<string>(queryKey) ??
          rememberedByOrigin.get(address.origin)?.get(file.id)
        );
      },
      failed: () => {
        cacheTick();
        const address = host.address();
        if (!address) return false;
        return getClient().getQueryState(queryKey)?.status === "error";
      },
      load: () => {
        const address = host.address();
        if (address) load(getClient(), transport, address, file.id);
      },
    };
  };
}

/**
 * Resolves grouped `send_file` image messages into `ShownPicture` entries, preserving each
 * message's caption text in `description` and deduplicating by attachment ID.
 */
export function resolveMediaPictures(
  messages: readonly MessageView[],
  ofFile:
    | ((
        file: Pick<AttachmentView, "id" | "name" | "size">,
      ) => ViewedPicture & { load: () => void })
    | undefined,
  cache: Map<string, ShownPicture>,
): ShownPicture[] {
  const out: ShownPicture[] = [];
  const seen = new Set<string>();
  for (const msg of messages) {
    const desc = (msg.text ?? "").trim() || undefined;
    for (const file of attachedFilesOf(msg)) {
      if (!isPictureType(file.contentType)) continue;
      if (seen.has(file.id)) continue;
      seen.add(file.id);
      let picture = cache.get(file.id);
      if (!picture) {
        const resolved = ofFile?.(file);
        picture = {
          key: file.id,
          name: file.name,
          caption: resolved?.caption ?? `${file.name} · ${fileSize(file.size)}`,
          ...(desc !== undefined ? { description: desc } : {}),
          src: resolved?.src ?? (() => undefined),
          failed: resolved?.failed ?? (() => false),
          load: resolved?.load ?? (() => {}),
        };
        cache.set(file.id, picture);
      } else if (picture.description !== desc) {
        picture = { ...picture, description: desc };
        cache.set(file.id, picture);
      }
      out.push(picture);
    }
  }
  return out;
}
