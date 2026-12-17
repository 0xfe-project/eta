import type {
  ChannelArgs,
  ChannelResults,
  ChannelView,
  MessageView,
} from "@eta/client-contracts";
import type { ChannelHttp } from "@eta/plugin-sdk";
import type { DiscordSocket } from "../src/channels/discord";
/**
 * The Discord channel. Everything runs against a fake Gateway (a WebSocket that says Hello, takes
 * Identify and Resume, acks heartbeats and pushes events) and a fake REST API (a `fetch` that answers
 * like Discord's documented routes), so no real Discord bot or token has been used.
 *
 * - Adding: the token and the sender ids are checked by shape; the token is in no view and not in the
 *   clear in the database; Discord has no gateway address to set.
 * - Reading: the session identifies with `DIRECT_MESSAGES` and no privileged intent; a direct text
 *   is written under the header the host writes; bots, guild messages and what Discord itself writes
 *   are left out; a sender off the list is dropped and counted; a message seen twice is written once.
 * - Reconnecting: a lost connection, a Reconnect and a missed heartbeat ack resume the session and
 *   miss nothing; a session Discord will not resume identifies again; a connection that cannot be
 *   mended, or never gets ready, is the channel's error and is tried again after the backoff.
 * - Token: a 401 and the Gateway's close 4004 stop the reader until the token is replaced; 4014 is an
 *   error that is retried.
 * - Answering back: a reply goes to the sender's direct chat, in pieces of at most 2000 characters;
 *   a refusal is the channel's error; "typing" is shown while an agent works.
 * - Buttons: a task draft is offered as components; a press accepts it, edits the buttons off with
 *   an interaction callback and tells the presser in an ephemeral note; others' presses do nothing.
 * - Command menu: the menu is set on connect for direct chats, each command with one optional text
 *   box; a command picked from it is the same message as the typed one and is answered with a note
 *   only the sender sees; a sender off the list, a server and a bot are left out; a menu that
 *   cannot be set does not fail the connection, but a wrong token does.
 * - Server channels: off, nothing changes (DIRECT_MESSAGES only, commands for direct chats, a server
 *   text that mentions the bot is left out); on, GUILD_MESSAGES and MESSAGE_CONTENT are asked for and
 *   the commands are for servers too; only a text that mentions the bot is read (its mention cut
 *   off), the rest is left out and not counted as dropped; a listed sender is answered in that channel
 *   (text, buttons, typing) and anyone else is dropped and counted; files and mirrored words stay with
 *   the direct chat; a 4014 says Message Content Intent is off.
 * - Files: a picture sent to the bot is written as an attachment; a file an agent sends is uploaded.
 * - Faces and names: the avatar comes from the CDN, kept by the host; none is null; the name is the
 *   display name, else the username.
 * - Mirroring: with mirror on, words cross between a Discord sender and a Telegram bot's senders
 *   once, with no echo to the channel they came from; a sender who never wrote gets a direct chat opened.
 */
import type { ChannelFetch } from "../src/channels/service";
import type { ChannelsTuning } from "../src/product";
import { Buffer } from "node:buffer";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createDiscordAdapter } from "../src/channels/discord";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { call, gate, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

// Built from parts so that no line of the file looks like a real bot token to a secret scanner.
const TOKEN = [
  "MTIzNDU2Nzg5MDEyMzQ1Njc4",
  "GabcDE",
  "SECRET0123456789abcdefghijkl",
].join(".");
const WRONG = [
  "MTIzNDU2Nzg5MDEyMzQ1Njc4",
  "GabcDE",
  "WRONGTOKEN0123456789abcdefghi",
].join(".");
const ANN = "111111111111111111";
const BO = "222222222222222222";
const CY = "333333333333333333";
const BOT = "999999999999999999";
/** Message and interaction ids are snowflakes: numbers that grow with time. */
const snow = (n: number) => String(300_000_000_000_000_000n + BigInt(n));

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==",
  "base64",
);

interface Call {
  method: string;
  route: string;
  host: string;
  path: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, any>;
  /** The body of a request that carries bytes (a file upload). */
  raw: Uint8Array | undefined;
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status });

function routeOf(host: string, path: string): string {
  if (host === "cdn.discordapp.com") return "cdn";
  if (path === "/gateway/bot") return "gateway";
  if (/^\/applications\/\d+\/commands$/.test(path)) return "menu";
  if (path === "/users/@me/channels") return "chat";
  if (/^\/users\/\d+$/.test(path)) return "user";
  if (/^\/channels\/[^/]+\/messages$/.test(path)) return "send";
  if (/^\/channels\/[^/]+\/typing$/.test(path)) return "typing";
  if (/^\/interactions\/[^/]+\/[^/]+\/callback$/.test(path)) return "callback";
  if (path.startsWith("/webhooks/")) return "note";
  return "other";
}

class FakeSocket implements DiscordSocket {
  onmessage: DiscordSocket["onmessage"] = null;
  onclose: DiscordSocket["onclose"] = null;
  readonly url: string;
  live = true;
  identified = false;
  closedWith: number | undefined;
  readonly #received: (
    socket: FakeSocket,
    payload: Record<string, any>,
  ) => void;

  constructor(
    url: string,
    received: (socket: FakeSocket, payload: Record<string, any>) => void,
  ) {
    this.url = url;
    this.#received = received;
  }

  send(data: string): void {
    this.#received(this, JSON.parse(data) as Record<string, any>);
  }

  /** The client ends it. */
  close(code?: number): void {
    if (!this.live) return;
    this.live = false;
    this.closedWith = code;
    queueMicrotask(() => this.onclose?.({ code: code ?? 1005 }));
  }

  emit(payload: unknown): void {
    if (this.live) this.onmessage?.({ data: JSON.stringify(payload) });
  }

  /** The server ends it, or the network does. */
  drop(code = 1006): void {
    if (!this.live) return;
    this.live = false;
    this.onclose?.({ code });
  }
}

/** Discord, the part channels use: the Gateway's handshake and events, and the REST routes. */
function discord(token = TOKEN) {
  const calls: Call[] = [];
  const sockets: FakeSocket[] = [];
  const identifies: Record<string, any>[] = [];
  const resumes: Record<string, any>[] = [];
  const heartbeats: unknown[] = [];
  const log: { s: number; t: string; d: unknown }[] = [];
  const users = new Map<string, Record<string, unknown>>();
  const files = new Map<string, Uint8Array>();
  /** A route with a scripted refusal or a reply held in flight. */
  const fail = new Map<
    string,
    () => Response | Promise<Response> | Error | undefined
  >();
  const state = {
    url: "wss://gateway.discord.gg",
    resumeUrl: "wss://gateway-us-east1-b.discord.gg",
    heartbeatMs: 20,
    /** False: heartbeats get no ack. */
    ack: true,
    /** False: Identify is never answered with Ready. */
    ready: true,
    /** False: Resume is answered with an invalid session. */
    resumable: true,
    /** "refuse": a new connection is dropped before Hello. */
    connect: "ok" as "ok" | "refuse",
    /** A close code: Identify is answered with it. */
    identify: "ok" as "ok" | number,
    seq: 0,
    sessions: 0,
    session: "",
  };

  const received = (socket: FakeSocket, p: Record<string, any>): void => {
    if (p.op === 2) {
      identifies.push(p.d);
      if (p.d.token !== token) {
        queueMicrotask(() => socket.drop(4004));
        return;
      }
      if (state.identify !== "ok") {
        const code = state.identify;
        queueMicrotask(() => socket.drop(code));
        return;
      }
      if (!state.ready) return;
      state.sessions += 1;
      state.session = `sess-${state.sessions}`;
      queueMicrotask(() => {
        socket.identified = true;
        state.seq += 1;
        socket.emit({
          op: 0,
          t: "READY",
          s: state.seq,
          d: {
            session_id: state.session,
            resume_gateway_url: state.resumeUrl,
            user: { id: BOT, bot: true },
            application: { id: BOT },
          },
        });
      });
    } else if (p.op === 1) {
      heartbeats.push(p.d);
      if (state.ack) queueMicrotask(() => socket.emit({ op: 11 }));
    } else if (p.op === 6) {
      resumes.push(p.d);
      queueMicrotask(() => {
        if (!state.resumable || p.d.session_id !== state.session) {
          socket.emit({ op: 9, d: false });
          return;
        }
        socket.identified = true;
        for (const event of log.filter((entry) => entry.s > p.d.seq))
          socket.emit({ op: 0, t: event.t, s: event.s, d: event.d });
        socket.emit({ op: 0, t: "RESUMED", s: state.seq, d: {} });
      });
    }
  };

  const live = () =>
    [...sockets].reverse().find((socket) => socket.live && socket.identified);
  const dispatch = (t: string, d: unknown): void => {
    state.seq += 1;
    log.push({ s: state.seq, t, d });
    live()?.emit({ op: 0, t, s: state.seq, d });
  };
  let sent = 0;

  const gw = {
    calls,
    sockets,
    identifies,
    resumes,
    heartbeats,
    users,
    files,
    fail,
    state,
    dispatch,
    push(...messages: Record<string, unknown>[]) {
      for (const message of messages) dispatch("MESSAGE_CREATE", message);
    },
    press(id: number, from: string, data: string, messageId = "55") {
      dispatch("INTERACTION_CREATE", {
        id: snow(id),
        token: `itoken-${id}`,
        type: 3,
        channel_id: `dm-${from}`,
        user: { id: from, username: "ann" },
        data: { custom_id: data },
        message: { id: messageId },
      });
    },
    /** A person picks a command from the menu, with the words in its text box (when there are any). */
    command(
      id: number,
      from: string,
      name: string,
      text?: string,
      extra: Record<string, unknown> = {},
    ) {
      dispatch("INTERACTION_CREATE", {
        id: snow(id),
        token: `itoken-${id}`,
        type: 2,
        channel_id: `dm-${from}`,
        user: { id: from, username: "ann", global_name: "Ann" },
        data: {
          name,
          ...(text === undefined
            ? {}
            : { options: [{ name: "text", type: 3, value: text }] }),
        },
        ...extra,
      });
    },
    connect: (url: string): DiscordSocket => {
      const socket = new FakeSocket(url, received);
      sockets.push(socket);
      setTimeout(() => {
        if (state.connect === "refuse") socket.drop(1006);
        else
          socket.emit({ op: 10, d: { heartbeat_interval: state.heartbeatMs } });
      }, 0);
      return socket;
    },
    fetch: (async (url, init) => {
      const u = new URL(url);
      const path =
        u.host === "discord.com"
          ? u.pathname.replace(/^\/api\/v10/, "")
          : u.pathname;
      const route = routeOf(u.host, path);
      const raw =
        typeof init.body === "string" || init.body === undefined
          ? undefined
          : init.body;
      const body = (
        typeof init.body === "string" ? JSON.parse(init.body) : {}
      ) as Record<string, any>;
      calls.push({
        method: init.method,
        route,
        host: u.host,
        path,
        url,
        headers: init.headers,
        body,
        raw,
      });
      const failure = fail.get(route)?.();
      if (failure instanceof Error) throw failure;
      if (failure !== undefined) return failure;
      if (route === "cdn") {
        const bytes = files.get(url);
        return bytes === undefined
          ? new Response(null, { status: 404 })
          : new Response(bytes, { status: 200 });
      }
      if (
        ["gateway", "chat", "user", "send", "typing", "menu"].includes(route) &&
        init.headers.authorization !== `Bot ${token}`
      )
        return json({ message: "401: Unauthorized", code: 0 }, 401);
      if (route === "gateway") return json({ url: state.url, shards: 1 });
      if (route === "chat") return json({ id: `dm-${body.recipient_id}` });
      if (route === "menu") return json([]);
      if (route === "user") {
        const user = users.get(path.slice("/users/".length));
        return user === undefined
          ? json({ message: "Unknown User", code: 10013 }, 404)
          : json(user);
      }
      if (route === "send") {
        sent += 1;
        return json({ id: `m-${sent}` });
      }
      if (route === "typing" || route === "callback")
        return new Response(null, { status: 204 });
      return json({ id: "note" });
    }) as ChannelFetch,
    of: (route: string): Call[] => calls.filter((call) => call.route === route),
    /** What the bot said in text: the chat it went to and the words. */
    sent: (): { to: string; text: string; body: Record<string, any> }[] =>
      calls
        .filter((call) => call.route === "send" && call.raw === undefined)
        .map((call) => ({
          to: call.path.split("/")[2]!,
          text: String(call.body.content ?? ""),
          body: call.body,
        })),
  };
  return gw;
}

type Gateway = ReturnType<typeof discord>;

/** A direct text from a person. */
const dm = (
  n: number,
  from: string,
  content: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  id: snow(n),
  channel_id: `dm-${from}`,
  type: 0,
  content,
  author: { id: from, username: "ann", global_name: "Ann" },
  ...extra,
});

async function setup(
  gw: Gateway = discord(),
  tuning: Partial<ChannelsTuning> = {},
  extra: NonNullable<Parameters<typeof world>[0]> = {},
) {
  const clock = { now: 1_000_000 };
  const warnings: string[] = [];
  const w = await world({
    ...extra,
    captain: true,
    tasks: { runs: false },
    warn: (message) => warnings.push(message),
    channels: {
      fetch: gw.fetch,
      timer: false,
      now: () => clock.now,
      backoffBaseMs: 1_000,
      backoffMaxMs: 60_000,
      ...tuning,
      discord: {
        connect: gw.connect,
        longPollMs: 50,
        reconnectDelayMs: 5,
        connectTimeoutMs: 1_000,
        ...tuning.discord,
      },
    },
  });
  const { conversationId } = (await w.client.call("captain", "direct", {})) as {
    conversationId: string;
  };
  await w.watch(conversationId);
  const channels = w.host.product.channels;
  const call = async <A extends keyof ChannelArgs>(
    action: A,
    args: ChannelArgs[A],
  ) => (await w.client.call("channels", action, args)) as ChannelResults[A];
  const add = async (
    fields: Partial<ChannelArgs["add"]> = {},
  ): Promise<ChannelView> =>
    (
      await call("add", {
        platform: "discord",
        name: "My Discord",
        token: TOKEN,
        allowedSenders: [ANN],
        target: { kind: "captain" },
        enabled: true,
        ...fields,
      })
    ).channel;
  const view = (id: string): ChannelView =>
    channels.list().find((channel) => channel.id === id)!;
  const external = (id = conversationId): MessageView[] =>
    w.rows(id).filter((row) => row.data.channel !== undefined);
  const cursorOf = (id: string) =>
    w.host.db
      .query<{ cursor: string | null }, [string]>(
        "SELECT cursor FROM channel WHERE id = ?",
      )
      .get(id)!.cursor;
  async function withMembers(
    names: string[],
    fields: Partial<ChannelArgs["add"]> = {},
  ) {
    const project = await w.project();
    const agents = [];
    for (const name of names) agents.push(await w.agent(name));
    const group = await w.group(
      project.id,
      agents.map((agent) => agent.id),
      "login",
    );
    await w.watch(group.id);
    const channel = await add({
      target: { kind: "group", id: group.id },
      ...fields,
    });
    await channels.tick();
    return { agents, group, channel, project };
  }
  return {
    w,
    gw,
    clock,
    warnings,
    conversationId,
    channels,
    call,
    add,
    view,
    external,
    cursorOf,
    withMembers,
  };
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 100));
const lastLine = (row: MessageView) => row.text.split("\n").at(-1);

describe("adding a Discord channel", () => {
  it("keeps the token in no view and not in the clear in the database, and sets no gateway address", async () => {
    const t = await setup();
    const channel = await t.add({ allowedSenders: [`${ANN} `] });
    expect(channel).toMatchObject({
      platform: "discord",
      tokenSet: true,
      allowedSenders: [ANN],
    });
    expect(JSON.stringify(t.channels.list())).not.toContain(TOKEN);
    const row = t.w.host.db
      .query<{ secret: Uint8Array }, [string]>(
        "SELECT secret FROM channel WHERE id = ?",
      )
      .get(channel.id)!;
    expect(Buffer.from(row.secret).toString("latin1")).not.toContain(TOKEN);
    await expect(t.add({ baseUrl: "https://example.com" })).rejects.toThrow(
      /Discord has no gateway address/,
    );
  });

  it("refuses a token that is not a token and a sender that is not a Discord id, without repeating the token", async () => {
    const t = await setup();
    await expect(t.add({ token: "has a space SECRET" })).rejects.not.toThrow(
      /SECRET/,
    );
    await expect(t.add({ token: "has a space SECRET" })).rejects.toThrow(
      /not a Discord bot token/,
    );
    await expect(t.add({ token: "   " })).rejects.toThrow(/needs token/);
    for (const sender of [
      "12345",
      "ann#1234",
      "ann@im.wechat",
      "1234567890123456789012",
    ])
      await expect(t.add({ allowedSenders: [sender] })).rejects.toThrow(
        /not a Discord user id/,
      );
    expect(t.gw.calls).toEqual([]);
  });
});

describe("reading", () => {
  it.each(["url", "resumeUrl"] as const)(
    "refuses an unrelated Discord %s host",
    async (key) => {
      const t = await setup();
      t.gw.state[key] = "wss://gateway.discord.gg.invalid";
      const channel = await t.add();
      await t.channels.tick();
      expect(t.view(channel.id).status).toBe("error");
      expect(t.gw.sockets).toHaveLength(key === "url" ? 0 : 1);
    },
  );

  it("asks for the Gateway with the bot token and DIRECT_MESSAGES only, a standard intent", async () => {
    const t = await setup();
    const channel = await t.add();
    expect(t.view(channel.id).status).toBe("connecting");
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({
      status: "connected",
      lastError: null,
    });
    const lookup = t.gw.calls[0]!;
    expect(lookup).toMatchObject({
      method: "GET",
      path: "/gateway/bot",
      host: "discord.com",
    });
    expect(lookup.headers.authorization).toBe(`Bot ${TOKEN}`);
    expect(lookup.headers["user-agent"]).toMatch(/^DiscordBot \(/);
    expect(t.gw.sockets).toHaveLength(1);
    expect(t.gw.sockets[0]!.url).toBe(
      "wss://gateway.discord.gg/?v=10&encoding=json",
    );
    expect(t.gw.identifies).toHaveLength(1);
    expect(t.gw.identifies[0]).toMatchObject({
      token: TOKEN,
      intents: 1 << 12,
    });
    // MESSAGE_CONTENT is the privileged intent: a DM's content comes without it.
    expect(t.gw.identifies[0]!.intents & (1 << 15)).toBe(0);
    expect(t.cursorOf(channel.id)).toBe("0");
    expect(t.w.rows(t.conversationId)).toEqual([]);
  });

  it("writes a direct text with the header the host writes, and moves the read position to its id", async () => {
    const t = await setup();
    const channel = await t.add();
    await t.channels.tick();
    t.gw.push(dm(1, ANN, "plain text"));
    await t.channels.tick();
    await until(() => t.external().length === 1);
    const [row] = t.external();
    expect(row!.author).toBe("system");
    expect(row!.text).toBe(
      [`> discord · account My Discord · from "Ann"`, "", "plain text"].join(
        "\n",
      ),
    );
    expect(row!.data.channel).toMatchObject({
      channelId: channel.id,
      platform: "discord",
      senderId: ANN,
      senderName: "Ann",
    });
    expect(t.cursorOf(channel.id)).toBe(snow(1));
    expect(t.view(channel.id).lastMessageAt).not.toBeNull();
    // The message is not echoed back: all the bot says is the agent's own reply.
    await until(() => t.gw.sent().length === 1);
    await pause();
    expect(t.gw.sent().map((sent) => sent.text)).toEqual(["fake answer"]);
  });

  it("falls back to the username when there is no display name, and to the id when there is neither", async () => {
    const t = await setup();
    await t.add({ allowedSenders: [ANN, BO] });
    await t.channels.tick();
    t.gw.push(
      dm(1, ANN, "one", {
        author: { id: ANN, username: "ann", global_name: null },
      }),
      dm(2, BO, "two", { author: { id: BO } }),
    );
    await t.channels.tick();
    await until(() => t.external().length === 2);
    const [one, two] = t.external();
    expect(one!.text.split("\n")[0]).toBe(
      `> discord · account My Discord · from "ann"`,
    );
    expect(two!.text.split("\n")[0]).toBe(
      `> discord · account My Discord · from ${BO}`,
    );
  });

  it("leaves out bots, guild messages and what Discord itself writes, and writes the text that follows them", async () => {
    const t = await setup();
    await t.add();
    await t.channels.tick();
    t.gw.push(
      dm(1, ANN, "from a bot", {
        author: { id: ANN, bot: true, username: "x" },
      }),
      dm(2, ANN, "in a server", { guild_id: "777" }),
      dm(3, ANN, "a pin", { type: 6 }),
      dm(4, ANN, "", {}),
      dm(5, ANN, "the one that counts"),
    );
    await t.channels.tick();
    await until(() => t.external().length === 1);
    // Wait for the answer first: under load it can come after a fixed pause, and then there is nothing to count.
    await until(() => t.gw.sent().length > 0);
    await pause();
    expect(t.external().map(lastLine)).toEqual(["the one that counts"]);
    // Only the one text that was written is answered.
    expect(t.gw.sent().map((sent) => sent.text)).toEqual(["fake answer"]);
  });

  it("drops a sender who is not on the list, and counts it", async () => {
    const t = await setup();
    const channel = await t.add();
    await t.channels.tick();
    t.gw.push(
      dm(1, BO, "let me in", { author: { id: BO, username: "bo" } }),
      dm(2, BO, "again", { author: { id: BO } }),
    );
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({
      status: "connected",
      droppedCount: 2,
      lastMessageAt: null,
    });
    expect(t.w.rows(t.conversationId)).toEqual([]);
    expect(t.gw.sent()).toEqual([]);
  });

  it("writes a message that Discord delivers twice once, and reads the same after a restart", async () => {
    const t = await setup();
    const channel = await t.add();
    await t.channels.tick();
    t.gw.push(dm(1, ANN, "first"));
    await t.channels.tick();
    await until(() => t.external().length === 1);
    t.gw.push(dm(1, ANN, "first"));
    await t.channels.tick();
    await pause();
    expect(t.external()).toHaveLength(1);

    await t.channels.stop();
    expect(t.gw.sockets[0]!.closedWith).toBe(1000);
    t.channels.start();
    await t.channels.tick();
    expect(t.gw.identifies).toHaveLength(2);
    expect(t.cursorOf(channel.id)).toBe(snow(1));
    t.gw.push(dm(2, ANN, "second"));
    await t.channels.tick();
    await until(() => t.external().length === 2);
  });

  it("closes the connection, so the bot shows offline, when the channel is turned off or removed", async () => {
    const t = await setup();
    const channel = await t.add();
    await t.channels.tick();
    await t.call("setEnabled", { channelId: channel.id, enabled: false });
    expect(t.gw.sockets[0]!.closedWith).toBe(1000);
    await t.call("setEnabled", { channelId: channel.id, enabled: true });
    await t.channels.tick();
    expect(t.gw.sockets).toHaveLength(2);
    await t.call("remove", { channelId: channel.id });
    expect(t.gw.sockets[1]!.closedWith).toBe(1000);
  });

  it("answers /pending in the sender's direct chat and writes the command to no conversation", async () => {
    const t = await setup();
    await t.add();
    await t.channels.tick();
    t.gw.push(dm(1, ANN, "/pending"));
    await t.channels.tick();
    await until(() => t.gw.sent().length === 1);
    expect(t.gw.sent()[0]).toMatchObject({
      to: `dm-${ANN}`,
      text: "Nothing is waiting for you.",
    });
    expect(t.external()).toEqual([]);
  });
});

describe("keeping the connection", () => {
  /** A channel that is reading, with one message written so far. */
  async function reading() {
    const t = await setup();
    const channel = await t.add();
    await t.channels.tick();
    t.gw.push(dm(1, ANN, "one"));
    await t.channels.tick();
    await until(() => t.external().length === 1);
    return { t, channel };
  }
  /** Ticks until the channel has written this many messages. */
  const written = async (t: Awaited<ReturnType<typeof setup>>, n: number) =>
    await until(async () => {
      await t.channels.tick();
      return t.external().length === n;
    });

  it("resumes after a lost connection with the session and the last sequence number, and misses nothing", async () => {
    const { t } = await reading();
    const seen = t.gw.state.seq;
    t.gw.sockets[0]!.drop(1006);
    // Discord keeps what happens while the bot is away.
    t.gw.push(dm(2, ANN, "while away"));
    await until(() => t.gw.sockets.length === 2);
    expect(t.gw.sockets[1]!.url).toBe(
      "wss://gateway-us-east1-b.discord.gg/?v=10&encoding=json",
    );
    await written(t, 2);
    expect(t.gw.resumes).toEqual([
      { token: TOKEN, session_id: "sess-1", seq: seen },
    ]);
    expect(t.gw.identifies).toHaveLength(1);
    expect(lastLine(t.external()[1]!)).toBe("while away");
    expect(
      t.warnings.some((line) =>
        /closed \(code 1006\); connecting again/.test(line),
      ),
    ).toBe(true);
    expect(JSON.stringify(t.warnings)).not.toContain(TOKEN);
  });

  it("resumes when Discord asks to reconnect", async () => {
    const { t } = await reading();
    t.gw.sockets[0]!.emit({ op: 7, d: null });
    await until(() => t.gw.sockets.length === 2);
    await until(() => t.gw.resumes.length === 1);
    expect(t.gw.sockets[0]!.closedWith).toBe(4000);
    t.gw.push(dm(2, ANN, "after"));
    await written(t, 2);
    expect(t.gw.identifies).toHaveLength(1);
  });

  it("identifies again when Discord will not resume the session", async () => {
    const { t } = await reading();
    t.gw.state.resumable = false;
    t.gw.sockets[0]!.drop(1006);
    await until(() => t.gw.sockets.length === 3);
    await until(() => t.gw.identifies.length === 2);
    expect(t.gw.resumes).toHaveLength(1);
    expect(t.gw.sockets[2]!.url).toBe(
      "wss://gateway.discord.gg/?v=10&encoding=json",
    );
    t.gw.push(dm(2, ANN, "new session"));
    await written(t, 2);
    expect(t.view(t.channels.list()[0]!.id)).toMatchObject({
      status: "connected",
      lastError: null,
    });
  });

  it("heartbeats with the last sequence number, and reconnects when a heartbeat gets no ack", async () => {
    const { t } = await reading();
    await until(() => t.gw.heartbeats.includes(t.gw.state.seq));
    t.gw.state.ack = false;
    await until(() => t.gw.sockets[0]!.closedWith === 4000);
    t.gw.state.ack = true;
    await until(() => t.gw.sockets.length === 2);
    await until(() => t.gw.resumes.length === 1);
    t.gw.push(dm(2, ANN, "alive"));
    await written(t, 2);
  });

  it("reports a connection that cannot be mended, and connects again with a new session after the backoff", async () => {
    const { t, channel } = await reading();
    t.gw.state.connect = "refuse";
    t.gw.sockets[0]!.drop(1006);
    // The gateway tries a few times before it gives up, so the error comes on a later round.
    await until(async () => {
      await t.channels.tick();
      return t.view(channel.id).status === "error";
    });
    expect(t.view(channel.id)).toMatchObject({ status: "error" });
    expect(t.view(channel.id).lastError).toMatch(
      /connection lost \(code 1006\)/,
    );

    t.gw.state.connect = "ok";
    t.clock.now += 1_001;
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({
      status: "connected",
      lastError: null,
    });
    expect(t.gw.identifies).toHaveLength(2);
    t.gw.push(dm(2, ANN, "back"));
    await written(t, 2);
  });

  it("reports a first connection that never gets ready, and one that Discord closes before that", async () => {
    const t = await setup(discord(), { discord: { connectTimeoutMs: 100 } });
    const channel = await t.add();
    t.gw.state.ready = false;
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({ status: "error" });
    expect(t.view(channel.id).lastError).toMatch(/was not ready in time/);
    expect(t.gw.sockets[0]!.closedWith).toBe(1000);

    t.gw.state.ready = true;
    t.gw.state.identify = 4000;
    t.clock.now += 1_001;
    await t.channels.tick();
    expect(t.view(channel.id).lastError).toMatch(
      /closed before it was ready \(code 4000\)/,
    );

    t.gw.state.identify = "ok";
    t.clock.now += 2_001;
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({
      status: "connected",
      lastError: null,
    });
  });
});

describe("a token Discord refuses", () => {
  it("stops on a 401 until the token is replaced, without repeating either token", async () => {
    const t = await setup();
    const channel = await t.add({ token: WRONG });
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({ status: "needs_reauth" });
    expect(t.view(channel.id).lastError).toMatch(/rejected the bot token/);
    expect(JSON.stringify([t.view(channel.id), t.warnings])).not.toContain(
      "WRONGTOKEN",
    );
    expect(t.gw.sockets).toEqual([]);
    const asked = t.gw.calls.length;
    await t.channels.tick();
    expect(t.gw.calls).toHaveLength(asked);

    await t.call("update", { channelId: channel.id, token: TOKEN });
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({
      status: "connected",
      lastError: null,
    });
  });

  it("stops on the Gateway's close 4004 and does not connect again", async () => {
    const gw = discord();
    const t = await setup(gw);
    const channel = await t.add();
    gw.state.identify = 4004;
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({ status: "needs_reauth" });
    expect(t.view(channel.id).lastError).toMatch(/Gateway close 4004/);
    t.clock.now += 120_000;
    await t.channels.tick();
    expect(gw.sockets).toHaveLength(1);
    expect(JSON.stringify(t.warnings)).not.toContain(TOKEN);
  });

  it("shows a disallowed intent as an error that is retried, not as a wrong token", async () => {
    const gw = discord();
    const t = await setup(gw);
    const channel = await t.add();
    gw.state.identify = 4014;
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({ status: "error" });
    expect(t.view(channel.id).lastError).toMatch(/4014, disallowed intents/);
    gw.state.identify = "ok";
    t.clock.now += 1_001;
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({ status: "connected" });
  });
});

describe("answering back", () => {
  it("sends the agent's reply to the sender's direct chat, and mentions nobody", async () => {
    const { models } = scriptedModels(() => say("Nothing urgent today."));
    const t = await setup(discord(), {}, { models });
    await t.add();
    await t.channels.tick();
    t.gw.push(dm(1, ANN, "what is on my plate today?"));
    await t.channels.tick();
    await until(() => t.gw.sent().length === 1);
    const [sent] = t.gw.sent();
    expect(sent).toMatchObject({
      to: `dm-${ANN}`,
      text: "Nothing urgent today.",
    });
    expect(sent!.body.allowed_mentions).toEqual({ parse: [] });
    expect(sent!.body).not.toHaveProperty("components");
    const request = t.gw.of("send")[0]!;
    expect(request).toMatchObject({
      method: "POST",
      host: "discord.com",
      path: `/channels/dm-${ANN}/messages`,
    });
    expect(request.headers.authorization).toBe(`Bot ${TOKEN}`);
    await pause();
    expect(t.gw.sent()).toHaveLength(1);
  });

  it("splits a text over 2000 characters into pieces in order, and cuts nothing", async () => {
    const lines = Array.from({ length: 600 }, (_, i) => `line ${i}`).join("\n");
    const flat = "a".repeat(2000) + "b".repeat(100);
    const { models } = scriptedModels((request) =>
      say(request.last.includes("as lines") ? lines : flat),
    );
    const t = await setup(discord(), {}, { models });
    await t.add();
    await t.channels.tick();
    t.gw.push(dm(1, ANN, "one long block"));
    await t.channels.tick();
    await until(() => t.gw.sent().length === 2);
    expect(t.gw.sent().map((sent) => sent.text.length)).toEqual([2000, 100]);
    expect(
      t.gw
        .sent()
        .map((sent) => sent.text)
        .join(""),
    ).toBe(flat);

    t.gw.push(dm(2, ANN, "give it as lines"));
    await t.channels.tick();
    await until(() => t.gw.sent().length > 2);
    await pause();
    const texts = t.gw
      .sent()
      .slice(2)
      .map((sent) => sent.text);
    expect(texts.length).toBeGreaterThan(1);
    expect(texts.every((text) => text.length <= 2000)).toBe(true);
    expect(texts.join("\n")).toBe(lines);
  });

  it("keeps a refusal as the channel's error, without the token, and goes on reading", async () => {
    const { models } = scriptedModels(() => say("hello"));
    const t = await setup(discord(), {}, { models });
    const channel = await t.add();
    await t.channels.tick();
    t.gw.fail.set("send", () =>
      json({ code: 50007, message: "Cannot send messages to this user" }, 403),
    );
    t.gw.push(dm(1, ANN, "hi"));
    await t.channels.tick();
    await until(() => t.view(channel.id).lastError !== null);
    expect(t.view(channel.id).lastError).toMatch(
      /Cannot send messages to this user/,
    );
    expect(t.view(channel.id).lastError).not.toContain(TOKEN);
    expect(t.view(channel.id).status).toBe("connected");
    t.gw.fail.delete("send");
    t.gw.push(dm(2, ANN, "again"));
    await t.channels.tick();
    await until(() => t.external().length === 2);
  });

  it("waits out a rate limit the way the service does: the channel is retried after its retry_after", async () => {
    const t = await setup();
    const channel = await t.add();
    t.gw.fail.set("gateway", () =>
      json(
        {
          message: "You are being rate limited.",
          retry_after: 7.5,
          global: false,
        },
        429,
      ),
    );
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({ status: "error" });
    t.gw.fail.delete("gateway");
    await t.channels.tick();
    expect(t.view(channel.id).status).toBe("error");
    t.clock.now += 7_501;
    await t.channels.tick();
    expect(t.view(channel.id).status).toBe("connected");
  });
});

describe("showing typing", () => {
  /** Only the repeat is faked, so the beat of "typing" is ours to move and nothing else waits on a fake clock. */
  const fakeBeat = () =>
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });

  it("marks the sender's chat as typing while an agent works, every 4 seconds, and stops with the reply", async () => {
    const hold = gate();
    const { models, requests } = scriptedModels(async () => {
      await hold.opened;
      return say("done");
    });
    const gw = discord();
    gw.state.heartbeatMs = 60_000;
    const t = await setup(gw, {}, { models });
    const channel = await t.add();
    fakeBeat();
    try {
      await t.channels.tick();
      gw.push(dm(1, ANN, "think about it"));
      await t.channels.tick();
      await until(() => requests.length === 1);
      await until(() => gw.of("typing").length === 1);
      const first = gw.of("typing")[0]!;
      expect(first).toMatchObject({
        method: "POST",
        path: `/channels/dm-${ANN}/typing`,
      });
      expect(first.headers.authorization).toBe(`Bot ${TOKEN}`);
      vi.advanceTimersByTime(3_999);
      await pause();
      expect(gw.of("typing")).toHaveLength(1);
      vi.advanceTimersByTime(1);
      await until(() => gw.of("typing").length === 2);

      hold.open();
      await until(() => gw.sent().length === 1);
      await pause();
      const marks = gw.of("typing").length;
      vi.advanceTimersByTime(20_000);
      await pause();
      expect(gw.of("typing")).toHaveLength(marks);
      expect(t.view(channel.id)).toMatchObject({
        status: "connected",
        lastError: null,
      });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("deciding a task draft by buttons", () => {
  const taskCount = (t: Awaited<ReturnType<typeof setup>>) =>
    t.w.host.db
      .query<{ n: number }, []>("SELECT COUNT(*) AS n FROM task")
      .get()!.n;

  async function offered() {
    const t = await setup();
    const { agents, group, channel } = await t.withMembers(["Ada"], {
      allowedSenders: [ANN],
    });
    t.gw.push(dm(1, ANN, "/pending"));
    await t.channels.tick();
    await until(() => t.gw.sent().length === 1);
    t.w.host.product.board.draft({
      conversationId: group.id,
      agentId: agents[0]!.id,
      draft: {
        title: "Fix login",
        goal: "g",
        acceptance: "a",
        workspace: "local",
      },
    });
    await until(() => t.gw.sent().length === 2);
    const prompt = t.gw.sent()[1]!;
    const buttons = prompt.body.components[0].components as {
      type: number;
      style: number;
      label: string;
      custom_id: string;
    }[];
    return { t, prompt, buttons, channel };
  }

  it("offers a draft as one row of buttons whose data is the decision, within Discord's limits", async () => {
    const { prompt, buttons } = await offered();
    expect(prompt.to).toBe(`dm-${ANN}`);
    expect(prompt.text).toContain("Fix login");
    expect(prompt.body.components).toHaveLength(1);
    expect(prompt.body.components[0].type).toBe(1);
    expect(buttons.map((button) => [button.type, button.label])).toEqual([
      [2, "Accept"],
      [2, "Discard"],
    ]);
    for (const button of buttons) {
      expect(button.custom_id.length).toBeLessThanOrEqual(100);
      expect(button.label.length).toBeLessThanOrEqual(80);
    }
    expect(buttons[0]!.custom_id).toMatch(/:y$/);
  });

  it("makes the task when a listed sender presses Accept: edits the buttons off, and tells only them", async () => {
    const { t, buttons } = await offered();
    t.gw.press(10, ANN, buttons[0]!.custom_id, "m-2");
    await t.channels.tick();
    await until(() => t.gw.of("note").length === 1);
    expect(taskCount(t)).toBe(1);
    const [callback] = t.gw.of("callback");
    expect(callback).toMatchObject({
      method: "POST",
      path: `/interactions/${snow(10)}/itoken-10/callback`,
    });
    expect(callback!.body).toEqual({ type: 7, data: { components: [] } });
    // An interaction is answered with its own token: the bot token is not sent along.
    expect(callback!.headers).not.toHaveProperty("authorization");
    const [note] = t.gw.of("note");
    expect(note).toMatchObject({
      method: "POST",
      path: `/webhooks/${BOT}/itoken-10`,
    });
    expect(note!.body.flags).toBe(64);
    expect(note!.body.content).toContain("Accepted: #1 Fix login");
    expect(t.gw.of("note")[0]!.headers).not.toHaveProperty("authorization");
  });

  it("does not send the private decision note if the sender is removed while Discord acknowledges the press", async () => {
    const { t, buttons, channel } = await offered();
    const entered = gate();
    const release = gate();
    t.gw.fail.set("callback", () => {
      entered.open();
      return release.opened.then(() => new Response(null, { status: 204 }));
    });
    t.gw.press(10, ANN, buttons[0]!.custom_id, "m-2");
    const reading = t.channels.tick();
    try {
      await entered.opened;
      await t.call("update", { channelId: channel.id, allowedSenders: [BO] });
    } finally {
      release.open();
    }
    await reading;
    expect(taskCount(t)).toBe(1);
    expect(t.gw.of("callback")).toHaveLength(1);
    expect(t.gw.of("note")).toEqual([]);
  });

  it("does nothing for a press by someone who is not listed", async () => {
    const { t, buttons } = await offered();
    t.gw.dispatch("INTERACTION_CREATE", {
      id: snow(11),
      token: "itoken-11",
      type: 3,
      channel_id: `dm-${BO}`,
      user: { id: BO },
      data: { custom_id: buttons[0]!.custom_id },
      message: { id: "m-2" },
    });
    await t.channels.tick();
    await pause();
    expect(taskCount(t)).toBe(0);
    expect(t.gw.of("callback")).toEqual([]);
  });

  it("leaves out a press in a server", async () => {
    const { t, buttons } = await offered();
    t.gw.dispatch("INTERACTION_CREATE", {
      id: snow(13),
      token: "y",
      type: 3,
      guild_id: "777",
      member: { user: { id: ANN } },
      data: { custom_id: buttons[0]!.custom_id },
      message: { id: "m-2" },
    });
    await t.channels.tick();
    await pause();
    expect(taskCount(t)).toBe(0);
  });
});

describe("answering questions by buttons", () => {
  interface ButtonComponent {
    type: number;
    style: number;
    label: string;
    custom_id: string;
  }
  interface ActionRow {
    type: number;
    components: ButtonComponent[];
  }

  const rowsOf = (sent: { body: Record<string, unknown> }): ActionRow[] =>
    (sent.body.components as ActionRow[] | undefined) ?? [];

  it("packs a 5-option question into valid Discord button rows and delivers the clicked answer", async () => {
    const options = ["m1", "m2", "m3", "m4", "m5"];
    const { models } = scriptedModels((request) =>
      request.lastRole === "toolResult"
        ? say(`Chose: ${request.last}`)
        : call(
            "ask_user",
            {
              question: "Which model?",
              options: options.map((title) => ({ title })),
            },
            "q-5",
          ),
    );
    const t = await setup(discord(), {}, { models });
    const { group } = await t.withMembers(["Ada"], { allowedSenders: [ANN] });
    const sent = await t.w.send(group.id, "pick a model");
    await until(() => t.gw.sent().length === 1);

    const rows = rowsOf(t.gw.sent()[0]!);
    expect(rows.length).toBeLessThanOrEqual(5);
    expect(rows.map((row) => row.components.length)).toEqual([2, 2, 2]);
    const buttons = rows.flatMap((row) => row.components);
    expect(buttons.map((button) => button.label)).toEqual([
      ...options,
      "No answer",
    ]);

    t.gw.press(20, ANN, buttons[4]!.custom_id, "m-1");
    await t.channels.tick();
    await t.w.settled(group.id, sent.replies[0]!.id, ["done"]);
    expect(t.w.row(group.id, sent.replies[0]!.id)?.text).toContain("m5");
    expect(t.warnings).toEqual([]);
  });

  it("packs a 12-option question for both announcements and /pending, and answers on click", async () => {
    const options = Array.from(
      { length: 12 },
      (_, index) => `opt-${index + 1}`,
    );
    const { models } = scriptedModels((request) =>
      request.lastRole === "toolResult"
        ? say(`Chose: ${request.last}`)
        : call(
            "ask_user",
            {
              question: "Pick one of twelve",
              options: options.map((title) => ({ title })),
            },
            "q-12",
          ),
    );
    const t = await setup(discord(), {}, { models });
    const { group } = await t.withMembers(["Ada"], { allowedSenders: [ANN] });
    const sent = await t.w.send(group.id, "ask twelve");
    await until(() => t.gw.sent().length === 1);

    const announcedRows = rowsOf(t.gw.sent()[0]!);
    expect(announcedRows.map((row) => row.components.length)).toEqual([
      3, 3, 3, 3, 1,
    ]);
    expect(
      announcedRows.flatMap((row) => row.components.map((b) => b.label)),
    ).toEqual([...options, "No answer"]);

    t.gw.push(dm(21, ANN, "/pending"));
    await t.channels.tick();
    await until(() => t.gw.sent().length === 2);
    const pendingRows = rowsOf(t.gw.sent()[1]!);
    expect(pendingRows.map((row) => row.components.length)).toEqual([
      3, 3, 3, 3, 1,
    ]);

    const twelfth = pendingRows[3]!.components[2]!;
    expect(twelfth.label).toBe("opt-12");
    t.gw.press(22, ANN, twelfth.custom_id, "m-2");
    await t.channels.tick();
    await t.w.settled(group.id, sent.replies[0]!.id, ["done"]);
    expect(t.w.row(group.id, sent.replies[0]!.id)?.text).toContain("opt-12");
    expect(t.warnings).toEqual([]);
  });

  it("keeps the original row layout when a question already fits within 5 rows", async () => {
    const options = ["a", "b", "c", "d"];
    const { models } = scriptedModels((request) =>
      request.lastRole === "toolResult"
        ? say(`Chose: ${request.last}`)
        : call(
            "ask_user",
            {
              question: "Four options",
              options: options.map((title) => ({ title })),
            },
            "q-4",
          ),
    );
    const t = await setup(discord(), {}, { models });
    const { group } = await t.withMembers(["Ada"], { allowedSenders: [ANN] });
    const sent = await t.w.send(group.id, "ask four");
    await until(() => t.gw.sent().length === 1);

    const rows = rowsOf(t.gw.sent()[0]!);
    expect(rows.map((row) => row.components.length)).toEqual([1, 1, 1, 1, 1]);
    t.gw.press(23, ANN, rows[0]!.components[0]!.custom_id, "m-1");
    await t.channels.tick();
    await t.w.settled(group.id, sent.replies[0]!.id, ["done"]);
  });

  it("packs up to 25 buttons across 5 rows and refuses more than 25", async () => {
    const gw = discord();
    const http: ChannelHttp = async (url, init) => {
      const response = await gw.fetch(url, {
        method: init?.method ?? "GET",
        headers: init?.headers ?? {},
        body: init?.body,
        signal: new AbortController().signal,
      });
      const bytes = new Uint8Array(await response.arrayBuffer());
      return {
        status: response.status,
        text: new TextDecoder().decode(bytes),
        bytes,
        headers: response.headers,
      };
    };
    const adapter = createDiscordAdapter({
      connect: gw.connect,
      longPollMs: 50,
      reconnectDelayMs: 5,
      connectTimeoutMs: 1_000,
    });
    const session = await adapter.open({
      token: TOKEN,
      http,
      warn: () => {},
    });
    try {
      const make = (count: number) =>
        Array.from({ length: count }, (_, index) => [
          { label: `b${index + 1}`, data: `id:${index + 1}` },
        ]);
      await session.send(ANN, "twenty-five", make(25));
      const rows = rowsOf(gw.sent()[0]!);
      expect(rows.map((row) => row.components.length)).toEqual([5, 5, 5, 5, 5]);
      await session.send(ANN, "wide-row", [make(6).flat()]);
      expect(rowsOf(gw.sent()[1]!).map((row) => row.components.length)).toEqual(
        [2, 2, 2],
      );
      await session.send(ANN, "empty-rows", [[]]);
      expect(gw.sent()[2]!.body).not.toHaveProperty("components");
      await expect(session.send(ANN, "twenty-six", make(26))).rejects.toThrow(
        "Discord holds at most 5 rows of 5 buttons under a message",
      );
    } finally {
      session.close?.();
    }
  });
});

describe("the command menu", () => {
  const ack = "Got it. The answer comes as a message in this chat.";
  const entry = (name: string, description: string) => ({
    name,
    description,
    type: 1,
    contexts: [1],
    options: [{ type: 3, name: "text", description, required: false }],
  });
  const menu = (t: Awaited<ReturnType<typeof setup>>) =>
    t.gw.of("menu").map((put) => put.body as unknown as { name: string }[]);

  it("is set on connect for direct chats only, each command with one optional text box, with the bot token", async () => {
    const t = await setup();
    await t.add();
    await t.channels.tick();
    const [put] = t.gw.of("menu");
    expect(put).toMatchObject({
      method: "PUT",
      path: `/applications/${BOT}/commands`,
    });
    expect(put!.headers.authorization).toBe(`Bot ${TOKEN}`);
    expect(menu(t)).toEqual([
      [
        entry("help", "List what this bot can do"),
        entry("pending", "Show what is waiting for your decision in eta"),
      ],
    ]);
  });

  it("holds a command for each member of the group, and sets the menu again on a new connection", async () => {
    const t = await setup();
    const { channel } = await t.withMembers(["Ada", "Forge"]);
    expect(menu(t)[0]!.map((command) => command.name)).toEqual([
      "help",
      "pending",
      "to_ada",
      "to_forge",
    ]);
    // A connection that cannot be mended ends the session; the one opened after the backoff sets the same menu.
    t.gw.state.connect = "refuse";
    t.gw.sockets.at(-1)!.drop(1006);
    // The gateway tries a few times before it gives up, so the session ends on a later round.
    await until(async () => {
      await t.channels.tick();
      return t.view(channel.id).status === "error";
    });
    t.gw.state.connect = "ok";
    t.clock.now += 1_001;
    await t.channels.tick();
    expect(t.gw.of("menu")).toHaveLength(2);
    expect(menu(t)[1]).toEqual(menu(t)[0]);
  });

  it("leaves out a command Discord has no name for, lowercases the others, and sends each name once", async () => {
    const gw = discord();
    const warnings: string[] = [];
    const http: ChannelHttp = async (url, init = {}) => {
      const response = await gw.fetch(url, {
        method: init.method ?? "GET",
        headers: init.headers ?? {},
        body: init.body,
        signal: new AbortController().signal,
      });
      const bytes = new Uint8Array(await response.arrayBuffer());
      return {
        status: response.status,
        text: new TextDecoder().decode(bytes),
        bytes,
        headers: response.headers,
      };
    };
    const session = await createDiscordAdapter({
      connect: gw.connect,
      longPollMs: 50,
      reconnectDelayMs: 5,
      connectTimeoutMs: 1_000,
    }).open({
      token: TOKEN,
      baseUrl: undefined,
      cursor: null,
      http,
      warn: (message) => warnings.push(message),
    });
    await session.setCommands([
      { name: "Help", description: "One" },
      { name: "has space", description: "Two" },
      { name: "help", description: "Three" },
      { name: "x".repeat(33), description: "Four" },
      { name: "ok_1", description: "y".repeat(150) },
    ]);
    const [put] = gw.of("menu");
    const sent = put!.body as unknown as {
      name: string;
      description: string;
    }[];
    expect(sent.map((command) => command.name)).toEqual(["help", "ok_1"]);
    expect(sent[1]!.description).toHaveLength(100);
    expect(warnings).toHaveLength(2);
    expect(warnings.join("\n")).not.toContain(TOKEN);
    session.close?.();
  });

  it("is a command from a listed sender, answered with a note only they see, and the real answer is a message", async () => {
    const t = await setup();
    await t.add();
    await t.channels.tick();
    t.gw.command(20, ANN, "pending");
    await t.channels.tick();
    await until(
      () => t.gw.sent().length === 1 && t.gw.of("callback").length === 1,
    );
    const [callback] = t.gw.of("callback");
    expect(callback).toMatchObject({
      method: "POST",
      path: `/interactions/${snow(20)}/itoken-20/callback`,
    });
    expect(callback!.body).toEqual({
      type: 4,
      data: { content: ack, flags: 64 },
    });
    // The interaction's own token is the credential: the bot token is not sent along.
    expect(callback!.headers).not.toHaveProperty("authorization");
    expect(t.gw.sent()[0]).toMatchObject({
      to: `dm-${ANN}`,
      text: "Nothing is waiting for you.",
    });
    expect(t.external()).toEqual([]);
  });

  it("answers the note in the channel's language", async () => {
    const t = await setup();
    await t.add({ language: "zh" });
    await t.channels.tick();
    t.gw.command(21, ANN, "pending");
    await t.channels.tick();
    await until(() => t.gw.of("callback").length === 1);
    expect(t.gw.of("callback")[0]!.body.data.content).toBe(
      "收到,回复会以消息发在这个聊天里。",
    );
  });

  it("carries the words of the text box as the command's arguments, like `/to_forge words` typed", async () => {
    const { models } = scriptedModels(() => say("on it"));
    const t = await setup(discord(), {}, { models });
    const { agents, group } = await t.withMembers(["Ada", "Forge"]);
    t.gw.command(22, ANN, "to_forge", "  fix the login ");
    await t.channels.tick();
    await until(() => t.external(group.id).length === 1);
    const [row] = t.external(group.id);
    expect(lastLine(row!)).toBe("fix the login");
    expect(row!.mentions).toEqual([agents[1]!.id]);
    expect(row!.data.channel).toMatchObject({ senderId: ANN });
    expect(t.gw.of("callback")).toHaveLength(1);
    // With no words the command is answered with its usage and nothing is written.
    t.gw.command(23, ANN, "to_forge");
    await t.channels.tick();
    await until(() =>
      t.gw.sent().some((sent) => sent.text.includes("/to_forge")),
    );
    expect(t.external(group.id)).toHaveLength(1);
  });

  it("leaves out a sender who is not listed, a command in a server and one from a bot", async () => {
    const t = await setup();
    const channel = await t.add();
    await t.channels.tick();
    t.gw.command(30, BO, "pending");
    t.gw.command(31, ANN, "pending", undefined, { guild_id: "777" });
    t.gw.command(32, ANN, "pending", undefined, {
      user: { id: ANN, bot: true },
    });
    await t.channels.tick();
    await pause();
    expect(t.gw.of("callback")).toEqual([]);
    expect(t.gw.sent()).toEqual([]);
    expect(t.view(channel.id).droppedCount).toBe(1);
  });

  it("keeps the connection when the menu cannot be set, warns without the token, and still reads typed commands", async () => {
    const t = await setup();
    t.gw.fail.set("menu", () =>
      json({ code: 30032, message: "Maximum number of commands reached" }, 400),
    );
    const channel = await t.add();
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({
      status: "connected",
      lastError: null,
    });
    expect(t.warnings.join("\n")).toMatch(
      /command menu was not set: Discord command menu failed \(HTTP 400, code 30032\)/,
    );
    expect(JSON.stringify([t.view(channel.id), t.warnings])).not.toContain(
      "SECRET0123",
    );
    t.gw.push(dm(1, ANN, "/pending"));
    await t.channels.tick();
    await until(() => t.gw.sent().length === 1);
  });

  it("is the channel's wrong-token error when Discord refuses the token for the menu, and the connection is closed", async () => {
    const t = await setup();
    t.gw.fail.set("menu", () => json({ message: "401: Unauthorized" }, 401));
    const channel = await t.add();
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({ status: "needs_reauth" });
    expect(t.view(channel.id).lastError).toMatch(/rejected the bot token/);
    expect(JSON.stringify([t.view(channel.id), t.warnings])).not.toContain(
      "SECRET0123",
    );
    expect(t.gw.sockets.every((socket) => !socket.live)).toBe(true);
  });
});

describe("pictures and files", () => {
  const URL = "https://cdn.discordapp.com/attachments/1/2/cat.png?ex=1";

  it("writes a picture a listed sender sent, with the caption, an attachment and data.channel", async () => {
    const t = await setup();
    await t.add();
    await t.channels.tick();
    t.gw.files.set(URL, PNG);
    t.gw.push(
      dm(1, ANN, "look", {
        attachments: [
          {
            filename: "cat.png",
            content_type: "image/png",
            size: PNG.length,
            url: URL,
          },
        ],
      }),
    );
    await t.channels.tick();
    await until(() => t.external().length === 1);
    const [row] = t.external();
    expect(lastLine(row!)).toBe("look");
    expect(row!.data.attachments).toEqual([
      {
        id: expect.any(String),
        name: "cat.png",
        contentType: "image/png",
        size: PNG.length,
      },
    ]);
    // The picture's address holds no token, and none was sent to fetch it.
    const fetched = t.gw.of("cdn");
    expect(fetched).toHaveLength(1);
    expect(fetched[0]!.headers).not.toHaveProperty("authorization");
  });

  it("leaves out an attachment that is not a picture, and a message with nothing else", async () => {
    const t = await setup();
    await t.add();
    await t.channels.tick();
    t.gw.push(
      dm(1, ANN, "", {
        attachments: [
          {
            filename: "a.pdf",
            content_type: "application/pdf",
            size: 4,
            url: URL,
          },
        ],
      }),
    );
    await t.channels.tick();
    await pause();
    expect(t.external()).toEqual([]);
    expect(t.gw.of("cdn")).toEqual([]);
  });

  it("uploads a file an agent sends to the sender's direct chat, with the caption as text", async () => {
    const t = await setup();
    const { group, channel } = await t.withMembers(["Ada"]);
    t.gw.push(dm(1, ANN, "hello"));
    await t.channels.tick();
    await until(() => t.external(group.id).length === 1);
    const outcome = await t.channels.sendFile(
      { kind: "group", id: group.id },
      { channelId: channel.id, senderId: ANN },
      { name: "chart.png", contentType: "image/png", bytes: PNG },
      "the chart",
    );
    expect(outcome).toEqual({ sent: true, via: "Discord" });
    const upload = t.gw.of("send").find((call) => call.raw !== undefined)!;
    expect(upload.path).toBe(`/channels/dm-${ANN}/messages`);
    expect(upload.headers["content-type"]).toMatch(
      /^multipart\/form-data; boundary=/,
    );
    const text = Buffer.from(upload.raw!).toString("latin1");
    expect(text).toContain('name="payload_json"');
    expect(text).toContain(
      '{"content":"the chart","allowed_mentions":{"parse":[]}}',
    );
    expect(text).toContain('name="files[0]"; filename="chart.png"');
    expect(text).toContain("PNG");
    expect(text).not.toContain(TOKEN);
  });

  it("refuses a file over 25 MB before any request, and says so", async () => {
    const t = await setup();
    const { group, channel } = await t.withMembers(["Ada"]);
    t.gw.push(dm(1, ANN, "hello"));
    await t.channels.tick();
    await until(() => t.external(group.id).length === 1);
    const before = t.gw.calls.length;
    const outcome = await t.channels.sendFile(
      { kind: "group", id: group.id },
      { channelId: channel.id, senderId: ANN },
      {
        name: "big.bin",
        contentType: "application/octet-stream",
        bytes: new Uint8Array(26 * 1024 * 1024),
      },
      "",
    );
    expect(outcome).toMatchObject({ sent: false, failed: true });
    expect(JSON.stringify(outcome)).toMatch(/25 MB/);
    expect(t.gw.calls).toHaveLength(before);
  });
});

describe("a sender's picture and name", () => {
  const CDN_URL = `https://cdn.discordapp.com/avatars/${ANN}/abc123.png?size=64`;

  async function known() {
    const gw = discord();
    gw.users.set(ANN, {
      id: ANN,
      username: "ann",
      global_name: "Ann Lee",
      avatar: "abc123",
    });
    gw.users.set(BO, {
      id: BO,
      username: "bo",
      global_name: null,
      avatar: null,
    });
    gw.files.set(CDN_URL, PNG);
    const t = await setup(gw);
    const channel = await t.add({
      enabled: false,
      allowedSenders: [ANN, BO, CY],
    });
    const ask = async (senderId: string) =>
      await t.call("senderAvatar", { channelId: channel.id, senderId });
    return { t, ask };
  }

  it("is the avatar from the CDN as a data URL with no token in it, and the display name", async () => {
    const { t, ask } = await known();
    const face = await ask(ANN);
    expect(face.name).toBe("Ann Lee");
    expect(face.image).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
    expect(JSON.stringify(face)).not.toContain(TOKEN);
    expect(t.gw.of("user")[0]!.path).toBe(`/users/${ANN}`);
    expect(t.gw.of("cdn")[0]!.url).toBe(CDN_URL);
    expect(t.gw.of("cdn")[0]!.headers).not.toHaveProperty("authorization");
  });

  it("is the username with no picture for a user who has no avatar, and nothing for one Discord does not know", async () => {
    const { t, ask } = await known();
    expect(await ask(BO)).toMatchObject({ name: "bo", image: null });
    expect(await ask(CY)).toMatchObject({ name: null, image: null });
    expect(t.warnings).toEqual([]);
  });
});

/** A Telegram bot behind the Bot API's address: reads the updates it was given, and keeps what it sent. */
function bot(token = "123456:TG-token_abc") {
  const updates: { update_id: number; message: unknown }[] = [];
  const said: { chat_id: number; text: string }[] = [];
  /** The files sent: the method and the chat, read from the form. */
  const files: { method: string; chat_id: string }[] = [];
  return {
    updates,
    said,
    files,
    token,
    fetch: (async (url, init) => {
      const method = /\/bot[^/]+\/(\w+)$/.exec(url)![1]!;
      const params = JSON.parse(
        typeof init.body === "string" ? init.body : "{}",
      ) as Record<string, any>;
      const ok = (result: unknown) =>
        new Response(JSON.stringify({ ok: true, result }), { status: 200 });
      if (method === "getMe") return ok({ id: 999, is_bot: true });
      if (method === "getUpdates")
        return ok(
          updates.filter(
            (update) => update.update_id >= Number(params.offset ?? 0),
          ),
        );
      if (method === "sendMessage") {
        said.push({ chat_id: params.chat_id, text: params.text });
        return ok({ message_id: said.length });
      }
      if (method === "sendPhoto" || method === "sendDocument")
        files.push({
          method,
          chat_id:
            /name="chat_id"\r\n\r\n(\d+)/.exec(
              typeof init.body === "string" || init.body === undefined
                ? ""
                : Buffer.from(init.body).toString("latin1"),
            )?.[1] ?? "",
        });
      return ok(true);
    }) as ChannelFetch,
  };
}

describe("server channels", () => {
  /** A text in a server channel. It mentions the bot unless `extra` says otherwise. */
  const guild = (
    n: number,
    from: string,
    content: string,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    id: snow(n),
    channel_id: "chan-1",
    guild_id: "777",
    type: 0,
    content,
    author: { id: from, username: "ann", global_name: "Ann" },
    member: { nick: "Annie" },
    mentions: [{ id: BOT, bot: true }],
    ...extra,
  });
  /** A menu command or a button press in a server: the user is in `member`, not at the top. */
  const inServer = (from: string, extra: Record<string, unknown> = {}) => ({
    guild_id: "777",
    channel_id: "chan-1",
    user: undefined,
    member: { user: { id: from, username: "ann", global_name: "Ann" } },
    ...extra,
  });
  const taskCount = (t: Awaited<ReturnType<typeof setup>>) =>
    t.w.host.db
      .query<{ n: number }, []>("SELECT COUNT(*) AS n FROM task")
      .get()!.n;

  async function on(
    gw: Gateway = discord(),
    extra: NonNullable<Parameters<typeof world>[0]> = {},
  ) {
    const t = await setup(gw, {}, extra);
    const channel = await t.add({ guilds: true });
    await t.channels.tick();
    return { t, channel };
  }

  it("is off unless it is turned on: only DIRECT_MESSAGES, commands for direct chats, and a mention in a server is left out", async () => {
    const t = await setup();
    const channel = await t.add();
    expect(channel.guilds).toBe(false);
    await t.channels.tick();
    expect(t.gw.identifies[0]!.intents).toBe(1 << 12);
    expect(t.gw.of("menu")[0]!.body).toSatisfy((menu: unknown) =>
      (menu as { contexts: number[] }[]).every(
        (entry) => entry.contexts.length === 1 && entry.contexts[0] === 1,
      ),
    );
    t.gw.push(guild(1, ANN, `<@${BOT}> hello`), guild(2, BO, "<@x> no"));
    await t.channels.tick();
    await pause();
    expect(t.w.rows(t.conversationId)).toEqual([]);
    expect(t.gw.sent()).toEqual([]);
    expect(t.view(channel.id).droppedCount).toBe(0);
  });

  it("asks for server messages and their content, and has the commands in servers too, when it is on", async () => {
    const { t, channel } = await on();
    expect(t.view(channel.id)).toMatchObject({
      guilds: true,
      status: "connected",
    });
    expect(t.gw.identifies[0]!.intents).toBe((1 << 12) | (1 << 9) | (1 << 15));
    const [put] = t.gw.of("menu");
    expect(put!.body).toSatisfy(
      (menu: unknown) =>
        (menu as unknown[]).length > 0 &&
        (menu as { contexts: number[] }[]).every(
          (entry) =>
            entry.contexts.length === 2 &&
            entry.contexts[0] === 0 &&
            entry.contexts[1] === 1,
        ),
    );
  });

  it("turns on only for a platform that has server channels, and connects again when it is changed", async () => {
    const t = await setup();
    await expect(
      t.call("add", {
        platform: "telegram",
        name: "TG",
        token: "123456:TG-token_abc",
        allowedSenders: ["42"],
        target: { kind: "captain" },
        guilds: true,
        enabled: false,
      }),
    ).rejects.toThrow(/no server channels/);
    const channel = await t.add();
    await t.channels.tick();
    expect(t.gw.sockets).toHaveLength(1);
    await t.call("update", { channelId: channel.id, guilds: true });
    await t.channels.tick();
    expect(t.view(channel.id).guilds).toBe(true);
    expect(t.gw.sockets).toHaveLength(2);
    expect(t.gw.identifies[1]!.intents & (1 << 15)).toBe(1 << 15);
  });

  it("writes a text that mentions the bot, without the mention, and answers in that channel and not in a direct chat", async () => {
    const { models } = scriptedModels(() => say("Nothing urgent today."));
    const { t, channel } = await on(discord(), { models });
    t.gw.push(guild(1, ANN, `<@${BOT}> what is on my plate?`));
    await t.channels.tick();
    await until(() => t.external().length === 1);
    const [row] = t.external();
    expect(row!.text).toBe(
      [
        `> discord · account My Discord · in a server channel · from "Annie"`,
        "",
        "what is on my plate?",
      ].join("\n"),
    );
    expect(row!.data.channel).toMatchObject({
      channelId: channel.id,
      senderId: ANN,
      senderName: "Annie",
      chat: "chan-1",
    });
    await until(() => t.gw.sent().length === 1);
    await pause();
    const [sent] = t.gw.sent();
    expect(sent).toMatchObject({
      to: "chan-1",
      text: "Nothing urgent today.",
    });
    expect(sent!.body.allowed_mentions).toEqual({ parse: [] });
    expect(t.gw.sent()).toHaveLength(1);
    // The sender's direct chat was never needed.
    expect(t.gw.of("chat")).toEqual([]);
  });

  it("names the sender by nickname, else display name, else username, and cuts the nickname form of the mention too", async () => {
    const { t } = await on();
    t.gw.push(
      guild(1, ANN, `hey <@!${BOT}> one`, { member: {} }),
      guild(2, ANN, `<@${BOT}> two`, {
        member: {},
        author: { id: ANN, username: "ann", global_name: null },
      }),
    );
    await t.channels.tick();
    await until(() => t.external().length === 2);
    const [one, two] = t.external();
    expect(one!.text.split("\n")[0]).toBe(
      `> discord · account My Discord · in a server channel · from "Ann"`,
    );
    expect(one!.text.split("\n").slice(2).join("\n")).toBe("hey  one");
    expect(two!.text.split("\n")[0]).toBe(
      `> discord · account My Discord · in a server channel · from "ann"`,
    );
  });

  it("reads a command after the mention, and answers it in that channel", async () => {
    const { t } = await on();
    t.gw.push(guild(1, ANN, `<@${BOT}> /help`));
    await t.channels.tick();
    await until(() => t.gw.sent().length === 1);
    expect(t.gw.sent()[0]).toMatchObject({ to: "chan-1" });
    expect(t.gw.sent()[0]!.text).toContain("/pending");
    expect(t.external()).toEqual([]);
  });

  it("leaves out a server text that does not mention the bot, and does not count it as dropped", async () => {
    const { t, channel } = await on();
    t.gw.push(
      guild(1, ANN, "just talking", { mentions: [] }),
      guild(2, BO, "talking too", {
        mentions: [{ id: CY }],
        author: { id: BO },
      }),
      guild(3, ANN, `<@${BOT}> the one that counts`),
    );
    await t.channels.tick();
    await until(() => t.external().length === 1);
    await until(() => t.gw.sent().length > 0);
    await pause();
    expect(t.external().map(lastLine)).toEqual(["the one that counts"]);
    expect(t.gw.sent().map((sent) => sent.text)).toEqual(["fake answer"]);
    expect(t.view(channel.id).droppedCount).toBe(0);
  });

  it("drops a mention from a sender who is not on the list, counts it, and says nothing", async () => {
    const { t, channel } = await on();
    t.gw.push(
      guild(1, BO, `<@${BOT}> let me in`, {
        author: { id: BO, username: "bo" },
      }),
    );
    await t.channels.tick();
    await pause();
    expect(t.view(channel.id)).toMatchObject({
      droppedCount: 1,
      lastMessageAt: null,
    });
    expect(t.w.rows(t.conversationId)).toEqual([]);
    expect(t.gw.sent()).toEqual([]);
    expect(t.gw.of("chat")).toEqual([]);
  });

  it("answers a menu command from a server in that server, for a listed sender and not for anyone else", async () => {
    const { t, channel } = await on();
    t.gw.command(40, ANN, "pending", undefined, inServer(ANN));
    await t.channels.tick();
    await until(
      () => t.gw.sent().length === 1 && t.gw.of("callback").length === 1,
    );
    expect(t.gw.sent()[0]).toMatchObject({
      to: "chan-1",
      text: "Nothing is waiting for you.",
    });
    expect(t.gw.of("callback")[0]).toMatchObject({
      path: `/interactions/${snow(40)}/itoken-40/callback`,
    });
    t.gw.command(41, BO, "pending", undefined, inServer(BO));
    await t.channels.tick();
    await pause();
    expect(t.gw.of("callback")).toHaveLength(1);
    expect(t.gw.sent()).toHaveLength(1);
    expect(t.view(channel.id).droppedCount).toBe(1);
  });

  it("offers buttons in the channel that asked, and a listed sender's press there decides, while anyone else's does not", async () => {
    const t = await setup();
    const { agents, group } = await t.withMembers(["Ada"], {
      allowedSenders: [ANN],
      guilds: true,
    });
    t.w.host.product.board.draft({
      conversationId: group.id,
      agentId: agents[0]!.id,
      draft: {
        title: "Fix login",
        goal: "g",
        acceptance: "a",
        workspace: "local",
      },
    });
    // The offer to every listed sender is for their direct chats.
    await until(() => t.gw.sent().length === 1);
    expect(t.gw.sent()[0]!.to).toBe(`dm-${ANN}`);
    t.gw.push(guild(1, ANN, `<@${BOT}> /pending`));
    await t.channels.tick();
    await until(() => t.gw.sent().length === 2);
    const prompt = t.gw.sent()[1]!;
    expect(prompt.to).toBe("chan-1");
    const id = prompt.body.components[0].components[0].custom_id as string;

    const press = (n: number, from: string) =>
      t.gw.dispatch("INTERACTION_CREATE", {
        id: snow(n),
        token: `itoken-${n}`,
        type: 3,
        ...inServer(from),
        data: { custom_id: id },
        message: { id: "m-2" },
      });
    press(50, BO);
    await t.channels.tick();
    await pause();
    expect(taskCount(t)).toBe(0);
    expect(t.gw.of("callback")).toEqual([]);

    press(51, ANN);
    await t.channels.tick();
    await until(() => t.gw.of("note").length === 1);
    expect(taskCount(t)).toBe(1);
    expect(t.gw.of("callback")[0]).toMatchObject({
      path: `/interactions/${snow(51)}/itoken-51/callback`,
    });
    expect(t.gw.of("note")[0]).toMatchObject({
      path: `/webhooks/${BOT}/itoken-51`,
    });
  });

  it("shows typing in the channel that asked, and not in a direct chat", async () => {
    const hold = gate();
    const { models, requests } = scriptedModels(async () => {
      await hold.opened;
      return say("done");
    });
    const gw = discord();
    gw.state.heartbeatMs = 60_000;
    const t = await setup(gw, {}, { models });
    await t.add({ guilds: true });
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      await t.channels.tick();
      gw.push(guild(1, ANN, `<@${BOT}> think about it`));
      await t.channels.tick();
      await until(() => requests.length === 1);
      await until(() => gw.of("typing").length === 1);
      expect(gw.of("typing")[0]).toMatchObject({
        method: "POST",
        path: "/channels/chan-1/typing",
      });
      vi.advanceTimersByTime(4_000);
      await until(() => gw.of("typing").length === 2);
      expect(
        gw
          .of("typing")
          .every((mark) => mark.path === "/channels/chan-1/typing"),
      ).toBe(true);
      hold.open();
      await until(() => gw.sent().length === 1);
      expect(gw.sent()[0]!.to).toBe("chan-1");
      expect(gw.of("chat")).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  /** A group working in a directory with these files, a channel for the listed sender writing there, and a model that makes these calls in turn. */
  async function filed(
    steps: ReturnType<typeof say>[],
    files: Record<string, Uint8Array | string>,
    fields: Partial<ChannelArgs["add"]> = {},
  ) {
    const results: string[] = [];
    let next = 0;
    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") results.push(request.last);
      return steps[Math.min(next++, steps.length - 1)]!;
    });
    const t = await setup(discord(), {}, { models });
    const dir = await tempDir("eta-project-");
    for (const [name, content] of Object.entries(files))
      await writeFile(join(dir, name), content);
    const project = await t.w.project({ path: dir });
    const ada = await t.w.agent("Ada");
    const group = await t.w.group(project.id, [ada.id], "login");
    await t.w.watch(group.id);
    const channel = await t.add({
      target: { kind: "group", id: group.id },
      guilds: true,
      ...fields,
    });
    await t.channels.tick();
    return { t, results, channel };
  }
  const uploads = (t: Awaited<ReturnType<typeof setup>>) =>
    t.gw.of("send").filter((sent) => sent.raw !== undefined);
  const sentPaths = (t: Awaited<ReturnType<typeof setup>>) =>
    t.gw.of("send").map((sent) => sent.path);

  it("sends a picture and a plain file an agent makes for a server-triggered turn to the channel that asked, not to a direct chat, and says so", async () => {
    const { t, results } = await filed(
      [
        call("send_file", { path: "chart.png", caption: "the chart" }),
        call("send_file", { path: "notes.txt" }),
        say("Here."),
      ],
      { "chart.png": PNG, "notes.txt": "some notes" },
    );
    t.gw.push(guild(1, ANN, `<@${BOT}> show me`));
    await t.channels.tick();
    await until(() => t.gw.of("send").length === 3 && results.length === 2);
    expect(sentPaths(t)).toEqual(
      Array.from({ length: 3 }).fill("/channels/chan-1/messages"),
    );
    expect(t.gw.of("chat")).toEqual([]);
    const [picture, plain] = uploads(t).map((sent) =>
      Buffer.from(sent.raw!).toString("latin1"),
    );
    expect(picture).toContain(
      '{"content":"the chart","allowed_mentions":{"parse":[]}}',
    );
    expect(picture).toContain('name="files[0]"; filename="chart.png"');
    expect(plain).toContain('{"allowed_mentions":{"parse":[]}}');
    expect(plain).toContain('name="files[0]"; filename="notes.txt"');
    expect(plain).toContain("some notes");
    for (const result of results) {
      expect(result).toContain(
        "Also sent to the channel it came from on Discord.",
      );
      expect(result).not.toContain("direct chat");
      expect(result).not.toContain(TOKEN);
    }
  });

  it("still sends a file an agent makes for a turn started in a direct chat to that direct chat, with the channel's switch on", async () => {
    const { t, results } = await filed(
      [call("send_file", { path: "chart.png" }), say("Here.")],
      { "chart.png": PNG },
    );
    t.gw.push(dm(1, ANN, "show me"));
    await t.channels.tick();
    await until(() => t.gw.of("send").length === 2 && results.length === 1);
    expect(sentPaths(t)).toEqual(
      Array.from({ length: 2 }).fill(`/channels/dm-${ANN}/messages`),
    );
    expect(results[0]).toContain(
      "Also sent to the sender's direct chat on Discord.",
    );
  });

  it("does not send a file that reached the channel to that sender's direct chat again, with mirror on", async () => {
    const { t, results } = await filed(
      [call("send_file", { path: "chart.png" }), say("Here.")],
      { "chart.png": PNG },
      { mirror: true },
    );
    t.gw.push(guild(1, ANN, `<@${BOT}> show me`));
    await t.channels.tick();
    await until(() => t.gw.of("send").length === 2 && results.length === 1);
    await pause();
    expect(sentPaths(t)).toEqual(
      Array.from({ length: 2 }).fill("/channels/chan-1/messages"),
    );
    expect(uploads(t)).toHaveLength(1);
    expect(t.gw.of("chat")).toEqual([]);
    expect(results[0]).toContain("Also sent to the channel it came from");
    expect(results[0]).not.toContain("Mirrored");
  });

  it("never redirects a revoked group file or reply to the originator's DM, but still mirrors to other listed senders", async () => {
    const { t, results, channel } = await filed(
      [call("send_file", { path: "chart.png" }), say("Here.")],
      { "chart.png": PNG },
      { mirror: true, allowedSenders: [ANN, BO] },
    );
    const entered = gate();
    const release = gate();
    t.gw.fail.set("send", () => {
      if (t.gw.calls.at(-1)?.body.content !== "already sending") return;
      entered.open();
      return release.opened.then(() => json({ id: "previous" }));
    });
    const busy = t.channels.push(
      channel.target,
      { channelId: channel.id, senderId: BO },
      "already sending",
    );
    await entered.opened;
    const files = vi.spyOn(t.channels, "sendFile");
    try {
      t.gw.push(guild(1, ANN, `<@${BOT}> show me`));
      await t.channels.tick();
      // The real send_file tool has queued the file behind the previous provider operation.
      await until(() => files.mock.calls.length === 1);
      await t.call("update", { channelId: channel.id, guilds: false });
      await t.channels.tick();
    } finally {
      release.open();
      files.mockRestore();
    }
    await busy;
    await until(() => t.gw.sent().some(({ text }) => text === "Here."));
    expect(sentPaths(t)).toEqual(
      Array.from({ length: 3 }).fill(`/channels/dm-${BO}/messages`),
    );
    expect(uploads(t)).toHaveLength(1);
    expect(results[0]).toContain("Not sent to the chat app");
    expect(results[0]).toContain("Mirrored to 1 chat account.");
  });

  it("falls back to a mirrored DM when Discord refuses the text in a still-authorized room", async () => {
    const { t } = await filed([say("Here.")], {}, { mirror: true });
    t.gw.fail.set("send", () =>
      t.gw.calls.at(-1)?.path === "/channels/chan-1/messages"
        ? json({ code: 50013, message: "Missing Permissions" }, 403)
        : undefined,
    );
    t.gw.push(guild(1, ANN, `<@${BOT}> say something`));
    await t.channels.tick();
    await until(() => t.gw.sent().some(({ to }) => to === `dm-${ANN}`));
    expect(t.gw.sent().map(({ to, text }) => [to, text])).toEqual([
      ["chan-1", "Here."],
      [`dm-${ANN}`, "Here."],
    ]);
  });

  it("tells the agent a refusal of the channel's upload (the bot may not attach files there), and the mirror sends the file to the sender's direct chat instead", async () => {
    const { t, results, channel } = await filed(
      [call("send_file", { path: "chart.png" }), say("Here.")],
      { "chart.png": PNG },
      { mirror: true },
    );
    t.gw.fail.set("send", () => {
      const last = t.gw.calls.at(-1)!;
      return last.raw !== undefined && last.path === "/channels/chan-1/messages"
        ? json({ code: 50013, message: "Missing Permissions" }, 403)
        : undefined;
    });
    t.gw.push(guild(1, ANN, `<@${BOT}> show me`));
    await t.channels.tick();
    await until(() => results.length === 1);
    await until(() => t.gw.of("send").length === 3);
    expect(sentPaths(t)).toEqual([
      "/channels/chan-1/messages",
      `/channels/dm-${ANN}/messages`,
      "/channels/chan-1/messages",
    ]);
    expect(t.gw.of("send").map((sent) => sent.raw !== undefined)).toEqual([
      true,
      true,
      false,
    ]);
    expect(results[0]).toContain(
      "Not sent to the chat app: Discord send file failed (HTTP 403, code 50013): Missing Permissions.",
    );
    expect(results[0]).toContain("Mirrored to 1 chat account.");
    expect(results[0]).not.toContain(TOKEN);
    expect(
      t.warnings.some(
        (warning) =>
          warning.includes("sending a file failed") &&
          warning.includes("Missing Permissions"),
      ),
    ).toBe(true);
    expect(t.warnings.join("\n")).not.toContain(TOKEN);
    // The channel goes on: the file in the direct chat and the text in the channel went through.
    expect(t.view(channel.id)).toMatchObject({ status: "connected" });
  });

  it("shows a disallowed intent as the missing Message Content Intent, and tries again after the backoff", async () => {
    const gw = discord();
    const t = await setup(gw);
    const channel = await t.add({ guilds: true });
    gw.state.identify = 4014;
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({ status: "error" });
    expect(t.view(channel.id).lastError).toMatch(/Message Content Intent/);
    expect(t.view(channel.id).lastError).toMatch(/Developer Portal/);
    expect(gw.identifies).toHaveLength(1);
    gw.state.identify = "ok";
    t.clock.now += 1_001;
    await t.channels.tick();
    expect(t.view(channel.id)).toMatchObject({
      status: "connected",
      lastError: null,
    });
  });
});

describe("mirroring a conversation between a Discord account and a Telegram bot", () => {
  async function both(fields: Partial<ChannelArgs["add"]> = {}) {
    const tg = bot();
    const gw = discord();
    const { models } = scriptedModels(() => say("on it"));
    const joined = {
      ...gw,
      fetch: ((url: string, init: never) =>
        url.startsWith("https://api.telegram.org")
          ? tg.fetch(url, init)
          : gw.fetch(url, init)) as ChannelFetch,
    };
    const t = await setup(joined as Gateway, {}, { models });
    const { group, channel } = await t.withMembers(["Ada"], {
      mirror: true,
      ...fields,
    });
    await t.call("add", {
      platform: "telegram",
      name: "TG",
      token: tg.token,
      allowedSenders: ["42", "43"],
      target: { kind: "group", id: group.id },
      mirror: true,
      enabled: true,
    });
    await t.channels.tick();
    return { t, tg, gw, group, channel };
  }
  const tgText = (id: number, from: number, text: string) => ({
    update_id: id,
    message: {
      from: { id: from, is_bot: false, first_name: "Tom" },
      chat: { type: "private" },
      text,
    },
  });
  const texts = (items: { text: string }[]) => items.map((item) => item.text);

  it("sends words across once, with no echo to the channel they came from and no loop", async () => {
    const { t, tg, gw, group } = await both();
    gw.push(dm(1, ANN, "hello"));
    await t.channels.tick();
    await until(() => gw.sent().length === 1);
    await pause();
    const [dc, tgs] = [gw.sent().length, tg.said.length];

    tg.updates.push(tgText(1, 42, "hi from Telegram"));
    await t.channels.tick();
    await until(
      () => gw.sent().length === dc + 2 && tg.said.length === tgs + 2,
    );
    await pause();
    expect(gw.sent()).toHaveLength(dc + 2);
    expect(tg.said).toHaveLength(tgs + 2);
    const heard = texts(gw.sent().slice(dc));
    expect(heard).toContain("on it");
    expect(heard.find((text) => text !== "on it")).toMatch(
      /^.+ \(Telegram\):\nhi from Telegram$/,
    );
    expect(gw.sent().every((sent) => sent.to === `dm-${ANN}`)).toBe(true);

    const [dc2, tgs2] = [gw.sent().length, tg.said.length];
    gw.push(dm(2, ANN, "hi from Discord"));
    await t.channels.tick();
    await until(
      () => gw.sent().length === dc2 + 1 && tg.said.length === tgs2 + 4,
    );
    await pause();
    expect(gw.sent()).toHaveLength(dc2 + 1);
    expect(tg.said).toHaveLength(tgs2 + 4);
    expect(JSON.stringify(gw.sent().slice(dc2))).not.toContain(
      "hi from Discord",
    );
    for (const chat of [42, 43])
      expect(
        texts(
          tg.said.slice(tgs2).filter((sent) => sent.chat_id === chat),
        ).filter((text) => /\(Discord\):\nhi from Discord$/.test(text)),
      ).toHaveLength(1);
    expect(t.external(group.id)).toHaveLength(3);
  });

  it("sends the user's words from eta to the Discord sender under the line that says they are from eta", async () => {
    const { t, tg, gw, group } = await both();
    gw.push(dm(1, ANN, "hello"));
    await t.channels.tick();
    await until(() => gw.sent().length === 1);
    await pause();
    const [dc, tgs] = [gw.sent().length, tg.said.length];
    const typed = await t.w.send(group.id, "typed in eta");
    await t.w.settled(group.id, typed.replies[0]!.id);
    await until(
      () => gw.sent().length === dc + 2 && tg.said.length === tgs + 4,
    );
    await pause();
    expect(texts(gw.sent().slice(dc)).sort()).toEqual(
      ["You (eta):\ntyped in eta", "on it"].sort(),
    );
  });

  it("sends a file to the channel it came from, and the mirror sends it to the other accounts and not to that sender's direct chat", async () => {
    const { t, tg, gw, group, channel } = await both({ guilds: true });
    const target = { kind: "group", id: group.id } as const;
    const file = { name: "chart.png", contentType: "image/png", bytes: PNG };
    const outcome = await t.channels.sendFile(
      target,
      { channelId: channel.id, senderId: ANN, chat: "chan-1" },
      file,
      "the chart",
      undefined,
      "m-1:file",
    );
    expect(outcome).toEqual({ sent: true, via: "Discord" });
    expect(
      await t.channels.mirrorFile(target, "m-1:file", file, "the chart"),
    ).toBe(2);
    expect(gw.of("send").map((sent) => sent.path)).toEqual([
      "/channels/chan-1/messages",
    ]);
    expect(gw.of("chat")).toEqual([]);
    expect(
      tg.files.map((sent) => `${sent.method} ${sent.chat_id}`).sort(),
    ).toEqual(["sendPhoto 42", "sendPhoto 43"]);
  });

  it("still sends what the other account says to the sender's direct chat when the sender wrote in a server", async () => {
    const { t, tg, gw } = await both({ guilds: true });
    gw.push({
      id: snow(1),
      channel_id: "chan-1",
      guild_id: "777",
      type: 0,
      content: `<@${BOT}> hello`,
      author: { id: ANN, username: "ann", global_name: "Ann" },
      mentions: [{ id: BOT }],
    });
    await t.channels.tick();
    await until(() => gw.sent().length === 1 && tg.said.length === 4);
    await pause();
    // The answer is in the channel, and the sender has it there: the mirror does not send it to their direct chat too.
    expect(gw.sent().map((sent) => [sent.to, sent.text])).toEqual([
      ["chan-1", "on it"],
    ]);
    const dc = gw.sent().length;
    tg.updates.push(tgText(1, 42, "hi from Telegram"));
    await t.channels.tick();
    await until(() => gw.sent().length === dc + 2);
    await pause();
    const later = gw.sent().slice(dc);
    expect(later.every((sent) => sent.to !== "chan-1")).toBe(true);
    expect(
      later.some(
        (sent) =>
          sent.to === `dm-${ANN}` && sent.text.endsWith("hi from Telegram"),
      ),
    ).toBe(true);
  });

  it("opens a direct chat for a Discord sender who never wrote, once, and sends there", async () => {
    const { t, tg, gw } = await both();
    tg.updates.push(tgText(1, 42, "first word"));
    await t.channels.tick();
    await until(() => gw.sent().length === 2);
    await pause();
    const opened = gw.of("chat");
    expect(opened).toHaveLength(1);
    expect(opened[0]!.body).toEqual({ recipient_id: ANN });
    expect(gw.sent().every((sent) => sent.to === `dm-${ANN}`)).toBe(true);
    expect(texts(gw.sent())).toContain("on it");
  });
});
