import type {
  DefaultError,
  FetchNextPageOptions,
  FetchPreviousPageOptions,
  InfiniteData,
  InfiniteQueryObserverOptions,
  InfiniteQueryObserverResult,
  QueryKey,
} from "@tanstack/query-core";
import type { Accessor } from "nsh";
import type { EmptyStatus } from "../shared/pending";
import { InfiniteQueryObserver } from "@tanstack/query-core";
import { cleanup, computed, effect, signal, untracked } from "nsh";
import { problemText } from "../services/problem-text";
import { settled } from "../shared/pending";
import { useQueryClient } from "./client";

/** Reactive infinite query observer hook for paginated timelines and logs. */
export function useInfiniteQuery<
  TQueryFnData,
  TError = DefaultError,
  TData = InfiniteData<TQueryFnData>,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
>(
  options: () => InfiniteQueryObserverOptions<
    TQueryFnData,
    TError,
    TData,
    TQueryKey,
    TPageParam
  >,
) {
  const getClient = useQueryClient();
  let lastClient = untracked(getClient);
  let observer = new InfiniteQueryObserver<
    TQueryFnData,
    TError,
    TData,
    TQueryKey,
    TPageParam
  >(lastClient, untracked(options));
  const snapshot = signal<InfiniteQueryObserverResult<TData, TError>>(
    observer.getCurrentResult(),
  );
  let unsub: (() => void) | undefined;

  effect(() => {
    const client = getClient();
    const resolved = options();
    if (client !== lastClient) {
      unsub?.();
      observer.destroy();
      lastClient = client;
      observer = new InfiniteQueryObserver(client, resolved);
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

  const data: Accessor<TData | undefined> = computed(() => snapshot().data);
  const error: Accessor<TError | null> = computed(() => snapshot().error);
  const status = computed(() => snapshot().status);
  const fetchStatus = computed(() => snapshot().fetchStatus);
  const isPending = computed(() => snapshot().isPending);
  const isLoading = computed(() => snapshot().isLoading);
  const isFetching = computed(() => snapshot().isFetching);
  const isError = computed(() => snapshot().isError);
  const isSuccess = computed(() => snapshot().isSuccess);
  const hasNextPage = computed(() => snapshot().hasNextPage);
  const hasPreviousPage = computed(() => snapshot().hasPreviousPage);
  const isFetchingNextPage = computed(() => snapshot().isFetchingNextPage);
  const isFetchingPreviousPage = computed(
    () => snapshot().isFetchingPreviousPage,
  );
  const errorText = computed(() => (error() ? problemText(error()) : ""));
  const over = settled(() => !isPending());
  const settledStatus: Accessor<"ready" | Exclude<EmptyStatus, "empty">> =
    computed(() =>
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
    isError,
    isSuccess,
    hasNextPage,
    hasPreviousPage,
    isFetchingNextPage,
    isFetchingPreviousPage,
    settledStatus,
    fetchNextPage: (opts?: FetchNextPageOptions) =>
      observer.fetchNextPage(opts),
    fetchPreviousPage: (opts?: FetchPreviousPageOptions) =>
      observer.fetchPreviousPage(opts),
    refetch: () => observer.refetch(),
  };
}
