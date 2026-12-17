import type {
  ChannelCallback,
  ChannelFile,
  ChannelHttp,
  ChannelPluginAdapter,
  ChannelPluginSession,
  ChannelMessage as PluginMessage,
} from "@eta/plugin-sdk";
export type { ChannelButton, ChannelFile, ChannelHttp } from "@eta/plugin-sdk";

// Private readers resolve attachments only after the sender and target checks.
export interface ChannelMessage extends PluginMessage {
  files?: ((limit: number) => Promise<ChannelFile>)[] | undefined;
}
export type ChannelEvent = ChannelMessage | ChannelCallback;
export interface ChannelPoll {
  warning?: string;
  events: ChannelEvent[];
  cursor: string;
}

/** A person's picture on the platform, as the bytes of one image. */
interface ChannelAvatar {
  contentType: string;
  bytes: Uint8Array;
}

export interface ReaderSession
  extends Omit<ChannelPluginSession, "poll" | "sendFile"> {
  poll: (cursor: string) => Promise<ChannelPoll>;
  sendFile?:
    | ((
        to: string,
        file: ChannelFile,
        caption: string,
        chat?: string | undefined,
      ) => Promise<void | "consent">)
    | undefined;
  profile?: (
    sender: string,
    maxBytes: number,
  ) => Promise<{
    name?: string | undefined;
    image?: ChannelAvatar | undefined;
  }>;
}
export type ChannelSession = ReaderSession &
  Required<
    Pick<ChannelPluginSession, "setCommands" | "answer" | "clearButtons">
  >;

/** The per-sender tokens a platform issues, as the host keeps them. Saving and forgetting never throw. */
export interface ChannelContextTokens {
  saved: readonly (readonly [senderId: string, token: string])[];
  save: (senderId: string, token: string) => void;
  forget: (senderId: string) => void;
}

export interface ChannelAdapter extends Omit<ChannelPluginAdapter, "open"> {
  /**
   * For a platform whose token only works at one gateway address: the address as the platform
   * wants it (a missing one is the default); throws saying what is wrong. A platform without it
   * has no address, and the service refuses one.
   */
  readonly parseBaseUrl?: ((raw: string | undefined) => string) | undefined;
  /** The token as the platform wants it; throws saying what is wrong, never repeating the token. */
  parseToken: (raw: string) => string;
  parseAccount?: (raw: string) => string;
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
    privateNetwork?: import("@searxng-js/sex-egress").PrivateNetworkAccess;
    allowed?: (sender: string) => boolean;
    fileNotSent?: (name: string, authorizationFailed?: boolean) => string;
    retainedChats?: (sender: string) => ReadonlySet<string> | undefined;
    token: string;
    signal?: AbortSignal | undefined;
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

/** The account's policy forbids this route. Do not fall back to another chat for this sender. */
export class ChannelRouteDeniedError extends Error {
  constructor() {
    super("The channel does not allow this destination");
    this.name = "ChannelRouteDeniedError";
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
