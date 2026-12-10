import type { UsageDayBucket, UsageWindow } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { formatLocale } from "../../../i18n";
import { colors, row } from "../../../shared/theme";
import { opacity, radius, space, weight } from "../../../shared/tokens";
import {
  buildCalendarDays,
  formatTokens,
  formatUsd,
  pctWidth,
} from "../../../shared/usage-format";
import { NextText, SegControl } from "../../ui";

export type UsageMetric = "cost" | "tokens";

// design-value: concept v73 .trend-bars height is 148px, .t-bar max-width is 44px
const trendPlotHeight = 148;
const barMaxWidth = 44;
const minVisibleBarPct = 4;

export function DailyTrendCard(props: {
  window: UsageWindow;
  days: readonly UsageDayBucket[];
  asOf: number;
  metric: UsageMetric;
  onMetric: (next: UsageMetric) => void;
}) {
  const c = colors();
  const isZh = () => formatLocale().startsWith("zh");
  const hoveredDay = signal<string | null>(null);

  const span = () => (props.window === "30d" ? 30 : 7);
  const calendarDays = () => buildCalendarDays(props.days, props.asOf, span());

  const valueOf = (day: { cost: number; total: number }) =>
    props.metric === "cost" ? day.cost : day.total;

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
      { value: "cost" as const, label: isZh() ? "费用" : "Cost" },
      { value: "tokens" as const, label: "Token" },
    ] as const;

  const hovered = () =>
    calendarDays().find((item) => item.day === hoveredDay());

  return (
    <View
      testID="next-usage-trend-card"
      style={{
        backgroundColor: c().surface,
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
        <View style={{ ...row, gap: space[8], alignItems: "baseline" }}>
          <NextText variant="small" weight={weight.strong}>
            {isZh() ? "每日趋势" : "Daily Trend"}
          </NextText>
          <NextText variant="caption" tone="faint" mono>
            {props.metric === "cost" ? "USD / day" : "Tokens / day"}
          </NextText>
          <If when={hovered()}>
            {(day) => (
              <NextText variant="caption" tone="mutedInk" mono tabular>
                {`${day().day} · ${formatVal(valueOf(day()))}`}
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
            const isHovered = () => hoveredDay() === day().day;
            const showValue = () => !dense() || isHovered();
            return (
              <View
                onMouseEnter={() => hoveredDay.set(day().day)}
                onMouseLeave={() => {
                  if (hoveredDay() === day().day) hoveredDay.set(null);
                }}
                style={{
                  flex: 1,
                  minWidth: 0,
                  height: "100%",
                  alignItems: "center",
                  justifyContent: "flex-end",
                  gap: space[4],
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
                      opacity: isHovered() ? 1 : opacity.muted,
                    }}
                  />
                </View>
                <View
                  style={{ minHeight: space[16], justifyContent: "center" }}
                >
                  <If when={shouldShowDayLabel(index(), calendarDays().length)}>
                    <NextText variant="caption" tone="faint" mono lines={1}>
                      {day().label}
                    </NextText>
                  </If>
                </View>
              </View>
            );
          }}
        </Each>
      </View>
    </View>
  );
}
