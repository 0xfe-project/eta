import type { EtaRawCallArgs } from "@eta/client-contracts";
import type {
  ErrorProblem,
  EtaAppRouter,
  EtaTrpcErrorShape,
} from "@eta/client-contracts/trpc";
import type { TRPCClient, TRPCLink } from "@trpc/client";
import {
  TRPC_CAPABILITY_HEADER,
  WELL_KNOWN_HOST_PATH,
} from "@eta/client-contracts";
import { WireError, wireErrorOf } from "@eta/client-contracts/wire";
import {
  createTRPCClient,
  httpBatchLink,
  httpLink,
  routerType,
  TRPCClientError,
} from "@trpc/client";
import { observable } from "@trpc/server/observable";
import { signal, untracked } from "nsh";
import { isConnectionWireError, useHost } from "../services/host";
import {
  problemDetail,
  problemHasDetail,
  problemText,
} from "../services/problem-text";
import { showToast } from "../shared/toast-store";

export interface EtaTrpcCallContext extends Record<string, unknown> {
  timeoutMs?: number;
  silent?: boolean;
  preferHttp?: boolean;
  preferWs?: boolean;
}

export type EtaTrpcClient = TRPCClient<
  EtaAppRouter,
  Partial<EtaTrpcCallContext>
>;

export interface CreateEtaTrpcOptions {
  /** Default `silent` policy when per-call `context.silent` is omitted. */
  defaultSilent?: boolean;
  /** Send every call of this client over `/ws`, as `context.preferWs` does for one call. */
  preferWs?: boolean;
  /** Optional custom `fetch` implementation for tests. */
  fetch?: typeof fetch;
}

type HostInstance = ReturnType<typeof useHost>;
type ProbeHost = Partial<
  Pick<HostInstance, "address" | "subscriptionWire" | "state" | "hasConnected">
>;

interface HostTrpcState {
  httpDisabledKey: ReturnType<typeof signal<string | undefined>>;
  probedSupportKey: ReturnType<typeof signal<string | undefined>>;
  probedUnsupportedKey: string | undefined;
  inFlightProbes: Map<
    string,
    { fetchImpl: typeof fetch; promise: Promise<boolean> }
  >;
  mutationQueues: Map<string, Promise<unknown>>;
  wireIds: WeakMap<object, number>;
  nextWireId: number;
  clients: Map<string, EtaTrpcClient>;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const PROBE_TIMEOUT_MS = 3_000;
const INTERNAL_TIMEOUT_HEADER = "x-eta-trpc-timeout-ms";
const PLACEHOLDER_TRPC_URL = "http://eta-trpc.invalid/trpc";

const hostStates = new WeakMap<HostInstance, HostTrpcState>();

function stateForHost(host: HostInstance): HostTrpcState {
  let state = hostStates.get(host);
  if (!state) {
    state = {
      httpDisabledKey: signal<string | undefined>(undefined),
      probedSupportKey: signal<string | undefined>(undefined),
      probedUnsupportedKey: undefined,
      inFlightProbes: new Map(),
      mutationQueues: new Map(),
      clients: new Map(),
      wireIds: new WeakMap(),
      nextWireId: 0,
    };
    hostStates.set(host, state);
  }
  return state;
}

function wireKeyOf(state: HostTrpcState, wire: object | undefined): number {
  if (!wire) return 0;
  let id = state.wireIds.get(wire);
  if (id === undefined) {
    state.nextWireId += 1;
    id = state.nextWireId;
    state.wireIds.set(wire, id);
  }
  return id;
}

function connectionKeyFor(
  host: Partial<Pick<HostInstance, "address" | "subscriptionWire">>,
  reactive: boolean,
): string | undefined {
  const state = stateForHost(host as HostInstance);
  const address = reactive
    ? host.address?.()
    : untracked(() => host.address?.());
  if (!address?.origin) return undefined;
  const wire = reactive
    ? host.subscriptionWire?.()
    : untracked(() => host.subscriptionWire?.());
  return `${address.origin}|${wireKeyOf(state, wire)}`;
}

function isHttpDisabledUntracked(host: HostInstance): boolean {
  const key = connectionKeyFor(host, false);
  if (!key) return false;
  return untracked(stateForHost(host).httpDisabledKey) === key;
}

function formatNonJsonHttpReason(
  status: number,
  statusText: string,
  contentType: string,
  bodyText: string,
  isUnavailableStatus: boolean,
): string {
  if (status === 200) {
    return "HTTP 200: tRPC HTTP unavailable";
  }
  const normalizedBody = bodyText.replace(/\s+/g, " ").trim();
  const isHtml =
    contentType.includes("text/html") || normalizedBody.startsWith("<");
  const trimmedStatusText = statusText.trim();
  if (isHtml) {
    const reason =
      trimmedStatusText ||
      (isUnavailableStatus
        ? "tRPC HTTP unavailable"
        : "unexpected HTML response");
    return `HTTP ${status}: ${reason}`;
  }
  const snippet = normalizedBody.slice(0, 120);
  const reason =
    snippet ||
    trimmedStatusText ||
    (isUnavailableStatus ? "tRPC HTTP unavailable" : "");
  return reason ? `HTTP ${status}: ${reason}` : `HTTP ${status}`;
}

function logTrpcHttpFailure(
  path: string,
  status: number,
  contentType: string,
  snippet: string,
): void {
  console.warn("[eta][trpc] HTTP error response", {
    path,
    status,
    contentType: contentType || "(none)",
    snippet: snippet.slice(0, 200),
  });
}

function latchHttpDisabled(host: HostInstance, key: string | undefined): void {
  if (key === undefined) return;
  stateForHost(host).httpDisabledKey.set(key);
}

/** Reactive predicate: whether `/trpc` HTTP was latched disabled for the current connection. */
export function isTrpcHttpDisabledForHost(
  host: Partial<Pick<HostInstance, "address" | "subscriptionWire">>,
): boolean {
  const key = connectionKeyFor(host, true);
  if (!key) return false;
  return stateForHost(host as HostInstance).httpDisabledKey() === key;
}

/** Reactive predicate: whether cold-start HTTP probing confirmed `/trpc` before `/ws` hello. */
export function isTrpcHttpProbedForHost(host: ProbeHost): boolean {
  const key = connectionKeyFor(host, true);
  if (!key) return false;
  const wireState = host.state?.();
  const wsSeenHello =
    wireState?.status === "open" || host.hasConnected?.() === true;
  if (wsSeenHello) return false;
  return stateForHost(host as HostInstance).probedSupportKey() === key;
}

/** Reactive predicate: whether the current host supports `/trpc` HTTP RPC right now. */
export function isTrpcHttpAvailable(host: HostInstance): boolean {
  const address = host.address();
  const wireState = host.state();
  if (!address?.origin || isTrpcHttpDisabledForHost(host)) return false;
  return wireState.supportsTrpc === true || isTrpcHttpProbedForHost(host);
}

/**
 * Probes `HEAD /.well-known/eta/host` to discover `x-eta-trpc: 1` during cold start before `/ws`
 * finishes connecting (or when `/ws` is blocked on weak networks). Concurrent calls for the same
 * connection are deduplicated; transient fetch errors do not latch legacy mode.
 */
export function probeTrpcCapabilityForHost(
  host: ProbeHost,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const address = untracked(() => host.address?.());
  const key = connectionKeyFor(host, false);
  if (!address?.origin || !key) return Promise.resolve(false);

  const state = stateForHost(host as HostInstance);
  if (untracked(state.httpDisabledKey) === key) return Promise.resolve(false);

  const wireState = untracked(() => host.state?.());
  if (wireState?.supportsTrpc === true) return Promise.resolve(true);

  const wsSeenHello =
    wireState?.status === "open" ||
    untracked(() => host.hasConnected?.()) === true;
  if (wsSeenHello || state.probedUnsupportedKey === key) {
    return Promise.resolve(false);
  }
  if (untracked(state.probedSupportKey) === key) return Promise.resolve(true);

  const existing = state.inFlightProbes.get(key);
  if (existing && existing.fetchImpl === fetchImpl) return existing.promise;

  const probePromise = (async () => {
    try {
      const response = await fetchImpl(
        new URL(WELL_KNOWN_HOST_PATH, address.origin).toString(),
        {
          method: "HEAD",
          credentials: "same-origin",
          redirect: "error",
          signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        },
      );
      const supported =
        response.ok && response.headers.get(TRPC_CAPABILITY_HEADER) === "1";
      if (connectionKeyFor(host, false) === key) {
        if (supported) state.probedSupportKey.set(key);
        else state.probedUnsupportedKey = key;
      }
      return supported;
    } catch {
      return false;
    }
  })();

  state.inFlightProbes.set(key, { fetchImpl, promise: probePromise });
  void probePromise.finally(() => {
    const current = state.inFlightProbes.get(key);
    if (current?.promise === probePromise) {
      state.inFlightProbes.delete(key);
    }
  });
  return probePromise;
}

function canUseHttpUntracked(host: HostInstance): boolean {
  const key = connectionKeyFor(host, false);
  if (!key) return false;
  const state = stateForHost(host);
  if (untracked(state.httpDisabledKey) === key) return false;
  const wireState = untracked(host.state);
  if (wireState.supportsTrpc === true) return true;
  const wsSeenHello =
    wireState.status === "open" || untracked(host.hasConnected) === true;
  if (wsSeenHello) return false;
  return untracked(state.probedSupportKey) === key;
}

function hasDefinitiveLegacyAnswerUntracked(host: HostInstance): boolean {
  const key = connectionKeyFor(host, false);
  if (!key) return true;
  const state = stateForHost(host);
  if (untracked(state.httpDisabledKey) === key) return true;
  if (state.probedUnsupportedKey === key) return true;
  const wireState = untracked(host.state);
  if (wireState.supportsTrpc === true) return false;
  return wireState.status === "open" || untracked(host.hasConnected) === true;
}

function isWsReadyUntracked(host: HostInstance): boolean {
  return untracked(host.state).status === "open" && !untracked(host.paused);
}

function parseProcedureTargetAction(
  path: string,
  input: unknown,
): { target: string; action: string; args: unknown } {
  if (path === "_raw.dispatch") {
    const raw = input as EtaRawCallArgs;
    return {
      target: raw.target,
      action: raw.action,
      args: raw.args,
    };
  }
  const dot = path.indexOf(".");
  if (dot <= 0 || dot === path.length - 1) {
    throw new Error(`Invalid tRPC procedure path: ${path}`);
  }
  return {
    target: path.slice(0, dot),
    action: path.slice(dot + 1),
    args: input,
  };
}

function targetOfOperation(path: string, input: unknown): string {
  if (path === "_raw.dispatch") {
    const raw = input as Partial<EtaRawCallArgs> | undefined;
    if (typeof raw?.target === "string" && raw.target !== "") return raw.target;
  }
  const dot = path.indexOf(".");
  return dot > 0 ? path.slice(0, dot) : path;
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

function extractProblem(value: unknown): ErrorProblem | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const candidate = value as { code?: unknown; params?: unknown };
  if (typeof candidate.code !== "string") return undefined;
  if (
    candidate.params !== undefined &&
    (typeof candidate.params !== "object" || candidate.params === null)
  ) {
    return { code: candidate.code };
  }
  return candidate as ErrorProblem;
}

function syntheticErrorShape(
  message: string,
  problem: ErrorProblem,
): EtaTrpcErrorShape {
  return {
    code: -32600,
    message,
    data: {
      code: "BAD_REQUEST",
      httpStatus: 400,
      etaProblem: problem,
    },
  };
}

function wrapWithTrpcClientError(
  error: unknown,
  shape?: EtaTrpcErrorShape,
  meta?: Record<string, unknown>,
): TRPCClientError<EtaAppRouter> {
  if (error instanceof TRPCClientError) return error;
  const wireError = wireErrorOf(error);
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Unknown error";
  const resolvedShape =
    shape ??
    (wireError?.problem !== undefined
      ? syntheticErrorShape(wireError.message, wireError.problem)
      : undefined);
  return new TRPCClientError<EtaAppRouter>(message, {
    ...(resolvedShape !== undefined
      ? { result: { error: resolvedShape } }
      : {}),
    ...(error instanceof Error ? { cause: error } : {}),
    ...(meta !== undefined ? { meta } : {}),
  });
}

function enqueueTargetMutation<T>(
  state: HostTrpcState,
  target: string,
  work: () => Promise<T>,
): Promise<T> {
  const prev = state.mutationQueues.get(target) ?? Promise.resolve();
  const next = prev.then(work, work);
  const settled = next.then(
    () => undefined,
    () => undefined,
  );
  state.mutationQueues.set(target, settled);
  void settled.finally(() => {
    if (state.mutationQueues.get(target) === settled) {
      state.mutationQueues.delete(target);
    }
  });
  return next;
}

/** Terminating TRPCLink adapting tRPC calls to legacy `/ws` `Wire.call` frames byte-identically. */
export function etaLegacyWsLink(
  host: HostInstance,
): TRPCLink<EtaAppRouter, { context: Pick<EtaTrpcCallContext, "timeoutMs"> }> {
  return () =>
    ({ op }) =>
      observable((observer) => {
        let cancelled = false;
        const { target, action, args } = parseProcedureTargetAction(
          op.path,
          op.input,
        );
        const ctx = op.context as EtaTrpcCallContext | undefined;
        const callOptions: { timeoutMs?: number; silent: boolean } = {
          silent: true,
        };
        if (ctx?.timeoutMs !== undefined) {
          callOptions.timeoutMs = ctx.timeoutMs;
        }
        void host.call(target, action, args, callOptions).then(
          (data) => {
            if (cancelled) return;
            observer.next({ result: { type: "data", data } });
            observer.complete();
          },
          (error) => {
            if (cancelled) return;
            observer.error(error as TRPCClientError<EtaAppRouter>);
          },
        );
        return () => {
          cancelled = true;
        };
      });
}

function createEtaHttpLinks(
  host: HostInstance,
  fetchImpl: typeof fetch = fetch,
): {
  batch: TRPCLink<
    EtaAppRouter,
    { context: Pick<EtaTrpcCallContext, "timeoutMs"> }
  >;
  single: TRPCLink<
    EtaAppRouter,
    { context: Pick<EtaTrpcCallContext, "timeoutMs"> }
  >;
} {
  const customFetch: typeof fetch = async (input, init) => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const parsed = new URL(rawUrl);
    const headers = normalizeHeaders(init?.headers);

    let timeoutMs = DEFAULT_TIMEOUT_MS;
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === INTERNAL_TIMEOUT_HEADER) {
        const parsedTimeout = Number(headers[key]);
        if (Number.isFinite(parsedTimeout) && parsedTimeout > 0) {
          timeoutMs = parsedTimeout;
        }
        delete headers[key];
      }
    }

    const address = untracked(host.address);
    const key = connectionKeyFor(host, false);
    if (!address?.origin) {
      throw new WireError("disconnected", "Connect to an Eta host first.");
    }

    const hasAuth = Object.keys(headers).some(
      (headerName) => headerName.toLowerCase() === "authorization",
    );
    if (address.token && !hasAuth) {
      headers.Authorization = `Bearer ${address.token}`;
    }

    const targetUrl = new URL(
      `${parsed.pathname}${parsed.search}`,
      address.origin,
    ).toString();

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    let timedOut = false;
    timeoutSignal.addEventListener(
      "abort",
      () => {
        timedOut = true;
      },
      { once: true },
    );
    const signal = init?.signal
      ? AbortSignal.any([init.signal, timeoutSignal])
      : timeoutSignal;

    let response: Response;
    try {
      response = await fetchImpl(targetUrl, {
        ...init,
        headers: Object.keys(headers).length ? headers : undefined,
        credentials: "same-origin",
        redirect: "error",
        signal,
      });
    } catch (error) {
      if (timedOut) {
        throw new WireError(
          "timeout",
          `${parsed.pathname.replace(/^\/trpc\//, "")} timed out`,
        );
      }
      if (error instanceof WireError) throw error;
      throw new WireError(
        "disconnected",
        error instanceof Error ? error.message : String(error),
      );
    }

    const contentType =
      response.headers.get("content-type")?.toLowerCase() ?? "";
    if (!contentType.includes("application/json")) {
      const bodyText = await response.text().catch(() => "");
      const procedurePath =
        parsed.pathname.replace(/^\/trpc\/?/, "") || parsed.pathname;
      const isUnavailableStatus =
        response.status === 200 ||
        response.status === 404 ||
        response.status === 405;
      logTrpcHttpFailure(
        procedurePath,
        response.status,
        contentType,
        bodyText.replace(/\s+/g, " ").trim(),
      );
      if (isUnavailableStatus) {
        latchHttpDisabled(host, key);
      }
      throw new WireError(
        "server",
        formatNonJsonHttpReason(
          response.status,
          response.statusText,
          contentType,
          bodyText,
          isUnavailableStatus,
        ),
      );
    }

    return response;
  };

  const batch = httpBatchLink({
    url: PLACEHOLDER_TRPC_URL,
    fetch: customFetch as never,
    maxItems: 20,
    maxURLLength: 8192,
  }) as unknown as TRPCLink<
    EtaAppRouter,
    { context: Pick<EtaTrpcCallContext, "timeoutMs"> }
  >;

  const single = httpLink({
    url: PLACEHOLDER_TRPC_URL,
    fetch: customFetch as never,
    headers({ op }) {
      const timeoutMs = (op.context as EtaTrpcCallContext | undefined)
        ?.timeoutMs;
      if (timeoutMs === undefined) return {};
      return { [INTERNAL_TIMEOUT_HEADER]: String(timeoutMs) };
    },
  }) as unknown as TRPCLink<
    EtaAppRouter,
    { context: Pick<EtaTrpcCallContext, "timeoutMs"> }
  >;

  return { batch, single };
}

function createRoutingLink(
  host: HostInstance,
  fetchImpl?: typeof fetch,
  preferWs = false,
): TRPCLink<EtaAppRouter, { context: EtaTrpcCallContext }> {
  const wsTerminating = etaLegacyWsLink(host);
  const httpTerminating = createEtaHttpLinks(host, fetchImpl);
  const hostState = stateForHost(host);

  return (runtime) => {
    const wsLink = wsTerminating(runtime);
    const httpBatchTransportLink = httpTerminating.batch(runtime);
    const httpSingleTransportLink = httpTerminating.single(runtime);

    return ({ op }) =>
      observable((observer) => {
        let disposed = false;
        let innerSub: { unsubscribe: () => void } | undefined;
        let cancelPending: (() => void) | undefined;

        const runDirect = (
          link: ReturnType<typeof wsTerminating>,
          onError?: (err: unknown) => void,
        ) => {
          innerSub = link({
            op,
            next: () => {
              throw new Error("Terminating link cannot forward operations.");
            },
          }).subscribe({
            next(value) {
              if (!disposed) observer.next(value);
            },
            error(err) {
              if (disposed) return;
              if (onError) {
                onError(err);
                return;
              }
              observer.error(err);
            },
            complete() {
              if (!disposed) observer.complete();
            },
          });
        };

        const ctx = op.context as EtaTrpcCallContext | undefined;

        const runHttpOp = () => {
          if (op.type !== "mutation") {
            const queryLink =
              ctx?.timeoutMs === undefined
                ? httpBatchTransportLink
                : httpSingleTransportLink;
            runDirect(queryLink, (err) => {
              if (
                (isConnectionWireError(err) || isHttpDisabledUntracked(host)) &&
                ctx?.preferHttp !== true &&
                isWsReadyUntracked(host)
              ) {
                runDirect(wsLink);
                return;
              }
              observer.error(err as TRPCClientError<EtaAppRouter>);
            });
            return;
          }
          const target = targetOfOperation(op.path, op.input);
          let cancelThisOp: (() => void) | undefined;
          cancelPending = () => cancelThisOp?.();
          void enqueueTargetMutation(
            hostState,
            target,
            () =>
              new Promise<void>((resolve) => {
                let settled = false;
                const finish = () => {
                  if (settled) return;
                  settled = true;
                  resolve();
                };
                cancelThisOp = finish;
                if (disposed) {
                  finish();
                  return;
                }
                innerSub = httpSingleTransportLink({
                  op,
                  next: () => {
                    throw new Error(
                      "Terminating link cannot forward operations.",
                    );
                  },
                }).subscribe({
                  next(value) {
                    if (!disposed) observer.next(value);
                  },
                  error(err) {
                    finish();
                    if (!disposed) observer.error(err);
                  },
                  complete() {
                    finish();
                    if (!disposed) observer.complete();
                  },
                });
              }),
          );
        };

        if (preferWs || ctx?.preferWs === true) {
          runDirect(wsLink);
        } else if (canUseHttpUntracked(host)) {
          runHttpOp();
        } else if (!hasDefinitiveLegacyAnswerUntracked(host)) {
          void probeTrpcCapabilityForHost(host, fetchImpl).then(() => {
            if (disposed) return;
            if (canUseHttpUntracked(host)) {
              runHttpOp();
            } else {
              runDirect(wsLink);
            }
          });
        } else {
          runDirect(wsLink);
        }

        return () => {
          disposed = true;
          cancelPending?.();
          innerSub?.unsubscribe();
        };
      });
  };
}

function createErrorNormalizeLink(
  host: HostInstance,
  defaultSilent: boolean,
): TRPCLink<EtaAppRouter, { context: EtaTrpcCallContext }> {
  return () =>
    ({ op, next }) =>
      observable((observer) => {
        const activeWire = untracked(host.subscriptionWire);
        const connectionKey = connectionKeyFor(host, false);
        const ctx = op.context as EtaTrpcCallContext | undefined;
        const silent = ctx?.silent ?? defaultSilent;

        return next(op).subscribe({
          next(value) {
            observer.next(value);
          },
          error(err) {
            let normalized: unknown = err;
            let shape: EtaTrpcErrorShape | undefined;
            let meta: Record<string, unknown> | undefined;

            if (err instanceof TRPCClientError) {
              meta = err.meta;
              if (err.cause instanceof WireError) {
                normalized = err.cause;
              } else if (
                typeof (err.data as { code?: unknown } | undefined)?.code ===
                "string"
              ) {
                const problem = extractProblem(
                  (err.data as { etaProblem?: unknown } | undefined)
                    ?.etaProblem,
                );
                shape = err.shape as EtaTrpcErrorShape | undefined;
                normalized = new WireError("server", err.message, problem);
              } else {
                const response = err.meta?.response as
                  | {
                      status?: unknown;
                      statusText?: unknown;
                      headers?: { get?: (name: string) => string | null };
                    }
                  | undefined;
                const status =
                  typeof response?.status === "number"
                    ? response.status
                    : undefined;
                if (status !== undefined) {
                  if (status === 404 || status === 405) {
                    latchHttpDisabled(host, connectionKey);
                  }
                  const statusText =
                    typeof response?.statusText === "string"
                      ? response.statusText.trim()
                      : "";
                  const detail = err.message?.trim() || statusText;
                  const message = detail
                    ? detail.startsWith(`HTTP ${status}`)
                      ? detail
                      : `HTTP ${status}: ${detail}`
                    : `HTTP ${status}`;
                  const contentType =
                    response?.headers?.get?.("content-type")?.toLowerCase() ??
                    "";
                  logTrpcHttpFailure(op.path, status, contentType, detail);
                  normalized = new WireError("server", message);
                } else if (
                  (err.cause as { name?: unknown } | undefined)?.name ===
                    "TimeoutError" ||
                  /timed?\s*out/i.test(err.message)
                ) {
                  normalized = new WireError("timeout", `${op.path} timed out`);
                } else {
                  normalized = new WireError(
                    "disconnected",
                    err.message || "network error",
                  );
                }
              }
            }

            if (!silent) {
              if (
                untracked(host.subscriptionWire) === activeWire &&
                isConnectionWireError(normalized)
              ) {
                host.noteBlocked();
              } else if (!isConnectionWireError(normalized)) {
                const title = problemText(normalized);
                if (title) {
                  const detail = problemHasDetail(normalized)
                    ? problemDetail(normalized)
                    : "";
                  showToast({
                    title,
                    ...(detail ? { body: detail } : {}),
                    tone: "red",
                  });
                }
              }
            }

            observer.error(wrapWithTrpcClientError(normalized, shape, meta));
          },
          complete() {
            observer.complete();
          },
        });
      });
}

/** Creates a typed `@trpc/client` instance bound to `host` with HTTP-first `/trpc` (for capable hosts) and legacy `/ws` fallback. */
export function createEtaTrpcClient(
  host: HostInstance,
  options: CreateEtaTrpcOptions = {},
): EtaTrpcClient {
  const defaultSilent = options.defaultSilent === true;
  const preferWs = options.preferWs === true;
  const cacheKey = `${defaultSilent}|${preferWs}`;
  if (options.fetch === undefined) {
    const cached = stateForHost(host).clients.get(cacheKey);
    if (cached) return cached;
  }

  const client = createTRPCClient({
    router: routerType<EtaAppRouter>(),
    links: [
      createErrorNormalizeLink(host, defaultSilent),
      createRoutingLink(host, options.fetch, preferWs),
    ],
  });

  if (options.fetch === undefined) {
    stateForHost(host).clients.set(cacheKey, client);
  }
  return client;
}

/** Component hook returning the typed tRPC client for the current Eta host. */
export function useTrpc(): EtaTrpcClient {
  return createEtaTrpcClient(useHost());
}
