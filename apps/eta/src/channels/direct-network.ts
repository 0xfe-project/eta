import type { DirectPlatform } from "@eta/client-contracts";
import type { DirectInput } from "./direct";
import { egressFor, pinToAddress } from "@searxng-js/sex-egress";
import { proxyFor } from "../web/egress";
import { ChannelAuthError } from "./adapter";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";

const domains = { feishu: "feishu.cn", kook: "kookapp.cn" };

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
    !url.hostname.endsWith("." + domains[platform])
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

type Config = { endpoint?: string; headers?: Record<string, string> };
type Request = { data?: unknown; params?: Record<string, string> };
/** The JSON subset of ctx.http used by these adapters. All requests use the channel reader. */
export function directHttp(
  platform: DirectPlatform,
  input: DirectInput,
  ws: (url: string, headers: Record<string, string>) => Promise<WebSocket>,
  fail: (error: Error) => void,
  config: Config = {},
) {
  const headers = { ...config.headers };
  const request = async (
    method: "GET" | "POST",
    path: string,
    options: Request = {},
  ) => {
    const url = new URL(path.startsWith("/") ? config.endpoint + path : path);
    if (
      url.protocol !== "https:" ||
      !url.hostname.endsWith("." + domains[platform])
    )
      throw new Error("Unexpected API address");
    for (const [key, value] of Object.entries(options.params ?? {}))
      url.searchParams.set(key, value);
    const response = await input.http(url.href, {
      method,
      headers: { ...headers, "Content-Type": "application/json" },
      ...(options.data === undefined
        ? {}
        : { body: JSON.stringify(options.data) }),
    });
    const data = JSON.parse(response.text);
    if (
      response.status === 401 ||
      (platform === "feishu" && data?.code === 10003)
    ) {
      const error = new ChannelAuthError(
        DIRECT_PLATFORMS[platform].name + " rejected the credentials.",
      );
      fail(error);
      throw error;
    }
    if (response.status < 200 || response.status >= 300 || data?.code)
      throw new Error("Platform request failed");
    return { data, status: response.status };
  };
  return Object.assign(request, {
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
