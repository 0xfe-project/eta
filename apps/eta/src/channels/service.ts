/**
 * Channels: the rules, and the readers that carry them out.
 *
 * - **Who is heard.** A channel reads one platform account's direct messages. A sender who is not
 *   on its list is dropped and counted; the message reaches no conversation. A channel cannot be
 *   enabled with an empty list.
 * - **Where it goes.** A channel is bound to a group, or to Captain's own conversation (kept as a
 *   marker and looked up when a message arrives). A channel added with no target gets a group made
 *   for it, with Captain as its only member. Removing a channel unbinds it and touches no group.
 *   A group that is gone or archived makes the channel `target_unavailable`; nothing is written.
 * - **How it reaches a conversation.** An accepted message is written as a `system` row (never a
 *   `user` row: the user did not type it) with `data.channel` naming the platform and the sender.
 *   `data` is written by the host alone, so a sender cannot set it. The text starts with a line
 *   the host writes (platform, channel name, the sender's name and id), then an empty line, then
 *   the sender's words as they were written: words made to look like that line are below the real
 *   one, and `data.channel` says where the row came from.
 * - **Pictures.** A message with pictures is downloaded only after its sender is let in (a dropped
 *   sender's file is never fetched), and the files are written with the message as attachments
 *   (`deliver`'s `images`). The text after the header is the caption. A picture over
 *   `MAX_IMAGE_BYTES`, or one the platform will not give, is left out and the text says so
 *   (`ChannelFileUnavailableError`); a network failure is retried like any other. The download URL
 *   holds the token like every platform URL: no error or log line made here repeats it.
 * - **Reading.** One reader per enabled channel, started by `start()`. Enabling drops what waited on
 *   the platform; the read position is saved after each message, and the message's id is the
 *   same after a restart, so one is never written twice. A token the platform refuses stops the
 *   reader (`needs_reauth`); a 409, a 429, the target being gone, and any other failure are
 *   retried with backoff.
 * - **Talking back.** A reader that is connected has its bot's command menu set (`/help`,
 *   `/pending`) every time it connects. A `/command` from a listed sender is answered here and
 *   never written to a conversation. Prompts for what waits on a person (`announce`: a task draft,
 *   an agent's question) go, with buttons, to the listed senders of the channels that write into
 *   the conversation they belong to; a press is acknowledged, taken only from a listed sender and
 *   only for that conversation (`decisions.ts` says what a press does), and its buttons come off.
 *   What an agent says in a turn that a channel message started (the reply's thread root is that
 *   message) goes back to that message's sender, in their direct chat (`reply`): plain text, in
 *   pieces under the platform's limit, only while the reader is connected and the sender is still
 *   listed. A turn the user started in eta has no such root, so nothing is sent for it.
 *   In a channel bound to a group, each member has a command, `/to_<alias> words` (`members.ts`
 *   makes the aliases: ASCII, told apart by the end of the member's id, and the same whatever
 *   order the members are listed in). The words are written as any message of the channel is, with
 *   the member named in `mentions`, so the conversation routes them to that member and not to the
 *   steward. The menu is set when the reader connects (and again when the channel's target
 *   changes), not when members come and go; what a full menu leaves out is said in `lastError`.
 *   A press moves the read position the way a message does, so a restart does not read it again.
 *   A reply, acknowledgement or prompt the platform refuses is warned about and does not stop the
 *   reader: a press too old to acknowledge would otherwise be read again forever.
 * - **Network.** Requests go through `safeFetch` with the user's proxy and the config's
 *   `web.privateNetwork` (`setPrivateNetwork`): closed until the user opens it in Settings › Network,
 *   but for the ranges fake-IP proxies answer from (`FAKE_IP_NETWORKS`), which are always open.
 *   Nothing the service stores, logs or returns holds the token.
 */
import type {
  ChannelLanguage,
  ChannelMessageMark,
  ChannelPlatform,
  ChannelPlatformDescriptor,
  ChannelTargetInput,
  ChannelView,
  PrivateNetworkConfig,
} from "@eta/client-contracts";
import type {
  ChannelAdapterRegistration,
  ChannelCallback,
  ChannelCommand,
  ChannelFile,
  ChannelHttp,
} from "@eta/plugin-sdk";
import type { PrivateNetworkAccess } from "@searxng-js/sex-egress";
import type {
  ChannelAdapter,
  ChannelContextTokens,
  ChannelMessage,
  ChannelPoll,
  ReaderSession,
} from "./adapter";
import type { ChannelDecisions, Prompt, PromptIn } from "./decisions";
import type { GroupMember } from "./members";
import type { RegisteredAdapter } from "./registered-adapter";
import type { ChannelRecord, ChannelStore, StoredTarget } from "./store";
import { Buffer } from "node:buffer";
import {
  directPlatform,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
} from "@eta/client-contracts";
import { AppError, safeFetch } from "@searxng-js/sex-egress";
import { blockedHere, privateNetworkAccessOf, proxyFor } from "../web/egress";
import {
  ChannelAuthError,
  ChannelConflictError,
  ChannelFileAuthError,
  ChannelFileUnavailableError,
  ChannelRateLimitedError,
  ChannelRouteDeniedError,
  ChannelSenderNotReachableError,
  ChannelTimeoutError,
} from "./adapter";
import { memberCommands } from "./members";
import { phrase } from "./phrases";
import { credential, pluginAdapter, pluginError } from "./registered-adapter";
import { WeixinLogin } from "./weixin-login";

const DEFAULT_TIMEOUT_MS = 45_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
/** The largest picture kept: the most the transcript will show of one (Telegram itself gives up to 20 MB). */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
/** The most bytes of a sender's picture the host takes: a small face, not a photo. */
const MAX_AVATAR_BYTES = 512 * 1024;
/** How long a sender's picture and name, or the lack of them, are kept before the platform is asked again. */
const AVATAR_TTL_MS = 60 * 60_000;
/** How long a failed ask is remembered, so a platform that is down is not asked for every open of a list. */
const AVATAR_FAILED_TTL_MS = 60_000;
/** How often "typing" is shown again while an agent works: Telegram's mark fades in about 5 seconds, WeChat's keepalive is 5. */
const TYPING_BEAT_MS = 4_000;
/** The least a reader waits between two polls, so an answer that comes at once is not asked for again at once. */
const POLL_GAP_MS = 500;
const DEFAULT_BACKOFF_BASE_MS = 2_000;
const DEFAULT_BACKOFF_MAX_MS = 5 * 60_000;
const MAX_NAME = 80;
const MAX_SENDERS = 50;
const MAX_ERROR = 500;
const MAX_SENDER_NAME = 40;
/** How many (block, sender) pairs are remembered as delivered; the oldest are forgotten first. */
const MAX_TOLD = 2_000;
const USER_AGENT = "eta (+https://github.com/0xfe-project/eta)";
/** What a platform shows a toast with: the shortest limit among them (Telegram: 200). */
const MAX_TOAST = 200;
/** The longest description a command in a platform's menu has (Telegram: 256). */
const MAX_COMMAND_DESCRIPTION = 256;

/** HTTP path prefix for inbound channel webhooks (`/webhooks/channels/:channelId`). */
export const CHANNEL_WEBHOOK_PREFIX = "/webhooks/channels/";

/**
 * The bot's command menu. `/start`, which a platform sends when a person first opens the bot, answers like `/help`.
 * A platform with no buttons also has `/accept` and `/discard`, the way to decide a task draft there,
 * and `/answer`, the way to answer an agent's question.
 */
const commandsIn = (
  language: ChannelLanguage,
  buttons: boolean,
): ChannelCommand[] => [
  { name: "help", description: phrase(language, "helpCommand") },
  { name: "pending", description: phrase(language, "pendingCommand") },
  ...(buttons
    ? []
    : [
        { name: "accept", description: phrase(language, "acceptCommand") },
        { name: "discard", description: phrase(language, "discardCommand") },
        { name: "answer", description: phrase(language, "answerCommand") },
      ]),
];

// Direct cards carry typed instructions too, so a refused card can fall back to its text.
function channelPrompt(
  record: ChannelRecord,
  prompt: PromptIn,
  buttons: boolean,
) {
  const offered = prompt(record.language, buttons, !buttons);
  return buttons && record.accountId
    ? { ...offered, text: prompt(record.language, false, true).text }
    : offered;
}

/** The menu entry of a group member: their real name is not translated. */
const memberEntry = (
  language: ChannelLanguage,
  alias: string,
  member: GroupMember,
): ChannelCommand => ({
  name: alias,
  description: phrase(language, "memberCommand", { name: member.name }).slice(
    0,
    MAX_COMMAND_DESCRIPTION,
  ),
});

export type ChannelFetch = (
  url: string,
  init: {
    method: "GET" | "POST" | "PUT";
    headers: Record<string, string>;
    body: string | Uint8Array | undefined;
    signal: AbortSignal;
  },
) => Promise<Response>;

export interface ChannelServiceOptions {
  store: ChannelStore;
  adapters: readonly ChannelAdapter[];
  /** The group with this id: its name now, and whether it can be written into; undefined when there is none. */
  group: (id: string) => { name: string; usable: boolean } | undefined;
  /** Captain's own conversation, made if it is missing or put back if it is archived; undefined when Captain is off. */
  captain: () => Promise<string | undefined>;
  /** Make a group with Captain as its only member, and return its id. Throws when it cannot (Captain is off, the name is taken). */
  makeGroup: (input: { name: string }) => Promise<string>;
  /** The members of a group, in the order they joined; empty when there is no such group. */
  members: (groupId: string) => GroupMember[];
  /** Write one message into a conversation, with its pictures as attachments. The same `clientId` is the same message. */
  deliver: (input: {
    conversationId: string;
    clientId: string;
    text: string;
    images: ChannelFile[];
    /** The members it is for (their agent ids); none sends it to the conversation's steward. */
    mentions: readonly string[];
    data: { channel: ChannelMessageMark };
  }) => Promise<void>;
  /** What a person can decide from a chat: the prompts, and what a button press does. */
  decisions: ChannelDecisions;
  retainedChats?: (
    channelId: string,
    sender: string,
  ) => ReadonlySet<string> | undefined;
  /** Say that the channel list moved. */
  changed: () => void;
  warn: (message: string) => void;
  fetch?: ChannelFetch | undefined;
  /** Let requests reach private addresses with no check at all. Only a test sets it. */
  allowPrivateNetwork?: boolean | undefined;
  timeoutMs?: number | undefined;
  now?: (() => number) | undefined;
  /** False leaves the readers off, and `tick()` runs one round of them. */
  timer?: boolean | undefined;
  backoffBaseMs?: number | undefined;
  backoffMaxMs?: number | undefined;
  /** Test only: the deadline of one request of a WeChat QR login. */
  weixinLoginPollMs?: number | undefined;
}

type Standing =
  | "connecting"
  | "connected"
  | "needs_reauth"
  | "error"
  | "conflict"
  | "target_unavailable";

interface Destination {
  channelId: string;
  senderId: string;
  chat?: string | undefined;
}

interface Audience {
  reader: Reader;
  record: ChannelRecord;
  session: ReaderSession;
  to: Destination;
}

interface Reader {
  id: string;
  adapter: RegisteredAdapter;
  abort: AbortController;
  session: ReaderSession | undefined;
  standing: Standing;
  error: string | null;
  failures: number;
  /** When it may try again. */
  retryAt: number;
  busy: boolean;
  loop: Promise<void> | undefined;
  /** Replies are sent one after another, so what an agent said arrives in the order it said it. */
  outbox: Promise<void>;
  /** Why the last reply was not sent; shown as `lastError` while the reader has no error of its own. */
  sendError: string | null;
  /** What the command menu left out, as of the last connection; shown as `lastError` after the others. */
  menuNote: string | null;
}

/** Nowhere to write the message: the conversation is gone or archived, or Captain is off. */
class TargetUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TargetUnavailableError";
  }
}

/** What became of a file or a message sent to a sender; `reason` is a sentence for the agent, with no token in it. */
export type ChannelFileOutcome =
  | { sent: true; via: string }
  | { sent: false; failed: boolean; reason: string };

interface ReplyOrigin {
  to: Destination;
  outcome: ChannelFileOutcome;
}

type NotSent = Extract<ChannelFileOutcome, { sent: false }>;
const skipped = (reason: string): NotSent => ({
  sent: false,
  failed: false,
  reason,
});

export class ChannelService {
  readonly #options: ChannelServiceOptions;
  readonly #store: ChannelStore;
  readonly #adapters: Map<string, RegisteredAdapter>;
  readonly #now: () => number;
  readonly #timed: boolean;
  readonly #readers = new Map<string, Reader>();
  /** The pictures (data URLs) and names of senders (null: none, or the ask failed), by channel and sender. In memory only. */
  readonly #avatars = new Map<
    string,
    { until: number; image: string | null; name: string | null }
  >();
  /** The senders "typing" is being shown to, by channel and sender: how many replies are being written for them. */
  readonly #typing = new Map<
    string,
    { count: number; warned: boolean; timer: ReturnType<typeof setInterval> }
  >();
  /** What has reached whom, so that `mirror` sends no block twice to one sender: `told(block, to)`. In memory only. */
  readonly #told = new Set<string>();
  /** The WeChat QR logins: in memory only, and over the same network rules as a reader. */
  readonly weixinLogin: WeixinLogin;

  #started = false;
  #stop = new AbortController();
  /** Closed but for the fake-IP ranges (`FAKE_IP_NETWORKS`) until the config's `setPrivateNetwork`. */
  #privateNetwork: PrivateNetworkAccess =
    privateNetworkAccessOf(undefined).access;
  #privateNetworkKey = JSON.stringify(undefined);

  constructor(options: ChannelServiceOptions) {
    this.#options = options;
    this.#store = options.store;
    this.#adapters = new Map();
    for (const adapter of options.adapters) {
      if (this.#adapters.has(adapter.platform))
        throw new Error(`Duplicate channel platform: ${adapter.platform}`);
      this.#adapters.set(adapter.platform, adapter);
    }
    this.#now = options.now ?? Date.now;
    this.#timed = options.timer ?? true;
    this.weixinLogin = new WeixinLogin({
      http: this.#http(undefined),
      now: this.#now,
      pollMs: options.weixinLoginPollMs,
    });
  }

  /* ---------------------------------------------------------------- views */

  platforms(): ChannelPlatformDescriptor[] {
    return Array.from(this.#adapters.values(), (adapter) => ({
      id: adapter.platform,
      label: adapter.name,
      guilds: adapter.guilds === true,
      ...(adapter.fields === undefined ? {} : { fields: adapter.fields }),
    }));
  }

  register(registration: ChannelAdapterRegistration): () => void {
    const adapter = pluginAdapter(registration);
    const id = adapter.platform;
    if (this.#adapters.has(id))
      throw new Error(`Duplicate channel platform: ${id}`);
    this.#adapters.set(id, adapter);
    this.#sync();
    this.#options.changed();
    return () => {
      if (this.#adapters.get(id) !== adapter) return;
      this.#adapters.delete(id);
      this.#sync();
      this.#options.changed();
    };
  }

  list(): ChannelView[] {
    return this.#store.list().map((record) => this.#view(record));
  }

  #view(record: ChannelRecord): ChannelView {
    const reader = record.enabled ? this.#readers.get(record.id) : undefined;
    const reach =
      reader?.standing === "connected" ? reader.session?.canReach : undefined;
    const retrying =
      reader !== undefined &&
      (reader.standing === "error" ||
        reader.standing === "conflict" ||
        reader.standing === "target_unavailable");
    return {
      id: record.id,
      platform: record.platform,
      ...(record.accountId === undefined
        ? {}
        : { accountId: record.accountId }),
      name: record.name,
      target:
        record.target.kind === "group"
          ? {
              kind: "group",
              id: record.target.id,
              name: this.#options.group(record.target.id)?.name ?? "(deleted)",
            }
          : { kind: "captain" },
      language: record.language,
      allowedSenders: record.allowedSenders,
      senderNames: record.senderNames,
      unreachableSenders:
        reach === undefined
          ? []
          : record.allowedSenders.filter((sender) => !reach(sender)),
      ...(record.baseUrl === null ? {} : { baseUrl: record.baseUrl }),
      mirror: record.mirror,
      guilds: record.guilds,
      enabled: record.enabled,
      tokenSet: true,
      status: !record.enabled
        ? "disabled"
        : !this.#adapters.has(record.platform)
          ? "plugin_missing"
          : (reader?.standing ?? "connecting"),
      lastMessageAt: record.lastMessageAt,
      lastError: record.enabled
        ? (reader?.error ?? reader?.sendError ?? reader?.menuNote ?? null)
        : null,
      retryAt: retrying ? reader.retryAt : null,
      droppedCount: record.droppedCount,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  /** `language` from untrusted JSON: one of the two, or absent. */
  #language(value: string | undefined): ChannelLanguage | undefined {
    if (value === undefined) return undefined;
    if (value === "zh" || value === "en") return value;
    throw new Error('language must be "zh" or "en"');
  }

  #existing(id: string): ChannelRecord {
    const record = this.#store.get(id);
    if (record === undefined) throw new Error(`no such channel: ${id}`);
    return record;
  }

  /* ---------------------------------------------------------------- actions */

  async add(input: {
    platform: string;
    accountId?: string | undefined;
    name: string;
    token?: string | undefined;
    config?: Readonly<Record<string, string>> | undefined;
    allowedSenders: readonly string[];
    senderNames?: Readonly<Record<string, string>> | undefined;
    target: ChannelTargetInput | undefined;
    language?: string | undefined;
    baseUrl?: string | undefined;
    mirror?: boolean | undefined;
    guilds?: boolean | undefined;
    enabled: boolean;
  }): Promise<ChannelView> {
    const adapter = this.#adapter(input.platform);
    const allowedSenders = this.#senders(adapter, input.allowedSenders);
    const senderNames = this.#senderNames(allowedSenders, input.senderNames);
    if (input.enabled && allowedSenders.length === 0)
      throw new Error("Add at least one sender before enabling the channel");
    const name = this.#name(input.name);
    const token = credential(adapter, input.token, input.config);
    const accountId = adapter.parseAccount?.(input.accountId ?? "");
    if (
      accountId &&
      this.#store
        .list()
        .some(
          (row) =>
            row.platform === adapter.platform && row.accountId === accountId,
        )
    )
      throw new Error(`${adapter.name} account already added`);
    const baseUrl = this.#baseUrl(adapter, input.baseUrl);
    const guilds = this.#guilds(adapter, input.guilds);
    const given =
      input.target === undefined
        ? undefined
        : await this.#checked(input.target);
    // Everything that can be refused has been: a group made now is not left without a channel.
    const target: StoredTarget = given ?? {
      kind: "group",
      id: await this.#options.makeGroup({
        name: `${adapter.name} · ${name}`,
      }),
    };
    const record = this.#store.create({
      platform: adapter.platform,
      accountId,
      name,
      token,
      allowedSenders,
      senderNames,
      target,
      language: this.#language(input.language) ?? "en",
      baseUrl,
      mirror: input.mirror ?? false,
      guilds: guilds ?? false,
      enabled: input.enabled,
    });
    this.#sync();
    this.#options.changed();
    return this.#view(record);
  }

  async update(
    id: string,
    patch: {
      name?: string | undefined;
      token?: string | undefined;
      config?: Readonly<Record<string, string>> | undefined;
      allowedSenders?: readonly string[] | undefined;
      senderNames?: Readonly<Record<string, string>> | undefined;
      target?: ChannelTargetInput | undefined;
      language?: string | undefined;
      baseUrl?: string | undefined;
      mirror?: boolean | undefined;
      guilds?: boolean | undefined;
    },
  ): Promise<ChannelView> {
    const current = this.#existing(id);
    const adapter = this.#adapter(current.platform);
    const allowedSenders =
      patch.allowedSenders === undefined
        ? undefined
        : this.#senders(adapter, patch.allowedSenders);
    if (current.enabled && allowedSenders?.length === 0)
      throw new Error(
        "A channel that is on needs at least one sender; turn it off first",
      );
    // Names stay as they are unless the client sends them; a sender taken off the list loses its.
    const senderNames =
      patch.senderNames === undefined && allowedSenders === undefined
        ? undefined
        : this.#senderNames(
            allowedSenders ?? current.allowedSenders,
            patch.senderNames ?? current.senderNames,
          );
    const target =
      patch.target === undefined
        ? undefined
        : await this.#checked(patch.target);
    const language = this.#language(patch.language);
    const given =
      patch.baseUrl === undefined
        ? undefined
        : this.#baseUrl(adapter, patch.baseUrl);
    // An address it already has is not a change, so it does not start the reader over.
    const baseUrl = given === current.baseUrl ? undefined : given;
    const guilds = this.#guilds(adapter, patch.guilds);
    const previous =
      patch.config !== undefined && adapter.fields !== undefined
        ? this.#store.token(id)
        : undefined;
    const next =
      patch.token === undefined && patch.config === undefined
        ? undefined
        : credential(adapter, patch.token, patch.config, previous);
    const token = next === previous ? undefined : next;
    const record = this.#store.update(id, {
      ...(patch.name === undefined ? {} : { name: this.#name(patch.name) }),
      ...(token === undefined ? {} : { token }),
      ...(allowedSenders === undefined ? {} : { allowedSenders }),
      ...(senderNames === undefined ? {} : { senderNames }),
      ...(target === undefined ? {} : { target }),
      ...(language === undefined ? {} : { language }),
      ...(baseUrl === undefined ? {} : { baseUrl }),
      ...(patch.mirror === undefined ? {} : { mirror: patch.mirror }),
      ...(guilds === undefined ? {} : { guilds }),
    })!;
    // A new token or gateway is another account: its reader starts over.
    if (
      token !== undefined ||
      baseUrl !== undefined ||
      (current.accountId &&
        (allowedSenders !== undefined || target !== undefined))
    ) {
      this.#drop(id);
      this.#forgetAvatars(id);
    }
    // Menu, target and server-channel changes take effect on a fresh reader, even during a poll.
    else if (
      target !== undefined ||
      (language !== undefined && language !== current.language) ||
      (guilds !== undefined && guilds !== current.guilds)
    )
      this.#drop(id);
    this.#sync();
    this.#options.changed();
    return this.#view(record);
  }

  async setEnabled(id: string, enabled: boolean): Promise<ChannelView> {
    const current = this.#existing(id);
    if (current.enabled === enabled) return this.#view(current);
    if (enabled && current.allowedSenders.length === 0)
      throw new Error("Add at least one sender before enabling the channel");
    const record = this.#store.update(id, { enabled })!;
    if (!enabled) this.#drop(id);
    this.#sync();
    this.#options.changed();
    return this.#view(record);
  }

  remove(id: string): void {
    this.#existing(id);
    this.#drop(id);
    this.#forgetAvatars(id);
    this.#store.delete(id);
    this.#options.changed();
  }

  /**
   * The picture a sender of a channel has on the platform, as a data URL, and the name they go by
   * there; each null when there is none, the platform keeps it hidden or cannot give one (WeChat
   * has neither), or the ask failed. A failure is logged and not thrown: the client draws the
   * platform's logo and the name it already knows. Both are kept in memory, and a failed ask for a
   * minute, so opening a member list does not ask the platform each time.
   */
  async senderAvatar(
    channelId: string,
    senderId: string,
  ): Promise<{ image: string | null; name: string | null }> {
    const record = this.#existing(channelId);
    const adapter = this.#adapters.get(record.platform);
    if (adapter === undefined) return { image: null, name: null };
    // The form asks about a sender it has just typed, before the list is saved.
    adapter.parseSender(senderId);
    const profile = this.#readers.get(channelId)?.session?.profile;
    if (
      record.accountId &&
      (!record.enabled || !record.allowedSenders.includes(senderId))
    )
      return { image: null, name: null };
    if (
      !profile &&
      adapter.avatar === undefined &&
      adapter.displayName === undefined
    )
      return { image: null, name: null };
    const key = `${channelId}\n${senderId}`;
    const now = this.#now();
    const kept = this.#avatars.get(key);
    if (kept !== undefined && kept.until > now)
      return { image: kept.image, name: kept.name };
    const token = this.#store.token(channelId);
    let failed = false;
    // One part failing leaves the other: the platform may give a name and no picture.
    const ask = async <T>(
      what: string,
      load: (token: string) => Promise<T>,
    ) => {
      try {
        if (token === undefined)
          throw new Error("The saved token cannot be read on this host");
        return await load(token);
      } catch (error) {
        failed = true;
        this.#options.warn(
          `[eta] channel ${channelId}: no ${what} for a sender: ${scrub(error instanceof Error ? error.message : String(error), token)}`,
        );
        return undefined;
      }
    };
    const http = this.#http(undefined);
    const direct = profile
      ? await ask("profile", () => profile(senderId, MAX_AVATAR_BYTES))
      : undefined;
    const [found, name] = await Promise.all([
      adapter.avatar === undefined
        ? direct?.image
        : ask("picture", (token) =>
            adapter.avatar!({
              token,
              http,
              senderId,
              maxBytes: MAX_AVATAR_BYTES,
            }),
          ),
      adapter.displayName === undefined
        ? direct?.name
        : ask("name", (token) =>
            adapter.displayName!({ token, http, senderId }),
          ),
    ]);
    const image =
      found === undefined
        ? null
        : `data:${found.contentType};base64,${Buffer.from(found.bytes).toString("base64")}`;
    const entry = {
      until: now + (failed ? AVATAR_FAILED_TTL_MS : AVATAR_TTL_MS),
      image,
      name: name ?? null,
    };
    for (const [other, kept] of this.#avatars)
      if (kept.until <= now) this.#avatars.delete(other);
    this.#avatars.set(key, entry);
    return { image: entry.image, name: entry.name };
  }

  #forgetAvatars(channelId: string): void {
    for (const key of this.#avatars.keys())
      if (key.startsWith(`${channelId}\n`)) this.#avatars.delete(key);
  }

  #adapter(platform: string): RegisteredAdapter {
    const adapter = this.#adapters.get(platform);
    if (adapter === undefined) throw new Error(`unknown platform: ${platform}`);
    return adapter;
  }

  /**
   * What the adapter keeps a platform's per-sender tokens with (WeChat's `context_token`): the sealed
   * ones saved, and a way to save or drop one. Only a sender on the list is answered, so only theirs are
   * kept. A write that fails is warned about (the token cut out) and does not stop the reader: the token
   * still serves from memory.
   */
  #contextTokens(id: string, token: string): ChannelContextTokens {
    const guarded = (what: string, work: () => void) => {
      try {
        work();
      } catch (error) {
        this.#options.warn(
          `[eta] channel ${id}: a context token was not ${what}: ${scrub(error instanceof Error ? error.message : String(error), token)}`,
        );
      }
    };
    return {
      saved: this.#store.contextTokens(id),
      save: (senderId, contextToken) =>
        guarded("saved", () => {
          if (this.#store.get(id)?.allowedSenders.includes(senderId))
            this.#store.saveContextToken(id, senderId, contextToken);
        }),
      forget: (senderId) =>
        guarded("dropped", () => this.#store.forgetContextToken(id, senderId)),
    };
  }

  /** `baseUrl` from untrusted JSON: the address as the platform wants it; a platform with no address refuses one. */
  #baseUrl(
    adapter: RegisteredAdapter,
    raw: string | undefined,
  ): string | undefined {
    if (adapter.parseBaseUrl === undefined) {
      if (raw !== undefined)
        throw new Error(`${adapter.name} has no gateway address to set`);
      return undefined;
    }
    return adapter.parseBaseUrl(raw);
  }

  /** `guilds` from untrusted JSON: a platform that has no server channels refuses it being turned on. */
  #guilds(
    adapter: RegisteredAdapter,
    raw: boolean | undefined,
  ): boolean | undefined {
    if (raw === true && adapter.guilds !== true)
      throw new Error(`${adapter.name} has no server channels to answer in`);
    return raw;
  }

  #name(raw: string): string {
    const name = raw.trim();
    if (name === "") throw new Error("A channel needs a name");
    if (name.length > MAX_NAME)
      throw new Error(`The name is longer than ${MAX_NAME} characters`);
    return name;
  }

  #senders(adapter: RegisteredAdapter, raw: readonly string[]): string[] {
    const senders = [
      ...new Set(raw.map((sender) => adapter.parseSender(sender))),
    ];
    if (senders.length > MAX_SENDERS)
      throw new Error(`A channel hears at most ${MAX_SENDERS} senders`);
    return senders;
  }

  /**
   * The names a client gives to senders, from untrusted JSON: only for senders on the list (the rest
   * are dropped), each one line of at most 40 characters once trimmed, and a blank one is no name.
   */
  #senderNames(
    allowed: readonly string[],
    raw: Readonly<Record<string, string>> | undefined,
  ): Record<string, string> {
    const names: Record<string, string> = Object.create(null);
    for (const [id, given] of Object.entries(raw ?? {})) {
      if (!allowed.includes(id)) continue;
      const name = given.trim();
      if (name === "") continue;
      if (/[\p{C}\u2028\u2029]/u.test(name))
        throw new Error("A sender's name is one line");
      if (name.length > MAX_SENDER_NAME)
        throw new Error(
          `A sender's name is longer than ${MAX_SENDER_NAME} characters`,
        );
      names[id] = name;
    }
    return names;
  }

  /** A target a client names must be there to be written into. */
  async #checked(target: ChannelTargetInput): Promise<StoredTarget> {
    if (target.kind === "captain") {
      if ((await this.#options.captain()) === undefined)
        throw new Error(
          "Captain is off, so its conversation cannot be a target",
        );
      return { kind: "captain" };
    }
    const group = this.#options.group(target.id);
    if (group === undefined || !group.usable)
      throw new Error(`no such group (or it is archived): ${target.id}`);
    return { kind: "group", id: target.id };
  }

  /** The conversation a message goes into now; throws `TargetUnavailableError` when there is none. */
  async #conversationOf(target: StoredTarget): Promise<string> {
    if (target.kind === "captain") {
      const id = await this.#options.captain();
      if (id === undefined)
        throw new TargetUnavailableError(
          "Captain's conversation is not available (Captain is off)",
        );
      return id;
    }
    this.#groupOpen(target.id);
    return target.id;
  }

  #groupOpen(id: string): void {
    if (this.#options.group(id)?.usable !== true)
      throw new TargetUnavailableError(
        "The target group no longer exists or is archived",
      );
  }

  /* ---------------------------------------------------------------- network */

  /** Apply the config's `web.privateNetwork` to the requests that start from now on. */
  setPrivateNetwork(config: PrivateNetworkConfig | undefined): void {
    const next = privateNetworkAccessOf(config);
    if (next.key === this.#privateNetworkKey) return;
    this.#privateNetworkKey = next.key;
    this.#privateNetwork = next.access;
  }

  /** The request function of one reader: it stops with the reader and with the service. */
  #httpFor(reader: Reader): ChannelHttp {
    return this.#http(reader.abort.signal);
  }

  /** The request function: it stops with `owner` (when there is one) and with the service. */
  #http(owner: AbortSignal | undefined): ChannelHttp {
    return async (url, init = {}) => {
      const timeoutMs =
        init.timeoutMs ?? this.#options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = AbortSignal.any([
        timeout,
        ...(owner === undefined ? [] : [owner]),
        this.#stop.signal,
      ]);
      const method = init.method ?? "GET";
      const headers = init.headers ?? {};
      try {
        if (this.#options.fetch !== undefined) {
          const response = await this.#options.fetch(url, {
            method,
            headers,
            body: init.body,
            signal,
          });
          return httpResponse(
            response.status,
            new Uint8Array(await response.arrayBuffer()),
            response.headers,
          );
        }
        const response = await safeFetch(url, {
          // `safeFetch` types its method as GET, POST or HEAD but hands it to `fetch` as it is, so PUT goes through.
          method: method as "POST",
          headers,
          // `safeFetch` hands the body to `fetch` as it is, so the bytes of an upload go through
          // unchanged; its type only says string.
          ...(init.body === undefined ? {} : { body: init.body as string }),
          signal,
          allowPrivateNetwork:
            this.#options.allowPrivateNetwork === true
              ? true
              : this.#privateNetwork,
          proxy: proxyFor(url),
          userAgent: USER_AGENT,
          maxBodyBytes: init.maxBytes ?? MAX_BODY_BYTES,
        });
        return httpResponse(response.status, response.body, response.headers);
      } catch (error) {
        if (timeout.aborted && owner?.aborted !== true)
          throw new ChannelTimeoutError(
            `Request timed out after ${timeoutMs} ms`,
          );
        // A file past the size the caller asked for: a fixed message, as the library's holds no URL either.
        if (
          init.maxBytes !== undefined &&
          AppError.isInstance(error) &&
          error.code === "RESPONSE_TOO_LARGE"
        )
          throw new ChannelFileUnavailableError(
            `image not saved: over the ${MAX_IMAGE_BYTES / (1024 * 1024)} MB the host keeps`,
          );
        throw blockedHere(error);
      }
    };
  }

  /* ---------------------------------------------------------------- readers */

  start(): void {
    this.#started = true;
    this.#stop = new AbortController();
    this.#sync();
  }

  async stop(): Promise<void> {
    this.#started = false;
    this.#stop.abort(new Error("channels stopped"));
    const loops = [...this.#readers.values()].flatMap((reader) =>
      reader.loop === undefined ? [] : [reader.loop],
    );
    for (const reader of this.#readers.values()) {
      reader.abort.abort();
      this.#release(reader);
    }
    this.#readers.clear();
    this.weixinLogin.close();
    for (const entry of this.#typing.values()) clearInterval(entry.timer);
    this.#typing.clear();
    await Promise.allSettled(loops);
  }

  /** One round of every reader that may run now (what the readers do on their own when the timer is on). */
  async tick(): Promise<void> {
    await Promise.allSettled(
      [...this.#readers.values()].map((reader) => this.#step(reader)),
    );
  }

  /**
   * Route an inbound HTTP webhook request (`/webhooks/channels/:channelId`) to the active
   * channel session's optional `webhook` hook. Returns `undefined` for unrelated paths.
   */
  async route(request: Request): Promise<Response | undefined> {
    const pathname = new URL(request.url).pathname;
    if (!pathname.startsWith(CHANNEL_WEBHOOK_PREFIX)) return undefined;
    const rawId = pathname.slice(CHANNEL_WEBHOOK_PREFIX.length);
    if (rawId === "" || rawId.includes("/"))
      return new Response("Not found", {
        status: 404,
        headers: { "cache-control": "no-store" },
      });
    let channelId: string;
    try {
      channelId = decodeURIComponent(rawId);
    } catch {
      return new Response("Bad request", {
        status: 400,
        headers: { "cache-control": "no-store" },
      });
    }
    const reader = this.#readers.get(channelId);
    const handler = reader?.session?.webhook;
    if (handler === undefined)
      return new Response("Channel webhook not active", {
        status: 404,
        headers: { "cache-control": "no-store" },
      });
    try {
      const response = await handler(request);
      if (!(response instanceof Response))
        return new Response("Invalid webhook response", {
          status: 502,
          headers: { "cache-control": "no-store" },
        });
      return response;
    } catch (error) {
      const token = this.#store.token(channelId);
      const message = error instanceof Error ? error.message : String(error);
      this.#options.warn(
        `[eta] channel ${channelId} webhook: ${token === undefined ? message : scrub(message, token)}`,
      );
      return new Response("Webhook handler failed", {
        status: 502,
        headers: { "cache-control": "no-store" },
      });
    }
  }

  /** A reader for each enabled channel, and none for the others. */
  #sync(): void {
    if (!this.#started) return;
    const enabled = new Set<string>();
    for (const record of this.#store.list()) {
      const adapter = this.#adapters.get(record.platform);
      if (!record.enabled || adapter === undefined) continue;
      enabled.add(record.id);
      if (this.#readers.has(record.id)) continue;
      const reader: Reader = {
        id: record.id,
        adapter,
        abort: new AbortController(),
        session: undefined,
        standing: "connecting",
        error: null,
        failures: 0,
        retryAt: 0,
        busy: false,
        loop: undefined,
        outbox: Promise.resolve(),
        sendError: null,
        menuNote: null,
      };
      this.#readers.set(record.id, reader);
      if (this.#timed) reader.loop = this.#run(reader);
    }
    for (const id of this.#readers.keys()) if (!enabled.has(id)) this.#drop(id);
  }

  #drop(id: string): void {
    const reader = this.#readers.get(id);
    this.#readers.delete(id);
    if (reader !== undefined) {
      reader.abort.abort();
      this.#release(reader);
    }
  }

  /** Forget a reader's session, and let go of what it holds open: the next step connects again. */
  #release(reader: Reader): void {
    const session = reader.session;
    reader.session = undefined;
    session?.close?.();
  }

  async #run(reader: Reader): Promise<void> {
    while (!reader.abort.signal.aborted) {
      await this.#step(reader);
      await sleep(
        Math.max(POLL_GAP_MS, reader.retryAt - this.#now()),
        reader.abort.signal,
      );
    }
  }

  async #step(reader: Reader): Promise<void> {
    if (
      reader.busy ||
      reader.abort.signal.aborted ||
      reader.standing === "needs_reauth" ||
      this.#now() < reader.retryAt
    )
      return;
    reader.busy = true;
    const before = this.#mark(reader);
    const outcome = { touched: false };
    let token: string | undefined;
    try {
      const record = this.#store.get(reader.id);
      if (record === undefined || !record.enabled) return;
      // A group that cannot be written into is seen before asking the platform for anything.
      if (record.target.kind === "group") this.#groupOpen(record.target.id);
      token = this.#store.token(reader.id);
      if (token === undefined)
        throw new ChannelAuthError(
          "The saved token cannot be read on this host; enter it again",
        );
      if (reader.session === undefined) {
        const adapter = reader.adapter;
        const session = await adapter.open({
          token,
          baseUrl: record.baseUrl ?? undefined,
          guilds: record.guilds,
          cursor: record.cursor,
          contextTokens: record.accountId
            ? {
                saved: this.#store.contextTokens(reader.id),
                save: (sender, data) => {
                  reader.abort.signal.throwIfAborted();
                  if (
                    !this.#store.get(reader.id)?.allowedSenders.includes(sender)
                  )
                    throw new Error("Sender removed");
                  this.#store.saveContextToken(reader.id, sender, data);
                },
                forget: (sender) =>
                  this.#store.forgetContextToken(reader.id, sender),
              }
            : adapter.fields === undefined
              ? this.#contextTokens(reader.id, token)
              : undefined,
          http: this.#httpFor(reader),
          signal: reader.abort.signal,
          accountId: record.accountId,
          privateNetwork:
            this.#options.allowPrivateNetwork === true
              ? true
              : this.#privateNetwork,
          fileNotSent: (file, authorizationFailed) =>
            phrase(
              record.language,
              authorizationFailed ? "fileUploadAuth" : "fileNotSent",
              {
                file: nameOf(file, MAX_NAME),
              },
            ),
          retainedChats: (sender) =>
            this.#options.retainedChats?.(reader.id, sender),
          allowed: (sender) =>
            !reader.abort.signal.aborted &&
            this.#store.get(reader.id)?.allowedSenders.includes(sender) ===
              true,
          warn: (message) =>
            this.#options.warn(
              `[eta] channel ${reader.id}: ${scrub(message, token)}`,
            ),
        });
        if (reader.abort.signal.aborted) {
          session.close?.();
          return;
        }
        reader.session = session;
        if (
          adapter.commandMenu !== false &&
          session.setCommands !== undefined
        ) {
          const { commands, left } = this.#menuOf(record, adapter);
          await session.setCommands(commands);
          if (reader.abort.signal.aborted) return;
          reader.menuNote =
            left === 0
              ? null
              : `The command menu holds ${adapter.maxCommands} commands: ${left} group member(s) have none`;
        }
      }
      let cursor = record.cursor;
      if (cursor === null) {
        cursor = await reader.session.baseline();
        if (reader.abort.signal.aborted) return;
        this.#store.setCursor(reader.id, cursor);
      }
      const poll = await reader.session.poll(cursor);
      if (reader.abort.signal.aborted) return;
      await this.#receive(reader, reader.session, poll, outcome);
      if (!reader.abort.signal.aborted)
        this.#settle(
          reader,
          "connected",
          reader.adapter.fields === undefined ? (poll.warning ?? null) : null,
        );
    } catch (error) {
      if (reader.abort.signal.aborted) return;
      this.#fail(reader, error, token);
    } finally {
      reader.busy = false;
      if (outcome.touched || this.#mark(reader) !== before)
        this.#options.changed();
    }
  }

  /** What a view shows of a reader, to see whether it moved. */
  #mark(reader: Reader): string {
    return JSON.stringify([
      reader.standing,
      reader.error,
      reader.retryAt,
      reader.sendError,
      reader.menuNote,
    ]);
  }

  #settle(reader: Reader, standing: Standing, error: string | null): void {
    reader.standing = standing;
    reader.error = error;
    reader.failures = 0;
    reader.retryAt = 0;
  }

  /** Writes what a poll returned; `outcome.touched` says a message was written or dropped. */
  async #receive(
    reader: Reader,
    session: ReaderSession,
    poll: ChannelPoll,
    outcome: { touched: boolean },
  ): Promise<void> {
    for (const message of poll.events) {
      if (reader.abort.signal.aborted) return;
      // The list is read for each message: an edit applies to the next one.
      const record = this.#store.get(reader.id);
      if (record === undefined || !record.enabled) return;
      outcome.touched = true;
      if (
        !record.allowedSenders.includes(message.senderId) ||
        (message.chat !== undefined &&
          !record.guilds &&
          !directPlatform(record.platform))
      ) {
        this.#store.recordDropped(reader.id, message.cursor);
        continue;
      }
      if (message.kind === "callback") {
        if (reader.adapter.buttons !== false)
          await this.#pressed(reader, session, record, message);
        if (!reader.abort.signal.aborted)
          this.#store.setCursor(reader.id, message.cursor);
        continue;
      }
      // A menu command the platform wants answered: only a sender let in is, in the channel's language.
      const commandId = message.callbackId;
      if (commandId !== undefined && session.answer !== undefined)
        await this.#safely(reader, "acknowledging a command", () =>
          session.answer!(
            commandId,
            phrase(record.language, "commandSeen"),
            () =>
              this.#canRespond(
                reader,
                session,
                record.target,
                message.senderId,
                message.chat,
              ),
          ),
        );
      if (message.command !== undefined) {
        await this.#command(reader, session, record, message);
        if (!reader.abort.signal.aborted)
          this.#store.setCursor(reader.id, message.cursor);
        continue;
      }
      const conversationId = await this.#conversationOf(record.target);
      if (reader.abort.signal.aborted) return;
      // Only now, with the sender let in and the target open, is anything downloaded.
      const { images, notes, fileAuthFailed } = await fetchImages(
        message,
        reader.adapter.fields !== undefined,
      );
      if (reader.abort.signal.aborted) return;
      if (fileAuthFailed) {
        const notice = phrase(record.language, "fileDownloadAuth");
        notes.push(`[${notice}]`);
        await this.#say(
          reader,
          session,
          record.target,
          message.senderId,
          notice,
          undefined,
          message.chat,
        );
        if (reader.abort.signal.aborted) return;
      }
      await this.#write(reader, record, message, conversationId, {
        text: [...notes, message.text].filter((line) => line !== "").join("\n"),
        images,
        mentions: [],
      });
    }
    if (!reader.abort.signal.aborted)
      this.#store.setCursor(reader.id, poll.cursor);
  }

  /** What a listed sender wrote, as the conversation gets it: the host's header line, then their words. */
  async #write(
    reader: Reader,
    record: ChannelRecord,
    message: ChannelMessage,
    conversationId: string,
    input: { text: string; images: ChannelFile[]; mentions: readonly string[] },
  ): Promise<void> {
    if (reader.abort.signal.aborted) return;
    // The name the user gave comes before the one the platform reports.
    const senderName = Object.hasOwn(record.senderNames, message.senderId)
      ? record.senderNames[message.senderId]!
      : message.senderName;
    // With no name but the id (WeChat's default, or a Telegram sender with no name) the id is written bare.
    const sender =
      senderName === message.senderId || senderName.trim() === ""
        ? message.senderId
        : JSON.stringify(nameOf(senderName));
    await this.#options.deliver({
      conversationId,
      clientId: `channel-${reader.id}-${message.id}`,
      images: input.images,
      mentions: input.mentions,
      text: externalText(
        record.platform,
        record.name,
        sender,
        input.text,
        !directPlatform(record.platform) && message.chat !== undefined,
      ),
      data: {
        channel: {
          channelId: reader.id,
          platform: record.platform,
          senderId: message.senderId,
          senderName: nameOf(senderName),
          ...(message.chat === undefined ? {} : { chat: message.chat }),
        },
      },
    });
    if (!reader.abort.signal.aborted)
      this.#store.recordMessage(reader.id, message.cursor);
  }

  /** The bot's command menu for a channel: the built-in commands, then one for each member of its group that fits. */
  #menuOf(
    record: ChannelRecord,
    adapter: RegisteredAdapter,
  ): { commands: ChannelCommand[]; left: number } {
    const members =
      record.target.kind === "group"
        ? memberCommands(this.#options.members(record.target.id))
        : [];
    const builtIn = commandsIn(
      record.language,
      !record.accountId && adapter.buttons !== false,
    );
    const room = Math.max(0, adapter.maxCommands - builtIn.length);
    return {
      commands: [
        ...builtIn,
        ...members
          .slice(0, room)
          .map(({ alias, member }) =>
            memberEntry(record.language, alias, member),
          ),
      ],
      left: Math.max(0, members.length - room),
    };
  }

  /**
   * `/to_<alias> words`: the words go into the channel's group for that member, written as any
   * message of the channel is, and they are read by that member and not by the steward. A member
   * who is no longer in the group, or no words, is answered here and nothing is written.
   */
  async #toMember(
    reader: Reader,
    session: ReaderSession,
    record: ChannelRecord,
    message: ChannelMessage,
    command: { name: string; args: string },
  ): Promise<void> {
    const conversationId = await this.#conversationOf(record.target);
    const named = memberCommands(this.#options.members(conversationId)).find(
      ({ alias }) => alias === command.name,
    );
    if (named === undefined) {
      await this.#say(
        reader,
        session,
        record.target,
        message.senderId,
        phrase(record.language, "memberGone"),
        undefined,
        message.chat,
      );
      return;
    }
    if (command.args === "") {
      await this.#say(
        reader,
        session,
        record.target,
        message.senderId,
        phrase(record.language, "memberUsage", { alias: named.alias }),
        undefined,
        message.chat,
      );
      return;
    }
    await this.#write(reader, record, message, conversationId, {
      text: command.args,
      images: [],
      mentions: [named.member.id],
    });
  }

  /** A command from a listed sender: answered here, written nowhere. */
  async #command(
    reader: Reader,
    session: ReaderSession,
    record: ChannelRecord,
    message: ChannelMessage,
  ): Promise<void> {
    const name = message.command?.name;
    const buttons = reader.adapter.buttons !== false;
    if (
      message.command !== undefined &&
      name?.startsWith("to_") === true &&
      record.target.kind === "group"
    ) {
      await this.#toMember(reader, session, record, message, message.command);
      return;
    }
    if (name === "pending") {
      const prompts = this.#options.decisions.pending(
        await this.#conversationOf(record.target),
      );
      if (prompts.length === 0)
        await this.#say(
          reader,
          session,
          record.target,
          message.senderId,
          phrase(record.language, "nothingWaiting"),
          undefined,
          message.chat,
        );
      for (const prompt of prompts) {
        const said = channelPrompt(record, prompt, buttons);
        await this.#say(
          reader,
          session,
          record.target,
          message.senderId,
          said.text,
          said.buttons,
          message.chat,
        );
      }
      return;
    }
    if (
      (!buttons || record.accountId) &&
      (name === "accept" || name === "discard")
    ) {
      let told: string;
      try {
        told = await this.#options.decisions.decideByCode(
          name,
          message.command?.args.split(/\s+/)[0] ?? "",
          await this.#conversationOf(record.target),
          record.language,
        );
      } catch (error) {
        told = error instanceof Error ? error.message : String(error);
      }
      await this.#say(
        reader,
        session,
        record.target,
        message.senderId,
        told,
        undefined,
        message.chat,
      );
      return;
    }
    if ((!buttons || record.accountId) && name === "answer") {
      let told: string;
      try {
        told = await this.#options.decisions.answerByCode(
          message.command?.args ?? "",
          await this.#conversationOf(record.target),
          record.language,
        );
      } catch (error) {
        told = error instanceof Error ? error.message : String(error);
      }
      await this.#say(
        reader,
        session,
        record.target,
        message.senderId,
        told,
        undefined,
        message.chat,
      );
      return;
    }
    const known =
      name === "help" ||
      name === "start" ||
      (!!record.accountId && buttons && name === "menu");
    await this.#say(
      reader,
      session,
      record.target,
      message.senderId,
      [
        ...(known
          ? []
          : [phrase(record.language, "noCommand", { name: name ?? "" }), ""]),
        ...(reader.adapter.commandMenu === false
          ? [phrase(record.language, "noMenu"), ""]
          : []),
        phrase(record.language, "commands"),
        ...(record.accountId && buttons ? ["/menu"] : []),
        ...[
          ...commandsIn(record.language, buttons && !record.accountId),
          ...(record.target.kind === "group"
            ? memberCommands(this.#options.members(record.target.id)).map(
                ({ alias, member }) =>
                  memberEntry(record.language, alias, member),
              )
            : []),
        ].map((command) => `/${command.name} - ${command.description}`),
        "",
        phrase(record.language, "anythingElse", { name: record.name }),
      ].join("\n"),
      undefined,
      message.chat,
    );
  }

  /** A button press from a listed sender, for the conversation the channel writes into. */
  async #pressed(
    reader: Reader,
    session: ReaderSession,
    record: ChannelRecord,
    press: ChannelCallback,
  ): Promise<void> {
    const conversationId = await this.#conversationOf(record.target);
    const permitted = () =>
      this.#canRespond(
        reader,
        session,
        record.target,
        press.senderId,
        press.chat,
      );
    if (!permitted()) return;
    let told: string;
    try {
      told = await this.#options.decisions.decide(
        press.data,
        conversationId,
        record.language,
      );
    } catch (error) {
      told = error instanceof Error ? error.message : String(error);
    }
    if (session.answer !== undefined && permitted())
      await this.#safely(reader, "acknowledging a button", () =>
        session.answer!(press.callbackId, told.slice(0, MAX_TOAST), permitted),
      );
    if (session.clearButtons !== undefined && permitted())
      await this.#safely(reader, "taking buttons off a message", () =>
        session.clearButtons!(press.senderId, press.messageRef),
      );
  }

  #canRespond(
    reader: Reader,
    session: ReaderSession,
    target: StoredTarget,
    senderId: string,
    chat?: string,
  ): boolean {
    if (
      reader.abort.signal.aborted ||
      this.#readers.get(reader.id) !== reader ||
      reader.session !== session
    )
      return false;
    const record = this.#store.get(reader.id);
    return (
      record?.enabled === true &&
      routeRefusal(record, target, senderId, chat) === undefined
    );
  }

  async #say(
    reader: Reader,
    session: ReaderSession,
    target: StoredTarget,
    to: string,
    text: string,
    buttons?: Prompt["buttons"],
    chat?: string | undefined,
  ): Promise<void> {
    const send = () =>
      this.#safely(reader, "sending a message", async () => {
        if (!this.#canRespond(reader, session, target, to, chat)) return;
        await session.send(to, text, buttons, chat);
      });
    // WeCom correlates acknowledgements by the incoming request id. A prompt
    // must wait for any earlier prompt or reply using that same id.
    if (reader.adapter.platform === "wecom") await this.#enqueue(reader, send);
    else await send();
  }

  /**
   * Offer a prompt to the listed senders of every channel that writes into `target` and is
   * connected. Never throws: a sender the platform refuses is warned about.
   */
  async announce(
    target: StoredTarget,
    prompt: PromptIn,
    origin?: { channelId: string; senderId: string; chat?: string },
  ): Promise<void> {
    for (const reader of [...this.#readers.values()]) {
      const record = this.#store.get(reader.id);
      const session = reader.session;
      if (record === undefined || !record.enabled || session === undefined)
        continue;
      if (!sameTarget(record.target, target)) continue;
      const buttons = reader.adapter.buttons !== false;
      const said = channelPrompt(record, prompt, buttons);
      for (const sender of record.allowedSenders) {
        // A sender the platform cannot reach yet is left out, not a failure.
        const via = record.accountId ? origin : undefined;
        if (via && (via.channelId !== reader.id || via.senderId !== sender))
          continue;
        if (!via && session.canReach?.(sender) === false) continue;
        await this.#say(
          reader,
          session,
          target,
          sender,
          said.text,
          said.buttons,
          via?.chat,
        );
      }
    }
  }

  /**
   * An agent's words, written in answer to a message this channel brought in, go back to that
   * message's sender: to their direct chat, and to nobody else on the list or off it. They are sent
   * only while the reader is connected, the sender is still listed, and the channel still writes into
   * `target`. Plain text, in as many messages as the platform's limit needs. Never throws: a send
   * the platform refuses is kept as the channel's `lastError` and is not tried again, and the
   * reader goes on reading.
   *
   * `speaker` is the name the agent has now. In a group of two or more agents (counted as the reply
   * goes out) each message starts with a line `<speaker>：`, so a reader can tell the agents apart;
   * the line counts in the platform's limit. With no `speaker`, or in Captain's conversation or a
   * group of one agent, the words go as they are. A `block` names these words (the reply's id and
   * what part of it): once they are sent, `mirror` does not send the same block to this sender again.
   */
  async reply(
    target: StoredTarget,
    to: Destination,
    text: string,
    speaker?: string,
    block?: string,
  ): Promise<ChannelFileOutcome> {
    const audience = this.#audience(target, to);
    if (typeof audience === "string") return skipped(audience);
    const parts = this.#pieces(audience.record, target, text, speaker);
    if (parts.length === 0) return skipped("there is nothing to send");
    const failure = await this.#sendParts(audience, parts);
    if (failure === undefined || (to.chat && audience.record.accountId))
      this.#delivered(block, to);
    return failure ?? { sent: true, via: audience.reader.adapter.name };
  }

  /**
   * Every channel as Captain finds one: by its id or the name the user gave it. With where it
   * writes, how many accounts are on its list, and `unavailable`: why nothing can be sent through it
   * to what it writes into now (it is off, not connected, has no account), or undefined.
   */
  named(): {
    id: string;
    name: string;
    platform: ChannelPlatform;
    target: StoredTarget;
    accounts: number;
    unavailable: string | undefined;
  }[] {
    return this.#store.list().map((record) => {
      const reachable = this.accounts(record.target, record.id);
      return {
        id: record.id,
        name: record.name,
        platform: record.platform,
        target: record.target,
        accounts: record.allowedSenders.length,
        unavailable: typeof reachable === "string" ? reachable : undefined,
      };
    });
  }

  /** Why `reply`, `sendFile` and `push` cannot reach this sender now, or undefined when they can. */
  unreachable(target: StoredTarget, to: Destination): string | undefined {
    const audience = this.#audience(target, to);
    return typeof audience === "string" ? audience : undefined;
  }

  /**
   * The accounts a message to this channel can go to now: the ids on its list, or why there is no
   * such account (the channel is off, not connected, or writes somewhere else than `target`, or its
   * list is empty).
   */
  accounts(
    target: StoredTarget,
    channelId: string,
  ): readonly string[] | string {
    const senders = this.#store.get(channelId)?.allowedSenders ?? [];
    if (senders.length === 0 && this.#store.get(channelId) !== undefined)
      return "the channel has no account on its list";
    const audience = this.#audience(target, {
      channelId,
      senderId: senders[0] ?? "",
    });
    return typeof audience === "string" ? audience : senders;
  }

  /** What a listed sender is called: the name the user gave, else the platform's, else the id. */
  async nameOf(channelId: string, senderId: string): Promise<string> {
    const names = this.#store.get(channelId)?.senderNames;
    const given =
      names !== undefined && Object.hasOwn(names, senderId)
        ? names[senderId]
        : undefined;
    if (given !== undefined) return given;
    return (await this.senderAvatar(channelId, senderId)).name ?? senderId;
  }

  /**
   * Every account a message to `target` can go to now: the listed senders of each enabled, connected
   * channel that writes into it (only `only`, when given). Nothing is asked of the platform.
   */
  listed(
    target: StoredTarget,
    only?: string,
  ): { channelId: string; senderId: string }[] {
    const found: { channelId: string; senderId: string }[] = [];
    for (const record of this.#store.list()) {
      if (only !== undefined && record.id !== only) continue;
      const first = record.allowedSenders[0];
      if (first === undefined) continue;
      if (
        typeof this.#audience(target, {
          channelId: record.id,
          senderId: first,
        }) === "string"
      )
        continue;
      for (const senderId of record.allowedSenders)
        found.push({ channelId: record.id, senderId });
    }
    return found;
  }

  /** The same accounts, with the name each goes by. */
  async candidates(
    target: StoredTarget,
    only?: string,
  ): Promise<{ channelId: string; senderId: string; name: string }[]> {
    return await Promise.all(
      this.listed(target, only).map(async (account) => ({
        ...account,
        name: await this.nameOf(account.channelId, account.senderId),
      })),
    );
  }

  /**
   * A message that answers nothing, to one listed sender's direct chat: what Captain sends on its
   * own. It is sent under the conditions of `reply` and in its queue, and `speaker` names the
   * sender of the words the same way. Never throws.
   */
  push(
    target: StoredTarget,
    { channelId, senderId }: { channelId: string; senderId: string },
    text: string,
    speaker?: string,
    block?: string,
  ): Promise<ChannelFileOutcome> {
    // A proactive message always goes to the direct chat, even if its caller holds a group mark.
    return this.reply(target, { channelId, senderId }, text, speaker, block);
  }

  /** A text in the messages the platform takes, each with the speaker's name in front when there is one. */
  #pieces(
    record: ChannelRecord,
    target: StoredTarget,
    text: string,
    speaker: string | undefined,
  ): string[] {
    return this.#split(record, this.#lead(target, speaker), text);
  }

  /** A text in the messages the platform takes, each starting with `lead`. */
  #split(record: ChannelRecord, lead: string, text: string): string[] {
    const adapter = this.#adapter(record.platform);
    if (adapter.pieces !== undefined)
      return adapter.pieces(text, lead, adapter.maxText);
    // Leave room for a complete Unicode character, even on a plugin with a tiny text limit.
    const prefix =
      lead.length <= adapter.maxText - 2
        ? lead
        : lead.slice(0, adapter.maxText - 2).replace(/[\uD800-\uDBFF]$/, "");
    return splitText(text, adapter.maxText - prefix.length).map(
      (part) => prefix + part,
    );
  }

  /**
   * A file an agent sends, to the sender whose message started its turn (to the server channel it
   * came from, when `to.chat` says so), under the same rules as `reply` (the reader connected, the
   * sender still listed, the channel still writing into `target`) and in the same queue, so it
   * arrives where the agent put it among its words. The
   * caption is plain text, with the speaker's name in front in a group of two or more agents (alone
   * when there is no caption). A platform that cannot send files gets one line saying so, in the
   * channel's language. Never throws: a platform's refusal is the channel's `lastError` and the
   * outcome, and the reader goes on reading.
   */
  async sendFile(
    target: StoredTarget,
    to: Destination,
    file: ChannelFile,
    caption: string,
    speaker?: string,
    block?: string,
  ): Promise<ChannelFileOutcome> {
    const audience = this.#audience(target, to);
    if (typeof audience === "string")
      return { sent: false, failed: false, reason: audience };
    const { reader, record, session } = audience;
    const adapter = this.#adapter(record.platform);
    const lead = this.#lead(target, speaker);
    const send = session.sendFile;
    if (send === undefined) {
      const notice =
        lead +
        phrase(record.language, "fileUnsupported", {
          file: nameOf(file.name, MAX_NAME),
        });
      const failure = await this.#sendParts(audience, [notice]);
      if (failure !== undefined) return failure;
      // The line said where the file is; `mirror` does not say it again.
      this.#delivered(block, to);
      return {
        sent: false,
        failed: false,
        reason: `${adapter.name} cannot receive files from eta yet`,
      };
    }
    let pending = false;
    const failure = await this.#enqueue(reader, () =>
      this.#deliver(audience, "file", async () => {
        pending =
          (await send(
            to.senderId,
            file,
            (lead + caption).trimEnd(),
            to.chat,
          )) === "consent";
      }),
    );
    if (failure?.failed && directPlatform(record.platform)) {
      await this.#sendParts(audience, [
        lead +
          phrase(record.language, "fileNotSent", {
            file: nameOf(file.name, MAX_NAME),
          }),
      ]);
    }
    if (failure === undefined || directPlatform(record.platform))
      this.#delivered(block, to);
    if (pending)
      return skipped(
        `${adapter.name} is waiting for the recipient to accept the file`,
      );
    return failure ?? { sent: true, via: adapter.name };
  }

  /**
   * An agent's words, or what Captain posted, to every sender on the list of each channel that has
   * `mirror` on, is enabled, connected and writes into `target`; the same rules as `reply` and its
   * queue, and nothing waits for a channel that is not connected. A sender that already has this
   * `block` (`reply`, `push` or `sendFile` sent it, or an earlier `mirror`) is skipped, so nobody is
   * sent a block twice. Never throws: a send the platform refuses is the channel's `lastError`.
   * Resolves to how many senders it sent to.
   */
  async mirrorText(
    target: StoredTarget,
    block: string,
    text: string,
    speaker?: string,
    origin?: ReplyOrigin,
  ): Promise<number> {
    return await this.#mirror(
      target,
      block,
      async (audience) => {
        const parts = this.#pieces(audience.record, target, text, speaker);
        if (parts.length === 0) return "none";
        const failure = await this.#sendParts(audience, parts, true);
        return failure === undefined ? "sent" : "none";
      },
      origin,
    );
  }

  /**
   * A file an agent sent, to the same senders and on the same terms as `mirrorText`. A sender the
   * file cannot go to (the platform sends no files, or refuses this one) is sent one line that names
   * the file instead, in the channel's language.
   */
  async mirrorFile(
    target: StoredTarget,
    block: string,
    file: ChannelFile,
    caption: string,
    speaker?: string,
    origin?: ReplyOrigin,
  ): Promise<number> {
    return await this.#mirrorFile(
      target,
      block,
      file.name,
      () => Promise.resolve(file),
      caption,
      speaker,
      origin,
    );
  }

  /**
   * What a person wrote, to the same senders and on the same terms as `mirrorText`: first the words,
   * under a line that says who wrote them (`from`, in the channel's language), then each file in
   * order. `from` is the user in eta, or a sender of a channel: that channel (all of its accounts)
   * is left out, since they wrote it there. A file that cannot be read or sent is one line that
   * names it, as in `mirrorFile`. The blocks are `<messageId>:text` and `<messageId>:file:<index>`,
   * so a message told twice reaches nobody twice. What is sent here is not read back as a message.
   */
  async mirrorUser(
    target: StoredTarget,
    messageId: string,
    from: { eta: true } | { channelId: string; platform: string; name: string },
    text: string,
    files: readonly { name: string; load: () => Promise<ChannelFile> }[],
  ): Promise<number> {
    const except = "eta" in from ? undefined : from.channelId;
    // A message of files alone has no words block: each file carries the line that says who wrote it.
    let sent =
      text.trim() === ""
        ? 0
        : await this.#mirror(
            target,
            `${messageId}:text`,
            async (audience) => {
              const parts = this.#split(
                audience.record,
                "",
                `${this.#byline(audience.record, from)}\n${text}`,
              );
              const failure = await this.#sendParts(audience, parts, true);
              return failure === undefined ? "sent" : "none";
            },
            except,
          );
    for (const [index, file] of files.entries())
      sent += await this.#mirrorFile(
        target,
        `${messageId}:file:${index}`,
        file.name,
        file.load,
        "",
        undefined,
        except,
        (record) => `${this.#byline(record, from)}\n`,
      );
    return sent;
  }

  /** The line that says who wrote a message, in the channel's language. */
  #byline(
    record: ChannelRecord,
    from: { eta: true } | { channelId: string; platform: string; name: string },
  ): string {
    if ("eta" in from) return phrase(record.language, "fromEta");
    const platform = this.#adapters.get(from.platform)?.name;
    return phrase(record.language, "fromSender", {
      name: nameOf(from.name),
      platform: platform ?? from.platform,
    });
  }

  async #mirrorFile(
    target: StoredTarget,
    block: string,
    fileName: string,
    load: () => Promise<ChannelFile>,
    caption: string,
    speaker: string | undefined,
    origin?: string | ReplyOrigin,
    byline?: (record: ChannelRecord) => string,
  ): Promise<number> {
    return await this.#mirror(
      target,
      block,
      async (audience) => {
        const { reader, record, session, to } = audience;
        const lead = this.#lead(target, speaker) + (byline?.(record) ?? "");
        const name = nameOf(fileName, MAX_NAME);
        const said = (key: "fileUnsupported" | "fileNotSent") =>
          this.#sendParts(
            audience,
            [lead + phrase(record.language, key, { file: name })],
            true,
          );
        const send = session.sendFile;
        if (send === undefined) {
          return (await said("fileUnsupported")) === undefined
            ? "noted"
            : "none";
        }
        let file: ChannelFile;
        try {
          file = await load();
        } catch {
          // Gone from the host: nothing to send, and trying again would not bring it back.
          return (await said("fileNotSent")) === undefined ? "noted" : "none";
        }
        let pending = false;
        const failure = await this.#enqueue(reader, () =>
          this.#deliver(
            audience,
            "file",
            async () => {
              pending =
                (await send(to.senderId, file, (lead + caption).trimEnd())) ===
                "consent";
            },
            true,
          ),
        );
        if (failure === undefined) return pending ? "noted" : "sent";
        if (failure.failed) await said("fileNotSent");
        return "none";
      },
      origin,
    );
  }

  async #mirror(
    target: StoredTarget,
    block: string,
    send: (audience: Audience) => Promise<"sent" | "noted" | "none">,
    origin?: string | ReplyOrigin,
  ): Promise<number> {
    const counts = await Promise.all(
      [...this.#readers.values()].map(async (reader) => {
        let sent = 0;
        // An inbound user message is never mirrored to its own platform account.
        if (reader.id === origin) return sent;
        const reply =
          typeof origin === "object" && origin.to.channelId === reader.id
            ? origin
            : undefined;
        const record = this.#store.get(reader.id);
        if (record === undefined || !record.mirror) return sent;
        for (const senderId of record.allowedSenders) {
          // Only a provider failure may fall back to the originator's DM. Keep its
          // original chat as an authorization constraint through the queued send.
          const original = reply?.to.senderId === senderId ? reply : undefined;
          if (original && (original.outcome.sent || !original.outcome.failed))
            continue;
          const to = original?.to ?? { channelId: reader.id, senderId };
          if (this.#told.has(told(block, to))) continue;
          const audience = this.#audience(target, to);
          if (typeof audience === "string") continue;
          // A sender the platform cannot reach yet is skipped: it is not the channel's failure.
          if (audience.session.canReach?.(senderId) === false) continue;
          const outcome = await send(audience);
          if (outcome !== "none") this.#delivered(block, to);
          if (outcome === "sent") sent += 1;
        }
        return sent;
      }),
    );
    return counts.reduce((sum, count) => sum + count, 0);
  }

  /** `block` has reached this sender: `mirror` leaves it out from now on. The oldest records go first. */
  #delivered(
    block: string | undefined,
    to: { channelId: string; senderId: string },
  ): void {
    if (block === undefined) return;
    this.#told.add(told(block, to));
    if (this.#told.size > MAX_TOLD)
      this.#told.delete(this.#told.values().next().value!);
  }

  /** Who an agent's words or file may go to: the sender's reader, connected, or why there is none. */
  #audience(target: StoredTarget, to: Destination): Audience | string {
    const reader = this.#readers.get(to.channelId);
    const record = this.#store.get(to.channelId);
    if (record?.enabled && !this.#adapters.has(record.platform))
      return "the channel plugin is not installed";
    if (reader === undefined || record === undefined || !record.enabled)
      return "the channel is off";
    if (reader.standing === "needs_reauth")
      return "the channel needs its token entered again";
    const session = reader.session;
    if (session === undefined || reader.standing !== "connected")
      return "the channel is not connected right now";
    return (
      routeRefusal(record, target, to.senderId, to.chat) ?? {
        reader,
        record,
        session,
        to,
      }
    );
  }

  /** The session a sender can be spoken to through now, or undefined: the conditions of `reply`. */
  #sessionFor(
    target: StoredTarget,
    to: Destination,
  ): ReaderSession | undefined {
    const audience = this.#audience(target, to);
    return typeof audience === "string" ? undefined : audience.session;
  }

  /** What goes in front of an agent's words: its name, in a group of two or more agents. */
  #lead(target: StoredTarget, speaker: string | undefined): string {
    const named =
      speaker !== undefined &&
      target.kind === "group" &&
      this.#options.members(target.id).length >= 2;
    return named ? `${nameOf(speaker)}：\n` : "";
  }

  /** Run `work` after everything queued before it, so what an agent said arrives in the order it said it. */
  #enqueue<T>(reader: Reader, work: () => Promise<T>): Promise<T> {
    const done = reader.outbox.then(work);
    reader.outbox = done.then(() => undefined);
    return done;
  }

  /**
   * Shows "typing" in a sender's direct chat while an agent writes a reply to their message: at
   * once, and every few seconds until the returned function is called (a reply of each agent that
   * is answering counts; the mark goes when the last is over). It is shown under the conditions
   * `reply` sends under, and not at all on a platform that has no such mark. It is sent apart
   * from the replies, and a failure to send it is warned about once and is nothing else: not the
   * channel's `lastError`, and the reply does not wait for it.
   */
  typing(
    target: StoredTarget,
    to: { channelId: string; senderId: string; chat?: string | undefined },
  ): () => void {
    if (this.#sessionFor(target, to)?.typing === undefined) return () => {};
    // A sender can be waiting for an answer in a server channel and in their direct chat at once.
    const key = `${to.channelId}\n${to.senderId}${to.chat === undefined ? "" : `\n${to.chat}`}`;
    const held = this.#typing.get(key);
    if (held === undefined) {
      this.#typing.set(key, {
        count: 1,
        warned: false,
        timer: setInterval(() => this.#beat(key, target, to), TYPING_BEAT_MS),
      });
      this.#beat(key, target, to);
    } else held.count += 1;
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.#untype(key, target, to);
    };
  }

  #beat(
    key: string,
    target: StoredTarget,
    to: { channelId: string; senderId: string; chat?: string | undefined },
  ): void {
    const entry = this.#typing.get(key);
    const session = this.#sessionFor(target, to);
    if (entry === undefined || session?.typing === undefined) return;
    this.#unwarned(entry, to.channelId, session.typing(to.senderId, to.chat));
  }

  #untype(
    key: string,
    target: StoredTarget,
    to: { channelId: string; senderId: string; chat?: string | undefined },
  ): void {
    const entry = this.#typing.get(key);
    if (entry === undefined) return;
    entry.count -= 1;
    if (entry.count > 0) return;
    clearInterval(entry.timer);
    this.#typing.delete(key);
    const session = this.#sessionFor(target, to);
    if (session?.stopTyping !== undefined)
      this.#unwarned(
        entry,
        to.channelId,
        session.stopTyping(to.senderId, to.chat),
      );
  }

  /** What sending "typing" did: a failure is warned about once for the entry, with the token cut out. */
  #unwarned(
    entry: { warned: boolean },
    channelId: string,
    sending: Promise<void>,
  ): void {
    sending.catch((error: unknown) => {
      if (entry.warned || this.#stop.signal.aborted) return;
      entry.warned = true;
      this.#options.warn(
        `[eta] channel ${channelId}: showing "typing" failed: ${scrub(
          error instanceof Error ? error.message : String(error),
          this.#store.token(channelId),
        ).slice(0, MAX_ERROR)}`,
      );
    });
  }

  #sendParts(
    audience: Audience,
    parts: readonly string[],
    mirror = false,
  ): Promise<NotSent | undefined> {
    const { reader, session, to } = audience;
    return this.#enqueue(reader, async () => {
      for (const part of parts) {
        const failure = await this.#deliver(
          audience,
          "reply",
          () =>
            session.send(
              to.senderId,
              part,
              undefined,
              mirror ? undefined : to.chat,
            ),
          mirror,
        );
        if (failure !== undefined) return failure;
      }
      return undefined;
    });
  }

  /**
   * Run one send. A platform's refusal becomes the reader's `sendError` (the token cut out), is
   * warned about, and is returned; a send that works clears an earlier one. Never throws. With
   * `mirror`, a sender the platform cannot reach is skipped, not a channel error.
   */
  async #deliver(
    audience: Audience,
    noun: "reply" | "file",
    work: () => Promise<void>,
    mirror = false,
  ): Promise<NotSent | undefined> {
    const { reader, session, record, to } = audience;
    let failure: NotSent | undefined;
    try {
      // A queue entry can outlive its authorization or even its session.
      const current = this.#audience(record.target, to);
      if (typeof current === "string") return skipped(current);
      if (
        current.session !== session ||
        current.reader !== reader ||
        reader.abort.signal.aborted
      )
        return skipped("the channel was stopped");
      if (mirror && !current.record.mirror)
        return skipped("channel mirroring is off");
      if (mirror && session.canReach?.(to.senderId) === false)
        return skipped("the sender cannot be reached yet");
      await work();
      if (reader.abort.signal.aborted)
        return skipped("the channel was stopped");
      if (reader.sendError === null) return undefined;
      reader.sendError = null;
    } catch (error) {
      if (reader.abort.signal.aborted)
        return skipped("the channel was stopped");
      if (error instanceof ChannelRouteDeniedError)
        return skipped(error.message);
      if (mirror && error instanceof ChannelSenderNotReachableError)
        return skipped("the sender cannot be reached yet");
      const reason = scrub(
        error instanceof Error ? error.message : String(error),
        this.#store.token(reader.id),
      ).slice(0, MAX_ERROR);
      failure = { sent: false, failed: true, reason };
      reader.sendError =
        `${noun === "reply" ? "Reply" : "File"} not sent: ${reason}`.slice(
          0,
          MAX_ERROR,
        );
      this.#options.warn(
        `[eta] channel ${reader.id}: sending a ${noun} failed: ${reader.sendError}`,
      );
    }
    this.#options.changed();
    return failure;
  }

  /** A reply the platform refuses is warned about (the token cut out) and does not stop the reader. */
  async #safely(
    reader: Reader,
    what: string,
    work: () => Promise<unknown>,
  ): Promise<void> {
    try {
      if (reader.abort.signal.aborted) return;
      await work();
    } catch (error) {
      if (reader.abort.signal.aborted) return;
      this.#options.warn(
        `[eta] channel ${reader.id}: ${what} failed: ${scrub(
          error instanceof Error ? error.message : String(error),
          this.#store.token(reader.id),
        ).slice(0, MAX_ERROR)}`,
      );
    }
  }

  #fail(reader: Reader, error: unknown, token: string | undefined): void {
    const text = scrub(
      error instanceof Error ? error.message : String(error),
      token,
    ).slice(0, MAX_ERROR);
    const previous = reader.standing;
    reader.error = text;
    if (error instanceof ChannelAuthError) {
      reader.standing = "needs_reauth";
      this.#release(reader);
    } else if (error instanceof ChannelRateLimitedError) {
      reader.standing = "error";
      reader.retryAt = this.#now() + error.retryAfterMs;
      this.#release(reader);
    } else {
      reader.standing =
        error instanceof ChannelConflictError
          ? "conflict"
          : error instanceof TargetUnavailableError
            ? "target_unavailable"
            : "error";
      reader.failures += 1;
      reader.retryAt = this.#now() + this.#backoff(reader.failures);
      if (!(error instanceof TargetUnavailableError)) this.#release(reader);
    }
    if (reader.standing !== previous)
      this.#options.warn(
        `[eta] channel ${reader.id}: ${reader.standing}: ${text}`,
      );
  }

  #backoff(failures: number): number {
    const base = this.#options.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
    const max = this.#options.backoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS;
    return Math.min(base * 2 ** (failures - 1), max);
  }
}

function routeRefusal(
  record: ChannelRecord,
  target: StoredTarget,
  senderId: string,
  chat?: string,
): string | undefined {
  if (!sameTarget(record.target, target))
    return "the channel no longer writes into this conversation";
  if (!record.allowedSenders.includes(senderId))
    return "the sender is no longer on the channel's list";
  if (chat !== undefined && !record.guilds && !directPlatform(record.platform))
    return "the channel no longer allows messages to group chats";
  return undefined;
}

function httpResponse(status: number, bytes: Uint8Array, headers: Headers) {
  return { status, bytes, headers, text: new TextDecoder().decode(bytes) };
}

/**
 * The pictures of a message, fetched. One the platform will not give (or that is too large) is
 * left out and said so in `notes`, in the fixed words the adapter chose; any other failure throws.
 */
async function fetchImages(
  message: ChannelMessage,
  plugin: boolean,
): Promise<{
  images: ChannelFile[];
  notes: string[];
  fileAuthFailed: boolean;
}> {
  let fileAuthFailed = false;
  const images: ChannelFile[] = [];
  const notes: string[] = [];
  for (const image of message.images ?? []) {
    try {
      images.push({
        name: image.name,
        contentType: image.contentType,
        bytes: await image.download(MAX_IMAGE_BYTES),
      });
    } catch (error) {
      const failure = plugin
        ? pluginError(error, "downloading the image")
        : error;
      if (!(failure instanceof ChannelFileUnavailableError)) throw failure;
      notes.push(`[${failure.message}]`);
    }
  }
  const files = plugin ? [] : (message.files ?? []);
  for (const load of files.slice(0, MAX_ATTACHMENTS)) {
    try {
      images.push(await load(MAX_ATTACHMENT_BYTES));
    } catch (error) {
      if (error instanceof ChannelFileAuthError) {
        fileAuthFailed = true;
        continue;
      }
      notes.push(
        "[Attachment unavailable, expired or over the file size limit.]",
      );
    }
  }
  if (files.length > MAX_ATTACHMENTS)
    notes.push("[Too many attachments. Remaining files skipped.]");
  return { images, notes, fileAuthFailed };
}

/** The record that a block of words or a file reached a sender. */
function told(
  block: string,
  to: { channelId: string; senderId: string },
): string {
  return `${block}\n${to.channelId}\n${to.senderId}`;
}

/** Whether two targets name the same conversation. */
function sameTarget(a: StoredTarget, b: StoredTarget): boolean {
  return a.kind === "group"
    ? b.kind === "group" && a.id === b.id
    : b.kind === "captain";
}

/**
 * A text in pieces of at most `max` characters, none cut short: each ends at the last line break
 * in its second half when there is one, and otherwise exactly at `max` (never between the two
 * halves of a character outside the basic plane). A text of nothing but space has no pieces.
 */
function splitText(text: string, max: number): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const lineBreak = rest.lastIndexOf("\n", max);
    if (lineBreak >= max / 2) {
      parts.push(rest.slice(0, lineBreak));
      rest = rest.slice(lineBreak + 1);
      continue;
    }
    const high = /[\uD800-\uDBFF]/.test(rest[max - 1]!);
    parts.push(rest.slice(0, high ? max - 1 : max));
    rest = rest.slice(high ? max - 1 : max);
  }
  if (rest.trim() !== "") parts.push(rest);
  return parts;
}

/** The token cut out of a text that may repeat it (an error made from a URL, say). */
function scrub(text: string, token: string | undefined): string {
  return token === undefined || token === ""
    ? text
    : text.replaceAll(token, "***");
}

/** A name as one short line with nothing in it that reads as markup or a break. */
function nameOf(raw: string, max = MAX_SENDER_NAME): string {
  const name = raw
    .replaceAll(/[\p{C}\u2028\u2029]/gu, " ")
    .replaceAll(/\s+/g, " ")
    .trim()
    .slice(0, max);
  return name === "" ? "(no name)" : name;
}

/**
 * What the agent reads. The first line is the host's, a Markdown quote: the platform, the channel
 * (the account's name as the user gave it), and who sent it, as one name: the one the user or the
 * platform gave (quoted, it is theirs to make up), or the platform's id when there is no name
 * (WeChat's default). An empty line follows, so the header stays apart from the text,
 * which comes after it as the sender wrote it. A line in the text made to look like this header is not the first line, and `data.channel`,
 * which only the host writes, names the channel.
 */
function externalText(
  platform: string,
  channelName: string,
  sender: string,
  text: string,
  inServer: boolean,
): string {
  const body = text
    .split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/)
    .map((line) => line.replaceAll(/\p{Cc}/gu, " "))
    .join("\n");
  const where = inServer ? " · in a server channel" : "";
  return `> ${platform} · account ${nameOf(channelName, MAX_NAME)}${where} · from ${sender}\n\n${body}`;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}
