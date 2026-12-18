import type { JSX } from "nsh";
import type {
  DefaultError,
  MutationFunctionContext,
  MutationOptions,
  QueryKey,
} from "tanstack-query-nsh";
import type { createHost } from "../services/host";
import type { EmptyStatus } from "../shared/pending";
import type { ApiTransport } from "./transport";
import { cleanup, computed, context, effect, signal, untracked } from "nsh";
import {
  installQueryRuntime,
  MutationCache,
  onlineManager,
  QueryCache,
  QueryClient,
  QueryClientContext,
  QueryClientProvider,
} from "tanstack-query-nsh";
import {
  isConnectionWireError,
  setHostProviderBridge,
  useHost,
} from "../services/host";
import {
  logProblem,
  problemDetail,
  problemHasDetail,
  problemText,
} from "../services/problem-text";
import { settled } from "../shared/pending";
import { showToast } from "../shared/toast-store";
import {
  isTrpcHttpDisabledForHost,
  isTrpcHttpProbedForHost,
  probeTrpcCapabilityForHost,
} from "./trpc";

export type ErrorPolicy = "global" | "inline" | "silent";

interface EtaQueryMeta extends Record<string, unknown> {
  errorPolicy?: ErrorPolicy;
}

interface EtaMutationMeta extends Record<string, unknown> {
  errorPolicy?: ErrorPolicy;
}

export interface OriginClientLifecycle {
  onBind?: (origin: string, client: QueryClient) => void;
  onClear?: (origin: string, client: QueryClient) => void;
}

type HostInstance = ReturnType<typeof useHost>;
type RuntimeHost = Pick<ReturnType<typeof createHost>, "state" | "paused"> &
  Partial<
    Pick<
      ReturnType<typeof createHost>,
      "address" | "subscriptionWire" | "hasConnected"
    >
  > & {
    attachEffect?: (run: () => void) => void;
  };

export interface ScopedQueryClient {
  (): QueryClient;
  dispose: () => void;
}

const clientsByOrigin = new Map<string, Set<QueryClient>>();
const originLifecycleListeners = new Set<OriginClientLifecycle>();
const fallbackClients = new WeakMap<object, ScopedQueryClient>();
let activeHostToken: symbol | undefined;

function bindOriginClient(origin: string, client: QueryClient): void {
  let set = clientsByOrigin.get(origin);
  if (!set) {
    set = new Set();
    clientsByOrigin.set(origin, set);
  }
  set.add(client);
  for (const listener of originLifecycleListeners) {
    listener.onBind?.(origin, client);
  }
}

function clearOriginClient(origin: string, client: QueryClient): void {
  const set = clientsByOrigin.get(origin);
  if (set) {
    set.delete(client);
    if (set.size === 0) clientsByOrigin.delete(origin);
  }
  for (const listener of originLifecycleListeners) {
    listener.onClear?.(origin, client);
  }
}

/** Subscribes to origin-scoped QueryClient bind/clear events (e.g. for blob URL cleanup). */
export function registerOriginClientLifecycle(
  listener: OriginClientLifecycle,
): () => void {
  originLifecycleListeners.add(listener);
  return () => {
    originLifecycleListeners.delete(listener);
  };
}

/** Active `QueryClient` instances currently bound to `origin`. */
export function getQueryClientsForOrigin(
  origin: string,
): readonly QueryClient[] {
  return [...(clientsByOrigin.get(origin) ?? [])];
}

function routeError(
  host: HostInstance,
  error: unknown,
  policy: ErrorPolicy,
): void {
  if (policy !== "silent" && isConnectionWireError(error)) {
    host.noteBlocked();
  }
  if (policy !== "silent") {
    logProblem(error);
  }
  if (policy === "global") {
    const title = problemText(error);
    const detail = problemHasDetail(error) ? problemDetail(error) : "";
    host.error.set(title);
    host.errorDetail.set(detail);
    if (title && !isConnectionWireError(error)) {
      showToast({
        title,
        ...(detail ? { body: detail } : {}),
        tone: "red",
      });
    }
  }
}

/**
 * Bridges Eta's Wire WebSocket open/pause state into `tanstack-query-nsh`'s
 * `onlineManager` while preserving the package's `nsh` `focusManager` and timer runtime.
 */
export function bindHostToQueryRuntime(host: RuntimeHost): () => void {
  installQueryRuntime();
  // In Eta, connectivity follows the Wire WebSocket rather than `network().online`.
  onlineManager.setEventListener(() => undefined);
  const token = Symbol("eta-query-host");
  activeHostToken = token;
  let disposed = false;

  const syncOnline = () => {
    const wireState = host.state?.();
    const status = wireState?.status ?? "open";
    const isPaused = host.paused?.() ?? false;
    const address = host.address?.();
    const wsSeenHello = status === "open" || (host.hasConnected?.() ?? false);
    const hasHttpCapability =
      (wireState?.supportsTrpc === true ||
        (!wsSeenHello && isTrpcHttpProbedForHost(host))) &&
      !isTrpcHttpDisabledForHost(host);

    if (
      address?.origin &&
      !isPaused &&
      !hasHttpCapability &&
      !wsSeenHello &&
      !disposed
    ) {
      void probeTrpcCapabilityForHost(host);
    }

    const canUseHttpWhileWsDown =
      hasHttpCapability &&
      !isPaused &&
      (status === "connecting" || status === "reconnecting");
    const online = (status === "open" && !isPaused) || canUseHttpWhileWsDown;
    if (!disposed && activeHostToken === token) {
      onlineManager.setOnline(online);
    }
  };

  untracked(syncOnline);

  if (host.attachEffect) {
    host.attachEffect(syncOnline);
  } else {
    effect(syncOnline);
  }

  return () => {
    disposed = true;
    if (activeHostToken === token) {
      onlineManager.setOnline(false);
    }
  };
}

/** Creates one `QueryClient` configured for an Eta host connection. */
function createEtaQueryClient(host: HostInstance): QueryClient {
  installQueryRuntime();
  return new QueryClient({
    queryCache: new QueryCache({
      onError(error, query) {
        const policy =
          (query.meta as EtaQueryMeta | undefined)?.errorPolicy ?? "inline";
        routeError(host, error, policy);
      },
    }),
    mutationCache: new MutationCache({
      onMutate(_variables, mutation) {
        const policy =
          (mutation.meta as EtaMutationMeta | undefined)?.errorPolicy ??
          "global";
        if (policy === "global") {
          host.error.set("");
          host.errorDetail.set("");
        }
      },
      onError(error, _variables, _onMutateResult, mutation) {
        const policy =
          (mutation.meta as EtaMutationMeta | undefined)?.errorPolicy ??
          "global";
        routeError(host, error, policy);
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        gcTime: 5 * 60_000,
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
      },
      mutations: {
        retry: false,
        networkMode: "always",
      },
    },
  });
}

/**
 * Maintains an accessor to a `QueryClient` scoped by `host.address()?.origin`.
 * Transient same-origin reconnects preserve the cache; switching hosts clears and recreates it.
 */
export function createScopedQueryClient(host: HostInstance): ScopedQueryClient {
  const disposeRuntime = bindHostToQueryRuntime(host);
  let activeOrigin = untracked(host.address)?.origin;
  let disposed = false;
  const initialClient = createEtaQueryClient(host);
  initialClient.mount();
  if (activeOrigin !== undefined) {
    bindOriginClient(activeOrigin, initialClient);
  }
  const clientSig = signal<QueryClient>(initialClient);

  const syncOrigin = () => {
    const nextOrigin = host.address()?.origin;
    if (disposed || nextOrigin === activeOrigin) return;
    untracked(() => {
      const current = clientSig();
      // Adopting an initial origin after mount keeps pre-seeded data intact.
      if (activeOrigin === undefined && nextOrigin !== undefined) {
        activeOrigin = nextOrigin;
        bindOriginClient(nextOrigin, current);
        return;
      }
      if (activeOrigin !== undefined) {
        clearOriginClient(activeOrigin, current);
      }
      current.unmount();
      current.clear();
      activeOrigin = nextOrigin;
      const nextClient = createEtaQueryClient(host);
      nextClient.mount();
      if (nextOrigin !== undefined) {
        bindOriginClient(nextOrigin, nextClient);
      }
      clientSig.set(nextClient);
    });
  };

  if (host.attachEffect) {
    host.attachEffect(syncOrigin);
  } else {
    effect(syncOrigin);
  }

  const scoped = Object.assign(() => clientSig(), {
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeRuntime();
      untracked(() => {
        const current = clientSig();
        if (activeOrigin !== undefined) {
          clearOriginClient(activeOrigin, current);
        }
        current.unmount();
        current.clear();
      });
    },
  });
  return scoped;
}

function getFallbackScopedQueryClient(host: HostInstance): ScopedQueryClient {
  const key = (host as { state?: object }).state ?? host;
  let scoped = fallbackClients.get(key);
  if (!scoped) {
    scoped = createScopedQueryClient(host);
    fallbackClients.set(key, scoped);
  }
  return scoped;
}

/** Indicates whether an explicit `<EtaQueryProvider>` is mounted in the component tree. */
const ExplicitEtaQueryContext = context<boolean>(false);

let bridgeInstalled = false;

/**
 * Ensures `<Host.Provider>` installs a lazy `QueryClientContext` fallback so standalone
 * host test fixtures work with direct `"tanstack-query-nsh"` hooks without wrapping `<App />`.
 */
export function ensureEtaQueryBridge(): void {
  if (bridgeInstalled) return;
  bridgeInstalled = true;
  setHostProviderBridge((getHost, getChildren) => {
    if (QueryClientContext()) {
      return getChildren();
    }
    return (
      <QueryClientContext.Provider
        value={() => {
          const current = getHost();
          if (!current) throw new Error("The Eta host context is missing.");
          return getFallbackScopedQueryClient(current)();
        }}
      >
        {getChildren()}
      </QueryClientContext.Provider>
    );
  });
}

ensureEtaQueryBridge();

/** Provides a host-origin-scoped `QueryClient` via `tanstack-query-nsh`'s `QueryClientProvider`. */
export function EtaQueryProvider(props: {
  host?: HostInstance;
  client?: () => QueryClient;
  children?: JSX.Element;
}) {
  if (props.client) {
    const getExplicitClient = props.client;
    return (
      <ExplicitEtaQueryContext.Provider value={true}>
        <QueryClientProvider client={getExplicitClient()}>
          {props.children}
        </QueryClientProvider>
      </ExplicitEtaQueryContext.Provider>
    );
  }

  const host = props.host ?? useHost();
  const scoped = createScopedQueryClient(host);
  cleanup(() => scoped.dispose());
  return (
    <ExplicitEtaQueryContext.Provider value={true}>
      <QueryClientProvider client={scoped()}>
        {props.children}
      </QueryClientProvider>
    </ExplicitEtaQueryContext.Provider>
  );
}

/**
 * Returns the reactive `() => QueryClient` accessor from context (or host fallback),
 * enabling imperative callers (`pictures.ts`, `usage-controller.ts`) to react across origin switches.
 */
export function useEtaQueryClientAccessor(): () => QueryClient {
  const provided = QueryClientContext();
  if (provided) return provided;
  const host = useHost();
  return getFallbackScopedQueryClient(host);
}

export interface EtaMutationOptions<
  TData = unknown,
  TError = DefaultError,
  TVariables = void,
  TOnMutateResult = unknown,
> extends MutationOptions<TData, TError, TVariables, TOnMutateResult> {
  /** Query keys invalidated automatically on success. */
  invalidates?:
    | readonly QueryKey[]
    | ((data: TData, variables: TVariables) => readonly QueryKey[]);
  /** Optional live-row optimistic patch applied through `host.optimistic`. */
  optimisticRow?: (
    variables: TVariables,
  ) => { id: string; fields: Record<string, unknown> } | undefined;
  errorPolicy?: ErrorPolicy;
}

/**
 * Builds standard `tanstack-query-nsh` mutation options enforcing Eta's `retry: false`,
 * `networkMode: "always"`, `ErrorPolicy` metadata, `host.optimistic` rollback, and `invalidates`.
 */
export function etaMutationOptions<
  TData = unknown,
  TError = DefaultError,
  TVariables = void,
  TOnMutateResult = unknown,
>(
  transport: ApiTransport,
  raw: EtaMutationOptions<TData, TError, TVariables, TOnMutateResult>,
): MutationOptions<TData, TError, TVariables, TOnMutateResult> {
  const {
    optimisticRow,
    invalidates,
    errorPolicy,
    mutationFn: baseFn,
    onSuccess: rawOnSuccess,
    meta,
    ...rest
  } = raw;

  return {
    ...rest,
    // Safety rule: mutations must never auto-retry or queue across reconnects.
    retry: false,
    networkMode: "always",
    meta: { ...meta, errorPolicy: errorPolicy ?? "global" },
    mutationFn: baseFn
      ? async (variables: TVariables, ctx: MutationFunctionContext) => {
          const patch = optimisticRow?.(variables);
          if (!patch) return baseFn(variables, ctx);
          return transport.host.optimistic(patch.id, patch.fields, () =>
            baseFn(variables, ctx),
          );
        }
      : undefined,
    ...(rawOnSuccess || invalidates
      ? {
          onSuccess: async (
            data: TData,
            variables: TVariables,
            onMutateResult: TOnMutateResult,
            ctx: MutationFunctionContext,
          ) => {
            await rawOnSuccess?.(data, variables, onMutateResult, ctx);
            const keys =
              typeof invalidates === "function"
                ? invalidates(data, variables)
                : invalidates;
            if (keys?.length) {
              await Promise.all(
                keys.map((queryKey) =>
                  ctx.client.invalidateQueries({ queryKey }),
                ),
              );
            }
          },
        }
      : {}),
  };
}

/** Anti-flash settled status helper bridging Option B `UseQueryResult` signals to Eta `EmptyStatus`. */
export function useSettledQueryStatus(query: {
  readonly isPending: () => boolean;
  readonly isError: () => boolean;
}): () => "ready" | Exclude<EmptyStatus, "empty"> {
  const over = settled(() => !query.isPending());
  return computed(() =>
    !over() ? ("loading" as const) : query.isError() ? "error" : "ready",
  );
}

/** Formats a query or mutation error using Eta's `problemText` rules. */
export function queryErrorText(error: unknown): string {
  return error ? problemText(error) : "";
}
