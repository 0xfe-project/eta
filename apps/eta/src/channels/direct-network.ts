import type { DirectPlatform } from "@eta/client-contracts";
import type { DirectInput } from "./direct";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";
import { egressFor, pinToAddress } from "@searxng-js/sex-egress";
import { proxyFor } from "../web/egress";
import { ChannelAuthError } from "./adapter";

const domains = { feishu: "feishu.cn", kook: "kookapp.cn" };
const streams: Record<DirectPlatform, (host: string) => boolean> = {
  feishu: (host) => host.endsWith(`.${domains.feishu}`),
  kook: (host) => host.endsWith(`.${domains.kook}`),
  wecom: (host) => host === "openws.work.weixin.qq.com",
  slack: (host) =>
    /^(?:wss(?:-\d+)?|wss-primary|wss-backup)\.slack\.com$/.test(host),
  qq: (host) => host === "api.bot.qq.com" || host === "api.sgroup.qq.com",
};

/** Only the platform may nominate an event stream. Never send a bot header to another host. */
export async function connectDirect(
  platform: DirectPlatform,
  raw: string,
  headers: Record<string, string>,
  input: DirectInput,
) {
  const url = new URL(raw);
  if (
    url.protocol !== "wss:" ||
    url.username ||
    url.password ||
    url.port ||
    !streams[platform](url.hostname)
  )
    throw new Error("Unexpected event address");
  url.protocol = "https:";
  const proxy = proxyFor(url.href);
  const [address] = await egressFor(input.privateNetwork ?? false).resolve(
    url,
    !!proxy,
  );
  const pinned = address && !proxy ? pinToAddress(url, address) : undefined;
  const target = pinned?.url ?? url;
  target.protocol = "wss:";
  input.signal?.throwIfAborted();
  return new WebSocket(target.href, {
    headers: { ...headers, ...(pinned ? { Host: pinned.host } : {}) },
    ...(proxy ? { proxy } : {}),
    ...(pinned?.serverName ? { tls: { serverName: pinned.serverName } } : {}),
  });
}

interface Config {
  endpoint?: string;
  headers?: Record<string, string>;
}
interface Request {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  data?: unknown;
  params?: Record<string, string>;
}
/** The JSON subset of ctx.http used by these adapters. All requests use the channel reader. */
export function directHttp(
  platform: Exclude<DirectPlatform, "wecom">,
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
    if (method !== "GET" && method !== "POST")
      throw new Error("Unexpected API method");
    if (typeof second !== "string") options = second;
    const url = new URL(
      path.startsWith("/") ? config.endpoint?.replace(/\/$/, "") + path : path,
    );
    const host = url.hostname;
    const allowed =
      platform === "slack"
        ? host === "slack.com"
        : platform === "qq"
          ? host === "api.bot.qq.com" || host === "bots.qq.com"
          : host.endsWith(`.${domains[platform]}`);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !allowed
    )
      throw new Error("Unexpected API address");
    for (const [key, value] of Object.entries(options.params ?? {}))
      url.searchParams.set(key, value);
    const response = await input.http(url.href, {
      method,
      headers: {
        ...(options.headers?.["content-type"]
          ? {}
          : { "Content-Type": "application/json" }),
        ...headers,
        ...options.headers,
      },
      ...(options.data === undefined
        ? {}
        : {
            body:
              typeof options.data === "string"
                ? options.data
                : JSON.stringify(options.data),
          }),
    });
    const data = JSON.parse(response.text);
    if (
      response.status === 401 ||
      (platform === "qq" &&
        (response.status === 403 ||
          (host === "bots.qq.com" &&
            response.status < 500 &&
            response.status !== 429 &&
            !data.access_token))) ||
      (platform === "slack" &&
        [
          "invalid_auth",
          "not_authed",
          "token_revoked",
          "token_expired",
          "missing_scope",
          "account_inactive",
          "not_allowed_token_type",
          "socket_mode_disabled",
        ].includes(data.error)) ||
      (platform === "feishu" && data?.code === 10003)
    ) {
      const error = new ChannelAuthError(
        `${DIRECT_PLATFORMS[platform].name} rejected the credentials.`,
      );
      fail(error);
      throw error;
    }
    if (
      response.status < 200 ||
      response.status >= 300 ||
      data?.code ||
      (platform === "slack" && !data.ok)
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
    post: async (path: string, data: unknown) =>
      (await request("POST", path, { data })).data,
    ws: (url: string, options?: Config) => ws(url, options?.headers ?? {}),
  });
}
