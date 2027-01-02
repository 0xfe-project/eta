import type { DirectPlatform } from "@eta/client-contracts";
import type { DirectInput } from "./direct-drivers";
import { DIRECT_PLATFORMS } from "@eta/client-contracts";
import { egressFor, pinToAddress } from "@searxng-js/sex-egress";
import { proxyFor } from "../web/egress";
import { ChannelAuthError } from "./adapter";
import { DIRECT_DRIVERS, FeishuContentError } from "./direct-drivers";

export { FeishuContentError };

type StreamPlatform = Exclude<
  DirectPlatform,
  "matrix" | "teams" | "line" | "whatsapp"
>;

/** Only the platform may nominate an event stream. Never send a bot header to another host. */
export async function connectDirect(
  platform: StreamPlatform,
  raw: string,
  headers: Record<string, string>,
  input: DirectInput,
) {
  const wsPolicy = DIRECT_DRIVERS[platform].ws;
  if (!wsPolicy) throw new Error("Unexpected event address");
  const url = URL.parse(raw);
  if (
    !url ||
    url.protocol !== "wss:" ||
    url.username ||
    url.password ||
    (wsPolicy.rejectHash && url.hash) ||
    url.port ||
    !wsPolicy.host(url.hostname)
  ) {
    if (wsPolicy.invalidUrlError) throw wsPolicy.invalidUrlError(url);
    throw new Error("Unexpected event address");
  }
  url.protocol = "https:";
  const proxy = proxyFor(url.href);
  const [address] = await egressFor(input.privateNetwork ?? false)
    .resolve(url, !!proxy)
    .catch((error) => {
      if (wsPolicy.resolutionError) throw wsPolicy.resolutionError(error);
      throw error;
    });
  const pinned = wsPolicy.skipAddressPin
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
  const policy = DIRECT_DRIVERS[platform].http;
  if (!policy) throw new Error(`HTTP policy not configured for ${platform}`);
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
      policy.denied?.(response.status, data, host, path)
    ) {
      const error = new ChannelAuthError(
        policy.authErrorMessage?.(path) ??
          `${DIRECT_PLATFORMS[platform].name} rejected the credentials.`,
      );
      fail(error);
      throw error;
    }
    const classified = policy.classifyResponseError?.(response.status, data);
    if (classified !== undefined) throw classified;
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
        await request("PUT", policy.putPath?.(path) ?? path, {
          data,
        })
      ).data,
    post: async (path: string, data: unknown, options?: Request) =>
      (await request("POST", path, { ...options, data })).data,
    ws: (url: string, options?: Config) => ws(url, options?.headers ?? {}),
  });
}
