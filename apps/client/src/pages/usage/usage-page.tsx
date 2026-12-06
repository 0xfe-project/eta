import type {
  LlmAccounts,
  ProvidersView,
  UsageQueryResult,
  UsageSections,
  UsageSubscription,
  UsageSubscriptionsResult,
  UsageWindow,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import { USAGE_WINDOWS } from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import {
  Button,
  colors,
  grow,
  Header,
  Icon,
  Label,
  row,
  SmoothScroll,
} from "../../components";
import { control, icon, space, weight } from "../../components/tokens";
import { uiText, useText } from "../../i18n";
import { follow, useHost } from "../../services/host";
import { LayoutSelect, Segmented } from "../../ui";
import {
  EMPTY_USAGE_TOTALS,
  fallbackReportFromSections,
  resolveProviderLabel,
} from "./format";
import { KpiStrip } from "./kpi-strip";
import { LeaderboardCard } from "./leaderboard-card";
import { QuotaSection } from "./quota-section";
import { TrendCard } from "./trend-card";

const maxContentWidth = 1120;
const providerSelectWidth = 152;

export function UsagePage(props: {
  layout: Layout;
  onOpenModelServices: () => void;
  onBack?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const phone = () => props.layout === "phone";

  follow(() => "usage");
  follow(() => "routines");

  const activeWindow = signal<UsageWindow>("30d");
  const providerFilter = signal("all");
  const report = signal<UsageQueryResult | null>(null);
  const refreshing = signal(false);
  const reloadNonce = signal(0);
  let requestSeq = 0;

  const configuredProviders = () =>
    host.section<ProvidersView>("providers", "config")?.providers ?? [];
  const connectors = () =>
    host.section<LlmAccounts>("llm", "accounts")?.connectors ?? [];
  // The CLIs' own subscriptions, read on each machine: undefined until the first read answers.
  const subscriptions = signal<UsageSubscription[] | undefined>(undefined);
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
    const filter = providerFilter();
    const _nonce = reloadNonce();
    void usageVersion;
    void _nonce;

    if (canQuery && status === "open") {
      const seq = ++requestSeq;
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
          if (seq === requestSeq) report.set(next);
        })
        .catch(() => {});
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
  });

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
    const fromReport = activeReport().providers.map((item) => item.provider);
    if (providerFilter() !== "all" && !fromReport.includes(providerFilter())) {
      return [...fromReport, providerFilter()];
    }
    return fromReport;
  };

  const providerItems = () => [
    { value: "all", title: uiText("usageAllProviders") },
    ...knownProviders().map((id) => ({
      value: id,
      title: providerName(id),
    })),
  ];

  const selectedProviderTitle = () =>
    providerFilter() === "all"
      ? uiText("usageAllProviders")
      : providerName(providerFilter());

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

  const windowOptions = () =>
    USAGE_WINDOWS.map((win) => ({ value: win, label: win }));

  return (
    <View style={grow}>
      <Header
        title={text("usage")}
        layout={props.layout}
        background="canvas"
        onBack={props.onBack}
      >
        <Button
          label={uiText("usageRefreshQuota")}
          tooltip={uiText("usageRefreshQuota")}
          icon="refresh"
          spinIcon
          busy={refreshing()}
          iconOnly
          iconSize={icon.md}
          tone="ghost"
          size={phone() ? control.touch : control.md}
          onPress={() => void refresh()}
        />
      </Header>

      <SmoothScroll style={grow} scrollbar={false}>
        <View
          style={{
            width: "100%",
            maxWidth: maxContentWidth,
            alignSelf: "center",
            paddingHorizontal: phone() ? space[16] : space[24],
            paddingTop: space[20],
            paddingBottom: space[32],
            gap: space[20],
          }}
        >
          <QuotaSection
            layout={props.layout}
            providerFilter={providerFilter()}
            knownProviders={knownProviders()}
            subscriptions={subscriptions()}
            onToggleProvider={(id) =>
              providerFilter.set(providerFilter() === id ? "all" : id)
            }
            onOpenModelServices={props.onOpenModelServices}
          />

          <View
            style={{
              gap: space[16],
              paddingTop: space[20],
              borderTopWidth: 1,
              borderColor: c().border,
            }}
          >
            <View
              style={{
                ...row,
                flexWrap: "wrap",
                justifyContent: "space-between",
                gap: space[12],
              }}
            >
              <Label variant="body" weight={weight.strong}>
                {uiText("usageModelUsageHeading")}
              </Label>
              <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                <Segmented
                  options={windowOptions()}
                  value={activeWindow()}
                  height={control.md}
                  boldActive
                  onChange={activeWindow.set}
                />
                <LayoutSelect
                  accessibilityLabel={uiText("usageFilterProvider")}
                  value={providerFilter()}
                  items={providerItems()}
                  align="end"
                  onChange={({ value }) => providerFilter.set(value ?? "all")}
                  trigger={
                    <View
                      role="button"
                      focusable
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[8],
                        height: control.md,
                        minWidth: providerSelectWidth,
                        paddingHorizontal: space[12],
                        borderWidth: 1,
                        borderColor: c().border,
                        backgroundColor: c().canvas,
                        cursor: "pointer",
                      }}
                    >
                      <Label variant="small" lines={1}>
                        {selectedProviderTitle()}
                      </Label>
                      <Icon name="down" size={icon.sm} tone="muted" />
                    </View>
                  }
                />
              </View>
            </View>

            <KpiStrip
              layout={props.layout}
              window={activeWindow()}
              totals={activeReport().totals}
              priorTotals={activeReport().priorTotals}
            />

            <TrendCard
              layout={props.layout}
              window={activeWindow()}
              totals={activeReport().totals}
              days={activeReport().days}
              asOf={activeReport().asOf}
              providerFilter={providerFilter()}
              providersOrder={knownProviders()}
              providerName={providerName}
            />

            <LeaderboardCard
              layout={props.layout}
              providerFilter={providerFilter()}
              report={activeReport()}
              providerName={providerName}
            />
          </View>
        </View>
      </SmoothScroll>
    </View>
  );
}
