import type {
  DefaultError,
  QueryKey,
  QueryObserverOptions,
  QueryObserverResult,
} from "@tanstack/query-core";
import type { Accessor } from "nsh";
import type { EmptyStatus } from "../shared/pending";
import { QueryObserver } from "@tanstack/query-core";
import { cleanup, computed, effect, signal, untracked } from "nsh";
import { problemText } from "../services/problem-text";
import { settled } from "../shared/pending";
import { useQueryClient } from "./client";

export interface UseQueryResult<TData, TError = DefaultError> {
  result: Accessor<QueryObserverResult<TData, TError>>;
  data: Accessor<TData | undefined>;
  error: Accessor<TError | null>;
  errorText: Accessor<string>;
  status: Accessor<"pending" | "error" | "success">;
  fetchStatus: Accessor<"fetching" | "paused" | "idle">;
  isPending: Accessor<boolean>;
  isLoading: Accessor<boolean>;
  isFetching: Accessor<boolean>;
  isPlaceholderData: Accessor<boolean>;
  isError: Accessor<boolean>;
  isSuccess: Accessor<boolean>;
  settledStatus: Accessor<"ready" | Exclude<EmptyStatus, "empty">>;
  refetch: () => Promise<QueryObserverResult<TData, TError>>;
}

/** Reactive `@tanstack/query-core` query observer hook returning explicit `nsh` signal accessors. */
export function useQuery<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  options: () => QueryObserverOptions<
    TQueryFnData,
    TError,
    TData,
    TQueryFnData,
    TQueryKey
  >,
): UseQueryResult<TData, TError> {
  const getClient = useQueryClient();
  let lastClient = untracked(getClient);
  let observer = new QueryObserver(
    lastClient,
    lastClient.defaultQueryOptions(untracked(options)),
  );
  const snapshot = signal<QueryObserverResult<TData, TError>>(
    observer.getCurrentResult(),
  );
  let unsub: (() => void) | undefined;

  effect(() => {
    const client = getClient();
    const resolved = client.defaultQueryOptions(options());
    if (client !== lastClient) {
      unsub?.();
      observer.destroy();
      lastClient = client;
      observer = new QueryObserver(client, resolved);
      unsub = observer.subscribe((next) => snapshot.set(next));
      snapshot.set(observer.getCurrentResult());
      return;
    }
    if (!unsub) {
      unsub = observer.subscribe((next) => snapshot.set(next));
    }
    observer.setOptions(resolved);
    snapshot.set(observer.getCurrentResult());
  });

  cleanup(() => {
    unsub?.();
    observer.destroy();
  });

  const data = computed(() => snapshot().data);
  const error = computed(() => snapshot().error);
  const status = computed(() => snapshot().status);
  const fetchStatus = computed(() => snapshot().fetchStatus);
  const isPending = computed(() => snapshot().isPending);
  const isLoading = computed(() => snapshot().isLoading);
  const isFetching = computed(() => snapshot().isFetching);
  const isPlaceholderData = computed(() => snapshot().isPlaceholderData);
  const isError = computed(() => snapshot().isError);
  const isSuccess = computed(() => snapshot().isSuccess);
  const errorText = computed(() => (error() ? problemText(error()) : ""));
  const over = settled(() => !isPending());
  const settledStatus = computed(() =>
    !over()
      ? ("loading" as const)
      : isError()
        ? ("error" as const)
        : ("ready" as const),
  );

  return {
    result: snapshot,
    data,
    error,
    errorText,
    status,
    fetchStatus,
    isPending,
    isLoading,
    isFetching,
    isPlaceholderData,
    isError,
    isSuccess,
    settledStatus,
    refetch: () => observer.refetch(),
  };
}

/** Identity helper providing contextual typing for `skipToken` and `useQuery` factories. */
export function queryOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  options: QueryObserverOptions<
    TQueryFnData,
    TError,
    TData,
    TQueryFnData,
    TQueryKey
  >,
): QueryObserverOptions<TQueryFnData, TError, TData, TQueryFnData, TQueryKey> {
  return options;
}
