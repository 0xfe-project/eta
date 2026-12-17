/**
 * What a chat platform is to a channel: it checks what the user typed, connects, and turns the
 * platform's messages into `ChannelMessage`s. Nothing else in `channels/` knows Telegram.
 *
 * A session reads by polling (the service asks for the events after a cursor). A platform that
 * pushes (Discord's Gateway is a WebSocket) keeps its connection inside the session and queues what
 * arrives: `poll` waits for the queue like a long poll, so the service's one reader loop, its backoff
 * and its read position serve a pushing platform unchanged. Another `kind` would need a second loop.
 * A new thing a person can send (an image,
 * say) is one more member of `ChannelEvent`, with the same `id`, `cursor` and `senderId`, so the
 * service's rules about who is heard and where the read position moves apply to it unchanged.
 * Talking back is on the session: commands, text with buttons, answering a button press.
 */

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
  files?: ((limit: number) => Promise<ChannelFile>)[] | undefined;
  images?: ChannelImage[] | undefined;
  /** Set when the text is a `/command`: its name (no slash, no bot suffix) and what follows it. */
  command?: { name: string; args: string } | undefined;
  /**
   * Set when the platform made this message of a menu command it wants answered (Discord's slash
   * command): the service gives it to `answer` once the sender is let in, as it does a button's.
   */
  callbackId?: string | undefined;
  /**
   * Discord server channel or an opaque private reply reference scoped to this sender.
   */
  chat?: string | undefined;
}

/** A file's bytes: a picture a sender sent, as the service hands it to the conversation, or a file an agent sends to a sender. */
export interface ChannelFile {
  name: string;
  contentType: string;
  bytes: Uint8Array;
}

/** A person's picture on the platform, as the bytes of one image. */
interface ChannelAvatar {
  contentType: string;
  bytes: Uint8Array;
}

/** A picture on the platform, fetched by `download` and only then. */
export interface ChannelImage {
  /** A file name for the picture; the sender chooses it, and the store cleans it. */
  name: string;
  contentType: string;
  /** Throws `ChannelFileUnavailableError` when the platform will not hand the file over, or it is over `maxBytes`. */
  download: (maxBytes: number) => Promise<Uint8Array>;
}

/** A person pressed a button the bot offered. */
export interface ChannelCallback {
  kind: "callback";
  id: string;
  cursor: string;
  senderId: string;
  /** What `answer` takes, so the platform stops showing the press as pending. */
  callbackId: string;
  /** What the button carried, as `send` put it there. */
  data: string;
  /** The message that held the button, for `clearButtons`. */
  messageRef: string;
}

export type ChannelEvent = ChannelMessage | ChannelCallback;

export interface ChannelPoll {
  warning?: string;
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
interface ChannelPollSession {
  kind: "poll";
  /** The read position after everything already waiting: the backlog is dropped. */
  baseline: () => Promise<string>;
  /** The events after `cursor` (waits for some when there are none, if the platform can). */
  poll: (cursor: string) => Promise<ChannelPoll>;
  /** Let go of what the session holds open (a connection): the service calls it once, whenever it drops the session. */
  close?: (() => void) | undefined;
  /** Replace the bot's command menu. */
  setCommands: (commands: readonly ChannelCommand[]) => Promise<void>;
  /** Text to a sender's direct chat, with rows of buttons under it; to the server channel `chat` when one is given. */
  send: (
    to: string,
    text: string,
    buttons?: readonly (readonly ChannelButton[])[],
    chat?: string | undefined,
  ) => Promise<void>;
  /** Acknowledge a button press; `text` is shown to the person who pressed it. */
  answer: (callbackId: string, text?: string) => Promise<void>;
  /** Take the buttons off a message the bot sent to `to`. */
  clearButtons: (to: string, messageRef: string) => Promise<void>;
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
      ) => Promise<void | "consent">)
    | undefined;
  /**
   * Whether a message to this sender can be sent now. A platform that can only answer a sender who
   * wrote first (WeChat) says false for one who has not; a platform that can always send leaves it
   * out. A send to a sender it says false for throws `ChannelSenderNotReachableError`.
   */
  profile?: (
    sender: string,
    maxBytes: number,
  ) => Promise<{
    name?: string | undefined;
    image?: ChannelAvatar | undefined;
  }>;
  canReach?: ((to: string) => boolean) | undefined;
}

export type ChannelSession = ChannelPollSession;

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
    method?: "GET" | "POST" | "PUT";
    headers?: Record<string, string>;
    /** Text, or the bytes of a file upload (the caller's `content-type` says what they are). */
    body?: string | Uint8Array;
    /** Deadline of this request; the service's default when absent. */
    timeoutMs?: number;
    /** The most body bytes read; a few MB when absent. A larger body throws. */
    maxBytes?: number;
  },
) => Promise<ChannelHttpResponse>;

/** The per-sender tokens a platform issues, as the host keeps them. Saving and forgetting never throw. */
export interface ChannelContextTokens {
  saved: readonly (readonly [senderId: string, token: string])[];
  save: (senderId: string, token: string) => void;
  forget: (senderId: string) => void;
}

export interface ChannelAdapter {
  /** The platform id in `ChannelView.platform`. */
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
  /**
   * For a platform whose token only works at one gateway address: the address as the platform
   * wants it (a missing one is the default); throws saying what is wrong. A platform without it
   * has no address, and the service refuses one.
   */
  readonly parseBaseUrl?: ((raw: string | undefined) => string) | undefined;
  /** True when the platform has server channels the bot can answer in: `guilds` may be turned on. Absent is false. */
  readonly guilds?: boolean | undefined;
  /** The token as the platform wants it; throws saying what is wrong, never repeating the token. */
  parseToken: (raw: string) => string;
  parseAccount?: (raw: string) => string;
  /** A sender id as the platform writes it; throws saying what is wrong. */
  parseSender: (raw: string) => string;
  /**
   * The picture a sender has on the platform, at most `maxBytes`; undefined when there is none or
   * they keep it hidden. Throws when the platform fails. A platform that cannot give one leaves it out.
   */
  readonly avatar?:
    | ((input: {
        token: string;
        http: ChannelHttp;
        senderId: string;
        maxBytes: number;
      }) => Promise<ChannelAvatar | undefined>)
    | undefined;
  /**
   * The name a sender goes by on the platform; undefined when it has none to give. Throws when the
   * platform fails (and, on Telegram, for a person who never wrote to the bot). A platform that
   * cannot give one leaves it out.
   */
  readonly displayName?:
    | ((input: {
        token: string;
        http: ChannelHttp;
        senderId: string;
      }) => Promise<string | undefined>)
    | undefined;
  /** Connects and verifies the token; throws `ChannelAuthError` when the platform refuses it. */
  open: (input: {
    accountId?: string | undefined;
    signal?: AbortSignal;
    privateNetwork?: import("@searxng-js/sex-egress").PrivateNetworkAccess;
    allowed?: (sender: string) => boolean;
    fileNotSent?: (name: string, authorizationFailed?: boolean) => string;
    retainedChats?: (sender: string) => ReadonlySet<string> | undefined;
    token: string;
    /** The channel's gateway address, for a platform that has one. */
    baseUrl?: string | undefined;
    /** The channel's `guilds` switch: also read the server channels where the bot is mentioned. */
    guilds?: boolean | undefined;
    /** The saved read position; null when there is none, so the backlog is still to be dropped. */
    cursor?: string | null | undefined;
    http: ChannelHttp;
    /**
     * For a platform that asks a message to a sender to carry a token issued with their last message
     * (WeChat): the tokens the host kept (the one written to longest ago first), and how to keep or
     * drop one, so a restart does not lose them. A platform without such a token ignores it.
     */
    contextTokens?: ChannelContextTokens | undefined;
    /** Say something went wrong without stopping: a line for the host's log, which never holds the token. */
    warn: (message: string) => void;
  }) => Promise<ChannelSession>;
}

/** The platform rejected the token (revoked, wrong): retrying cannot help. */
export class ChannelAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChannelAuthError";
  }
}

/**
 * A picture the platform will not give, or that is over the size the host keeps. Retrying cannot
 * help, so the message is written without the picture and says why. The text is fixed words: it
 * is written into the conversation, so it never holds a URL or a token.
 */
export class ChannelFileUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChannelFileUnavailableError";
  }
}

/** A file request needs separate credentials. The chat session remains valid. */
export class ChannelFileAuthError extends Error {}

/** The platform says another reader holds this account (Telegram's 409). */
export class ChannelConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChannelConflictError";
  }
}

/** A request ran past its deadline. A long poll that gets no answer in time is not a failure. */
export class ChannelTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChannelTimeoutError";
  }
}

/**
 * A send to a sender the platform cannot reach yet (WeChat: no `context_token` until they write to the
 * bot). It is not a fault of the channel: what is sent on its own initiative skips the sender, and a
 * send that asked for them says why it did not go.
 */
export class ChannelSenderNotReachableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChannelSenderNotReachableError";
  }
}

/** The platform asks the client to wait (HTTP 429). */
export class ChannelRateLimitedError extends Error {
  readonly retryAfterMs: number;

  constructor(retryAfterMs: number) {
    super(`Rate limited; retry after ${Math.ceil(retryAfterMs / 1000)}s`);
    this.name = "ChannelRateLimitedError";
    this.retryAfterMs = retryAfterMs;
  }
}
