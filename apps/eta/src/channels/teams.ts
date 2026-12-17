import type { DirectInput } from "./direct";
import type { directInbox } from "./direct-inbox";
import { Buffer } from "node:buffer";
import { createHash, createPublicKey, verify } from "node:crypto";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";
import { ChannelAuthError } from "./adapter";
import { media } from "./direct-files";
import { escapeMarkup } from "./direct-inbox";

interface SigningKey {
  kid: string;
  kty: string;
  n: string;
  e: string;
  endorsements?: string[];
}
const authority = "https://login.botframework.com/v1/.well-known/";
const issuer = "https://api.botframework.com";
const forbidden = () => new Response(null, { status: 403 });

/** Public cloud Bot Connector, single tenant registration. No caller-supplied discovery URLs. */
export async function teamsEndpoint(
  input: DirectInput,
  inbox: ReturnType<typeof directInbox>,
) {
  const [app, tenant] = input.accountId!.split(":") as [string, string];
  let bearer = "";
  let expires = 0;
  async function authorize() {
    if (Date.now() < expires) return bearer;
    const response = await input.http(
      `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: app,
          client_secret: input.token,
          scope: `${issuer}/.default`,
          grant_type: "client_credentials",
        }).toString(),
      },
    );
    if ([400, 401, 403].includes(response.status))
      throw new ChannelAuthError(
        "Teams rejected the tenant, application or secret.",
      );
    const token = JSON.parse(response.text);
    if (response.status !== 200 || !token.access_token)
      throw new Error("Teams authorization failed");
    expires = Date.now() + (token.expires_in - 60) * 1000;
    bearer = `Bearer ${token.access_token}`;
    return bearer;
  }
  await authorize();
  async function discover() {
    const metadata = JSON.parse(
      (await input.http(`${authority}openidconfiguration`)).text,
    );
    if (metadata.jwks_uri !== `${authority}keys` || metadata.issuer !== issuer)
      throw new Error("Unexpected Bot Connector metadata");
    const response = await input.http(metadata.jwks_uri);
    const keys: SigningKey[] = JSON.parse(response.text).keys;
    if (!keys.length) throw new Error("Missing Bot Connector keys");
    return keys;
  }
  inbox.connect((_sender, id, route) => {
    const path = `${route.endpoint!}v3/conversations/${encodeURIComponent(route.room!)}/activities${id ? `/${encodeURIComponent(route.thread!)}` : ""}`;
    async function post(body: object) {
      const reply = await input.http(path, {
        method: "POST",
        headers: {
          Authorization: await authorize(),
          "content-type": "application/json",
        },
        body: JSON.stringify({
          type: "message",
          ...(id ? { replyToId: route.thread } : {}),
          ...body,
        }),
      });
      if (reply.status === 401 || reply.status === 403)
        throw new ChannelAuthError("Teams denied the bot permission to reply.");
      if (reply.status < 200 || reply.status >= 300)
        throw new Error("Teams reply failed");
    }
    return {
      available: () => true,
      async typing(active) {
        if (active) await post({ type: "typing" });
      },
      card: (text, buttons) =>
        post({
          attachments: [
            {
              contentType: "application/vnd.microsoft.card.adaptive",
              content: {
                type: "AdaptiveCard",
                version: "1.4",
                body: [{ type: "TextBlock", text, wrap: true }],
                actions: buttons.map((b) => ({
                  type: "Action.Submit",
                  title: b.label,
                  data: { eta: b.data },
                })),
              },
            },
          ],
        }),
      rich: (text) =>
        post({
          textFormat: "markdown",
          text: escapeMarkup(text),
        }),
      send: (text) => post({ textFormat: "plain", text }),
      async file(file, caption) {
        if (!/^image\/(?:png|jpeg|gif)$/.test(file.contentType))
          throw new Error("Teams OneDrive requires a file token");
        await post({
          textFormat: "plain",
          text: caption,
          attachments: [
            {
              name: file.name,
              contentType: file.contentType,
              contentUrl: `data:${file.contentType};base64,${Buffer.from(
                file.bytes,
              ).toString("base64")}`,
            },
          ],
        });
      },
    };
  });
  let keys = await discover();
  let refreshed = Date.now();
  return async (req: Request) => {
    const jwt = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/i.exec(
      req.headers.get("authorization") ?? "",
    );
    if (!jwt) return forbidden();
    const header = JSON.parse(Buffer.from(jwt[1]!, "base64url").toString());
    if (header.alg !== "RS256" || typeof header.kid !== "string")
      return forbidden();
    const age = Date.now() - refreshed;
    if (
      age > 86400000 ||
      (age > 60000 && !keys.some((k) => k.kid === header.kid))
    ) {
      keys = await discover();
      refreshed = Date.now();
    }
    const key = keys.find(
      (k) =>
        k.kid === header.kid &&
        k.kty === "RSA" &&
        k.endorsements?.includes("msteams"),
    );
    if (
      !key ||
      !verify(
        "RSA-SHA256",
        Buffer.from(`${jwt[1]}.${jwt[2]}`),
        createPublicKey({
          format: "jwk",
          key: { kty: key.kty, n: key.n, e: key.e },
        }),
        Buffer.from(jwt[3]!, "base64url"),
      )
    )
      return forbidden();
    const claims = JSON.parse(Buffer.from(jwt[2]!, "base64url").toString());
    const now = Date.now() / 1000;
    if (
      claims.iss !== issuer ||
      claims.aud !== app ||
      !Number.isFinite(claims.exp) ||
      claims.exp <= now ||
      !Number.isFinite(claims.nbf) ||
      claims.nbf > now
    )
      return forbidden();
    const activity = JSON.parse(await req.text());
    const url = activity.serviceUrl;
    const conversation = activity.conversation;
    if (
      typeof url !== "string" ||
      (claims.serviceurl ?? claims.serviceUrl) !== url ||
      !/^https:\/\/smba\.trafficmanager\.net\/[\w/-]*$/.test(url) ||
      activity.channelId !== "msteams" ||
      activity.recipient?.id !== `28:${app}` ||
      activity.channelData?.tenant?.id !== tenant ||
      (conversation?.tenantId && conversation.tenantId !== tenant)
    )
      return forbidden();
    const sender = activity.from?.id;
    if (
      activity.type === "message" &&
      conversation?.conversationType === "personal" &&
      !conversation.isGroup &&
      conversation.id &&
      activity.id &&
      activity.from?.role !== "bot" &&
      DIRECT_PLATFORMS.teams.sender.test(sender) &&
      (typeof activity.text === "string" ||
        Array.isArray(activity.attachments) ||
        typeof activity.value?.eta === "string")
    ) {
      if (activity.value?.eta) {
        inbox.press(sender, activity.value.eta, conversation.id);
        return new Response(null, { status: 200 });
      }
      const files = (activity.attachments ?? [])
        .filter(
          (a: { contentType: string }) =>
            a.contentType?.startsWith("image/") ||
            a.contentType ===
              "application/vnd.microsoft.teams.file.download.info",
        )
        .map(
          (a: {
            contentType: string;
            contentUrl: string;
            name: string;
            content?: { downloadUrl: string };
          }) => {
            if (a.contentType.startsWith("image/"))
              return async (limit: number) => {
                const auth = await authorize();
                return media(
                  input.http,
                  /^(smba\.trafficmanager\.net|[\w-]+\.asm\.skype\.com)$/,
                  () => a.contentUrl,
                  a.name,
                  a.contentType,
                  () => auth,
                )(limit);
              };
            return media(
              input.http,
              /^[\w-]+\.sharepoint\.com$/,
              () => a.content!.downloadUrl,
              a.name,
            );
          },
        );
      inbox.receive(
        createHash("sha256")
          .update(JSON.stringify([conversation.id, activity.id]))
          .digest("hex"),
        sender,
        activity.text ?? "",
        activity.from.name,
        {
          endpoint: url.endsWith("/") ? url : `${url}/`,
          thread: activity.id,
          room: conversation.id,
        },
        files,
      );
    }
    return new Response(null, { status: 200 });
  };
}
