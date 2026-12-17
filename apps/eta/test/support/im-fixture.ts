import type { ServerWebSocket } from "bun";
import { Buffer } from "node:buffer";
import { createHmac, generateKeyPairSync, sign } from "node:crypto";
const tenant = "22222222-2222-2222-2222-222222222222";
const app = "11111111-1111-1111-1111-111111111111";
const corp = "dingcorp1";
const bot = "dingapp1";
const room = "!one:example.org";
const self = "@bot:example.org";
const person = "@alice:example.org";
const serviceUrl = "https://smba.trafficmanager.net/amer/";
const lineBot = `U${"a".repeat(32)}`;
const lineUser = `U${"b".repeat(32)}`;
const phone = "15550000000";
export const accounts = {
  dingtalk: [`${bot}:${corp}`, "staff123"],
  matrix: [self, person],
  line: [lineBot, lineUser],
  whatsapp: ["12345:67890", phone],
  teams: [`${app}:${tenant}`, "29:person"],
} as const;
export type Platform = keyof typeof accounts;
const json = Response.json;
const b64 = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
export function imFixture(callback: string) {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const issuer = "https://api.botframework.com";
  const metadata = "https://login.botframework.com/v1/.well-known/keys";
  const sent: {
    platform: Platform;
    path: string;
    text: string;
    recipient: string;
    ref?: string;
  }[] = [];
  const acks: string[] = [];
  const since: string[] = [];
  let socket: ServerWebSocket<unknown> | undefined;
  let sync = 0;
  const events: unknown[] = [];
  const otherEvents: unknown[] = [];
  const otherRoom = "!two:example.org";
  const flags = { encrypted: false, extra: false, direct: true, bad: false };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    websocket: {
      open(ws) {
        socket = ws;
      },
      message(_ws, raw) {
        acks.push(JSON.parse(raw.toString()).headers.messageId);
      },
      close(ws) {
        if (socket === ws) socket = undefined;
      },
    },
    async fetch(req, server) {
      if (server.upgrade(req)) return;
      const url = new URL(req.url);
      const path = decodeURIComponent(url.pathname);
      if (flags.bad) return json({ error: "fixture-denied" }, { status: 401 });
      if (path.endsWith("/oauth2/accessToken"))
        return json({ accessToken: "access", expireIn: 7200 });
      if (path.endsWith("/connections/open"))
        return json({
          endpoint: "wss://wss-open-connection.dingtalk.com/connect",
          ticket: "test",
        });
      if (path.endsWith("/whoami")) return json({ user_id: self });
      if (path.endsWith("/sync")) {
        since.push(url.searchParams.get("since") ?? "");
        return json({
          next_batch: `s${++sync}`,
          rooms: {
            join: {
              [room]: { timeline: { events: events.splice(0) } },
              [otherRoom]: { timeline: { events: otherEvents.splice(0) } },
            },
          },
        });
      }
      if (path.endsWith("/m.direct"))
        return json(
          flags.direct
            ? { [person]: [room], "@other:example.org": [otherRoom] }
            : {},
        );
      if (path.endsWith("/state"))
        return json([
          { type: "m.room.join_rules", content: { join_rule: "invite" } },
          ...[
            self,
            path.includes(otherRoom) ? "@other:example.org" : person,
            ...(flags.extra ? ["@other:example.org"] : []),
          ].map((state_key) => ({
            type: "m.room.member",
            state_key,
            content: { membership: "join" },
          })),
          ...(flags.encrypted
            ? [{ type: "m.room.encryption", content: {} }]
            : []),
        ]);
      if (path === "/v2/bot/info")
        return json({ userId: lineBot, displayName: "bot" });
      if (path.endsWith("/12345/phone_numbers"))
        return json({
          data: [{ id: "67890", display_phone_number: "+15551111111" }],
        });
      if (path.endsWith("/token"))
        return json({ access_token: "access", expires_in: 3600 });
      if (path.endsWith("/openidconfiguration"))
        return json({ jwks_uri: metadata, issuer });
      if (path.endsWith("/keys"))
        return json({
          keys: [
            {
              ...publicKey.export({ format: "jwk" }),
              kid: "fixture",
              endorsements: ["msteams"],
            },
          ],
        });
      const body = JSON.parse((await req.text()) || "{}");
      if (path.endsWith("/oToMessages/batchSend")) {
        sent.push({
          path,
          platform: "dingtalk",
          text: JSON.parse(body.msgParam).content,
          recipient: body.userIds[0],
        });
        return json({ processQueryKey: "sent" });
      }
      if (path.includes("/send/m.room.message/")) {
        sent.push({
          path,
          platform: "matrix",
          text: body.body,
          recipient: room,
          ref: body["m.relates_to"]["m.in_reply_to"].event_id,
        });
        return json({ event_id: "$sent" });
      }
      if (path === "/v2/bot/message/push") {
        sent.push({
          path,
          platform: "line",
          text: body.messages[0].text,
          recipient: body.to,
        });
        return json({ sentMessages: [{ id: "sent" }] });
      }
      if (path.endsWith("/67890/messages")) {
        sent.push({
          path,
          platform: "whatsapp",
          text: body.text.body,
          recipient: body.to,
          ref: body.context.message_id,
        });
        return json({ messages: [{ id: "sent" }] });
      }
      if (path.includes("/v3/conversations/")) {
        sent.push({
          path,
          platform: "teams",
          text: body.text,
          recipient: path.split("/")[4]!,
          ref: body.replyToId,
        });
        return json({ id: "sent" });
      }
      return json({}, { status: 404 });
    },
  });
  async function emit(
    platform: Platform,
    id: string,
    text: string,
    kind = "ok",
  ) {
    const [account, peer] = accounts[platform];
    const group = kind === "group";
    const wrong = kind === "wrong";
    const own = kind === "self";
    const denied = kind === "denied";
    const now = Math.floor(Date.now() / 1000);
    if (platform === "dingtalk") {
      socket!.send(
        JSON.stringify({
          type: "CALLBACK",
          headers: { topic: "/v1.0/im/bot/messages/get", messageId: id },
          data: JSON.stringify({
            msgId: id,
            robotCode: wrong ? "dingother" : bot,
            chatbotCorpId: corp,
            senderCorpId: kind === "tenant" ? "other" : corp,
            chatbotUserId: "robot",
            senderId: own ? "robot" : "someone",
            senderStaffId: denied ? "another" : peer,
            senderNick: "Alice",
            conversationType: group ? "2" : "1",
            msgtype: "text",
            text: { content: text },
            createAt: Date.now(),
          }),
        }),
      );
      return 200;
    }
    if (platform === "matrix") {
      (denied ? otherEvents : events).push({
        type: "m.room.message",
        room_id: wrong ? "!other" : denied ? otherRoom : room,
        event_id: id,
        sender: own ? self : denied ? "@other:example.org" : peer,
        origin_server_ts: Date.now(),
        content: { msgtype: "m.text", body: text },
      });
      return 200;
    }
    const endpoint = `${callback}/im/${platform}/${account}`;
    const secret = kind === "invalid" ? "bad" : "fixture-secret";
    if (platform === "line") {
      const body = JSON.stringify({
        destination: wrong ? peer : account,
        events: id
          ? [
              {
                type: "message",
                mode: "active",
                timestamp: Date.now(),
                webhookEventId: id,
                source: {
                  type: group ? "group" : "user",
                  userId: own ? account : denied ? `U${"c".repeat(32)}` : peer,
                },
                message: { type: "text", id, text },
              },
            ]
          : [],
      });
      return (
        await fetch(endpoint, {
          method: "POST",
          body,
          headers: {
            "x-line-signature": createHmac("sha256", secret)
              .update(body)
              .digest("base64"),
          },
        })
      ).status;
    }
    if (platform === "whatsapp") {
      const from = own ? "15551111111" : denied ? "15552222222" : phone;
      const body = JSON.stringify({
        object: "whatsapp_business_account",
        entry: [
          {
            id: kind === "tenant" ? "99999" : "12345",
            changes: [
              {
                field: "messages",
                value: {
                  messaging_product: "whatsapp",
                  metadata: { phone_number_id: wrong ? "00000" : "67890" },
                  contacts: [{ wa_id: from, profile: { name: "Alice" } }],
                  messages: [
                    {
                      id,
                      from,
                      timestamp: String(now - (kind === "expired" ? 86401 : 0)),
                      type: "text",
                      text: { body: text },
                      ...(group ? { group_id: "group" } : {}),
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      return (
        await fetch(endpoint, {
          method: "POST",
          body,
          headers: {
            "x-hub-signature-256": `sha256=${createHmac("sha256", secret)
              .update(body)
              .digest("hex")}`,
          },
        })
      ).status;
    }
    const signed = `${b64({ alg: "RS256", kid: "fixture" })}.${b64({
      aud: kind === "aud" ? "bad" : app,
      iss: issuer,
      nbf: now - 100,
      exp: kind === "expired" ? now - 1 : now + 60,
      serviceurl: serviceUrl,
    })}`;
    const token = `${signed}.${
      kind === "invalid"
        ? "bad"
        : sign("RSA-SHA256", Buffer.from(signed), privateKey).toString(
            "base64url",
          )
    }`;
    const body = JSON.stringify({
      type: "message",
      channelId: "msteams",
      recipient: { id: wrong ? "28:other" : `28:${app}` },
      channelData: { tenant: { id: kind === "tenant" ? "other" : tenant } },
      conversation: {
        id: "dm",
        conversationType: group ? "groupChat" : "personal",
        tenantId: tenant,
      },
      serviceUrl: kind === "url" ? "https://example.org/" : serviceUrl,
      from: { id: own ? `28:${app}` : denied ? "29:other" : peer },
      id,
      text,
    });
    return (
      await fetch(endpoint, {
        method: "POST",
        body,
        headers: { authorization: `Bearer ${token}` },
      })
    ).status;
  }
  return {
    server,
    flags,
    emit,
    acks,
    since,
    sent,
    connected: () => !!socket,
    disconnect: () => socket?.close(),
  };
}
