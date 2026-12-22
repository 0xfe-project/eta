import type { ErrorPolicy } from "./eta-query";
import type { ApiTransport } from "./transport";
import { cleanup, computed, untracked } from "nsh";
import {
  hashKey,
  notifyManager,
  useQuery,
  useQueryClientAccessor,
} from "tanstack-query-nsh";
import { useHost } from "../services/host";
import { createTransport } from "./transport";
import { thrownBy } from "./use-submit";

interface ReadSpec<TData> {
  /** Carries every argument: an unchanged key is not asked again. */
  queryKey: readonly unknown[];
  queryFn: () => Promise<TData>;
}

export interface Read<TData> {
  /** The answer for the current vars, never an earlier target's. */
  data: () => TData | undefined;
  loading: () => boolean;
  /** Why the last ask failed, the thrown object itself; hidden while asking again. */
  error: () => unknown;
  /**
   * Asks again, keeping `data` meanwhile. The last ask wins. `loading` turns true a tick later.
   */
  reload: () => void;
  /**
   * Replaces the answer with what a write returned; an ask already out is dropped. `data` read in
   * the same tick is still the old answer, so a write that builds on it passes a function, which
   * is given the latest.
   */
  set: (next: TData | Update<TData>) => void;
  /** Drops an ask already out, whatever it would have said, and keeps the answer shown. */
  drop: () => void;
}

type Update<TData> = (current: TData | undefined) => TData;

const isUpdate = <TData>(next: TData | Update<TData>): next is Update<TData> =>
  typeof next === "function";

interface Ask<TData> {
  id: string;
  turn: number;
  queryKey: readonly unknown[];
  queryFn: () => Promise<TData>;
}

interface Answer<TData> {
  turn: number;
  value: TData;
}

let readers = 0;

/**
 * Asks the host over `/ws` while mounted: nothing is cached, retried, queued for a dropped
 * connection or re-asked on reconnect and focus.
 */
export function useRead<TData>(
  factory: (transport: ApiTransport) => ReadSpec<TData>,
  options: { errorPolicy: ErrorPolicy; vars?: () => object | undefined },
): Read<TData>;
export function useRead<TData, TVars>(
  factory: (transport: ApiTransport, vars: TVars) => ReadSpec<TData>,
  options: { errorPolicy: ErrorPolicy; vars: () => TVars | undefined },
): Read<TData>;
export function useRead<TData, TVars>(
  factory: (transport: ApiTransport, vars?: TVars) => ReadSpec<TData>,
  options: { errorPolicy: ErrorPolicy; vars?: () => TVars | undefined },
): Read<TData> {
  const transport = createTransport(useHost(), { preferWs: true });
  const client = useQueryClientAccessor();
  const reader = ++readers;
  let turns = 0;
  let failedTurn = 0;
  let last: Ask<TData> | undefined;

  const ask = computed(() => {
    const vars = options.vars?.();
    if (options.vars && vars === undefined) return (last = undefined);
    const spec = factory(transport, vars);
    const id = hashKey(spec.queryKey);
    if (last?.id === id) return last;
    const turn = ++turns;
    return (last = {
      id,
      turn,
      queryKey: [...spec.queryKey, "read", reader, turn],
      queryFn: spec.queryFn,
    });
  });

  const query = useQuery(() => {
    const current = ask();
    return {
      queryKey: current?.queryKey ?? ["read", reader],
      queryFn: async (): Promise<Answer<TData> | null> => {
        if (!current) return null;
        try {
          return { turn: current.turn, value: await current.queryFn() };
        } catch (problem) {
          failedTurn = Math.max(failedTurn, current.turn);
          throw thrownBy(problem);
        }
      },
      enabled: current !== undefined,
      meta: { errorPolicy: options.errorPolicy },
      networkMode: "always" as const,
      retry: false,
      gcTime: 0,
      staleTime: 0,
      refetchOnMount: "always" as const,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
    };
  });

  const loading = () => ask() !== undefined && query.isFetching();
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  const cancel = (current: Ask<TData>) =>
    void client().cancelQueries({ queryKey: current.queryKey, exact: true });
  const write = (current: Ask<TData>, answer: Answer<TData>) =>
    client().setQueryData<Answer<TData>>(current.queryKey, answer);
  const atomically = (change: (current: Ask<TData>) => void) =>
    untracked(() => {
      const current = ask();
      if (disposed || !current) return;
      notifyManager.batch(() => change(current));
    });
  return {
    data: () => {
      const current = ask();
      const answer = query.data();
      return current && answer?.turn === current.turn
        ? answer.value
        : undefined;
    },
    loading,
    error: () => {
      const current = ask();
      const problem = query.error();
      return current && !loading() && failedTurn === current.turn
        ? (problem ?? undefined)
        : undefined;
    },
    reload: () =>
      atomically((current) => {
        cancel(current);
        void query.refetch();
      }),
    set: (next) =>
      atomically((current) => {
        cancel(current);
        const value = isUpdate(next)
          ? next(client().getQueryData<Answer<TData>>(current.queryKey)?.value)
          : next;
        write(current, { turn: current.turn, value });
      }),
    drop: () =>
      atomically((current) => {
        const state = client().getQueryState<Answer<TData>>(current.queryKey);
        if (state?.fetchStatus !== "fetching") return;
        cancel(current);
        const kept = client().getQueryData<Answer<TData>>(current.queryKey);
        if (kept) write(current, kept);
      }),
  };
}
