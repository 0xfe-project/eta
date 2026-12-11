import type {
  LlmAccounts,
  ProvidersView,
  UsageQueryResult,
  UsageSections,
  UsageSubscription,
  UsageSubscriptionsResult,
  UsageWindow,
} from "@eta/client-contracts";
import type { HostAddress } from "../services/host";
import { effect, signal, untracked } from "nsh";
import { follow, useHost } from "../services/host";
import {
  EMPTY_USAGE_TOTALS,
  fallbackReportFromSections,
  resolveProviderLabel,
} from "./usage-format";

/**
 * What the Usage page showed last on a host, kept while the app runs: reopening the page draws
 * it at once and updates it in place, instead of starting blank and waiting for the host. A
 * report is kept per window and provider; the subscriptions are the last read.
 */
function createUsageMemory(
  address: HostAddress | null,
  defaultWindow: UsageWindow,
) {
  return {
    address,
    window: signal<UsageWindow>(defaultWindow),
    provider: signal("all"),
    reports: new Map<string, UsageQueryResult>(),
    subscriptions: signal<UsageSubscription[] | undefined>(undefined),
  };
}

type UsageMemory = ReturnType<typeof createUsageMemory>;

const memories = new WeakMap<ReturnType<typeof useHost>, UsageMemory>();

const reportKey = (window: UsageWindow, provider: string) =>
  `${window}|${provider}`;

function useUsageMemory(defaultWindow: UsageWindow): UsageMemory {
  const host = useHost();
  const address = untracked(host.address);
  let memory = memories.get(host);
  if (memory === undefined || memory.address !== address) {
    memory = createUsageMemory(address, defaultWindow);
    memories.set(host, memory);
  }
  return memory;
}

export function useUsageController(options?: {
  defaultWindow?: UsageWindow;
  /** When true, always queries all providers regardless of any cached provider filter. */
  ignoreProviderFilter?: boolean;
}) {
  const host = useHost();
  const defaultWindow = options?.defaultWindow ?? "30d";
  const ignoreProviderFilter = options?.ignoreProviderFilter === true;

  follow(() => "usage");
  follow(() => "routines");

  const memory = useUsageMemory(defaultWindow);
  const activeWindow = memory.window;
  const providerFilter = memory.provider;
  const effectiveProvider = () =>
    ignoreProviderFilter ? "all" : providerFilter();

  const initialCached =
    memory.reports.get(
      reportKey(untracked(activeWindow), untracked(effectiveProvider)),
    ) ?? null;

  const report = signal<UsageQueryResult | null>(initialCached);
  const loading = signal(initialCached === null);
  const error = signal<string | null>(null);
  const refreshing = signal(false);
  const reloadNonce = signal(0);
  let requestSeq = 0;

  const configuredProviders = () =>
    host.section<ProvidersView>("providers", "config")?.providers ?? [];
  const connectors = () =>
    host.section<LlmAccounts>("llm", "accounts")?.connectors ?? [];

  // The CLIs' own subscriptions, read on each machine: undefined until the first read answers.
  // The host answers with its last read at once and reads again behind it when that is old; the
  // new read comes as the target's `subscriptions` section.
  const subscriptions = memory.subscriptions;
  effect(() => {
    const pushed = host.section<UsageSubscriptionsResult | null>(
      "usage",
      "subscriptions",
    );
    if (pushed) subscriptions.set(pushed.subscriptions);
  });

  let subscriptionsSeq = 0;
  const readSubscriptions = async (fresh: boolean): Promise<void> => {
    if (!host.can("usage.subscriptions")) {
      subscriptions.set([]);
      return;
    }
    const seq = ++subscriptionsSeq;
    try {
      const result = await host.call<UsageSubscriptionsResult>(
        "usage",
        "subscriptions",
        { fresh },
      );
      if (seq === subscriptionsSeq) subscriptions.set(result.subscriptions);
    } catch {
      if (seq === subscriptionsSeq)
        subscriptions.set(untracked(subscriptions) ?? []);
    }
  };

  effect(() => {
    if (host.state().status === "open")
      void untracked(() => readSubscriptions(false));
  });

  effect(() => {
    const status = host.state().status;
    const canQuery = host.can("usage.query");
    const usageVersion = host.state().targets.usage?.version;
    const window = activeWindow();
    const filter = effectiveProvider();
    const _nonce = reloadNonce();
    void usageVersion;
    void _nonce;

    const key = reportKey(window, filter);
    // What this window and provider showed last, while the host is asked again.
    const known = memory.reports.get(key);
    if (known !== undefined && untracked(report) !== known) {
      report.set(known);
    }

    if (canQuery && status === "open") {
      const seq = ++requestSeq;
      if (known === undefined) loading.set(true);
      error.set(null);
      void host
        .call<UsageQueryResult>(
          "usage",
          "query",
          {
            window,
            provider: filter === "all" ? null : filter,
          },
          { silent: true },
        )
        .then((next) => {
          memory.reports.set(key, next);
          if (seq === requestSeq) {
            report.set(next);
            loading.set(false);
            error.set(null);
          }
        })
        .catch((err) => {
          if (seq === requestSeq) {
            loading.set(false);
            error.set(err instanceof Error ? err.message : String(err));
          }
        });
      return;
    }

    const sections = host.state().targets.usage?.sections as
      | Partial<UsageSections>
      | undefined;
    const current = untracked(report);
    if (!canQuery || !current) {
      report.set(
        fallbackReportFromSections(window, filter, sections, Date.now()),
      );
    }
    loading.set(false);
  });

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
    if (refreshing()) return;
    refreshing.set(true);
    try {
      await Promise.all([
        host.can("llm.refresh")
          ? host.action(() => host.call("llm", "refresh", {}))
          : undefined,
        readSubscriptions(true),
      ]);
      reloadNonce.update((n) => n + 1);
    } finally {
      refreshing.set(false);
    }
  }

  function retry() {
    error.set(null);
    reloadNonce.update((n) => n + 1);
  }

  return {
    activeWindow,
    providerFilter,
    report,
    activeReport,
    loading,
    error,
    subscriptions,
    refreshing,
    providerName,
    knownProviders,
    refresh,
    retry,
  };
}
