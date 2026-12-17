import type { ClientEvent } from "@satorijs/adapter-matrix";
import type { ChannelSession } from "./adapter";
import type { DirectInput } from "./direct";
import { Buffer } from "node:buffer";
import { Context } from "@koishijs/core";
import { adaptSession, MatrixBot } from "@satorijs/adapter-matrix";
import { ChannelAuthError, ChannelSenderNotReachableError } from "./adapter";
import { media } from "./direct-files";
import { directInbox } from "./direct-inbox";
import { directHttp } from "./direct-network";

interface Sync {
  next_batch: string;
  rooms?: {
    join?: Record<
      string,
      { timeline?: { events: ClientEvent[]; limited?: boolean } }
    >;
  };
}
interface Cursor {
  since?: string;
  recent: string[];
}
const encrypted =
  "Matrix end-to-end encrypted rooms are unsupported. No plaintext was sent.";

// Use the adapter's client API and decoder without registering an Application Service
// or running its automatic login, profile edits and invitation acceptance.
export async function openMatrix(input: DirectInput): Promise<ChannelSession> {
  const ctx = new Context();
  const account = input.accountId!;
  const [id, host] = account.slice(1).split(":") as [string, string];
  const saved: Cursor | undefined = input.cursor
    ? JSON.parse(input.cursor)
    : undefined;
  let failure: Error | undefined;
  const fail = (error?: unknown) => {
    failure =
      error instanceof ChannelAuthError
        ? error
        : new Error("Matrix reader stopped.");
  };
  const inbox = directInbox(
    "matrix",
    { ...input, cursor: JSON.stringify(saved?.recent ?? []) },
    () => failure,
    fail,
  );
  ctx.set(
    "http",
    directHttp(
      "matrix",
      input,
      async () => {
        throw new Error("No stream");
      },
      fail,
    ),
  );
  const bot = new MatrixBot(ctx, { id, host });
  bot.http = ctx.http.extend({
    endpoint: bot.endpoint,
    headers: { Authorization: `Bearer ${input.token}` },
  });
  const api = "/client/v3";
  function close() {
    fail();
    void ctx.stop();
  }
  try {
    const self = await bot.http.get<{ user_id: string }>(
      `${api}/account/whoami`,
    );
    if (self.user_id !== account)
      throw new ChannelAuthError("Matrix ID does not match this token.");
  } catch (e) {
    close();
    throw e;
  }
  async function sync(since?: string) {
    const result = await bot.http.get<Sync>(`${api}/sync`, {
      params: {
        filter: JSON.stringify({
          room: {
            timeline: {
              types: ["m.room.message", "m.room.encrypted"],
              limit: since ? 100 : 0,
            },
          },
        }),
        ...(since ? { since, timeout: "5000" } : {}),
      },
    });
    if (!result.next_batch) throw new Error("Invalid Matrix sync response");
    return result;
  }
  const encryptedRooms = new Set<string>();
  async function privateRoom(room: string, peer: string) {
    if (encryptedRooms.has(room)) return false;
    const direct = await bot.http.get<Record<string, string[]>>(
      `${api}/user/${encodeURIComponent(account)}/account_data/m.direct`,
    );
    if (!Array.isArray(direct[peer]) || !direct[peer]!.includes(room))
      return false;
    const state = await bot.internal.getState(encodeURIComponent(room));
    if (state.some((e) => e.type === "m.room.encryption")) {
      encryptedRooms.add(room);
      return false;
    }
    const members = state.filter(
      (e) =>
        e.type === "m.room.member" &&
        "membership" in e.content &&
        typeof e.content.membership === "string" &&
        ["join", "invite", "knock"].includes(e.content.membership),
    );
    return (
      state.some(
        (e) =>
          e.type === "m.room.join_rules" &&
          "join_rule" in e.content &&
          e.content.join_rule === "invite",
      ) &&
      members.length === 2 &&
      [account, peer].every((user) =>
        members.some(
          (e) =>
            e.state_key === user &&
            "membership" in e.content &&
            e.content.membership === "join",
        ),
      )
    );
  }
  inbox.connect((sender, id, route) => {
    const room = route.room!;
    const path = encodeURIComponent(room);
    const relation = id
      ? { "m.relates_to": { "m.in_reply_to": { event_id: id } } }
      : {};
    async function check() {
      if (!(await privateRoom(room, sender)))
        throw new ChannelSenderNotReachableError(
          encryptedRooms.has(room)
            ? encrypted
            : "Matrix room is no longer private.",
        );
    }
    return {
      available: () => !encryptedRooms.has(room),
      async typing(active) {
        await check();
        await bot.http.put(
          `${api}/rooms/${path}/typing/${encodeURIComponent(account)}`,
          active ? { typing: true, timeout: 6000 } : { typing: false },
        );
      },
      async rich(text) {
        await check();
        const html = text
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;")
          .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
          .replaceAll("\n", "<br>");
        await bot.http.put(
          `${api}/rooms/${path}/send/m.room.message/${crypto.randomUUID()}`,
          {
            msgtype: "m.text",
            body: text,
            format: "org.matrix.custom.html",
            formatted_body: html,
            ...relation,
          },
        );
      },
      async send(text) {
        await check();
        await bot.internal.sendTextMessage(path, text, id);
      },
      async file(file, caption) {
        await check();
        const uri = await bot.internal.uploadFile(
          encodeURIComponent(file.name),
          Buffer.from(file.bytes),
          file.contentType,
        );
        if (!uri?.startsWith("mxc://")) throw new Error("Matrix upload failed");
        await check();
        await bot.http.put(
          `${api}/rooms/${path}/send/m.room.message/${crypto.randomUUID()}`,
          {
            msgtype: file.contentType.startsWith("image/")
              ? "m.image"
              : "m.file",
            body: caption || file.name,
            filename: file.name,
            url: uri,
            info: { mimetype: file.contentType, size: file.bytes.length },
            ...relation,
          },
        );
      },
    };
  });
  async function baseline() {
    return JSON.stringify({
      since: (await sync()).next_batch,
      recent: saved?.recent ?? [],
    });
  }
  return {
    ...inbox.session,
    ...inbox.routed,
    async profile(sender, limit) {
      if (!input.allowed?.(sender)) return {};
      const user = await bot.internal.getProfile(encodeURIComponent(sender));
      const name = user.displayname;
      const mxc = /^mxc:\/\/([^/]+)\/([\w-]+)$/.exec(user.avatar_url ?? "");
      if (!mxc) return { name };
      const image = await media(
        input.http,
        /./,
        () =>
          `${bot.endpoint}/client/v1/media/download/${encodeURIComponent(mxc[1]!)}/${mxc[2]}`,
        "avatar",
        undefined,
        () => `Bearer ${input.token}`,
      )(limit);
      return /^image\/(?:png|jpeg|gif|webp)$/.test(image.contentType)
        ? { name, image }
        : { name };
    },
    close,
    baseline,
    async poll(cursor) {
      if (failure) throw failure;
      const { since, recent }: Cursor = JSON.parse(cursor);
      // After re-enabling, commit a fresh position before reading new messages.
      if (!since) return { events: [], cursor: await baseline() };
      const batch = await sync(since);
      let warning: string | undefined;
      for (const [room, update] of Object.entries(batch.rooms?.join ?? {})) {
        if (update.timeline?.limited)
          warning = "Matrix sync omitted older messages in a busy room.";
        const events = update.timeline?.events ?? [];
        if (events.some((e) => e.type === "m.room.encrypted"))
          encryptedRooms.add(room);
        if (encryptedRooms.has(room)) continue;
        for (const event of events) {
          if (
            event.sender === account ||
            !event.event_id ||
            (event.room_id && event.room_id !== room)
          )
            continue;
          const body = event.content as {
            msgtype?: string;
            body?: string;
            filename?: string;
            url?: string;
            info?: { mimetype?: string; size?: number };
            "m.relates_to"?: { rel_type?: string };
          };
          if (
            event.type !== "m.room.message" ||
            !("msgtype" in body) ||
            !["m.text", "m.image", "m.file"].includes(body.msgtype ?? "") ||
            typeof body.body !== "string" ||
            body["m.relates_to"]?.rel_type === "m.replace"
          )
            continue;
          if (!(await privateRoom(room, event.sender))) continue;
          // Only pass plain text. Do not resolve quotes, HTML or media URLs from events.
          const session = await adaptSession(bot as unknown as MatrixBot, {
            ...event,
            room_id: room,
            content: { msgtype: "m.text", body: body.body },
          });
          if (!session?.messageId || session.userId !== event.sender) continue;
          const sender = session.userId;
          const file = body.msgtype !== "m.text";
          const mxc = /^mxc:\/\/([^/]+)\/([\w-]+)$/.exec(body.url ?? "");
          inbox.receive(
            session.messageId,
            sender,
            file && (!body.filename || body.filename === body.body)
              ? ""
              : body.body,
            sender,
            { room },
            file
              ? [
                  media(
                    input.http,
                    /./,
                    () => {
                      if (!mxc)
                        throw new Error("Invalid Matrix content address");
                      return `${
                        bot.endpoint
                      }/client/v1/media/download/${encodeURIComponent(
                        mxc[1]!,
                      )}/${mxc[2]}`;
                    },
                    body.filename ?? body.body,
                    body.info?.mimetype,
                    () => `Bearer ${input.token}`,
                    body.info?.size,
                  ),
                ]
              : [],
          );
        }
      }
      if (failure) throw failure;
      const poll = await inbox.session.poll(JSON.stringify(recent));
      // Advance since only when ChannelService has committed the entire batch.
      for (const event of poll.events)
        event.cursor = JSON.stringify({
          since,
          recent: JSON.parse(event.cursor),
        });
      return {
        events: poll.events,
        cursor: JSON.stringify({
          since: batch.next_batch,
          recent: JSON.parse(poll.cursor),
        }),
        ...(encryptedRooms.size
          ? { warning: encrypted }
          : warning
            ? { warning }
            : {}),
      };
    },
  };
}
