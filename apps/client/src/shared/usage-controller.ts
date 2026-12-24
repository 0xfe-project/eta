import type {
  LlmAccounts,
  ProvidersView,
  UsageQueryResult,
  UsageSections,
  UsageSubscription,
  UsageSubscriptionsResult,
  UsageWindow,
} from "@eta/client-contracts";
import type { Signal } from "nsh";
import type { QueryClient } from "tanstack-query-nsh";
import { effect, signal, untracked } from "nsh";
import {
  useMutation,
  useQuery,
  useQueryClientAccessor,
} from "tanstack-query-nsh";
import { usageApi } from "../api/domains/usage";
import { queryKeys } from "../api/keys";
import { useTransport } from "../api/transport";
import { follow } from "../services/host";
import { useLoadState } from "../services/load-status";
import {
  EMPTY_USAGE_TOTALS,
  fallbackReportFromSections,
  resolveProviderLabel,
} from "./usage-format";
import { estimateUsageCosts } from "./usage-model";

interface UsageUiFilters {
  window: Signal<UsageWindow>;
  provider: Signal<string>;
}

const filtersByClient = new WeakMap<QueryClient, UsageUiFilters>();

function useUsageFilters(
  getClient: () => QueryClient,
  defaultWindow: UsageWindow,
): UsageUiFilters {
  const client = untracked(getClient);
  let filters = filtersByClient.get(client);
  if (!filters) {
    filters = {
      window: signal<UsageWindow>(defaultWindow),
      provider: signal("all"),
    };
    filtersByClient.set(client, filters);
  }
  return filters;
}

export function useUsageController(options?: { defaultWindow?: UsageWindow }) {
  const transport = useTransport();
  const { host } = transport;
  const getClient = useQueryClientAccessor();
  const defaultWindow = options?.defaultWindow ?? "30d";

  follow(() => "usage");
  follow(() => "routines");

  const filters = useUsageFilters(getClient, defaultWindow);
  const activeWindow = filters.window;
  const providerFilter = filters.provider;

  const reportQuery = useQuery(() =>
    usageApi.queries.report(transport, activeWindow(), providerFilter()),
  );
  const subscriptionsQuery = useQuery(() =>
    usageApi.queries.subscriptions(transport),
  );
  const modelPricesQuery = useQuery(() =>
    usageApi.queries.modelPrices(transport),
  );
  const refreshMutation = useMutation(() =>
    usageApi.mutations.refresh(transport, getClient()),
  );

  // Live `usage.subscriptions` section pushes hydrate the shared query cache in place.
  let lastPushedSubs: UsageSubscriptionsResult | null | undefined;
  effect(() => {
    const pushed = host.section<UsageSubscriptionsResult | null>(
      "usage",
      "subscriptions",
    );
    if (pushed && pushed !== lastPushedSubs) {
      lastPushedSubs = pushed;
      untracked(getClient).setQueryData(
        queryKeys.usage.subscriptions(),
        pushed,
      );
    }
  });

  // Target version bumps from the host invalidate cached reports.
  let lastUsageVersion = untracked(() => host.state().targets.usage?.version);
  effect(() => {
    const version = host.state().targets.usage?.version;
    if (version !== lastUsageVersion) {
      lastUsageVersion = version;
      void untracked(getClient).invalidateQueries({
        queryKey: queryKeys.usage.reports(),
      });
    }
  });

  const configuredProviders = () =>
    host.section<ProvidersView>("providers", "config")?.providers ?? [];
  const connectors = () =>
    host.section<LlmAccounts>("llm", "accounts")?.connectors ?? [];

  const subscriptions = (): UsageSubscription[] | undefined => {
    if (!host.can("usage.subscriptions")) return [];
    const data = subscriptionsQuery.data();
    if (data !== undefined) return data.subscriptions;
    if (subscriptionsQuery.isError()) return [];
    return undefined;
  };

  const online = () => host.state().status === "open";
  /** The report of the chosen window and provider; `null` until there is something to report. */
  const report = (): UsageQueryResult | null => {
    const data = reportQuery.data();
    const canQuery = host.can("usage.query");
    // While the next report is on its way the last one stays; offline it would stay for good,
    // under the name of a window it is not of.
    const current = online() || !reportQuery.isPlaceholderData();
    if (canQuery && data !== undefined && current) return data;
    const sections = host.state().targets.usage?.sections as
      | Partial<UsageSections>
      | undefined;
    if (sections && (!canQuery || !online()))
      return fallbackReportFromSections(
        activeWindow(),
        providerFilter(),
        sections,
        Date.now(),
      );
    return null;
  };
  const unread = useLoadState({
    targets: () => ["usage"],
    ready: () => report() !== null,
  });

  const loading = (): boolean =>
    host.can("usage.query") && reportQuery.isFetching();

  const error = (): string | null => {
    if (!online() && unread.failure()) return unread.why();
    if (!host.can("usage.query") || !reportQuery.isError()) return null;
    const err = reportQuery.error();
    return err instanceof Error ? err.message : String(err);
  };

  const activeReport = (): UsageQueryResult =>
    report() ?? {
      window: activeWindow(),
      provider: providerFilter() === "all" ? null : providerFilter(),
      asOf: Date.now(),
      totals: EMPTY_USAGE_TOTALS,
      priorTotals: null,
      days: [],
      models: [],
      providers: [],
      agents: [],
      routines: [],
    };

  const providerName = (id: string) =>
    resolveProviderLabel(id, configuredProviders(), connectors());

  const knownProviders = () => {
    const seen = new Set<string>();
    const list: string[] = [];
    const push = (id: string) => {
      if (id && !seen.has(id)) {
        seen.add(id);
        list.push(id);
      }
    };
    for (const item of activeReport().providers) push(item.provider);
    for (const item of activeReport().models) push(item.provider);
    const filter = providerFilter();
    if (filter !== "all") push(filter);
    return list;
  };

  async function refresh() {
    if (refreshMutation.isPending()) return;
    await refreshMutation.mutateAsync().catch(() => {});
  }

  function retry() {
    if (!online()) unread.retry();
    void reportQuery.refetch();
  }

  const estimatedCosts = () =>
    estimateUsageCosts(activeReport(), modelPricesQuery.data());

  return {
    activeWindow,
    providerFilter,
    report,
    activeReport,
    estimatedCosts,
    loading,
    error,
    subscriptions,
    subscriptionsFailed: () =>
      subscriptionsQuery.isError() && subscriptionsQuery.data() === undefined,
    retrySubscriptions: () => void subscriptionsQuery.refetch(),
    refreshing: refreshMutation.isPending,
    providerName,
    knownProviders,
    refresh,
    retry,
  };
}
