import { MutationCache, QueryCache, QueryClient } from "@tanstack/query-core";
import { context, effect, signal, untracked } from "nsh";
import { isConnectionWireError, useHost } from "../services/host";
import {
  logProblem,
  problemDetail,
  problemHasDetail,
  problemText,
} from "../services/problem-text";
import { bindHostToQueryRuntime, installQueryRuntime } from "./runtime";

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

export interface ScopedQueryClient {
  (): QueryClient;
  dispose: () => void;
}

const clientsByOrigin = new Map<string, Set<QueryClient>>();
const originLifecycleListeners = new Set<OriginClientLifecycle>();
const fallbackClients = new WeakMap<object, ScopedQueryClient>();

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
    host.error.set(problemText(error));
    host.errorDetail.set(problemHasDetail(error) ? problemDetail(error) : "");
  }
}

/** Creates one `QueryClient` configured for an Eta host connection. */
export function createEtaQueryClient(host: HostInstance): QueryClient {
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

export const QueryClientCtx = context<(() => QueryClient) | undefined>(
  undefined,
);

/**
 * Returns the active host-scoped `QueryClient` accessor.
 * Falls back to a host-keyed `WeakMap` when a fixture mounts `<Host.Provider>` without `<QueryProvider>`.
 */
export function useQueryClient(): () => QueryClient {
  const provided = QueryClientCtx();
  if (provided) return provided;
  const host = useHost();
  const key = (host as { state?: object }).state ?? host;
  let scoped = fallbackClients.get(key);
  if (!scoped) {
    scoped = createScopedQueryClient(host);
    fallbackClients.set(key, scoped);
  }
  return scoped;
}
