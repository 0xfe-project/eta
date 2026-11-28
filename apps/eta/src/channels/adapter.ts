/**
 * What a chat platform is to a channel: it checks what the user typed, connects, and turns the
 * platform's messages into `ChannelMessage`s. Nothing else in `channels/` knows Telegram.
 *
 * A session today reads by polling (the service asks for the messages after a cursor). A platform
 * that pushes adds another `kind` to `ChannelSession`, and replying adds a method to the session;
 * neither is here until a platform needs it.
 */

/** A direct message a person sent, as every platform reports it. */
export interface ChannelMessage {
  /** Unique among this account's messages (Telegram's update id). */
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
}

/** A picture's bytes, as the service hands them to the conversation. */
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
  /** Throws `ChannelFileUnavailableError` when the platform will not hand the file over, or it is over `maxBytes`. */
  download: (maxBytes: number) => Promise<Uint8Array>;
}

export interface ChannelPoll {
  /** Direct messages from people (text, or pictures with a caption); everything else the platform sent is already left out. */
  messages: ChannelMessage[];
  /** The read position after everything the call returned, messages left out included. */
  cursor: string;
}

/** A session the service polls, again and again. */
interface ChannelPollSession {
  kind: "poll";
  /** The read position after everything already waiting: the backlog is dropped. */
  baseline: () => Promise<string>;
  /** The messages after `cursor` (waits for some when there are none, if the platform can). */
  poll: (cursor: string) => Promise<ChannelPoll>;
}

export type ChannelSession = ChannelPollSession;

interface ChannelHttpResponse {
  status: number;
  /** The body as text. */
  text: string;
  /** The body as it came. */
  bytes: Uint8Array;
}

/** The request function an adapter gets: the user's proxy and private-network setting, a deadline, and stop. */
export type ChannelHttp = (
  url: string,
  init?: {
    method?: "GET" | "POST";
    headers?: Record<string, string>;
    body?: string;
    /** Deadline of this request; the service's default when absent. */
    timeoutMs?: number;
    /** The most body bytes read; a few MB when absent. A larger body throws. */
    maxBytes?: number;
  },
) => Promise<ChannelHttpResponse>;

export interface ChannelAdapter {
  /** The platform id in `ChannelView.platform`. */
  readonly platform: string;
  /** What the agent is told the message came from, e.g. `Telegram`. */
  readonly name: string;
  /** The token as the platform wants it; throws saying what is wrong, never repeating the token. */
  parseToken: (raw: string) => string;
  /** A sender id as the platform writes it; throws saying what is wrong. */
  parseSender: (raw: string) => string;
  /** Connects and verifies the token; throws `ChannelAuthError` when the platform refuses it. */
  open: (input: {
    token: string;
    http: ChannelHttp;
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

/** The platform says another reader holds this account (Telegram's 409). */
export class ChannelConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChannelConflictError";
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
