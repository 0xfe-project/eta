import type { Line } from "@satorijs/adapter-line";
import type { WebhookBody } from "@satorijs/adapter-whatsapp";
import type { ChannelSession } from "./adapter";
import type { DirectInput } from "./direct";
import type { Reply } from "./direct-inbox";
import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import process from "node:process";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";
import { Context } from "@koishijs/core";
import { adaptSessions, LineBot } from "@satorijs/adapter-line";
import { decodeSession, WhatsAppAdapter } from "@satorijs/adapter-whatsapp";
import { ChannelAuthError } from "./adapter";
import { formFor, media } from "./direct-files";
import { directInbox } from "./direct-inbox";
import { directHttp } from "./direct-network";

type Platform = "line" | "whatsapp" | "teams";
type Handler = (request: Request) => Promise<Response>;
const routes = new Map<string, { handler: Handler; handshake: boolean }>();
let listener: ReturnType<typeof Bun.serve> | undefined;
const forbidden = () => new Response(null, { status: 403 });
function matches(expected: string, received: string | null) {
  if (!received) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Deliberately separate from the host router. No static assets, upgrades or fallback.
function register(
  port: number,
  path: string,
  handler: Handler,
  handshake: boolean,
) {
  if (routes.has(path)) throw new Error("Callback already registered");
  listener ??= Bun.serve({
    hostname: "127.0.0.1",
    port,
    development: false,
    maxRequestBodySize: 1024 * 1024,
    async fetch(request) {
      const route = routes.get(new URL(request.url).pathname);
      if (!route) return new Response(null, { status: 404 });
      if (
        request.method !== "POST" &&
        !(request.method === "GET" && route.handshake)
      )
        return new Response(null, { status: 405 });
      try {
        return await route.handler(request);
      } catch (error) {
        return new Response(null, {
          status:
            error instanceof SyntaxError || error instanceof TypeError
              ? 400
              : 503,
        });
      }
    },
  });
  routes.set(path, { handler, handshake });
  return () => {
    routes.delete(path);
    if (!routes.size) {
      void listener?.stop(true);
      listener = undefined;
    }
  };
}

type Endpoint = (
  input: DirectInput,
  inbox: ReturnType<typeof directInbox>,
  ctx: Context,
  fail: (error?: unknown) => void,
  port: number,
) => Promise<Handler>;
export function openCallback(
  platform: Platform,
  endpoint: Endpoint,
  handshake = false,
) {
  return async (input: DirectInput): Promise<ChannelSession> => {
    const port = Number(process.env.ETA_CHANNEL_CALLBACK_PORT);
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new ChannelAuthError(
        "Set ETA_CHANNEL_CALLBACK_PORT (1024–65535) and forward the HTTPS callback path only.",
      );
    const account = input.accountId!;
    let failure: Error | undefined;
    const fail = (error?: unknown) => {
      failure =
        error instanceof ChannelAuthError
          ? error
          : new Error("Callback reader interrupted");
    };
    const inbox = directInbox(platform, input, () => failure, fail);
    const ctx = new Context();
    let remove: (() => void) | undefined;
    function close() {
      input.signal?.removeEventListener("abort", close);
      fail();
      remove?.();
      void ctx.stop();
    }
    try {
      const handler = await endpoint(input, inbox, ctx, fail, port);
      if (failure) throw failure;
      input.signal?.throwIfAborted();
      remove = register(
        port,
        `/im/${platform}/${account}`,
        async (request) => {
          if (failure) return new Response(null, { status: 503 });
          const result = await handler(request);
          return failure ? new Response(null, { status: 503 }) : result;
        },
        handshake,
      );
      input.signal?.addEventListener("abort", close, { once: true });
      return { close, ...inbox.session, ...inbox.routed };
    } catch (error) {
      const cause = failure ?? error;
      close();
      throw cause;
    }
  };
}
export const lineEndpoint: Endpoint = async (input, inbox, ctx, fail, port) => {
  const account = input.accountId!;
  ctx.set(
    "http",
    directHttp(
      "line",
      input,
      async () => {
        throw new Error("No socket");
      },
      fail,
    ),
  );
  ctx.middleware(() => {}, true);
  const [secret, token] = input.token.split(":") as [string, string];
  // Keep the adapters' decoders and internal clients. Never let their HTTP plugins
  // bind routes, expose media, or change the user's registered webhook URL.
  ctx.set("server", { config: { selfUrl: `http://127.0.0.1:${port}` } });
  const bot = new LineBot(
    ctx,
    LineBot.Config({ secret, token, api: {}, content: {} }),
  );
  // Satori core 4.6 creates user lazily through the selfId setter.
  bot.selfId = account;
  await bot.getLogin();
  const reply = (sender: string): Reply => ({
    available: () => true,
    async typing(active) {
      if (active)
        await bot.http.post("/v2/bot/chat/loading/start", {
          chatId: sender,
          loadingSeconds: 5,
        });
    },
    async card(text, buttons) {
      const message = {
        type: "text" as const,
        text,
        quickReply: {
          items: buttons.map((b) => ({
            type: "action" as const,
            action: {
              type: "postback" as const,
              label: Array.from(b.label).slice(0, 20).join(""),
              data: b.data,
            },
          })),
        },
      };
      await bot.internal.pushMessage({ to: sender, messages: [message] });
    },
    async send(text: string) {
      await bot.internal.pushMessage({
        to: sender,
        messages: [{ type: "text", text }],
      });
    },
  });
  inbox.connect(reply, reply);
  inbox.profiles(async (sender) => {
    const user = await bot.http.get<{
      userId: string;
      displayName: string;
      pictureUrl?: string;
    }>(`/v2/bot/profile/${encodeURIComponent(sender)}`);
    if (user.userId !== sender) throw new Error("Unexpected LINE profile");
    return { name: user.displayName, avatar: user.pictureUrl };
  });
  if (bot.selfId !== account)
    throw new ChannelAuthError("LINE bot user ID does not match this token.");
  return async (request) => {
    const raw = Buffer.from(await request.arrayBuffer());
    if (
      !matches(
        createHmac("sha256", secret).update(raw).digest("base64"),
        request.headers.get("x-line-signature"),
      )
    )
      return forbidden();
    const data: Line.WebhookRequestBody = JSON.parse(raw.toString());
    if (data.destination !== account) return forbidden();
    for (const event of data.events) {
      if (
        event.type === "postback" &&
        event.mode === "active" &&
        event.source.type === "user" &&
        event.source.userId !== account
      ) {
        inbox.press(event.source.userId, event.postback.data);
        continue;
      }
      if (
        event.type !== "message" ||
        event.mode !== "active" ||
        !["text", "image", "file"].includes(event.message.type) ||
        event.source.type !== "user" ||
        event.source.userId === account
      )
        continue;
      const session = (
        await adaptSessions(bot as unknown as LineBot, event)
      ).find((item) => item.type === "message");
      const sender = session?.userId;
      if (
        !session?.messageId ||
        !session.isDirect ||
        !sender ||
        !DIRECT_PLATFORMS.line.sender.test(sender)
      )
        continue;
      const m = event.message;
      const file = m.type === "file" ? m : undefined;
      inbox.receive(
        session.messageId,
        sender,
        m.type === "text" ? m.text : "",
        sender,
        {},
        m.type === "text"
          ? []
          : [
              media(
                input.http,
                /^api-data\.line\.me$/,
                () =>
                  `https://api-data.line.me/v2/bot/message/${encodeURIComponent(
                    m.id,
                  )}/content`,
                file?.fileName ?? "",
                undefined,
                () => `Bearer ${token}`,
                Number(file?.fileSize),
              ),
            ],
      );
    }
    return new Response("ok");
  };
};
export const whatsAppEndpoint: Endpoint = async (input, inbox, ctx, fail) => {
  const account = input.accountId!;
  ctx.set(
    "http",
    directHttp(
      "whatsapp",
      input,
      async () => {
        throw new Error("No socket");
      },
      fail,
    ),
  );
  ctx.middleware(() => {}, true);
  const [secret, verifyToken, systemToken] = input.token.split(":") as [
    string,
    string,
    string,
  ];
  const [id, phone] = account.split(":") as [string, string];
  const adapter = new WhatsAppAdapter(ctx, {
    secret,
    verifyToken,
    systemToken,
    id,
    endpoint: "https://graph.facebook.com/v23.0",
  });
  await ctx.start();

  const bot = adapter.bots.find((b) => b.selfId === phone);
  if (!bot)
    throw new ChannelAuthError(
      "WhatsApp phone number ID is not on this business account.",
    );
  inbox.connect((sender, id, route) => {
    const base = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: sender,
      ...(id ? { context: { message_id: id } } : {}),
    } as const;
    return {
      available: () => Date.now() < route.expires!,
      async typing(active) {
        if (active)
          await bot.internal.http.post(`/${phone}/messages`, {
            messaging_product: "whatsapp",
            status: "read",
            message_id: id,
            typing_indicator: { type: "text" },
          });
      },
      async card(text, buttons) {
        if (buttons.length > 3 || text.length > 1024)
          throw new Error("Use typed answers");
        await bot.internal.http.post(`/${phone}/messages`, {
          ...base,
          type: "interactive",
          interactive: {
            type: "button",
            body: { text },
            action: {
              buttons: buttons.map((b) => ({
                type: "reply",
                reply: {
                  id: b.data,
                  title: Array.from(b.label).slice(0, 20).join(""),
                },
              })),
            },
          },
        });
      },
      async rich(text) {
        await bot.internal.sendMessage(phone, {
          ...base,
          type: "text",
          text: { body: text.replace(/\*\*([^*\n]+)\*\*/g, "*$1*") },
        });
      },
      async send(text) {
        await bot.internal.sendMessage(phone, {
          ...base,
          type: "text",
          text: { body: text },
        });
      },
      async file(file, caption) {
        const uploaded = await bot.internal.uploadMedia(
          phone,
          formFor(file, {
            messaging_product: "whatsapp",
            type: file.contentType,
          }),
        );
        if (!uploaded.id || Date.now() >= route.expires!)
          throw new Error("WhatsApp media unavailable");
        const data = { id: uploaded.id, caption };
        const document = { ...data, filename: file.name };
        if (file.contentType.startsWith("image/"))
          await bot.internal.sendMessage(phone, {
            ...base,
            type: "image",
            image: data,
          });
        else
          await bot.internal.sendMessage(phone, {
            ...base,
            type: "document",
            document,
          });
      },
    };
  });
  const self = bot.user?.name?.replace(/\D/g, "");
  return async (request) => {
    if (request.method === "GET") {
      const query = new URL(request.url).searchParams;
      const challenge = query.get("hub.challenge");
      if (
        query.get("hub.mode") !== "subscribe" ||
        !challenge ||
        !matches(verifyToken, query.get("hub.verify_token"))
      )
        return forbidden();
      return new Response(challenge, {
        headers: { "content-type": "text/plain", "cache-control": "no-store" },
      });
    }
    const raw = Buffer.from(await request.arrayBuffer());
    if (
      !matches(
        `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`,
        request.headers.get("x-hub-signature-256"),
      )
    )
      return forbidden();
    const data: WebhookBody = JSON.parse(raw.toString());
    if (
      data.object !== "whatsapp_business_account" ||
      data.entry.some(
        (e) =>
          e.id !== id ||
          e.changes.some(
            (c) =>
              c.field !== "messages" ||
              c.value.messaging_product !== "whatsapp" ||
              c.value.metadata.phone_number_id !== phone,
          ),
      )
    )
      return forbidden();
    for (const entry of data.entry)
      for (const change of entry.changes) {
        const value = change.value;
        // 2.6.0 decodes only messages[0]. Preserve every direct message in a batch.
        for (const message of value.messages ?? []) {
          const sender = message.from;
          if (
            (message.type !== "text" &&
              message.type !== "image" &&
              message.type !== "document" &&
              message.type !== "interactive") ||
            "group_id" in message ||
            "group_id" in value ||
            sender === self ||
            sender === phone ||
            !DIRECT_PLATFORMS.whatsapp.sender.test(sender)
          )
            continue;
          const contact = value.contacts?.find((c) => c.wa_id === sender);
          if (!contact) continue;
          if (message.type === "interactive") {
            if (message.interactive.type === "button_reply")
              inbox.press(sender, message.interactive.button_reply.id);
            continue;
          }
          const resource =
            message.type === "document"
              ? message.document
              : message.type === "image"
                ? message.image
                : undefined;
          const body =
            message.type === "text"
              ? message.text.body
              : (resource?.caption ?? "");
          // The embedded bot has no public asset server. Decode the envelope and defer the media lookup.
          const [session] = await decodeSession(
            bot as unknown as Parameters<typeof decodeSession>[0],
            {
              ...entry,
              changes: [
                {
                  ...change,
                  value: {
                    ...value,
                    messages: [{ ...message, type: "text", text: { body } }],
                    contacts: [contact],
                  },
                },
              ],
            },
          );
          if (
            !session?.messageId ||
            !session.isDirect ||
            session.userId !== sender ||
            !Number.isFinite(session.timestamp) ||
            session.timestamp > Date.now() + 60000
          )
            continue;
          inbox.receive(
            session.messageId,
            sender,
            body,
            contact.profile?.name ?? session.event.user?.name,
            { expires: session.timestamp + 86400000 },
            resource
              ? [
                  media(
                    input.http,
                    /^lookaside\.fbsbx\.com$/,
                    async () =>
                      (
                        await bot.internal.getMedia(
                          encodeURIComponent(resource.id),
                        )
                      ).url,
                    message.type === "document"
                      ? (message.document?.filename ?? "")
                      : "",
                    resource.mime_type,
                    () => `Bearer ${systemToken}`,
                  ),
                ]
              : [],
          );
        }
      }
    return new Response("ok");
  };
};
