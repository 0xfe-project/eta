import type {
  LlmAccounts,
  ProvidersView,
  UsageQueryResult,
  UsageSections,
  UsageSubscription,
  UsageSubscriptionsResult,
  UsageWindow,
} from "@eta/client-contracts";
import type { QueryClient } from "@tanstack/query-core";
import type { Signal } from "nsh";
import { effect, signal, untracked } from "nsh";
import { usageApi } from "../api/domains/usage";
import { queryKeys } from "../api/keys";
import { useTransport } from "../api/transport";
import { useQueryClient } from "../query/client";
import { useMutation } from "../query/use-mutation";
import { useQuery } from "../query/use-query";
import { follow } from "../services/host";
import {
  EMPTY_USAGE_TOTALS,
  fallbackReportFromSections,
  resolveProviderLabel,
} from "./usage-format";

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

export function useUsageController(options?: {
  defaultWindow?: UsageWindow;
  /** When true, always queries all providers regardless of any cached provider filter. */
  ignoreProviderFilter?: boolean;
}) {
  const transport = useTransport();
  const { host } = transport;
  const getClient = useQueryClient();
  const defaultWindow = options?.defaultWindow ?? "30d";
  const ignoreProviderFilter = options?.ignoreProviderFilter === true;

  follow(() => "usage");
  follow(() => "routines");

  const filters = useUsageFilters(getClient, defaultWindow);
  const activeWindow = filters.window;
  const providerFilter = filters.provider;
  const effectiveProvider = () =>
    ignoreProviderFilter ? "all" : providerFilter();

  const reportQuery = useQuery(() =>
    usageApi.queries.report(transport, activeWindow(), effectiveProvider()),
  );
  const subscriptionsQuery = useQuery(() =>
    usageApi.queries.subscriptions(transport),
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

  const report = (): UsageQueryResult | null => {
    const data = reportQuery.data();
    const canQuery = host.can("usage.query");
    if (canQuery && data !== undefined) return data;
    if (!canQuery || host.state().status !== "open") {
      const sections = host.state().targets.usage?.sections as
        | Partial<UsageSections>
        | undefined;
      return fallbackReportFromSections(
        activeWindow(),
        effectiveProvider(),
        sections,
        Date.now(),
      );
    }
    return null;
  };

  const loading = (): boolean =>
    host.can("usage.query") && reportQuery.isFetching();

  const error = (): string | null => {
    if (!host.can("usage.query") || !reportQuery.isError()) return null;
    const err = reportQuery.error();
    return err instanceof Error ? err.message : String(err);
  };

  const activeReport = (): UsageQueryResult =>
    report() ?? {
      window: activeWindow(),
      provider: effectiveProvider() === "all" ? null : effectiveProvider(),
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
    const fromReport = activeReport().providers.map((item) => item.provider);
    const filter = effectiveProvider();
    if (filter !== "all" && !fromReport.includes(filter)) {
      return [...fromReport, filter];
    }
    return fromReport;
  };

  async function refresh() {
    if (refreshMutation.isPending()) return;
    await refreshMutation.mutateAsync().catch(() => {});
  }

  function retry() {
    void reportQuery.refetch();
  }

  return {
    activeWindow,
    providerFilter,
    report,
    activeReport,
    loading,
    error,
    subscriptions,
    refreshing: refreshMutation.isPending,
    providerName,
    knownProviders,
    refresh,
    retry,
  };
}
