import type { ServerWebSocket } from "bun";
import { Buffer } from "node:buffer";
import { createHmac, generateKeyPairSync, sign } from "node:crypto";
import { download, picture, upload } from "./im-media";
const room = "!one:example.org";
const person = "@alice:example.org";
const serviceUrl = "https://smba.trafficmanager.net/amer/";
export const accounts = {
  dingtalk: ["dingapp1:dingcorp1", "staff123"],
  matrix: ["@bot:example.org", person],
  line: [`U${"a".repeat(32)}`, `U${"b".repeat(32)}`],
  whatsapp: ["12345:67890", "15550000000"],
  teams: [
    "11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222",
    "29:person",
  ],
} as const;
export type Platform = keyof typeof accounts;
const otherAccounts = {
  dingtalk: ["dingapp2:dingcorp2", "staff456"],
  matrix: ["@second:example.org", person],
  line: [`U${"d".repeat(32)}`, `U${"e".repeat(32)}`],
  whatsapp: ["23456:78901", "15550000001"],
  teams: [
    "33333333-3333-3333-3333-333333333333:44444444-4444-4444-4444-444444444444",
    "29:another",
  ],
} as const;
// Microsoft's discovery endpoint and signing key are common to all tenants.
const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const json = Response.json;
const b64 = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
export function imFixture(callback: string, second = false) {
  const ids = second ? otherAccounts : accounts;
  const token = second ? "fixture-token-b" : "fixture-token";
  const signingSecret = second ? "fixture-secret-b" : "fixture-secret";
  const [app, tenant] = ids.teams[0].split(":");
  const [bot, corp] = ids.dingtalk[0].split(":");
  const self = ids.matrix[0];
  const lineBot = ids.line[0];
  const [waba, number] = ids.whatsapp[0].split(":");
  const phone = ids.whatsapp[1];
  const issuer = "https://api.botframework.com";
  const metadata = "https://login.botframework.com/v1/.well-known/keys";
  const cards: string[][] = [];
  const offers: {
    name: string;
    content: {
      description: string;
      sizeInBytes: number;
      acceptContext: { fileId: string };
      declineContext: { fileId: string };
    };
  }[] = [];
  const fileCredentials: string[] = [];
  const fileRequests: {
    path: string;
    auth: boolean;
    range: string | null;
    bytes: Buffer;
  }[] = [];
  const fileCards: {
    name: string;
    contentUrl: string;
    content: { fileType: string; uniqueId: string };
  }[] = [];
  const typing: boolean[] = [];
  const markup: string[] = [];
  const uploads: unknown[] = [];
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
  const flags = {
    samePeer: false,
    encrypted: false,
    extra: false,
    direct: true,
    bad: false,
    offline: false,
    rejectRich: false,
    fileQuery: "",
    denyFiles: false,
  };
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
      if (path.endsWith("/img") || path.endsWith("/image/content"))
        return download(picture.bytes, picture);
      if (path.endsWith("/790"))
        return json({ url: "https://lookaside.fbsbx.com/img" });
      if (path.endsWith("/messageFiles/download")) {
        const { downloadCode } = (await req.json()) as { downloadCode: string };
        return json({
          downloadUrl: `https://media.dingtalk.com/${downloadCode === "image" ? "img" : "plan"}`,
        });
      }
      if (path.endsWith("/789"))
        return json({ url: "https://lookaside.fbsbx.com/plan" });
      if (path === "/onedrive" || path === "/teams-plan") {
        const auth = req.headers.get("authorization") === "Bearer file-token";
        fileRequests.push({
          path,
          auth,
          range: req.headers.get("content-range"),
          bytes: Buffer.from(await req.arrayBuffer()),
        });
        if (flags.denyFiles) return json({}, { status: 403 });
        if (
          !auth &&
          (req.headers.has("authorization") ||
            url.searchParams.get("TempAuth") !== "fixture-signature")
        )
          return json({}, { status: 401 });
        if (path === "/teams-plan" && req.method === "GET") return download();
        if (req.method !== "PUT") return json({}, { status: 403 });
        return json({}, { status: 201 });
      }
      if (path.endsWith("/plan") || path.endsWith("/content"))
        return download();
      if (path.endsWith("/media/v3/upload")) {
        uploads.push({
          name: url.searchParams.get("filename"),
          contentType: req.headers.get("content-type"),
          bytes: Buffer.from(await req.arrayBuffer()),
        });
        return json({ content_uri: "mxc://example.org/new" });
      }
      if (path.endsWith("/media/upload") || path.endsWith(`/${number}/media`)) {
        uploads.push(
          await upload(req, path.endsWith("/media") ? "file" : "media"),
        );
        return json({ media_id: "new", id: "new" });
      }
      if (path.endsWith("/oauth2/accessToken"))
        return json({ accessToken: token, expireIn: 7200 });
      if (path.endsWith("/connections/open"))
        return json({
          endpoint: "wss://wss-open-connection.dingtalk.com/connect",
          ticket: token,
        });
      if (path.includes("/typing/")) {
        typing.push(((await req.json()) as { typing: boolean }).typing);
        return json({});
      }
      if (path.endsWith("/face"))
        return new Response(new Uint8Array([137, 80, 78, 71]), {
          headers: { "Content-Type": "image/png" },
        });
      if (path.startsWith("/v2/bot/profile/"))
        return json({
          userId: ids.line[1],
          displayName: "Alice",
          pictureUrl: "https://profile.line-scdn.net/face",
        });
      if (path.includes("/client/v3/profile/"))
        return json({
          displayname: "Alice",
          avatar_url: "mxc://example.org/face",
        });
      if (path.endsWith("/whoami")) return json({ user_id: self });
      if (path.endsWith("/sync")) {
        since.push(url.searchParams.get("since") ?? "");
        if (flags.offline) return json({}, { status: 503 });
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
            ? flags.samePeer
              ? { [person]: [room, otherRoom] }
              : { [person]: [room], "@other:example.org": [otherRoom] }
            : {},
        );
      if (path.endsWith("/state"))
        return json([
          { type: "m.room.join_rules", content: { join_rule: "invite" } },
          ...[
            self,
            path.includes(otherRoom) && !flags.samePeer
              ? "@other:example.org"
              : person,
            ...(flags.extra ? ["@third:example.org"] : []),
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
      if (path.endsWith(`/${waba}/phone_numbers`))
        return json({
          data: [{ id: number, display_phone_number: "+15551111111" }],
        });
      if (path.endsWith("/token")) {
        const params = new URLSearchParams(await req.text());
        const scope = params.get("scope");
        if (
          path !== `/${tenant}/oauth2/v2.0/token` ||
          params.get("client_id") !== app ||
          params.get("grant_type") !== "client_credentials"
        )
          return json({}, { status: 400 });
        if (
          scope === `${issuer}/.default` &&
          params.get("client_secret") === token &&
          !params.has("client_assertion")
        )
          return json({ access_token: token, expires_in: 3600 });
        if (scope === "https://fixture.sharepoint.com/.default") {
          const kind = params.has("client_secret")
            ? "secret"
            : params.get("client_assertion_type") ===
                  "urn:ietf:params:oauth:client-assertion-type:jwt-bearer" &&
                params.get("client_assertion") === "fixture-assertion"
              ? "federated"
              : "invalid";
          fileCredentials.push(kind);
          if (kind === "federated")
            return json({ access_token: "file-token", expires_in: 3600 });
        }
        return json({}, { status: 401 });
      }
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
      if (
        body.type === "typing" ||
        body.typing_indicator ||
        path.endsWith("/loading/start")
      ) {
        typing.push(true);
        return json({});
      }
      if (
        path.endsWith("/oToMessages/batchSend")
          ? req.headers.get("x-acs-dingtalk-access-token") !== token ||
            body.robotCode !== bot
          : req.headers.get("authorization") !== `Bearer ${token}`
      )
        return json({}, { status: 401 });
      if (
        flags.rejectRich &&
        (body.msgKey === "sampleMarkdown" ||
          body.textFormat === "markdown" ||
          body.text?.body === "*<b>&*")
      )
        return json({ error: { code: 400 } }, { status: 400 });
      if (path.endsWith("/oToMessages/batchSend")) {
        sent.push({
          path,
          platform: "dingtalk",
          text:
            JSON.parse(body.msgParam).content ??
            JSON.parse(body.msgParam).text ??
            body.msgKey,
          recipient: body.userIds[0],
        });
        return json({ processQueryKey: "sent" });
      }
      if (path.includes("/send/m.room.message/")) {
        if (body.formatted_body) {
          if (flags.rejectRich) return json({}, { status: 400 });
          markup.push(body.formatted_body);
        }
        sent.push({
          path,
          platform: "matrix",
          text: body.body,
          recipient: path.split("/rooms/")[1]!.split("/")[0]!,
          ref: body["m.relates_to"]?.["m.in_reply_to"]?.event_id,
        });
        return json({ event_id: "$sent" });
      }
      if (path === "/v2/bot/message/push") {
        if (body.messages[0].quickReply)
          cards.push(
            body.messages[0].quickReply.items.map(
              (i: { action: { data: string } }) => i.action.data,
            ),
          );
        sent.push({
          path,
          platform: "line",
          text: body.messages[0].text,
          recipient: body.to,
        });
        return json({ sentMessages: [{ id: "sent" }] });
      }
      if (path.endsWith(`/${number}/messages`)) {
        if (body.interactive)
          cards.push(
            body.interactive.action.buttons.map(
              (i: { reply: { id: string } }) => i.reply.id,
            ),
          );
        sent.push({
          path,
          platform: "whatsapp",
          text:
            body.interactive?.body.text ??
            body.text?.body ??
            body.image?.caption ??
            body.document.caption,
          recipient: body.to,
          ref: body.context?.message_id,
        });
        return json({ messages: [{ id: "sent" }] });
      }
      if (path.includes("/v3/conversations/")) {
        const attachment = body.attachments?.[0];
        if (attachment?.contentUrl?.startsWith("data:image/png;base64,"))
          uploads.push({
            name: attachment.name,
            contentType: attachment.contentType,
            bytes: Buffer.from(attachment.contentUrl.split(",")[1], "base64"),
          });
        if (
          attachment?.contentType ===
          "application/vnd.microsoft.teams.card.file.consent"
        )
          offers.push(attachment);
        if (
          attachment?.contentType ===
          "application/vnd.microsoft.teams.card.file.info"
        )
          fileCards.push(attachment);
        const card = body.attachments?.[0]?.content;
        if (card?.actions)
          cards.push(
            card.actions.map((a: { data: { eta: string } }) => a.data.eta),
          );
        sent.push({
          path,
          platform: "teams",
          text:
            card?.body?.[0].text ??
            card?.description ??
            body.text ??
            attachment.name,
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
    const [account, peer] = ids[platform];
    const pressed = id.startsWith("press");
    const image = kind === "image";
    const file = kind === "file";
    const group = kind === "group";
    const wrong = kind === "wrong";
    const own = kind === "self";
    const denied = kind === "denied";
    const secondRoom = denied || kind === "second";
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
            msgtype: image
              ? "picture"
              : kind === "voice"
                ? "audio"
                : file
                  ? "file"
                  : "text",
            content: {
              recognition: text,
              downloadCode: image ? "image" : "code",
              fileName: image ? picture.name : "plan.pdf",
            },
            text: { content: text },
            createAt: Date.now(),
          }),
        }),
      );
      return 200;
    }
    if (platform === "matrix") {
      (secondRoom ? otherEvents : events).push({
        type: "m.room.message",
        room_id: wrong ? "!other" : secondRoom ? otherRoom : room,
        event_id: id,
        sender: own
          ? self
          : secondRoom && !flags.samePeer
            ? "@other:example.org"
            : peer,
        origin_server_ts: Date.now(),
        content: image
          ? {
              msgtype: "m.image",
              body: text,
              filename: picture.name,
              url: "mxc://example.org/img",
            }
          : file
            ? {
                msgtype: "m.file",
                body: text,
                filename: "plan.pdf",
                url: "mxc://example.org/plan",
              }
            : { msgtype: "m.text", body: text },
      });
      return 200;
    }
    const endpoint = `${callback}/im/${platform}/${account}`;
    const secret = kind === "invalid" ? "bad" : signingSecret;
    if (platform === "line") {
      const body = JSON.stringify({
        destination: wrong ? peer : account,
        events: id
          ? [
              {
                type: pressed ? "postback" : "message",
                postback: { data: text },
                mode: "active",
                timestamp: Date.now(),
                webhookEventId: id,
                source: {
                  type: group ? "group" : "user",
                  userId: own ? account : denied ? `U${"c".repeat(32)}` : peer,
                },
                message: image
                  ? { type: "image", id, contentProvider: { type: "line" } }
                  : file
                    ? { type: "file", id, fileName: "plan.pdf", fileSize: 7 }
                    : { type: "text", id, text },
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
            id: kind === "tenant" ? "99999" : waba,
            changes: [
              {
                field: "messages",
                value: {
                  messaging_product: "whatsapp",
                  metadata: { phone_number_id: wrong ? "00000" : number },
                  contacts: [{ wa_id: from, profile: { name: "Alice" } }],
                  messages: [
                    {
                      id,
                      from,
                      timestamp: String(now - (kind === "expired" ? 86401 : 0)),
                      image: {
                        id: "790",
                        mime_type: picture.contentType,
                        caption: text,
                      },
                      type: image
                        ? "image"
                        : pressed
                          ? "interactive"
                          : file
                            ? "document"
                            : "text",
                      interactive: {
                        type: "button_reply",
                        button_reply: { id: text, title: "red" },
                      },
                      document: {
                        id: "789",
                        mime_type: "application/pdf",
                        filename: "plan.pdf",
                        caption: text,
                      },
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
      ...(id.startsWith("consent")
        ? {
            type: "invoke",
            name: "fileConsent/invoke",
            value: {
              action: id === "consent-decline" ? "decline" : "accept",
              context: { fileId: text },
              uploadInfo: {
                tenantId: kind === "foreign" ? "foreign" : tenant,
                contentUrl: "https://fixture.sharepoint.com/stored",
                uniqueId: "document",
                fileType: "pdf",
                uploadUrl:
                  kind === "unsafe"
                    ? "https://example.org/onedrive"
                    : `https://fixture.sharepoint.com/onedrive${flags.fileQuery}`,
              },
            },
          }
        : { type: "message" }),
      channelId: "msteams",
      recipient: { id: wrong ? "28:other" : `28:${app}` },
      channelData: { tenant: { id: kind === "tenant" ? "other" : tenant } },
      conversation: {
        id: kind === "wrong-room" ? "elsewhere" : "dm",
        conversationType: group ? "groupChat" : "personal",
        tenantId: tenant,
      },
      serviceUrl: kind === "url" ? "https://example.org/" : serviceUrl,
      from: {
        name: "Alice",
        id: own ? `28:${app}` : denied ? "29:other" : peer,
      },
      id,
      ...(pressed ? { value: { eta: text } } : {}),
      ...(image
        ? {
            attachments: [
              {
                contentUrl: "https://smba.trafficmanager.net/img",
                contentType: picture.contentType,
                name: picture.name,
              },
            ],
          }
        : file
          ? {
              attachments: [
                {
                  contentType:
                    "application/vnd.microsoft.teams.file.download.info",
                  name: "plan.pdf",
                  content: {
                    downloadUrl: `https://fixture.sharepoint.com/teams-plan${flags.fileQuery}`,
                  },
                },
              ],
            }
          : {}),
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
    cards,
    offers,
    fileCredentials,
    fileRequests,
    fileCards,
    typing,
    markup,
    uploads,
    ids,
    token,
    credential: (platform: Platform) =>
      platform === "line"
        ? `${signingSecret}:${token}`
        : platform === "whatsapp"
          ? `${signingSecret}:fixture-verify:${token}`
          : token,
    flags,
    emit,
    acks,
    since,
    sent,
    connected: () => !!socket,
    disconnect: () => socket?.close(),
  };
}
