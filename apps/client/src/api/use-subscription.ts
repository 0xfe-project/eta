import type { Accessor } from "nsh";
import type { LoadState } from "../services/load-status";
import { computed } from "nsh";
import { follow, useHost } from "../services/host";
import { useLoadState } from "../services/load-status";

export interface SubscriptionReader {
  readonly exists: boolean;
  section: <TSection = unknown>(key: string) => TSection | undefined;
  list: <TItem = unknown>(key?: string) => TItem[];
}

export interface SubscriptionOptions<TData> {
  /** Wire target to follow (e.g. `tasks.${taskId}`); `undefined` skips subscribing. */
  target: string | undefined;
  /** Domain-locked readiness predicate evaluated before `select`. */
  ready: (reader: SubscriptionReader) => boolean;
  /** Extracts typed data from the subscribed target through `host.section` / `host.list`. */
  select: (reader: SubscriptionReader) => TData | undefined;
  /** Optional capability gate (e.g. `"memory.setSettings"`). */
  op?: string;
}

export interface UseSubscriptionResult<TData> extends LoadState {
  data: Accessor<TData | undefined>;
  settledStatus: LoadState["status"];
  errorText: LoadState["why"];
  isPending: Accessor<boolean>;
  isError: Accessor<boolean>;
  isSuccess: Accessor<boolean>;
}

/**
 * Reactive Wire target subscription hook aligning `Accessor` calls (`sub.data()`,
 * `sub.isPending()`, `sub.isError()`, `sub.isSuccess()`) with `tanstack-query-nsh`
 * while preserving `LoadState` compatibility and `host.section`/`host.list` overlays.
 */
export function useSubscription<TData>(
  options: () => SubscriptionOptions<TData>,
): UseSubscriptionResult<TData> {
  const host = useHost();
  const followTarget = () => {
    const opt = options();
    if (opt.op && !host.can(opt.op)) return undefined;
    return opt.target;
  };
  const resubscribe = follow(followTarget);

  const reader = (): SubscriptionReader => {
    const name = options().target;
    return {
      exists: name !== undefined && Boolean(host.state().targets[name]),
      section: <TSection = unknown>(key: string) =>
        name ? host.section<TSection>(name, key) : undefined,
      list: <TItem = unknown>(key = "list") =>
        name ? host.list<TItem>(name, key) : [],
    };
  };

  const load = useLoadState({
    targets: () => [options().target],
    ready: () => options().ready(reader()),
    op: options().op,
  });

  const data: Accessor<TData | undefined> = computed(() => {
    if (load.status() !== "ready") return undefined;
    return options().select(reader());
  });

  const isPending = computed(() => load.status() === "loading");
  const isError = computed(() => load.status() === "error");
  const isSuccess = computed(() => load.status() === "ready");

  return {
    data,
    status: load.status,
    settledStatus: load.status,
    shown: load.shown,
    failure: load.failure,
    why: load.why,
    errorText: load.why,
    retrying: load.retrying,
    isPending,
    isError,
    isSuccess,
    retry: () => {
      resubscribe();
      load.retry();
    },
  };
}
