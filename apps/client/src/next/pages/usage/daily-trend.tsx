import type { UsageDayBucket, UsageWindow } from "@eta/client-contracts";
import type { CalendarDay } from "../../../shared/usage-format";
import type { UsageChartMetric } from "../../../shared/usage-model";
import { signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { opacity, radius, space, weight } from "../../../shared/tokens";
import {
  buildCalendarDays,
  formatInt,
  formatReportedTokens,
  formatTokens,
  formatUsd,
  pctWidth,
} from "../../../shared/usage-format";
import { NextText, SegControl } from "../../ui";

// design-value: concept v73 .trend-bars height is 148px, .t-bar max-width is 44px
const trendPlotHeight = 148;
const barMaxWidth = 44;
const minVisibleBarPct = 4;

function dayDetailText(day: CalendarDay, metric: UsageChartMetric): string {
  const primary =
    metric === "cost"
      ? formatUsd(day.cost)
      : formatReportedTokens(day.total, day);
  const split = uiText("usageKpiTokenSplit", {
    input: formatReportedTokens(day.input, day),
    output: formatReportedTokens(day.output, day),
    cache: formatReportedTokens(day.cacheRead + day.cacheWrite, day),
  });
  const reqs = uiText("usageReqCount", { count: formatInt(day.requests) });
  return `${day.day} · ${primary} · ${split} · ${reqs}`;
}

export function DailyTrendCard(props: {
  window: UsageWindow;
  days: readonly UsageDayBucket[];
  asOf: number;
  metric: UsageChartMetric;
  loading?: boolean;
  onMetric: (next: UsageChartMetric) => void;
}) {
  const c = colors();
  const hoveredDay = signal<string | null>(null);
  const selectedDay = signal<string | null>(null);

  const span = () => (props.window === "30d" ? 30 : 7);
  const calendarDays = () => buildCalendarDays(props.days, props.asOf, span());

  const valueOf = (day: { cost: number; total: number }) =>
    props.metric === "cost" ? day.cost : day.total;

  const hasAnyActivity = () => calendarDays().some((day) => valueOf(day) > 0);

  const maxVal = () => {
    const vals = calendarDays().map(valueOf);
    return Math.max(0.0001, ...vals);
  };

  const formatVal = (val: number) =>
    props.metric === "cost" ? formatUsd(val) : formatTokens(val);

  const dense = () => calendarDays().length > 10;

  const shouldShowDayLabel = (index: number, total: number) => {
    if (!dense()) return true;
    return index === 0 || index === total - 1 || index % 5 === 0;
  };

  const metricOptions = () =>
    [
      { value: "cost" as const, label: uiText("usageMetricCost") },
      { value: "tokens" as const, label: "Token" },
    ] as const;

  const activeDayKey = () => hoveredDay() ?? selectedDay();
  const activeDay = () =>
    calendarDays().find((item) => item.day === activeDayKey());

  return (
    <View
      testID="next-usage-trend-card"
      style={{
        ...nextElevation(c()).surfaceStyle,
        borderRadius: radius.lg,
        paddingVertical: space[16],
        paddingHorizontal: space[20],
        gap: space[12],
      }}
    >
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[12],
        }}
      >
        <View
          style={{
            ...row,
            gap: space[8],
            alignItems: "baseline",
            flex: 1,
            minWidth: 0,
          }}
        >
          <NextText variant="small" weight={weight.strong}>
            {uiText("usageDailyTrend")}
          </NextText>
          <NextText variant="caption" tone="faint" mono>
            {props.metric === "cost" ? "USD / day" : "Tokens / day"}
          </NextText>
          <If when={activeDay()}>
            {(day) => (
              <NextText
                variant="caption"
                tone="mutedInk"
                mono
                tabular
                lines={1}
                style={{ flex: 1, minWidth: 0 }}
              >
                {dayDetailText(day(), props.metric)}
              </NextText>
            )}
          </If>
        </View>
        <SegControl
          testID="next-usage-metric-seg"
          value={props.metric}
          options={metricOptions()}
          onChange={props.onMetric}
        />
      </View>

      <If
        when={hasAnyActivity() || props.loading}
        else={
          <View
            style={{
              height: trendPlotHeight,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <NextText variant="small" tone="muted">
              {uiText("usageEmptyWindow")}
            </NextText>
          </View>
        }
      >
        <View
          style={{
            ...row,
            height: trendPlotHeight,
            paddingTop: space[12],
            gap: dense() ? space[2] : space[12],
            alignItems: "flex-end",
          }}
        >
          <Each of={calendarDays()} key={(d) => d.day}>
            {(day, index) => {
              const val = () => valueOf(day());
              const heightPct = () => {
                if (val() <= 0) return 0;
                return Math.max(minVisibleBarPct, (val() / maxVal()) * 100);
              };
              const isActive = () => activeDayKey() === day().day;
              const isSelected = () => selectedDay() === day().day;
              const showValue = () => !dense() || isActive();
              return (
                <View
                  role="button"
                  focusable
                  accessibilityLabel={dayDetailText(day(), props.metric)}
                  accessibilityState={{ selected: isSelected() }}
                  focusVisibleStyle={focusRing(c(), "inset")}
                  onMouseEnter={() => hoveredDay.set(day().day)}
                  onMouseLeave={() => {
                    if (hoveredDay() === day().day) hoveredDay.set(null);
                  }}
                  onFocus={() => hoveredDay.set(day().day)}
                  onBlur={() => {
                    if (hoveredDay() === day().day) hoveredDay.set(null);
                  }}
                  onPress={() =>
                    selectedDay.set(isSelected() ? null : day().day)
                  }
                  style={{
                    flex: 1,
                    minWidth: 0,
                    height: "100%",
                    alignItems: "center",
                    justifyContent: "flex-end",
                    gap: space[4],
                    cursor: "pointer",
                  }}
                >
                  <View
                    style={{ minHeight: space[16], justifyContent: "center" }}
                  >
                    <If when={showValue()}>
                      <NextText
                        variant="caption"
                        tone="muted"
                        mono
                        tabular
                        lines={1}
                      >
                        {formatVal(val())}
                      </NextText>
                    </If>
                  </View>
                  <View
                    style={{
                      flex: 1,
                      width: "100%",
                      justifyContent: "flex-end",
                      alignItems: "center",
                    }}
                  >
                    <View
                      style={{
                        width: "100%",
                        maxWidth: barMaxWidth,
                        height: pctWidth(heightPct()),
                        borderTopLeftRadius: radius.md,
                        borderTopRightRadius: radius.md,
                        borderBottomLeftRadius: radius.sm,
                        borderBottomRightRadius: radius.sm,
                        backgroundColor:
                          props.metric === "cost" ? c().ink : c().blue,
                        opacity: isActive() ? 1 : opacity.muted,
                      }}
                    />
                  </View>
                  <View
                    style={{ minHeight: space[16], justifyContent: "center" }}
                  >
                    <If
                      when={shouldShowDayLabel(index(), calendarDays().length)}
                    >
                      <NextText
                        variant="caption"
                        tone="faint"
                        mono
                        tabular
                        lines={1}
                      >
                        {day().label}
                      </NextText>
                    </If>
                  </View>
                </View>
              );
            }}
          </Each>
        </View>
      </If>
    </View>
  );
}
