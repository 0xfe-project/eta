import type { DirectPlatform } from "@eta/client-contracts";
import type { DirectInput } from "./direct";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";
import { egressFor, pinToAddress } from "@searxng-js/sex-egress";
import { proxyFor } from "../web/egress";
import { ChannelAuthError } from "./adapter";
import { FeishuConnectionError, KookConnectionError } from "./direct";

export class FeishuContentError extends Error {}

const domains = { feishu: "feishu.cn", kook: "kookapp.cn" };
const kookApi = (host: string) => host.endsWith(`.${domains.kook}`);
const streams: Record<
  Exclude<DirectPlatform, "matrix" | "teams" | "line" | "whatsapp">,
  (host: string) => boolean
> = {
  dingtalk: (host) =>
    host === "wss-open-connection.dingtalk.com" ||
    host === "wss-open-connection.dingtalk.com.cn",
  feishu: (host) => host.endsWith(`.${domains.feishu}`),
  // KOOK also returns this legacy hostname for WSS. It is not a REST endpoint.
  kook: (host) => kookApi(host) || host === "nws.kaiheila.cn",
  wecom: (host) => host === "openws.work.weixin.qq.com",
  slack: (host) =>
    /^(?:wss(?:-\d+)?|wss-primary|wss-backup)\.slack\.com$/.test(host),
  qq: (host) => host === "api.bot.qq.com" || host === "api.sgroup.qq.com",
};

/** Only the platform may nominate an event stream. Never send a bot header to another host. */
export async function connectDirect(
  platform: keyof typeof streams,
  raw: string,
  headers: Record<string, string>,
  input: DirectInput,
) {
  const url = URL.parse(raw);
  if (
    !url ||
    url.protocol !== "wss:" ||
    url.username ||
    url.password ||
    (platform === "kook" && url.hash) ||
    url.port ||
    !streams[platform](url.hostname)
  ) {
    if (platform === "kook") {
      if (url && !streams.kook(url.hostname))
        throw new KookConnectionError("host");
      if (url?.port) throw new KookConnectionError("port");
      throw new KookConnectionError("address");
    }
    throw new Error("Unexpected event address");
  }
  url.protocol = "https:";
  const proxy = proxyFor(url.href);
  const [address] = await egressFor(input.privateNetwork ?? false)
    .resolve(url, !!proxy)
    .catch((error) => {
      if (platform === "kook") throw new KookConnectionError("resolution");
      if (platform === "feishu")
        throw new FeishuConnectionError("resolution", error);
      throw error;
    });
  const pinned =
    platform === "feishu"
      ? undefined
      : address && !proxy
        ? pinToAddress(url, address)
        : undefined;
  const target = pinned?.url ?? url;
  target.protocol = "wss:";
  input.signal?.throwIfAborted();
  return new WebSocket(target.href, {
    headers: { ...headers, ...(pinned ? { Host: pinned.host } : {}) },
    ...(proxy ? { proxy } : {}),
    ...(pinned?.serverName ? { tls: { serverName: pinned.serverName } } : {}),
  });
}

type HttpPlatform = Exclude<DirectPlatform, "wecom" | "teams">;
interface Policy {
  emptyOnMissing?: (path: string) => boolean;
  putPath?: (path: string) => string;
  failed?: (data: { ok?: boolean }) => boolean;
  host: (host: string, input: DirectInput) => boolean;
  denied?: (
    status: number,
    data: { access_token?: string; error: string; code?: number },
    host: string,
  ) => boolean;
}
const forbidden = (status: number) => status === 403;
const invalid = (status: number) => status === 400 || forbidden(status);
const policies: Record<HttpPlatform, Policy> = {
  matrix: {
    // New accounts have no m.direct event until they mark the first private room.
    emptyOnMissing: (path) => path.endsWith("/account_data/m.direct"),
    // Satori 4.4 seeds transaction IDs in [0,1000]. Avoid reuse across restarts.
    putPath: (path) =>
      path.replace(
        /\/send\/m\.room\.message\/\d+$/,
        `/send/m.room.message/${crypto.randomUUID()}`,
      ),
    host: (host, input) => host === input.accountId!.split(":")[1],
    denied: forbidden,
  },
  line: { host: (host) => host === "api.line.me", denied: forbidden },
  whatsapp: { host: (host) => host === "graph.facebook.com", denied: invalid },
  dingtalk: {
    host: (host) => host === "api.dingtalk.com" || host === "oapi.dingtalk.com",
    denied: invalid,
  },
  slack: {
    failed: (data) => !data.ok,
    host: (host) => host === "slack.com",
    denied: (_status, data) =>
      [
        "invalid_auth",
        "not_authed",
        "token_revoked",
        "token_expired",
        "missing_scope",
        "account_inactive",
        "not_allowed_token_type",
        "socket_mode_disabled",
      ].includes(data.error),
  },
  qq: {
    host: (host) => host === "api.bot.qq.com" || host === "bots.qq.com",
    denied: (status, data, host) =>
      forbidden(status) ||
      (host === "bots.qq.com" &&
        status < 500 &&
        status !== 429 &&
        !data.access_token),
  },
  feishu: {
    host: streams.feishu,
    denied: (_status, data) => data.code === 10003,
  },
  kook: { host: kookApi },
};
interface Config {
  endpoint?: string;
  headers?: Record<string, string>;
}
interface Request {
  method?: "GET" | "POST" | "PUT";
  headers?: Record<string, string>;
  data?: unknown;
  params?: Record<string, string>;
}
/** The JSON subset of ctx.http used by these adapters. All requests use the channel reader. */
export function directHttp(
  platform: HttpPlatform,
  input: DirectInput,
  ws: (url: string, headers: Record<string, string>) => Promise<WebSocket>,
  fail: (error: Error) => void,
  config: Config = {},
) {
  const headers = { ...config.headers };
  const request = async (
    first: string,
    second: string | Request,
    options: Request = {},
  ) => {
    // QQ uses http(path, config). The other plugins use http(method, path, config).
    input.signal?.throwIfAborted();
    const path = typeof second === "string" ? second : first;
    const method = typeof second === "string" ? first : second.method;
    if (method !== "GET" && method !== "POST" && method !== "PUT")
      throw new Error("Unexpected API method");
    if (typeof second !== "string") options = second;
    const url = new URL(
      path.startsWith("/") ? config.endpoint?.replace(/\/$/, "") + path : path,
    );
    const host = url.hostname;
    const policy = policies[platform];
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !policy.host(host, input)
    )
      throw new Error("Unexpected API address");
    for (const [key, value] of Object.entries(options.params ?? {}))
      url.searchParams.set(key, value);
    const form =
      options.data instanceof FormData ? new Response(options.data) : undefined;
    const response = await input.http(url.href, {
      method,
      headers: {
        ...(options.headers?.["content-type"]
          ? {}
          : { "Content-Type": "application/json" }),
        ...headers,
        ...options.headers,
        ...(form ? { "Content-Type": form.headers.get("content-type")! } : {}),
      },
      ...(options.data === undefined
        ? {}
        : {
            body:
              options.data instanceof Uint8Array
                ? options.data
                : form
                  ? new Uint8Array(await form.arrayBuffer())
                  : typeof options.data === "string"
                    ? options.data
                    : JSON.stringify(options.data),
          }),
    });
    if (response.status === 404 && policy.emptyOnMissing?.(path))
      return { data: {}, status: response.status, headers: response.headers };
    const data =
      response.text && response.status !== 401 ? JSON.parse(response.text) : {};
    if (
      response.status === 401 ||
      // A malformed card or unsupported media format is not an authentication failure.
      (!(
        response.status === 400 &&
        ((platform === "whatsapp" &&
          !path.endsWith("/phone_numbers") &&
          data.error?.code !== 190) ||
          (platform === "dingtalk" && !path.endsWith("/accessToken")))
      ) &&
        policy.denied?.(response.status, data, host))
    ) {
      const error = new ChannelAuthError(
        platform === "kook" && path.startsWith("/gateway/")
          ? "KOOK gateway rejected authentication. Check Bot Token access."
          : platform === "kook" && path === "/user/me"
            ? "KOOK Bot ID lookup rejected authentication. Check Bot Token access."
            : `${DIRECT_PLATFORMS[platform].name} rejected the credentials.`,
      );
      fail(error);
      throw error;
    }
    // Only a definite content rejection allows a second send in another format.
    if (
      platform === "feishu" &&
      response.status === 400 &&
      (data.code === 230025 ||
        data.code === 230099 ||
        data.code === 230054 ||
        (data.code === 230001 && /content/i.test(data.msg)))
    )
      throw new FeishuContentError("Feishu rejected the message content.");
    if (
      response.status < 200 ||
      response.status >= 300 ||
      data?.code ||
      policy.failed?.(data)
    )
      throw new Error("Platform request failed");
    return { data, status: response.status, headers: response.headers };
  };
  return Object.assign(request, {
    isError: () => false,
    config: { ...config, headers },
    extend: (next: Config) =>
      directHttp(platform, input, ws, fail, {
        ...config,
        ...next,
        headers: { ...headers, ...next.headers },
      }),
    get: async (path: string, options?: Request) =>
      (await request("GET", path, options)).data,
    put: async (path: string, data: unknown) =>
      (
        await request("PUT", policies[platform].putPath?.(path) ?? path, {
          data,
        })
      ).data,
    post: async (path: string, data: unknown, options?: Request) =>
      (await request("POST", path, { ...options, data })).data,
    ws: (url: string, options?: Config) => ws(url, options?.headers ?? {}),
  });
}
