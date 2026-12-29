import type {
  AttachmentView,
  ConversationResults,
} from "@eta/client-contracts";
import type { DocNode, UploadState } from "@eta/client-contracts/composer-doc";
import type {
  DraftPart,
  PasteRange,
  Draft as PlainDraft,
} from "@eta/client-contracts/composer-draft";
import type {
  ComposerTarget,
  StickyTarget,
} from "@eta/client-contracts/composer-target";
import type { useHost } from "../services/host";
import {
  docToDraft,
  draftToDoc,
  isBlankDoc,
  legacyDraftToDoc,
} from "@eta/client-contracts/composer-doc";
import {
  draftWithBlocks,
  pasteBlocksOf,
} from "@eta/client-contracts/composer-draft";
import {
  batch,
  cleanup,
  computed,
  effect,
  signal,
  Storage,
  untracked,
} from "nsh";
import { isConnectionWireError } from "../services/host";
import { problemText } from "../services/problem-text";
import {
  conversationUploads,
  createUploadQueue,
} from "../services/upload-queue";
import { randomUUID } from "./random-uuid";

export interface Outgoing {
  /** The `clientId` it is sent with, which the host makes the row's id. */
  id: string;
  text: string;
  mentions?: string[];
  attachments: AttachmentView[];
  blocks?: PasteRange[];
  failure?: string;
  /** When it was sent, for its row in the transcript. */
  at?: number;
  /**
   * Where it shows until the host answers: the agents it will wait for (every agent it goes to was
   * answering as it was sent: the queue above the composer), or none (the end of the transcript).
   * Told once, as it is sent, so it does not move while it goes; a message saved from an earlier
   * run of the app has none yet and is told again when its chat opens (`outboxPlaces`).
   */
  waitsFor?: string[];
}

/** A sent message the host took, until its row reaches this window. */
export interface Landed {
  message: Outgoing;
  /** The agents the host held it for (it waits in the queue), or none (it is in the transcript). */
  held: string[];
}

/** A folded long-paste chip held in the composer alongside plain text. */
export interface PasteBlock {
  id: string;
  text: string;
}

/** What a chat keeps between visits: the editor's document, its finished uploads, the outbox. */
export interface Draft {
  doc: DocNode | null;
  /** Uploaded attachments by block id (the document's attachment blocks name them). */
  uploads: Record<string, AttachmentView>;
  sticky?: StickyTarget;
  outgoing: Outgoing[];
}
function hasDocContent(node: DocNode | null | undefined): boolean {
  if (!node) return false;
  if (
    node.type === "text" ||
    node.type === "attachment" ||
    node.type === "pasteBlock" ||
    node.type === "mention"
  ) {
    return true;
  }
  return node.content?.some(hasDocContent) ?? false;
}

type Host = ReturnType<typeof useHost>;

const opened = new Map<string, ReturnType<typeof createDraft>>();
function createDraft(key: string, legacyKey: string) {
  let docState: DocNode | null = null;
  const uploadsState = signal<Record<string, AttachmentView>>({});
  const stickyState = signal<StickyTarget | undefined>(undefined);
  const outgoingState = signal<Outgoing[]>([]);
  const outgoing = () => outgoingState();
  const ready = signal(false);
  /** Messages the host took whose row has not come yet: they stay where they were shown. */
  const landed = signal<Record<string, Landed>>({});
  /** A failed message the reader chose to edit: the composer takes it back into the box. */
  const editing = signal<Outgoing | undefined>(undefined);
  const busy = signal(false);
  /** Upload states of this session's blocks: uploading, failed, done (the done ones persist). */
  const queue = createUploadQueue({
    onDone: (id, attachment) =>
      void edit({
        uploads: { ...untracked(uploadsState), [id]: attachment },
      }),
    onIdle: () => release(),
  });
  const { states, uploading } = queue;
  let users = 0;
  let dirty = false;
  let writing: Promise<void> | null = null;
  const snapshot = (): Draft => ({
    doc: docState,
    uploads: untracked(uploadsState),
    sticky: untracked(stickyState),
    outgoing: untracked(outgoingState),
  });
  const unused = () =>
    !users &&
    !untracked(busy) &&
    !untracked(uploading) &&
    // A failed upload keeps its bytes here for a retry, in this chat, while the app runs.
    !untracked(queue.failed) &&
    untracked(ready) &&
    !untracked(outgoingState).some((item) => !item.failure);
  function release() {
    if (!unused()) return;
    const pending = writing ?? Promise.resolve();
    void pending.then(() => {
      if (
        unused() &&
        !dirty &&
        !writing &&
        opened.get(key)?.outgoing === outgoing
      )
        opened.delete(key);
    });
  }
  function scheduleWrite(): Promise<void> {
    dirty = true;
    if (!writing) {
      writing = (async () => {
        // Yield one microtask so synchronous bursts (e.g. forget + edit + clear + flush)
        // coalesce into a single Storage write.
        await Promise.resolve();
        try {
          while (dirty) {
            dirty = false;
            const next = snapshot();
            try {
              if (
                hasDocContent(next.doc) ||
                Object.keys(next.uploads).length ||
                next.sticky ||
                next.outgoing.length
              ) {
                await Storage.setItem(key, JSON.stringify(next));
              } else {
                await Storage.removeItem(key);
              }
            } catch {
              // ignore storage write errors
            }
          }
        } finally {
          writing = null;
          if (unused() && !dirty && opened.get(key)?.outgoing === outgoing) {
            opened.delete(key);
          }
        }
      })();
    }
    return writing;
  }
  function adopt(saved: Draft) {
    docState = saved.doc;
    batch(() => {
      uploadsState.set(saved.uploads);
      stickyState.set(saved.sticky);
      outgoingState.set(saved.outgoing);
      states.set(
        Object.fromEntries(
          Object.entries(saved.uploads).map(([id, attachment]) => [
            id,
            { state: "done", attachment } satisfies UploadState,
          ]),
        ),
      );
    });
  }
  const loaded = Storage.getItem(key)
    .then(async (raw) => {
      if (raw) {
        const saved = JSON.parse(raw) as Partial<Draft>;
        adopt({
          doc: saved.doc ?? null,
          uploads: saved.uploads ?? {},
          sticky: saved.sticky,
          outgoing: Array.isArray(saved.outgoing)
            ? saved.outgoing.map(unplaced)
            : [],
        });
        return;
      }
      // The composer before the editor kept `{ text, prefix, attachments }`: read it once.
      const old = await Storage.getItem(legacyKey);
      if (!old) return;
      const saved = JSON.parse(old) as Record<string, unknown>;
      const { doc, uploads } = legacyDraftToDoc(saved);
      adopt({
        doc,
        uploads: Object.fromEntries(
          Object.entries(uploads).flatMap(([id, state]) =>
            state.state === "done" ? [[id, state.attachment]] : [],
          ),
        ),
        sticky: saved.sticky as StickyTarget | undefined,
        outgoing: Array.isArray(saved.outgoing)
          ? (saved.outgoing as Outgoing[]).map(unplaced)
          : [],
      });
      await edit({});
      await Storage.removeItem(legacyKey);
    })
    .catch(() => {})
    .finally(() => {
      ready.set(true);
      release();
    });
  function edit(patch: Partial<Draft>) {
    if ("doc" in patch) docState = patch.doc ?? null;
    if ("uploads" in patch || "sticky" in patch || "outgoing" in patch) {
      batch(() => {
        if ("uploads" in patch && patch.uploads !== undefined) {
          uploadsState.set(patch.uploads);
        }
        if ("sticky" in patch) {
          stickyState.set(patch.sticky);
        }
        if ("outgoing" in patch && patch.outgoing !== undefined) {
          outgoingState.set(patch.outgoing);
        }
      });
    }
    return scheduleWrite();
  }
  /** The attachment plugin's view of this draft's uploads, for one host and chat. */
  function uploads(host: Host, conversationId: string) {
    return queue.uploads(host, conversationUploads(host, conversationId));
  }
  const entry = {
    doc: () => docState,
    sticky: () => stickyState(),
    outgoing,
    value: (): Draft => ({
      doc: docState,
      uploads: uploadsState(),
      sticky: stickyState(),
      outgoing: outgoingState(),
    }),
    landed,
    editing,
    loaded,
    ready,
    busy,
    uploading,
    states,
    uploads,
    release,
    flushed: () => writing ?? Promise.resolve(),
    retain() {
      users++;
      cleanup(() => {
        users--;
        release();
      });
    },
    edit,
    /** The rows of these landed messages have come: they show as the host's from now on. */
    settle(ids: readonly string[]) {
      const all = landed();
      if (!ids.some((id) => id in all)) return;
      const next = { ...all };
      for (const id of ids) delete next[id];
      landed.set(next);
    },
    /** Attachments of a message brought back to edit: uploaded already. */
    remember: queue.remember,
    /** Takes back uploads the sent message did not carry (blocks taken out before sending). */
    forget(host: Host, conversationId: string, kept: readonly string[]) {
      const left = Object.keys(untracked(uploadsState)).filter(
        (id) => !kept.includes(id),
      );
      queue.clear(host, conversationUploads(host, conversationId), left);
      void edit({ uploads: {} });
    },
  };
  return entry;
}

/** How long a sent message waits for its row before it stops being shown. */
const LANDED_FOR_MS = 15_000;

/** Messages sent in this run of the app: they keep the place they were given as they went. */
const sentThisRun = new Set<string>();
/** Remembers a message as sent in this run, so a chat opened again shows it where it was. */
export function placedNow(message: Outgoing): Outgoing {
  sentThisRun.add(message.id);
  return message;
}
/**
 * A message read back from storage. One from an earlier run of the app is placed again (`waitsFor`)
 * by who is busy now; one from this run, read again because its chat was opened again, stays put.
 */
function unplaced(message: Outgoing): Outgoing {
  if (sentThisRun.has(message.id)) return message;
  const { waitsFor: _waitsFor, ...rest } = message;
  return rest;
}

const storagePrefix = "eta.composer.v2.";
const legacyPrefix = "eta.composer.v1.";
function getDraft(name: string) {
  const key = storagePrefix + name;
  let draft = opened.get(key);
  if (!draft) {
    draft = createDraft(key, legacyPrefix + name);
    opened.set(key, draft);
  }
  return draft;
}

export function openComposerDraft(origin: string, conversationId: string) {
  const draft = getDraft(JSON.stringify([origin, conversationId]));
  draft.retain();
  return draft;
}

/** The first message belongs to the new chat's durable outbox. Sending can fail
 * independently of group creation and can be retried in that chat. */
export async function queueOpeningMessage(
  host: Host,
  origin: string,
  conversationId: string,
  text: string,
  target: ComposerTarget,
) {
  const draft = getDraft(JSON.stringify([origin, conversationId]));
  await draft.loaded;
  await draft.edit({
    sticky: target.sticky,
    outgoing: [
      ...draft.outgoing(),
      placedNow({
        id: randomUUID(),
        text,
        mentions: target.mentions,
        attachments: [],
        at: Date.now(),
        waitsFor: [],
      }),
    ],
  });
  await drainOutbox(draft, host, origin, conversationId);
}

function matchesOrigin(host: Host, origin: string) {
  const current = host.address()?.origin;
  if (current !== undefined) return current === origin;
  return origin === "" || origin === "local";
}

export async function drainOutbox(
  store: ReturnType<typeof openComposerDraft>,
  host: Host,
  origin: string,
  conversationId: string,
) {
  const { busy, edit, outgoing, ready } = store;
  if (
    !ready() ||
    busy() ||
    !matchesOrigin(host, origin) ||
    host.state().status !== "open" ||
    !outgoing().some((item) => !item.failure)
  )
    return;
  async function deliver(message: Outgoing) {
    for (let attempt = 1; ; attempt++) {
      if (!matchesOrigin(host, origin)) return;
      try {
        const sent = await host.call<ConversationResults["send"]>(
          "conversations",
          "send",
          {
            conversationId,
            clientId: message.id,
            text: message.text,
            mode: "queue",
            mentions: message.mentions,
            blocks: message.blocks,
            attachments: message.attachments.map((file) => file.id),
          },
          { silent: true },
        );
        // Shown where the host put it until its row comes (it may have come already).
        store.landed.update((all) => ({
          ...all,
          [message.id]: {
            message,
            held:
              sent.message.data.held === true &&
              Array.isArray(sent.message.data.woke)
                ? (sent.message.data.woke as string[])
                : [],
          },
        }));
        edit({ outgoing: outgoing().filter((item) => item.id !== message.id) });
        // A row that never comes to this window (taken back from another one) goes all the same.
        setTimeout(() => store.settle([message.id]), LANDED_FOR_MS);
        return;
      } catch (cause) {
        if (isConnectionWireError(cause) && attempt < 3) {
          await new Promise((resolve) =>
            setTimeout(resolve, 1000 * 2 ** (attempt - 1)),
          );
          continue;
        }
        if (isConnectionWireError(cause)) host.noteBlocked();
        const failure = problemText(cause);
        edit({
          outgoing: outgoing().map((item) =>
            item.id === message.id ? { ...item, failure } : item,
          ),
        });
        return;
      }
    }
  }
  busy.set(true);
  try {
    while (matchesOrigin(host, origin) && host.state().status === "open") {
      const next = outgoing().find((item) => !item.failure);
      if (!next) break;
      await store.flushed();
      await deliver(next);
    }
  } finally {
    busy.set(false);
    store.release();
  }
}

/** Sends a failed message again, with the same id: the host keeps one copy whatever happened. */
export function retryOutgoing(
  store: ReturnType<typeof openComposerDraft>,
  host: Host,
  origin: string,
  conversationId: string,
  id: string,
) {
  store.edit({
    outgoing: store
      .outgoing()
      .map((item) => (item.id === id ? { ...item, failure: undefined } : item)),
  });
  void drainOutbox(store, host, origin, conversationId);
}

// A queued send belongs to its conversation even when another chat is on screen.
export function resumeComposerOutbox(host: Host) {
  const connected = computed(() =>
    host.state().status === "open" ? host.address()?.origin : undefined,
  );
  effect(() => {
    const origin = connected();
    if (!origin) return;
    const scope = `${JSON.stringify([origin]).slice(0, -1)},`;
    void Storage.keys()
      .then(async (keys) => {
        const names = new Set<string>();
        for (const key of [...keys, ...opened.keys()])
          for (const prefix of [storagePrefix, legacyPrefix])
            if (key.startsWith(prefix + scope))
              names.add(key.slice(prefix.length));
        for (const name of names) {
          if (host.address()?.origin !== origin) continue;
          let id: unknown;
          try {
            [, id] = JSON.parse(name);
          } catch {
            continue;
          }
          if (typeof id !== "string") continue;
          const store = getDraft(name);
          await store.loaded;
          await drainOutbox(store, host, origin, id);
        }
      })
      .catch(() => {});
  });
}

/** Extracts plain text, folded paste blocks, and file ids from a persisted `DocNode`. */
export function draftToPlainParts(doc: DocNode | null): {
  text: string;
  pasteBlocks: PasteBlock[];
  fileIds: string[];
} {
  if (!doc) return { text: "", pasteBlocks: [], fileIds: [] };
  const { draft } = docToDraft(doc);
  const pasteBlocks: PasteBlock[] = [];
  const fileIds: string[] = [];
  const textChunks: string[] = [];
  for (const part of draft) {
    if (part.type === "paste") {
      pasteBlocks.push({ id: part.id, text: part.text });
    } else if (part.type === "file") {
      fileIds.push(part.id);
    } else {
      textChunks.push(part.text);
    }
  }
  return {
    text: textChunks.join("").replace(/^\n+/, ""),
    pasteBlocks,
    fileIds,
  };
}

/** Serializes plain text, folded paste blocks, and uploaded attachments into a `DocNode`. */
export function plainPartsToDoc(input: {
  text: string;
  pasteBlocks: readonly PasteBlock[];
  attachments: readonly AttachmentView[];
}): DocNode | null {
  const parts: DraftPart[] = [];
  for (const block of input.pasteBlocks) {
    parts.push({ type: "paste", id: block.id, text: block.text });
  }
  if (input.pasteBlocks.length > 0 && input.text.length > 0) {
    parts.push({ type: "text", text: "\n" });
  }
  if (input.text.length > 0) {
    parts.push({ type: "text", text: input.text });
  }
  for (const file of input.attachments) {
    parts.push({
      type: "file",
      id: file.id,
      name: file.name,
      contentType: file.contentType,
      size: file.size,
    });
  }
  if (parts.length === 0) return null;
  const doc = draftToDoc(parts);
  return isBlankDoc(doc) ? null : doc;
}

/** Combines folded paste blocks and plain input text into `{ text, blocks }` for `conversations.send`. */
export function buildOutgoingPayload(input: {
  text: string;
  pasteBlocks: readonly PasteBlock[];
}): { text: string; blocks?: PasteRange[] } {
  const parts: PlainDraft = [];
  for (const block of input.pasteBlocks) {
    parts.push({ type: "paste", id: block.id, text: block.text });
  }
  if (input.pasteBlocks.length > 0 && input.text.trim().length > 0) {
    parts.push({ type: "text", text: "\n" });
  }
  if (input.text.length > 0) {
    parts.push({ type: "text", text: input.text });
  }
  const { text, blocks } = draftWithBlocks(parts);
  return {
    text,
    ...(blocks.length > 0 ? { blocks } : {}),
  };
}

/**
 * Splits a pulled-back or failed message back into plain text + folded paste blocks,
 * prepending above any existing draft content.
 */
export function prependPlainMessage(
  current: {
    text: string;
    pasteBlocks: readonly PasteBlock[];
    fileIds: readonly string[];
  },
  message: {
    text: string;
    blocks?: PasteRange[];
    attachments: readonly AttachmentView[];
  },
  makeId: () => string = () => randomUUID(),
): { text: string; pasteBlocks: PasteBlock[]; fileIds: string[] } {
  const validBlocks = message.blocks
    ? pasteBlocksOf({ blocks: message.blocks }, message.text)
    : undefined;
  const pulledBlocks: PasteBlock[] = [];
  const textSegments: string[] = [];
  let cursor = 0;
  if (validBlocks) {
    for (const [start, end] of validBlocks) {
      if (start > cursor) textSegments.push(message.text.slice(cursor, start));
      pulledBlocks.push({
        id: makeId(),
        text: message.text.slice(start, end),
      });
      cursor = end;
    }
  }
  if (cursor < message.text.length) {
    textSegments.push(message.text.slice(cursor));
  }
  const pulledText = textSegments.join("").trim();
  const nextText =
    pulledText && current.text.trim()
      ? `${pulledText}\n\n${current.text}`
      : pulledText || current.text;
  const seenFiles = new Set(current.fileIds);
  const pulledFileIds = message.attachments
    .map((file) => file.id)
    .filter((id) => !seenFiles.has(id));
  return {
    text: nextText,
    pasteBlocks: [...pulledBlocks, ...current.pasteBlocks],
    fileIds: [...pulledFileIds, ...current.fileIds],
  };
}
