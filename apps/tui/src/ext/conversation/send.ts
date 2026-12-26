/** What the view and the commands ask of the host about a conversation. */
import type { SendResult } from "@eta/client-contracts";
import type { WireClient } from "../../connection/types";
import type { ShellContext } from "../../extensions/types";
import type { PasteRange } from "./contract";
import type { Feed } from "./feed/store";
import { WireError } from "../../connection/wire";
import { translatorFor } from "../../i18n/messages";
import { messageArrived } from "./facts";
import { feedFor } from "./feed/store";
import { conversationMessages } from "./messages";
import { runningReplies } from "./model/timeline";

export interface OutgoingMessage {
  text: string;
  /** Where folded pastes sit in `text`; sent as `blocks` when there are any. */
  pastes: readonly PasteRange[];
  /** Agent ids. */
  mentions: readonly string[];
  mode: "queue" | "steer";
  attachments?: readonly string[];
  clientId?: string;
}

export function mayHaveArrived(error: unknown): boolean {
  return (
    error instanceof WireError &&
    (error.code === "timeout" || error.code === "disconnected")
  );
}

const sendingListeners = new WeakMap<Feed, Set<() => void>>();

export function onSending(feed: Feed, listener: () => void): () => void {
  const listeners = sendingListeners.get(feed) ?? new Set<() => void>();
  sendingListeners.set(feed, listeners.add(listener));
  return () => listeners.delete(listener);
}

/**
 * Sends a message to the conversation, as a new message unless it brings the `clientId` it went
 * out under before. When nobody took it (no steward, nobody named), says so in the status area.
 * Rejects with the host's error.
 */
export async function sendMessage(
  ctx: Pick<ShellContext, "wire" | "notify" | "underway" | "locale">,
  conversationId: string,
  message: OutgoingMessage,
): Promise<SendResult> {
  const t = translatorFor(conversationMessages, ctx.locale);
  const feed = feedFor(ctx.wire, conversationId);
  const clientId = message.clientId ?? crypto.randomUUID();
  for (const listener of sendingListeners.get(feed) ?? []) listener();
  const done = ctx.underway(t("sending"), undefined, () =>
    messageArrived(feed.store.getState(), clientId),
  );
  const result = await ctx.wire
    .call<SendResult>("conversations", "send", {
      conversationId,
      text: message.text,
      mentions: message.mentions,
      mode: message.mode,
      ...(message.pastes.length > 0 ? { blocks: message.pastes } : {}),
      ...(message.attachments?.length
        ? { attachments: message.attachments }
        : {}),
      clientId,
    })
    .finally(done);
  if (result.nobody) ctx.notify(t("nobody"), "warning");
  return result;
}

/** Stops every reply running in the conversation. Rejects with the host's error. */
export async function stopReplies(
  ctx: Pick<ShellContext, "wire" | "underway" | "locale">,
  conversationId: string,
): Promise<void> {
  const feed = feedFor(ctx.wire, conversationId);
  const done = ctx.underway(
    translatorFor(conversationMessages, ctx.locale)("stopping"),
    undefined,
    () => {
      const { loaded, rows } = feed.store.getState();
      return loaded && runningReplies(rows).length === 0;
    },
  );
  await ctx.wire
    .call("conversations", "stop", { conversationId })
    .finally(done);
}

/** The last `seq` each conversation's read mark was asked to move to, per wire. */
const readAsked = new WeakMap<WireClient, Map<string, number>>();

/**
 * Moves the user's read mark to `seq`, asking the host once per `seq` and conversation. Asks
 * nothing of a host without `conversations.read`; a failure is dropped, the mark only stays.
 */
export function markRead(
  wire: WireClient,
  conversationId: string,
  seq: number,
): void {
  if (!wire.can("conversations.read")) return;
  let asked = readAsked.get(wire);
  if (asked === undefined) {
    asked = new Map();
    readAsked.set(wire, asked);
  }
  if (asked.get(conversationId) === seq) return;
  asked.set(conversationId, seq);
  wire.call("conversations", "read", { conversationId, seq }).catch(() => {});
}
