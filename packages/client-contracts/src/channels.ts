/**
 * Channels: a chat-platform account (a Telegram bot) whose direct messages are written into a
 * conversation, by default Captain's own, where Captain reads them.
 *
 * `channels` is eager and publishes the `list` section. A channel is one platform account, one
 * target conversation, one list of senders it listens to, and an on/off switch. The token is
 * sealed on the host: a view says only whether one is set (`tokenSet`), never what it is.
 *
 * Only people on `allowedSenders` are heard. A message from anybody else is dropped and counted
 * (`droppedCount`); it reaches no conversation. Only direct chats are read: group messages and the
 * bot's own are ignored. A message that is let in is written into the target conversation as a
 * `system` row whose `data.channel` says where it came from (`ChannelMessageMark`), and its text
 * starts with a line saying so, so neither a person nor an agent reads it as the user's own words.
 *
 * Times are epoch milliseconds.
 */
import type { CallFrame } from "@eta/client-wire-proto";

/* ------------------------------------------------------------------ views */

export const CHANNEL_PLATFORMS = ["telegram"] as const;
export type ChannelPlatform = (typeof CHANNEL_PLATFORMS)[number];

/**
 * Where a channel stands.
 * - `connecting`: enabled, and has not read from the platform yet.
 * - `connected`: reading.
 * - `needs_reauth`: the platform refused the token (or the host cannot read the saved one). Not
 *   retried: `update` with a new `token` reconnects.
 * - `error`: the last attempt failed (network, the platform's error, a rate limit); `lastError`
 *   says why and `retryAt` when it tries again.
 * - `conflict`: another process reads the same bot (Telegram answers 409); retried, `retryAt`.
 * - `target_unavailable`: the target conversation is missing or archived (or Captain is off, for
 *   Captain's own); messages wait on the platform and are retried, `retryAt`.
 * - `disabled`: switched off; nothing is read.
 */
export type ChannelStatus =
  | "connecting"
  | "connected"
  | "needs_reauth"
  | "error"
  | "conflict"
  | "target_unavailable"
  | "disabled";

/** What `data.channel` of a message a channel wrote holds. Only the host writes it. */
export interface ChannelMessageMark {
  channelId: string;
  platform: ChannelPlatform;
  /** The platform's id of the sender. */
  senderId: string;
  /** What the sender calls themselves, as the platform reported it. */
  senderName: string;
}

export interface ChannelView {
  id: string;
  platform: ChannelPlatform;
  name: string;
  /** The conversation messages are written into; null is Captain's own. */
  conversationId: string | null;
  /** The platform ids of the senders heard (Telegram: numeric user ids). Never empty while enabled. */
  allowedSenders: string[];
  enabled: boolean;
  /** A token is saved. Its value is never in a view. */
  tokenSet: boolean;
  status: ChannelStatus;
  /** When a message was last written into the target conversation; null when none was. */
  lastMessageAt: number | null;
  /** The last failure, with the token removed; null while there is none. */
  lastError: string | null;
  /** When it tries again after `error`, `conflict` or `target_unavailable`; null otherwise. */
  retryAt: number | null;
  /** Messages from senders not on the list, dropped since the channel was made. */
  droppedCount: number;
  createdAt: number;
  updatedAt: number;
}

/* ------------------------------------------------------------------ sections */

export interface ChannelsSections {
  list: ChannelView[];
}

/* ------------------------------------------------------------------ actions */

export const CHANNEL_ACTIONS = [
  "add",
  "update",
  "remove",
  "setEnabled",
] as const;
export type ChannelAction = (typeof CHANNEL_ACTIONS)[number];

/** Valid requests from a client. The server still validates untrusted JSON at runtime. */
export interface ChannelArgs {
  /**
   * Off unless `enabled` is true, which needs a non-empty `allowedSenders`. A `conversationId`
   * must be a conversation that exists and is not archived; absent or null is Captain's own.
   */
  add: {
    platform: ChannelPlatform;
    name: string;
    token: string;
    allowedSenders: string[];
    conversationId?: string | null;
    enabled?: boolean;
  };
  /**
   * Only what is given changes. A new `token` replaces the saved one, clears `needs_reauth`, and
   * drops what waited on the platform; `allowedSenders` cannot be emptied while enabled. A
   * `conversationId` of null goes back to Captain's own.
   */
  update: {
    channelId: string;
    name?: string;
    token?: string;
    allowedSenders?: string[];
    conversationId?: string | null;
  };
  remove: { channelId: string };
  /** Enabling needs a non-empty `allowedSenders` and drops what waited on the platform meanwhile. */
  setEnabled: { channelId: string; enabled: boolean };
}
export interface ChannelResults {
  add: { channel: ChannelView };
  update: { channel: ChannelView };
  remove: { channelId: string };
  setEnabled: { channel: ChannelView };
}
export type ChannelCall = {
  [A in ChannelAction]: Omit<CallFrame, "target" | "action" | "args"> & {
    target: "channels";
    action: A;
    args: ChannelArgs[A];
  };
}[ChannelAction];
