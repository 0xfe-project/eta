import type { EtaRawCallArgs } from "@eta/client-contracts";
import type {
  ErrorProblem,
  EtaAppRouter,
  EtaTrpcErrorShape,
} from "@eta/client-contracts/trpc";
import type { TRPCClient, TRPCLink } from "@trpc/client";
import { WireError, wireErrorOf } from "@eta/client-contracts/wire";
import {
  createTRPCClient,
  httpLink,
  routerType,
  TRPCClientError,
} from "@trpc/client";
import { observable } from "@trpc/server/observable";
import { signal, untracked } from "nsh";
import { isConnectionWireError, useHost } from "../services/host";

export interface EtaTrpcCallContext extends Record<string, unknown> {
  timeoutMs?: number;
  silent?: boolean;
  preferHttp?: boolean;
}

export type EtaTrpcClient = TRPCClient<
  EtaAppRouter,
  Partial<EtaTrpcCallContext>
>;

export interface CreateEtaTrpcOptions {
  /** Default `silent` policy when per-call `context.silent` is omitted. */
  defaultSilent?: boolean;
  /** Optional custom `fetch` implementation for tests. */
  fetch?: typeof fetch;
}

type HostInstance = ReturnType<typeof useHost>;

interface HostTrpcState {
  httpDisabledKey: ReturnType<typeof signal<string | undefined>>;
  mutationQueues: Map<string, Promise<unknown>>;
  wireIds: WeakMap<object, number>;
  nextWireId: number;
  defaultClient?: EtaTrpcClient;
  silentClient?: EtaTrpcClient;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const INTERNAL_TIMEOUT_HEADER = "x-eta-trpc-timeout-ms";
const PLACEHOLDER_TRPC_URL = "http://eta-trpc.invalid/trpc";

const hostStates = new WeakMap<HostInstance, HostTrpcState>();

function stateForHost(host: HostInstance): HostTrpcState {
  let state = hostStates.get(host);
  if (!state) {
    state = {
      httpDisabledKey: signal<string | undefined>(undefined),
      mutationQueues: new Map(),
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

/** Reactive predicate: whether the current host supports `/trpc` HTTP fallback right now. */
export function isTrpcHttpAvailable(host: HostInstance): boolean {
  const address = host.address();
  const wireState = host.state();
  return Boolean(
    address?.origin &&
      wireState.supportsTrpc === true &&
      !isTrpcHttpDisabledForHost(host),
  );
}

function canUseHttpUntracked(host: HostInstance): boolean {
  const key = connectionKeyFor(host, false);
  if (!key) return false;
  if (untracked(host.state).supportsTrpc !== true) return false;
  return untracked(stateForHost(host).httpDisabledKey) !== key;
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

function createEtaHttpLink(
  host: HostInstance,
  fetchImpl: typeof fetch = fetch,
): TRPCLink<EtaAppRouter, { context: Pick<EtaTrpcCallContext, "timeoutMs"> }> {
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
      if (
        response.status === 200 ||
        response.status === 404 ||
        response.status === 405
      ) {
        latchHttpDisabled(host, key);
        throw new WireError("disconnected", "tRPC HTTP unavailable");
      }
      if (response.status === 401 || response.status === 403) {
        throw new WireError(
          "server",
          bodyText.trim() || `HTTP ${response.status}`,
        );
      }
      throw new WireError(
        "disconnected",
        bodyText.trim() || `HTTP ${response.status}`,
      );
    }

    return response;
  };

  return httpLink({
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
}

function createRoutingLink(
  host: HostInstance,
  fetchImpl?: typeof fetch,
): TRPCLink<EtaAppRouter, { context: EtaTrpcCallContext }> {
  const wsTerminating = etaLegacyWsLink(host);
  const httpTerminating = createEtaHttpLink(host, fetchImpl);
  const hostState = stateForHost(host);

  return (runtime) => {
    const wsLink = wsTerminating(runtime);
    const httpTransportLink = httpTerminating(runtime);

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

        const runHttpOp = () => {
          if (op.type !== "mutation") {
            runDirect(httpTransportLink);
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
                innerSub = httpTransportLink({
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

        const ctx = op.context as EtaTrpcCallContext | undefined;
        const canHttp = canUseHttpUntracked(host);
        if (!canHttp) {
          runDirect(wsLink);
        } else if (ctx?.preferHttp === true || !isWsReadyUntracked(host)) {
          runHttpOp();
        } else {
          runDirect(wsLink, (err) => {
            if (
              op.type === "query" &&
              isConnectionWireError(err) &&
              canUseHttpUntracked(host)
            ) {
              runHttpOp();
              return;
            }
            const wireError = wireErrorOf(err);
            if (
              op.type === "mutation" &&
              wireError?.code === "disconnected" &&
              wireError.message === "not connected" &&
              canUseHttpUntracked(host)
            ) {
              runHttpOp();
              return;
            }
            observer.error(err as TRPCClientError<EtaAppRouter>);
          });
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
                const status = (
                  err.meta?.response as { status?: unknown } | undefined
                )?.status;
                if (status === 404) {
                  latchHttpDisabled(host, connectionKey);
                  normalized = new WireError(
                    "disconnected",
                    "tRPC HTTP unavailable",
                  );
                } else if (status === 401 || status === 403) {
                  normalized = new WireError(
                    "server",
                    err.message || `HTTP ${status}`,
                  );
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

            if (
              !silent &&
              untracked(host.subscriptionWire) === activeWire &&
              isConnectionWireError(normalized)
            ) {
              host.noteBlocked();
            }

            observer.error(wrapWithTrpcClientError(normalized, shape, meta));
          },
          complete() {
            observer.complete();
          },
        });
      });
}

/** Creates a typed `@trpc/client` instance bound to `host` with WS-first and HTTP `/trpc` fallback. */
export function createEtaTrpcClient(
  host: HostInstance,
  options: CreateEtaTrpcOptions = {},
): EtaTrpcClient {
  const defaultSilent = options.defaultSilent === true;
  if (options.fetch === undefined) {
    const state = stateForHost(host);
    const cached = defaultSilent ? state.silentClient : state.defaultClient;
    if (cached) return cached;
  }

  const client = createTRPCClient({
    router: routerType<EtaAppRouter>(),
    links: [
      createErrorNormalizeLink(host, defaultSilent),
      createRoutingLink(host, options.fetch),
    ],
  });

  if (options.fetch === undefined) {
    const state = stateForHost(host);
    if (defaultSilent) state.silentClient = client;
    else state.defaultClient = client;
  }
  return client;
}

/** Component hook returning the typed tRPC client for the current Eta host. */
export function useTrpc(): EtaTrpcClient {
  return createEtaTrpcClient(useHost());
}
