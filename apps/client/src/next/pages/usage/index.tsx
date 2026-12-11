import type { UsageChartMetric } from "../../../shared/usage-model";
import { USAGE_WINDOWS } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { uiText, useText } from "../../../i18n";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../../shared/theme";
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
  NextScroll,
  NextText,
  SegControl,
  TonalCard,
} from "../../ui";
import { DailyTrendCard } from "./daily-trend";
import { UsageKpiStrip } from "./kpi-strip";
import { UsageLeaderboards } from "./leaderboards";
import { SubscriptionsTray } from "./subscriptions-tray";

// design-value: concept v73 .ln-header height is 44px, .usage-col max-width is 960px
const headerHeight = 44;
const usageMaxWidth = 960;

export function UsagePage(props: { onOpenModelServices: () => void }) {
  const c = colors();
  const text = useText();

  const {
    activeWindow,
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
  } = useUsageController({
    defaultWindow: "7d",
    ignoreProviderFilter: true,
  });

  const chosenMetric = signal<UsageChartMetric>("cost");
  const metricToggled = signal(false);
  const effectiveMetric = () =>
    resolveEffectiveMetric(
      chosenMetric(),
      activeReport().totals,
      metricToggled(),
    );
  const onMetricChange = (next: UsageChartMetric) => {
    metricToggled.set(true);
    chosenMetric.set(next);
  };

  const rangeOptions = () =>
    USAGE_WINDOWS.map((win) => ({
      value: win,
      label: formatWindowLabel(win),
    }));

  const isInitialLoading = () => loading() && report() === null;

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
          <If when={loading() && report() !== null}>
            <NextText variant="caption" tone="faint">
              {uiText("usageLoading")}
            </NextText>
          </If>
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
            knownProviders={knownProviders()}
            onOpenModelServices={props.onOpenModelServices}
          />

          <If when={error() !== null}>
            <TonalCard
              testID="next-usage-error"
              variant="surface"
              style={{
                ...row,
                justifyContent: "space-between",
                paddingVertical: space[12],
                paddingHorizontal: space[16],
                gap: space[12],
              }}
            >
              <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                <NextText variant="small" weight={weight.strong} tone="red">
                  {uiText("usageLoadError")}
                </NextText>
                <NextText variant="caption" tone="muted" lines={2}>
                  {error() ?? ""}
                </NextText>
              </View>
              <View
                testID="next-usage-retry-btn"
                role="button"
                focusable
                accessibilityLabel={uiText("usageRetry")}
                onPress={retry}
                hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  paddingVertical: space[4],
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  ...nextElevation(c()).cardStyle,
                  flexShrink: 0,
                  cursor: "pointer",
                }}
              >
                <NextText variant="small" weight={weight.medium}>
                  {uiText("usageRetry")}
                </NextText>
              </View>
            </TonalCard>
          </If>

          <If when={isInitialLoading()}>
            <TonalCard
              testID="next-usage-loading"
              variant="surface"
              style={{
                paddingVertical: space[16],
                paddingHorizontal: space[20],
              }}
            >
              <NextText variant="small" tone="muted">
                {uiText("usageLoading")}
              </NextText>
            </TonalCard>
          </If>

          <UsageKpiStrip
            window={activeWindow()}
            totals={activeReport().totals}
            priorTotals={activeReport().priorTotals}
          />

          <DailyTrendCard
            window={activeWindow()}
            days={activeReport().days}
            asOf={activeReport().asOf}
            metric={effectiveMetric()}
            loading={isInitialLoading()}
            onMetric={onMetricChange}
          />

          <UsageLeaderboards
            report={activeReport()}
            metric={effectiveMetric()}
            loading={isInitialLoading()}
            providerName={providerName}
          />
        </View>
      </NextScroll>
    </View>
  );
}
