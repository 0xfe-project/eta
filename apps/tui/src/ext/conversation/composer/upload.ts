import type {
  AttachmentView,
  ConversationResults,
} from "@eta/client-contracts";
import type { WireClient } from "../../../connection/types";
import type { Attachments } from "./attachments";
import { Buffer } from "node:buffer";
import { open, stat } from "node:fs/promises";
import { basename, extname } from "node:path";
import {
  ATTACH_CHUNK_BYTES,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
} from "@eta/client-contracts";
import { mayHaveArrived } from "../send";

export type UploadFailure =
  | { why: "unreadable"; reason: string }
  | { why: "notFile" | "empty" | "tooLarge" | "tooMany" | "changed" }
  | { why: "refused"; reason: string };

export interface Upload {
  wire: WireClient;
  conversationId: string;
  files: Attachments;
  failed: (name: string, failure: UploadFailure) => void;
}

const TYPES: Readonly<Record<string, string>> = {
  ".gif": "image/gif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".json": "application/json",
  ".md": "text/markdown",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain",
  ".webp": "image/webp",
};

function unattach(
  wire: WireClient,
  conversationId: string,
  attachmentId: string,
): void {
  if (!wire.can("conversations.unattach")) return;
  wire
    .call("conversations", "unattach", { conversationId, attachmentId })
    .catch(() => {});
}

function unattachOnceConnected(
  wire: WireClient,
  conversationId: string,
  attachmentId: string,
): void {
  if (wire.store.getState().status === "open")
    return unattach(wire, conversationId, attachmentId);
  const stop = wire.store.subscribe((state) => {
    if (state.status !== "open") return;
    stop();
    unattach(wire, conversationId, attachmentId);
  });
}

const reasonOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

class Changed extends Error {}
class Unreadable extends Error {}

export async function uploadFile(path: string, upload: Upload): Promise<void> {
  const { wire, conversationId, files, failed } = upload;
  const name = basename(path);
  const unreadable = (error: unknown) =>
    failed(name, { why: "unreadable", reason: reasonOf(error) });
  let seen;
  try {
    seen = await stat(path);
  } catch (error) {
    return unreadable(error);
  }
  if (!seen.isFile()) return failed(name, { why: "notFile" });
  if (seen.size === 0) return failed(name, { why: "empty" });
  if (seen.size > MAX_ATTACHMENT_BYTES)
    return failed(name, { why: "tooLarge" });
  if (files.list.length >= MAX_ATTACHMENTS)
    return failed(name, { why: "tooMany" });
  const id = crypto.randomUUID();
  const contentType =
    TYPES[extname(name).toLowerCase()] ?? "application/octet-stream";
  const shown = { id, name, contentType, size: seen.size };
  files.append([{ ...shown, sent: 0 }]);

  const finish = (attachment: AttachmentView) => {
    if (files.has(id)) files.replace(id, attachment);
    else unattach(wire, conversationId, id);
  };

  try {
    let sent = 0;
    for (let index = 0; sent < seen.size; index++) {
      if (!files.has(id)) return;
      const chunk = await readChunk(path, sent, seen);
      sent += chunk.length;
      const { attachment } = await wire.call<ConversationResults["attach"]>(
        "conversations",
        "attach",
        {
          conversationId,
          uploadId: id,
          name,
          contentType,
          index,
          last: sent === seen.size,
          data: chunk.toString("base64"),
        },
      );
      if (attachment !== null) return finish(attachment);
      if (files.has(id)) files.replace(id, { ...shown, sent });
    }
  } catch (error) {
    if (!files.has(id)) return;
    files.remove([id]);
    if (mayHaveArrived(error)) unattachOnceConnected(wire, conversationId, id);
    if (error instanceof Changed) failed(name, { why: "changed" });
    else if (error instanceof Unreadable) unreadable(error);
    else failed(name, { why: "refused", reason: reasonOf(error) });
  }
}

async function readChunk(
  path: string,
  offset: number,
  seen: { size: number; mtimeMs: number },
): Promise<Buffer> {
  const chunk = Buffer.alloc(Math.min(ATTACH_CHUNK_BYTES, seen.size - offset));
  try {
    const handle = await open(path, "r");
    try {
      const now = await handle.stat();
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, offset);
      if (
        now.size !== seen.size ||
        now.mtimeMs !== seen.mtimeMs ||
        bytesRead !== chunk.length
      )
        throw new Changed();
    } finally {
      await handle.close();
    }
  } catch (error) {
    throw error instanceof Changed ? error : new Unreadable(reasonOf(error));
  }
  return chunk;
}

const composers = new WeakMap<WireClient, Map<string, Attachments>>();

export function keepForWithdrawal(
  wire: WireClient,
  conversationId: string,
  files: Attachments,
): void {
  let held = composers.get(wire);
  if (held === undefined) {
    held = new Map();
    composers.set(wire, held);
  }
  held.set(conversationId, files);
}

export function withdrawUnsent(
  wire: WireClient,
  saved: ReadonlySet<string> = new Set(),
): void {
  for (const [conversationId, files] of composers.get(wire) ?? []) {
    for (const file of files.held)
      if (!saved.has(file.id)) unattach(wire, conversationId, file.id);
    files.drop(saved);
  }
}

export async function dropMissingFiles(
  wire: WireClient,
  conversationId: string,
  files: Attachments,
  restored: readonly AttachmentView[],
): Promise<string[]> {
  if (!wire.can("conversations.attach")) return [];
  const missing = await Promise.all(
    restored.map(async ({ id, name, contentType }) => {
      try {
        await wire.call("conversations", "attach", {
          conversationId,
          uploadId: id,
          name,
          contentType,
          index: 1,
          last: true,
          data: "",
        });
        return undefined;
      } catch (error) {
        if (mayHaveArrived(error) || !files.has(id)) return undefined;
        files.remove([id]);
        return name;
      }
    }),
  );
  return missing.filter((name) => name !== undefined);
}
