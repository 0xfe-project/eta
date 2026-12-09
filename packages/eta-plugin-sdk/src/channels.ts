import type { ChannelConfigField } from "@eta/client-contracts";
import type { PluginContext } from "./index";

/** A direct message a person sent, as every platform reports it. */
export interface ChannelMessage {
  kind: "message";
  /** Unique among this account's events (Telegram's update id). */
  id: string;
  /** The read position after this message. */
  cursor: string;
  /** The platform's stable id of the sender: what the allowlist holds. */
  senderId: string;
  /** What the sender calls themselves. The sender chooses it, so it proves nothing. */
  senderName: string;
  /** What the sender wrote: the text, or the caption of a picture (empty when there is none). */
  text: string;
  /** Pictures the sender sent. Not downloaded yet: the service fetches them once the sender is let in. */
  images?: ChannelImage[] | undefined;
  /** Set when the text is a `/command`: its name (no slash, no bot suffix) and what follows it. */
  command?: { name: string; args: string } | undefined;
  /**
   * Set when the platform made this message of a menu command it wants answered (Discord's slash
   * command): the service gives it to `answer` once the sender is let in, as it does a button's.
   */
  callbackId?: string | undefined;
  /**
   * Set only when the message came from a server channel (Discord with `guilds` on): the platform's
   * id of that channel. What is said back to this message goes there; the sender's direct chat is
   * for a message without it.
   */
  chat?: string | undefined;
}

/** A file's bytes: a picture a sender sent, as the service hands it to the conversation, or a file an agent sends to a sender. */
export interface ChannelFile {
  name: string;
  contentType: string;
  bytes: Uint8Array;
}

/** A picture on the platform, fetched by `download` and only then. */
export interface ChannelImage {
  /** A file name for the picture; the sender chooses it, and the store cleans it. */
  name: string;
  contentType: string;
  /** Throw an Error named `ChannelFileUnavailableError` for a permanent refusal or oversize file: the host keeps the message without that picture. */
  download: (maxBytes: number) => Promise<Uint8Array>;
}

/** A person pressed a button the bot offered. */
export interface ChannelCallback {
  kind: "callback";
  id: string;
  cursor: string;
  senderId: string;
  /** The originating server/group chat, absent for a button in a direct chat. */
  chat?: string | undefined;
  /** What `answer` takes, so the platform stops showing the press as pending. */
  callbackId: string;
  /** What the button carried, as `send` put it there. */
  data: string;
  /** The message that held the button, for `clearButtons`. */
  messageRef: string;
}

export type ChannelEvent = ChannelMessage | ChannelCallback;

export interface ChannelPoll {
  /** What people sent; everything else the platform reported is already left out. */
  events: ChannelEvent[];
  /** The read position after everything the call returned, events left out included. */
  cursor: string;
}

/** An entry of the bot's command menu. */
export interface ChannelCommand {
  /** Lowercase letters, digits and underscores, no slash. */
  name: string;
  description: string;
}

/** A button under a message. `data` comes back in a `ChannelCallback`; the platform limits its size (Telegram: 64 bytes). */
export interface ChannelButton {
  label: string;
  data: string;
}

/** A session the service polls, again and again. */
export interface ChannelPluginSession {
  kind: "poll";
  /** The read position after everything already waiting: the backlog is dropped. */
  baseline: () => Promise<string>;
  /** Return events after the host's last committed cursor. It can repeat, or acknowledge only part of the last batch. */
  poll: (cursor: string) => Promise<ChannelPoll>;
  /** Let go of what the session holds open (a connection): the service calls it once, whenever it drops the session. */
  close?: (() => void) | undefined;
  /** Replace the bot's command menu. */
  setCommands?: (commands: readonly ChannelCommand[]) => Promise<void>;
  /** Text to a sender's direct chat, with rows of buttons under it; to the server channel `chat` when one is given. */
  send: (
    to: string,
    text: string,
    buttons?: readonly (readonly ChannelButton[])[],
    chat?: string | undefined,
  ) => Promise<void>;
  /**
   * Acknowledge an interaction; `text` is shown to its sender. The host checks the route
   * before dispatch. If the adapter awaits before making another request for this answer,
   * it must call `canRespond()` immediately before that request and stop if it returns false.
   */
  answer?: (
    callbackId: string,
    text: string | undefined,
    canRespond: () => boolean,
  ) => Promise<void>;
  /** Take the buttons off a message the bot sent to `to`. */
  clearButtons?: (to: string, messageRef: string) => Promise<void>;
  /**
   * Show "typing" in a sender's direct chat for a few seconds; the service sends it again while an
   * agent works. A platform that has no such mark leaves it out.
   */
  typing?:
    | ((to: string, chat?: string | undefined) => Promise<void>)
    | undefined;
  /** Take the "typing" mark away, for a platform whose mark does not fade by itself. */
  stopTyping?:
    | ((to: string, chat?: string | undefined) => Promise<void>)
    | undefined;
  /**
   * A file to a sender's direct chat, or to `chat`, the server channel their message came from, when
   * the platform has one and the message carries it. It has a plain-text `caption` (empty for none):
   * a picture shown as one when the platform can, otherwise a file. Throws, saying why and never
   * repeating the token, when the platform refuses it or it is over the platform's size. A platform
   * that cannot send files leaves it out.
   */
  sendFile?:
    | ((
        to: string,
        file: ChannelFile,
        caption: string,
        chat?: string | undefined,
      ) => Promise<void>)
    | undefined;
  /**
   * Whether a message to this sender can be sent now. A platform that can only answer a sender who
   * wrote first (WeChat) says false for one who has not; a platform that can always send leaves it
   * out. A send to a sender it says false for throws `ChannelSenderNotReachableError`.
   */
  canReach?: ((to: string) => boolean) | undefined;
  /**
   * Optional inbound HTTP webhook handler routed by `eta-host` at
   * `/webhooks/channels/:channelId`. Outbound polling and WebSocket adapters omit this.
   */
  webhook?: ((request: Request) => Promise<Response>) | undefined;
}

interface ChannelHttpResponse {
  status: number;
  /** The body as text. */
  text: string;
  /** The body as it came. */
  bytes: Uint8Array;
  /** The response headers. */
  headers: Headers;
}

/** The request function an adapter gets: the user's proxy and private-network setting, a deadline, and stop. */
export type ChannelHttp = (
  url: string,
  init?: {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    headers?: Record<string, string>;
    /** Text, or the bytes of a file upload (the caller's `content-type` says what they are). */
    body?: string | Uint8Array;
    /** Deadline of this request; the service's default when absent. */
    timeoutMs?: number;
    /** The most body bytes read; a few MB when absent. A larger body throws. */
    maxBytes?: number;
  },
) => Promise<ChannelHttpResponse>;

/**
 * The host classifies thrown errors by `name`, not class identity, and never forwards the
 * provider's diagnostic. Set `error.name` to `ChannelAuthError` for rejected credentials,
 * `ChannelConflictError` for another reader, `ChannelFileUnavailableError` for a permanent
 * image download failure, or `ChannelSenderNotReachableError` for an unreachable recipient.
 * For a destination refused by the adapter's own access policy, throw an error named
 * `ChannelRouteDeniedError`: the host must not redirect that block to the sender's direct chat.
 */
export interface ChannelPluginAdapter {
  /** Stable lowercase dotted id. Must exactly equal the loader's manifest name (`eta-plugin.name` or, by default, `package.json`'s `name`). */
  readonly platform: string;
  /** What the agent is told the message came from, e.g. `Telegram`. */
  readonly name: string;
  /** The most characters one text message holds; a longer text is sent as several. */
  readonly maxText: number;
  /**
   * Cuts a text (Markdown, as an agent wrote it) into messages that each fit `maxText` as the
   * platform will show them, `lead` (plain text) before each. A platform that does not read
   * Markdown leaves it out, and the service cuts the plain text itself.
   */
  readonly pieces?:
    | ((text: string, lead: string, max: number) => string[])
    | undefined;
  /** The most entries the bot's command menu holds. */
  readonly maxCommands: number;
  /** False when the platform has no buttons under a message: prompts are text that says where to decide. Absent is true. */
  readonly buttons?: boolean | undefined;
  /** False when the platform has no command menu: `/help` says to type the commands. Absent is true. */
  readonly commandMenu?: boolean | undefined;
  /** True when the platform has server channels the bot can answer in: `guilds` may be turned on. Absent is false. */
  readonly guilds?: boolean | undefined;
  /** A sender id as the platform writes it; throws saying what is wrong. */
  parseSender: (raw: string) => string;
  /** Start one channel account. Abort releases an in-flight connection attempt. */
  open: (input: {
    config: Readonly<Record<string, string>>;
    signal: AbortSignal;
    guilds?: boolean | undefined;
    cursor?: string | null | undefined;
    http: ChannelHttp;
    warn: (message: string) => void;
  }) => Promise<ChannelPluginSession>;
}

export interface ChannelAdapterRegistration {
  apiVersion: 1;
  fields: readonly ChannelConfigField[];
  adapter: ChannelPluginAdapter;
}

export interface ChannelAdaptersApi {
  /** Use inside ctx.effect; disposal removes the platform, not its stored accounts. */
  register: (registration: ChannelAdapterRegistration) => () => void;
}

export interface ChannelPluginContext extends PluginContext {
  channelAdapters: ChannelAdaptersApi;
}
