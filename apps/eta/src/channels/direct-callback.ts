import type { Line } from "@satorijs/adapter-line";
import type { WebhookBody } from "@satorijs/adapter-whatsapp";
import type { ChannelSession } from "./adapter";
import type { DirectInput } from "./direct";
import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import process from "node:process";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";
import { Context } from "@koishijs/core";
import { adaptSessions, LineBot } from "@satorijs/adapter-line";
import { decodeSession, WhatsAppAdapter } from "@satorijs/adapter-whatsapp";
import { ChannelAuthError } from "./adapter";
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
        event.type !== "message" ||
        event.mode !== "active" ||
        event.message.type !== "text" ||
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
      inbox.receive(session.messageId, sender, event.message.text, sender, {
        available: () => true,
        async send(text) {
          await bot.internal.pushMessage({
            to: sender,
            messages: [{ type: "text", text }],
          });
        },
      });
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
            message.type !== "text" ||
            "group_id" in message ||
            "group_id" in value ||
            sender === self ||
            sender === phone ||
            !DIRECT_PLATFORMS.whatsapp.sender.test(sender)
          )
            continue;
          const contact = value.contacts?.find((c) => c.wa_id === sender);
          if (!contact) continue;
          const [session] = await decodeSession(
            bot as unknown as Parameters<typeof decodeSession>[0],
            {
              ...entry,
              changes: [
                {
                  ...change,
                  value: { ...value, messages: [message], contacts: [contact] },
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
            message.text.body,
            session.event.user?.name,
            {
              available: () => Date.now() < session.timestamp + 86400000,
              async send(text) {
                const payload = {
                  messaging_product: "whatsapp",
                  recipient_type: "individual",
                  to: sender,
                  context: { message_id: message.id },
                  type: "text",
                  text: { body: text },
                } as const;
                await bot.internal.sendMessage(phone, payload);
              },
            },
          );
        }
      }
    return new Response("ok");
  };
};
