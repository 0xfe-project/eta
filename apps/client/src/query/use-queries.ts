import type {
  QueriesObserverOptions,
  QueryObserverOptions,
  QueryObserverResult,
} from "@tanstack/query-core";
import type { Accessor } from "nsh";
import { QueriesObserver } from "@tanstack/query-core";
import { cleanup, computed, effect, signal, untracked } from "nsh";
import { useQueryClient } from "./client";

/**
 * Observes a dynamic list of queries concurrently with optional `combine` reduction.
 */
export function useQueries<TCombinedResult = QueryObserverResult[]>(
  options: () => {
    queries: QueryObserverOptions<any, any, any, any, any>[];
    combine?: QueriesObserverOptions<TCombinedResult>["combine"];
  },
): Accessor<TCombinedResult> {
  const getClient = useQueryClient();
  const initial = untracked(options);
  let lastClient = untracked(getClient);
  let observer = new QueriesObserver<TCombinedResult>(
    lastClient,
    initial.queries,
    initial.combine ? { combine: initial.combine } : undefined,
  );
  const rawResults = signal<QueryObserverResult[]>(observer.getCurrentResult());
  const currentCombine = signal<
    QueriesObserverOptions<TCombinedResult>["combine"]
  >(initial.combine);
  let unsub: (() => void) | undefined;

  effect(() => {
    const client = getClient();
    const resolved = options();
    const observerOpts = resolved.combine
      ? { combine: resolved.combine }
      : undefined;
    currentCombine.set(resolved.combine);
    if (client !== lastClient) {
      unsub?.();
      observer.destroy();
      lastClient = client;
      observer = new QueriesObserver<TCombinedResult>(
        client,
        resolved.queries,
        observerOpts,
      );
      unsub = observer.subscribe((next) => rawResults.set(next));
      rawResults.set(observer.getCurrentResult());
      return;
    }
    if (!unsub) {
      unsub = observer.subscribe((next) => rawResults.set(next));
    }
    observer.setQueries(resolved.queries, observerOpts);
    rawResults.set(observer.getCurrentResult());
  });

  cleanup(() => {
    unsub?.();
    observer.destroy();
  });

  return computed(() => {
    const list = rawResults();
    const combine = currentCombine();
    return combine ? combine(list) : (list as unknown as TCombinedResult);
  });
}
