import type { UsageChartMetric } from "../../../shared/usage-model";
import { USAGE_WINDOWS } from "@eta/client-contracts";
import {
  cleanup,
  createMotion,
  effect,
  reduceMotion,
  signal,
  View,
  windowSize,
} from "nsh";
import { uiText, useText } from "../../../i18n";
import { motion } from "../../../shared/motion";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { colors, focusRing, grow, row } from "../../../shared/theme";
import {
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { useUsageController } from "../../../shared/usage-controller";
import {
  formatWindowLabel,
  resolveEffectiveMetric,
} from "../../../shared/usage-model";
import {
  KubaiIcon,
  NextCardSkeleton,
  NextChromeText,
  NextDetailSkeleton,
  NextEmptyState,
  NextScroll,
  NextSelect,
  NextText,
  SegControl,
} from "../../ui";
import { DailyTrendCard } from "./daily-trend";
import { UsageKpiStrip } from "./kpi-strip";
import { UsageLeaderboards } from "./leaderboards";
import { SubscriptionsTray } from "./subscriptions-tray";

// design-value: concept v73 .ln-header height is 44px, .usage-col max-width is 960px
const headerHeight = 44;
const usageMaxWidth = 960;
const providerSelectWidth = 148;

export function UsagePage(props: { onOpenModelServices: () => void }) {
  const c = colors();
  const text = useText();
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;

  const {
    activeWindow,
    providerFilter,
    report,
    activeReport,
    estimatedCosts,
    loading,
    error,
    subscriptions,
    subscriptionsFailed,
    retrySubscriptions,
    refreshing,
    providerName,
    knownProviders,
    refresh,
    retry,
  } = useUsageController({
    defaultWindow: "7d",
  });

  const chosenMetric = signal<UsageChartMetric>("cost");
  const metricToggled = signal(false);
  const effectiveMetric = () =>
    resolveEffectiveMetric(
      chosenMetric(),
      activeReport().totals,
      metricToggled(),
      estimatedCosts(),
    );
  const onMetricChange = (next: UsageChartMetric) => {
    metricToggled.set(true);
    chosenMetric.set(next);
  };

  const toggleProvider = (providerId: string) => {
    providerFilter.set(providerFilter() === providerId ? "all" : providerId);
  };

  const refreshSpin = createMotion();
  effect(() => {
    if (!refreshing() || reduceMotion()) {
      refreshSpin.stop();
      refreshSpin.reset();
      return;
    }
    void refreshSpin.play({
      keyframes: { rotate: [0, 360] },
      duration: motion.spin,
      easing: "linear",
      iterations: "infinite",
    });
  });
  cleanup(() => refreshSpin.stop());

  const rangeOptions = () =>
    USAGE_WINDOWS.map((win) => ({
      value: win,
      label: formatWindowLabel(win),
    }));

  const providerOptions = () => [
    { value: "all", label: uiText("usageAllProviders") },
    ...knownProviders().map((id) => ({
      value: id,
      label: providerName(id),
    })),
  ];

  const isInitialLoading = () => report() === null && error() === null;

  return (
    <View
      testID="next-usage-page"
      style={{ ...grow, backgroundColor: c().canvas }}
    >
      {/* Clean 44px Header — Title & Refresh only (time range belongs below subscriptions) */}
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
        <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
          <View
            testID="next-usage-refresh-btn"
            role="button"
            focusable
            accessibilityLabel={uiText("usageRefreshQuota")}
            accessibilityState={{ busy: refreshing() }}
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
            <View style={reduceMotion() ? undefined : refreshSpin.style}>
              <KubaiIcon name="refresh" sm />
            </View>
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
            paddingHorizontal: isPhone() ? space[12] : space[24],
            paddingTop: space[12],
            paddingBottom: space[40],
            gap: space[20],
          }}
        >
          <If
            when={isInitialLoading()}
            else={
              <>
                <SubscriptionsTray
                  subscriptions={subscriptions()}
                  failed={subscriptionsFailed()}
                  onRetry={retrySubscriptions}
                  knownProviders={knownProviders()}
                  providerFilter={providerFilter()}
                  onToggleProvider={toggleProvider}
                  onOpenModelServices={props.onOpenModelServices}
                />

                {/* Statistics Filter Bar — placed directly above time-scoped metrics */}
                <View
                  testID="next-usage-stats-toolbar"
                  style={{
                    ...(isPhone()
                      ? { gap: space[8] }
                      : {
                          ...row,
                          justifyContent: "space-between",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: space[12],
                        }),
                    paddingTop: space[4],
                  }}
                >
                  <View
                    style={{
                      ...row,
                      flexWrap: "wrap",
                      gap: space[8],
                      minWidth: 0,
                    }}
                  >
                    <NextSelect
                      testID="next-usage-provider-select"
                      popupTestID="next-usage-provider-popup"
                      label={uiText("usageFilterProvider")}
                      value={providerFilter()}
                      options={providerOptions()}
                      align="start"
                      minWidth={providerSelectWidth}
                      onChange={(next) => providerFilter.set(next || "all")}
                    />
                    <If when={providerFilter() !== "all"}>
                      <View
                        testID="next-usage-active-provider-pill"
                        role="button"
                        focusable
                        accessibilityLabel={providerName(providerFilter())}
                        onPress={() => providerFilter.set("all")}
                        hoverStyle={{ backgroundColor: c().selected }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          gap: space[4],
                          paddingVertical: space[2],
                          paddingHorizontal: space[8],
                          borderRadius: radius.pill,
                          backgroundColor: c().blueFill,
                          cursor: "pointer",
                        }}
                      >
                        <NextChromeText>
                          <KubaiIcon name="funnel" sm tone="blue" />
                          <NextText
                            variant="caption"
                            tone="blue"
                            weight={weight.medium}
                            lines={1}
                          >
                            {providerName(providerFilter())}
                          </NextText>
                          <KubaiIcon name="close" sm tone="blue" />
                        </NextChromeText>
                      </View>
                    </If>
                    <If when={loading() && report() !== null}>
                      <NextText variant="caption" tone="faint">
                        {uiText("usageLoading")}
                      </NextText>
                    </If>
                  </View>

                  <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                    <SegControl
                      testID="next-usage-range-seg"
                      value={activeWindow()}
                      options={rangeOptions()}
                      onChange={activeWindow.set}
                    />
                  </View>
                </View>

                <If when={error() !== null}>
                  <NextEmptyState
                    testID="next-usage-error"
                    size="card"
                    status="error"
                    loading={null}
                    error={{
                      title: uiText("usageLoadError"),
                      description: error() ?? undefined,
                      retry: () => void retry(),
                      retryTestID: "next-usage-retry-btn",
                      retrying: loading(),
                    }}
                    empty={{ title: "" }}
                  />
                </If>

                <If when={report() !== null}>
                  <UsageKpiStrip
                    window={activeWindow()}
                    totals={activeReport().totals}
                    priorTotals={activeReport().priorTotals}
                    estimatedCosts={estimatedCosts()}
                  />

                  <DailyTrendCard
                    window={activeWindow()}
                    totals={activeReport().totals}
                    days={activeReport().days}
                    asOf={activeReport().asOf}
                    metric={effectiveMetric()}
                    estimatedCosts={estimatedCosts()}
                    providerFilter={providerFilter()}
                    providersOrder={knownProviders()}
                    providerName={providerName}
                    loading={loading()}
                    onMetric={onMetricChange}
                  />

                  <UsageLeaderboards
                    report={activeReport()}
                    estimatedCosts={estimatedCosts()}
                    metric={effectiveMetric()}
                    loading={loading()}
                    providerFilter={providerFilter()}
                    providerName={providerName}
                    onToggleProvider={toggleProvider}
                  />
                </If>
              </>
            }
          >
            <View testID="next-usage-loading" style={{ gap: space[20] }}>
              <NextCardSkeleton label={uiText("usageLoading")} count={3} />
              <NextDetailSkeleton label={uiText("usageLoading")} />
            </View>
          </If>
        </View>
      </NextScroll>
    </View>
  );
}
