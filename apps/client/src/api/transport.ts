import type {
  RpcAction,
  RpcArgs,
  RpcResult,
  RpcTarget,
} from "@eta/client-contracts/rpc";
import { useHost } from "../services/host";
import { ensureEtaQueryBridge } from "./eta-query";

ensureEtaQueryBridge();

interface RpcCallOptions {
  timeoutMs?: number;
}

interface HttpRequestInit extends RequestInit {
  timeoutMs?: number;
  auth?: boolean;
  originOverride?: string;
}

type HostInstance = ReturnType<typeof useHost>;

export interface ApiTransport {
  host: HostInstance;
  rpc: <T extends RpcTarget, A extends RpcAction<T>>(
    target: T,
    action: A,
    args: RpcArgs<T, A>,
    options?: RpcCallOptions,
  ) => Promise<RpcResult<T, A>>;
  http: (path: string, init?: HttpRequestInit) => Promise<Response>;
}

function normalizeHeaders(
  input: HeadersInit | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input) return out;
  if (typeof (input as Headers).forEach === "function") {
    (input as Headers).forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  if (Symbol.iterator in (input as object)) {
    for (const [key, value] of input as Iterable<[string, string]>) {
      out[key] = value;
    }
    return out;
  }
  for (const [key, value] of Object.entries(input as Record<string, string>)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** Creates a typed RPC + authenticated HTTP transport bound to `host`. */
export function createTransport(host: HostInstance): ApiTransport {
  function rpc<T extends RpcTarget, A extends RpcAction<T>>(
    target: T,
    action: A,
    args: RpcArgs<T, A>,
    options?: RpcCallOptions,
  ): Promise<RpcResult<T, A>> {
    return host.call<RpcResult<T, A>>(target, action, args, {
      timeoutMs: options?.timeoutMs,
      silent: true,
    });
  }

  async function http(path: string, init?: HttpRequestInit): Promise<Response> {
    const address = host.address();
    const origin = init?.originOverride ?? address?.origin;
    if (!origin) throw new Error("Connect to an Eta host first.");

    const {
      timeoutMs = 30_000,
      auth = true,
      originOverride: _originOverride,
      headers: rawHeaders,
      signal: callerSignal,
      ...restInit
    } = init ?? {};

    const headers = normalizeHeaders(rawHeaders);
    const hasAuth = Object.keys(headers).some(
      (key) => key.toLowerCase() === "authorization",
    );
    if (auth && address?.token && !hasAuth) {
      headers.Authorization = `Bearer ${address.token}`;
    }

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = callerSignal
      ? AbortSignal.any([callerSignal, timeoutSignal])
      : timeoutSignal;

    const response = await fetch(new URL(path, origin), {
      ...restInit,
      headers: Object.keys(headers).length ? headers : undefined,
      credentials: "same-origin",
      redirect: "error",
      signal,
    });
    if (!response.ok) {
      throw new Error(`${path}: HTTP ${response.status}`);
    }
    return response;
  }

  return { host, rpc, http };
}

/** Component hook returning a typed transport for the current Eta host. */
export function useTransport(): ApiTransport {
  return createTransport(useHost());
}
