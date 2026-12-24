import type {
  UsageDayBucket,
  UsageTotals,
  UsageWindow,
} from "@eta/client-contracts";
import type {
  PaletteColorKey,
  TrendBucket,
} from "../../../shared/usage-format";
import type {
  EstimatedUsageCosts,
  TrendStackSegment,
  UsageChartMetric,
  UsageTrendGranularity,
} from "../../../shared/usage-model";
import { signal, View, windowSize } from "nsh";
import { uiText } from "../../../i18n";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import { border, opacity, radius, space, weight } from "../../../shared/tokens";
import {
  buildCalendarDays,
  buildTrendBuckets,
  chunkRows,
  formatInt,
  formatReportedTokens,
  formatTokens,
  formatUsd,
  providerToneKey,
} from "../../../shared/usage-format";
import {
  applyEstimatedBucketCosts,
  computeTrendSegmentHeights,
  heatIntensityLevel,
  trendMetricValue,
} from "../../../shared/usage-model";
import { NextChromeText, NextText, SegControl } from "../../ui";

// design-value: concept v73 .trend-bars height is 148px, .t-bar max-width is 44px
const trendPlotHeight = 148;
const barMaxHeight = 88;
const barMaxWidth = 44;
const heatCellHeight = 44;
const swatchSize = 8;

function bucketDetailText(bucket: TrendBucket, showCost: boolean): string {
  const split = uiText("usageKpiTokenSplit", {
    input: formatReportedTokens(bucket.input, bucket),
    output: formatReportedTokens(bucket.output, bucket),
    cache: formatReportedTokens(bucket.cacheRead + bucket.cacheWrite, bucket),
  });
  const reqs = `${uiText("usageReqCount", { count: formatInt(bucket.requests) })}${
    bucket.failed > 0
      ? ` (${uiText("usageFailedInline", { count: formatInt(bucket.failed) })})`
      : ""
  }`;
  return [
    bucket.fullTitle,
    ...(showCost ? [formatUsd(bucket.cost)] : []),
    split,
    reqs,
  ].join(" · ");
}

export function DailyTrendCard(props: {
  window: UsageWindow;
  totals: UsageTotals;
  days: readonly UsageDayBucket[];
  asOf: number;
  metric: UsageChartMetric;
  estimatedCosts?: EstimatedUsageCosts;
  providerFilter: string;
  providersOrder: readonly string[];
  providerName: (id: string) => string;
  loading?: boolean;
  onMetric: (next: UsageChartMetric) => void;
}) {
  const c = colors();
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const granularity = signal<UsageTrendGranularity>("daily");
  const hoveredIndex = signal<number | null>(null);
  const selectedIndex = signal<number | null>(null);

  const canWeekly = () => props.window === "30d";
  const effectiveGranularity = (): UsageTrendGranularity =>
    granularity() === "weekly" && !canWeekly() ? "daily" : granularity();

  const buckets = () => {
    const dim = effectiveGranularity();
    const raw =
      dim === "heatmap"
        ? buildTrendBuckets(
            buildCalendarDays(props.days, props.asOf, 30),
            "daily",
          )
        : buildTrendBuckets(
            buildCalendarDays(
              props.days,
              props.asOf,
              props.window === "30d" ? 30 : 7,
            ),
            dim,
          );
    return applyEstimatedBucketCosts(raw, props.estimatedCosts);
  };

  const showCost = () =>
    props.estimatedCosts
      ? (props.estimatedCosts.totalCost ?? 0) > 0
      : props.totals.cost > 0;
  const hasAnyActivity = () =>
    buckets().some((bucket) => trendMetricValue(bucket, props.metric) > 0);

  const maxVal = () => {
    const vals = buckets().map((bucket) =>
      trendMetricValue(bucket, props.metric),
    );
    return Math.max(0.0001, ...vals);
  };

  const heatMax = () =>
    Math.max(
      1,
      ...buckets().map((bucket) => trendMetricValue(bucket, props.metric)),
    );

  const formatVal = (val: number) => {
    if (props.metric === "cost") return formatUsd(val);
    if (props.metric === "requests") return formatInt(val);
    return formatTokens(val);
  };

  const visibleProviders = () => {
    if (props.providerFilter !== "all") return [props.providerFilter];
    const seen = new Set(props.providersOrder);
    for (const bucket of buckets()) {
      for (const pid of Object.keys(bucket.costByProvider)) seen.add(pid);
    }
    return [...seen];
  };

  const legendItems = (): { label: string; colorKey: PaletteColorKey }[] => {
    if (props.metric === "tokens") {
      return [
        { label: uiText("usageLegendInput"), colorKey: "ink" },
        { label: uiText("usageLegendOutput"), colorKey: "blue" },
        { label: uiText("usageLegendCacheRead"), colorKey: "green" },
        { label: uiText("usageLegendCacheWrite"), colorKey: "warning" },
      ];
    }
    if (props.metric === "cost") {
      const providers = visibleProviders();
      if (providers.length > 0) {
        return providers.map((id, idx) => ({
          label: props.providerName(id),
          colorKey: providerToneKey(id, idx),
        }));
      }
      return [{ label: uiText("usageMetricCost"), colorKey: "ink" }];
    }
    return [
      { label: uiText("usageLegendSucceeded"), colorKey: "blue" },
      { label: uiText("usageLegendFailed"), colorKey: "red" },
    ];
  };

  const dense = () => buckets().length > 10;

  const shouldShowDayLabel = (index: number, total: number) => {
    if (!dense()) return true;
    return index === 0 || index === total - 1 || index % 5 === 0;
  };

  const metricOptions = () =>
    [
      { value: "cost" as const, label: uiText("usageMetricCost") },
      { value: "tokens" as const, label: "Token" },
      { value: "requests" as const, label: uiText("usageMetricRequests") },
    ] as const;

  const dimOptions = () =>
    [
      { value: "daily" as const, label: uiText("usageDimDaily") },
      {
        value: "weekly" as const,
        label: uiText("usageDimWeekly"),
        disabled: !canWeekly(),
      },
      { value: "heatmap" as const, label: uiText("usageDimHeatmap") },
    ] as const;

  const activeIndex = () => hoveredIndex() ?? selectedIndex();
  const activeBucket = () => {
    const idx = activeIndex();
    const list = buckets();
    return idx !== null && idx >= 0 && idx < list.length
      ? list[idx]
      : undefined;
  };

  const subtitleText = () => {
    const dim = effectiveGranularity();
    if (dim === "heatmap") return "30d";
    if (dim === "weekly") {
      return props.metric === "cost"
        ? "USD / wk"
        : props.metric === "requests"
          ? "Req / wk"
          : "Tokens / wk";
    }
    return props.metric === "cost"
      ? "USD / day"
      : props.metric === "requests"
        ? "Req / day"
        : "Tokens / day";
  };

  const heatCols = () => {
    const width = windowSize().width;
    if (width >= 1024) return 15;
    if (width >= 600) return 10;
    return 6;
  };
  const heatRows = () => chunkRows(buckets(), heatCols());

  const segmentsForBucket = (bucket: TrendBucket): TrendStackSegment[] => {
    if (props.metric === "tokens") {
      return [
        {
          key: "cacheWrite",
          value: bucket.cacheWrite,
          colorKey: "warning",
        },
        {
          key: "cacheRead",
          value: bucket.cacheRead,
          colorKey: "green",
        },
        { key: "output", value: bucket.output, colorKey: "blue" },
        { key: "input", value: bucket.input, colorKey: "ink" },
      ];
    }
    if (props.metric === "cost") {
      const providers = visibleProviders();
      const byProvider = providers.map((id, idx) => ({
        key: id,
        value: bucket.costByProvider[id] ?? 0,
        colorKey: providerToneKey(id, idx),
      }));
      const providerSum = byProvider.reduce((acc, s) => acc + s.value, 0);
      if (providerSum > 0) return byProvider;
      return [{ key: "cost", value: bucket.cost, colorKey: "ink" }];
    }
    return [
      { key: "failed", value: bucket.failed, colorKey: "red" },
      { key: "succeeded", value: bucket.succeeded, colorKey: "blue" },
    ];
  };

  return (
    <View
      testID="next-usage-trend-card"
      style={{
        ...nextElevation(c()).surfaceStyle,
        borderRadius: radius.lg,
        borderCurve: "continuous",
        paddingVertical: space[16],
        paddingHorizontal: isPhone() ? space[12] : space[20],
        gap: space[12],
      }}
    >
      <View
        style={{
          ...(isPhone()
            ? { gap: space[8] }
            : {
                ...row,
                justifyContent: "space-between",
                gap: space[12],
                flexWrap: "wrap",
              }),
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
            {effectiveGranularity() === "heatmap"
              ? uiText("usageHeatmapTitle")
              : uiText("usageDailyTrend")}
          </NextText>
          <NextText variant="caption" tone="faint" mono>
            {subtitleText()}
          </NextText>
          <If when={activeBucket()}>
            {(bucket) => (
              <NextText
                variant="caption"
                tone="mutedInk"
                mono
                tabular
                lines={1}
                style={{ flex: 1, minWidth: 0 }}
              >
                {bucketDetailText(bucket(), showCost())}
              </NextText>
            )}
          </If>
        </View>
        <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
          <SegControl
            testID="next-usage-metric-seg"
            value={props.metric}
            options={metricOptions()}
            onChange={(next) => {
              selectedIndex.set(null);
              props.onMetric(next);
            }}
          />
          <SegControl
            testID="next-usage-granularity-seg"
            value={effectiveGranularity()}
            options={dimOptions()}
            onChange={(next) => {
              selectedIndex.set(null);
              granularity.set(next);
            }}
          />
        </View>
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
        <If
          when={effectiveGranularity() === "heatmap"}
          else={
            <View
              style={{
                ...row,
                height: trendPlotHeight,
                paddingTop: space[8],
                gap: dense() ? space[2] : space[12],
                alignItems: "flex-end",
              }}
            >
              <Each of={buckets()} key={(b) => b.fullTitle}>
                {(bucket, index) => {
                  const val = () => trendMetricValue(bucket(), props.metric);
                  const bars = () =>
                    computeTrendSegmentHeights(
                      segmentsForBucket(bucket()),
                      val(),
                      maxVal(),
                      barMaxHeight,
                    );
                  const isActive = () => activeIndex() === index();
                  const isSelected = () => selectedIndex() === index();
                  const showValue = () => !dense() || isActive();
                  return (
                    <View
                      role="button"
                      focusable
                      accessibilityLabel={bucketDetailText(
                        bucket(),
                        showCost(),
                      )}
                      accessibilityState={{ selected: isSelected() }}
                      hoverStyle={{ backgroundColor: c().selectedSoft }}
                      focusVisibleStyle={focusRing(c(), "inset")}
                      onMouseEnter={() => hoveredIndex.set(index())}
                      onMouseLeave={() => {
                        if (hoveredIndex() === index()) hoveredIndex.set(null);
                      }}
                      onFocus={() => hoveredIndex.set(index())}
                      onBlur={() => {
                        if (hoveredIndex() === index()) hoveredIndex.set(null);
                      }}
                      onPress={() =>
                        selectedIndex.set(isSelected() ? null : index())
                      }
                      style={{
                        flex: 1,
                        minWidth: 0,
                        height: "100%",
                        alignItems: "center",
                        justifyContent: "flex-end",
                        gap: space[4],
                        borderRadius: radius.md,
                        backgroundColor: isSelected()
                          ? c().selectedSoft
                          : undefined,
                        cursor: "pointer",
                      }}
                    >
                      <NextChromeText>
                        <View
                          style={{
                            minHeight: space[16],
                            justifyContent: "center",
                          }}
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
                              borderTopLeftRadius: radius.md,
                              borderTopRightRadius: radius.md,
                              borderBottomLeftRadius: radius.sm,
                              borderBottomRightRadius: radius.sm,
                              overflow: "hidden",
                              opacity:
                                isActive() || !activeBucket()
                                  ? 1
                                  : opacity.muted,
                            }}
                          >
                            <Each of={bars()} key={(seg) => seg.key}>
                              {(seg) => (
                                <View
                                  style={{
                                    width: "100%",
                                    height: seg().height,
                                    backgroundColor: c()[seg().colorKey],
                                  }}
                                />
                              )}
                            </Each>
                          </View>
                        </View>
                        <View
                          style={{
                            minHeight: space[16],
                            justifyContent: "center",
                          }}
                        >
                          <If
                            when={shouldShowDayLabel(index(), buckets().length)}
                          >
                            <NextText
                              variant="caption"
                              tone="faint"
                              mono
                              tabular
                              lines={1}
                            >
                              {bucket().label}
                            </NextText>
                          </If>
                        </View>
                      </NextChromeText>
                    </View>
                  );
                }}
              </Each>
            </View>
          }
        >
          {/* 30-day Activity Heatmap */}
          <View testID="next-usage-heatmap" style={{ gap: space[4] }}>
            <Each of={heatRows()}>
              {(rowItems, rowIndex) => (
                <View style={{ ...row, gap: space[4] }}>
                  <Each of={rowItems()} key={(cell) => cell.fullTitle}>
                    {(cell, colIndex) => {
                      const flatIndex = () =>
                        rowIndex() * heatCols() + colIndex();
                      const v = () => trendMetricValue(cell(), props.metric);
                      const level = () => heatIntensityLevel(v(), heatMax());
                      const selected = () => selectedIndex() === flatIndex();
                      const textTone = () =>
                        level() === 0
                          ? ("muted" as const)
                          : level() === 4
                            ? ("buttonInk" as const)
                            : ("ink" as const);
                      return (
                        <View
                          role="button"
                          focusable
                          accessibilityLabel={bucketDetailText(
                            cell(),
                            showCost(),
                          )}
                          accessibilityState={{ selected: selected() }}
                          hoverStyle={{ borderColor: c().ink }}
                          focusVisibleStyle={focusRing(c(), "inset")}
                          onMouseEnter={() => hoveredIndex.set(flatIndex())}
                          onMouseLeave={() => {
                            if (hoveredIndex() === flatIndex())
                              hoveredIndex.set(null);
                          }}
                          onFocus={() => hoveredIndex.set(flatIndex())}
                          onBlur={() => {
                            if (hoveredIndex() === flatIndex())
                              hoveredIndex.set(null);
                          }}
                          onPress={() =>
                            selectedIndex.set(selected() ? null : flatIndex())
                          }
                          style={{
                            flex: 1,
                            minWidth: 0,
                            height: heatCellHeight,
                            position: "relative",
                            borderRadius: radius.md,
                            borderWidth: border.hair,
                            borderColor: selected() ? c().ink : c().border,
                            backgroundColor:
                              level() === 0
                                ? c().selected
                                : level() === 1
                                  ? c().blueFill
                                  : level() === 4
                                    ? c().blue
                                    : c().canvas,
                            paddingHorizontal: space[4],
                            paddingVertical: space[4],
                            justifyContent: "space-between",
                            overflow: "hidden",
                            cursor: "pointer",
                          }}
                        >
                          <NextChromeText>
                            <If when={level() === 2 || level() === 3}>
                              <View
                                accessibilityElementsHidden
                                style={{
                                  position: "absolute",
                                  top: 0,
                                  right: 0,
                                  bottom: 0,
                                  left: 0,
                                  backgroundColor: c().blue,
                                  opacity:
                                    level() === 2
                                      ? opacity.disabled
                                      : opacity.muted,
                                  pointerEvents: "none",
                                }}
                              />
                            </If>
                            <NextText
                              variant="caption"
                              tone={textTone()}
                              mono
                              tabular
                              lines={1}
                            >
                              {cell().label}
                            </NextText>
                            <NextText
                              variant="caption"
                              tone={textTone()}
                              weight={weight.strong}
                              mono
                              tabular
                              lines={1}
                            >
                              {formatVal(v())}
                            </NextText>
                          </NextChromeText>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              )}
            </Each>
          </View>
        </If>
      </If>

      {/* Footer Legend */}
      <View
        testID="next-usage-trend-legend"
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[12],
          flexWrap: "wrap",
          paddingTop: space[8],
          borderTopWidth: border.hair,
          borderColor: c().border,
        }}
      >
        <If
          when={effectiveGranularity() === "heatmap"}
          else={
            <View style={{ ...row, gap: space[12], flexWrap: "wrap" }}>
              <Each of={legendItems()} key={(item) => item.label}>
                {(item) => (
                  <View style={{ ...row, gap: space[4] }}>
                    <View
                      style={{
                        width: swatchSize,
                        height: swatchSize,
                        borderRadius: radius.sm,
                        backgroundColor: c()[item().colorKey],
                      }}
                    />
                    <NextText variant="caption" tone="muted">
                      {item().label}
                    </NextText>
                  </View>
                )}
              </Each>
            </View>
          }
        >
          <View style={{ ...row, gap: space[8] }}>
            <View style={{ ...row, gap: space[4] }}>
              <View
                style={{
                  width: swatchSize,
                  height: swatchSize,
                  borderRadius: radius.sm,
                  backgroundColor: c().selected,
                  borderWidth: border.hair,
                  borderColor: c().border,
                }}
              />
              <NextText variant="caption" tone="muted">
                {uiText("usageHeatLow")}
              </NextText>
            </View>
            <View
              style={{
                width: swatchSize,
                height: swatchSize,
                borderRadius: radius.sm,
                backgroundColor: c().blueFill,
              }}
            />
            <View
              style={{
                width: swatchSize,
                height: swatchSize,
                borderRadius: radius.sm,
                position: "relative",
                backgroundColor: c().canvas,
                overflow: "hidden",
              }}
            >
              <View
                style={{
                  position: "absolute",
                  top: 0,
                  right: 0,
                  bottom: 0,
                  left: 0,
                  backgroundColor: c().blue,
                  opacity: opacity.disabled,
                }}
              />
            </View>
            <View
              style={{
                width: swatchSize,
                height: swatchSize,
                borderRadius: radius.sm,
                position: "relative",
                backgroundColor: c().canvas,
                overflow: "hidden",
              }}
            >
              <View
                style={{
                  position: "absolute",
                  top: 0,
                  right: 0,
                  bottom: 0,
                  left: 0,
                  backgroundColor: c().blue,
                  opacity: opacity.muted,
                }}
              />
            </View>
            <View style={{ ...row, gap: space[4] }}>
              <View
                style={{
                  width: swatchSize,
                  height: swatchSize,
                  borderRadius: radius.sm,
                  backgroundColor: c().blue,
                }}
              />
              <NextText variant="caption" tone="muted">
                {uiText("usageHeatHigh")}
              </NextText>
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}
