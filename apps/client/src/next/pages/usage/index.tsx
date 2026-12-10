import type {
  UsageQueryResult,
  UsageSections,
  UsageSubscription,
  UsageSubscriptionsResult,
  UsageWindow,
} from "@eta/client-contracts";
import type { UsageMetric } from "./daily-trend";
import { effect, signal, untracked, View } from "nsh";
import { formatLocale, uiText, useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { colors, focusRing, grow, row } from "../../../shared/theme";
import {
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  EMPTY_USAGE_TOTALS,
  fallbackReportFromSections,
} from "../../../shared/usage-format";
import { KubaiIcon, NextScroll, NextText, SegControl } from "../../ui";
import { DailyTrendCard } from "./daily-trend";
import { UsageKpiStrip } from "./kpi-strip";
import { UsageLeaderboards } from "./leaderboards";
import { SubscriptionsTray } from "./subscriptions-tray";

// design-value: concept v73 .ln-header height is 44px, .usage-col max-width is 960px
const headerHeight = 44;
const usageMaxWidth = 960;

export function UsagePage(props: { onOpenModelServices: () => void }) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const isZh = () => formatLocale().startsWith("zh");

  follow(() => "usage");
  follow(() => "routines");

  const activeWindow = signal<UsageWindow>("7d");
  const metric = signal<UsageMetric>("cost");
  const report = signal<UsageQueryResult | null>(null);
  const refreshing = signal(false);
  const reloadNonce = signal(0);
  let requestSeq = 0;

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
    const _nonce = reloadNonce();
    void usageVersion;
    void _nonce;

    if (canQuery && status === "open") {
      const seq = ++requestSeq;
      void host
        .call<UsageQueryResult>(
          "usage",
          "query",
          { window, provider: null },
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
        fallbackReportFromSections(window, "all", sections, Date.now()),
      );
    }
  });

  const activeReport = (): UsageQueryResult =>
    report() ?? {
      window: activeWindow(),
      provider: null,
      asOf: Date.now(),
      totals: EMPTY_USAGE_TOTALS,
      priorTotals: null,
      days: [],
      models: [],
      providers: [],
      agents: [],
      routines: [],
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

  const rangeOptions = () =>
    [
      { value: "24h" as const, label: isZh() ? "24 小时" : "24h" },
      { value: "7d" as const, label: isZh() ? "近 7 天" : "7d" },
      { value: "30d" as const, label: isZh() ? "近 30 天" : "30d" },
    ] as const;

  return (
    <View
      testID="next-usage-page"
      style={{ ...grow, backgroundColor: c().canvas }}
    >
      {/* Unified 44px Header — NO provider selector dropdown */}
      <View
        style={{
          ...row,
          height: headerHeight,
          paddingHorizontal: space[16],
          justifyContent: "space-between",
          gap: space[12],
          flexShrink: 0,
          backgroundColor: c().canvas,
        }}
      >
        <View style={{ ...row, gap: space[8], minWidth: 0 }}>
          <NextText variant="body" weight={weight.strong} tracking="tight">
            {text("usage")}
          </NextText>
        </View>
        <View style={{ ...row, gap: space[8] }}>
          <SegControl
            testID="next-usage-range-seg"
            value={activeWindow()}
            options={rangeOptions()}
            onChange={activeWindow.set}
          />
          <View
            testID="next-usage-refresh-btn"
            role="button"
            focusable
            accessibilityLabel={uiText("usageRefreshQuota")}
            onPress={() => void refresh()}
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.sm,
              height: control.sm,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              opacity: refreshing() ? opacity.disabled : 1,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="refresh" sm />
          </View>
        </View>
      </View>

      {/* Scrollable Centered Swiss Column */}
      <NextScroll style={grow} scrollbar={false}>
        <View
          style={{
            width: "100%",
            maxWidth: usageMaxWidth,
            alignSelf: "center",
            paddingHorizontal: space[24],
            paddingTop: space[12],
            paddingBottom: space[40],
            gap: space[20],
          }}
        >
          <SubscriptionsTray
            subscriptions={subscriptions()}
            onOpenModelServices={props.onOpenModelServices}
          />

          <UsageKpiStrip
            window={activeWindow()}
            totals={activeReport().totals}
            priorTotals={activeReport().priorTotals}
          />

          <DailyTrendCard
            window={activeWindow()}
            days={activeReport().days}
            asOf={activeReport().asOf}
            metric={metric()}
            onMetric={metric.set}
          />

          <UsageLeaderboards report={activeReport()} metric={metric()} />
        </View>
      </NextScroll>
    </View>
  );
}
