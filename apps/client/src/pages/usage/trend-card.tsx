import type {
  UsageDayBucket,
  UsageTotals,
  UsageWindow,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import type { EstimatedUsageCosts } from "../../shared/usage-model";
import type { PaletteColorKey, TrendBucket } from "./format";
import { signal, View } from "nsh";
import { ChromeText, colors, focusRing, Label, row } from "../../components";
import { control, opacity, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { axisTicks } from "../../shared/usage-format";
import { applyEstimatedBucketCosts } from "../../shared/usage-model";
import { Segmented } from "../../ui";
import { HintBox } from "../tasks/usage";
import {
  buildCalendarDays,
  buildTrendBuckets,
  chunkRows,
  formatInt,
  formatReportedTokens,
  formatTokens,
  formatUsd,
  providerToneKey,
} from "./format";

type ChartMetric = "tokens" | "cost" | "requests";
type ChartGranularity = "daily" | "weekly" | "heatmap";

const chartPlotHeight = 160;
const yAxisWidth = 56;
const heatCellHeight = 44;
const swatchSize = 8;
const xAxisHeight = 20;

const BAR_WIDTH = {
  phoneDense: 4,
  phoneSparse: 16,
  wideDense: 16,
  wideMedium: 24,
  wideSparse: 32,
} as const;

interface StackSegment {
  key: string;
  value: number;
  colorKey: PaletteColorKey;
}

interface SegmentHeight extends StackSegment {
  height: number;
}

function segmentHeights(
  segments: readonly StackSegment[],
  totalValue: number,
  maxVal: number,
): SegmentHeight[] {
  const positive = segments.filter((seg) => seg.value > 0);
  if (!positive.length || totalValue <= 0 || maxVal <= 0) return [];
  const targetTotal = Math.min(
    chartPlotHeight,
    Math.max(
      positive.length,
      Math.round((totalValue / maxVal) * chartPlotHeight),
    ),
  );
  const raw = positive.map((seg) => ({
    ...seg,
    height: Math.max(1, Math.round((seg.value / totalValue) * targetTotal)),
  }));
  let sum = raw.reduce((acc, item) => acc + item.height, 0);
  while (sum > chartPlotHeight) {
    let widestIndex = -1;
    let widestHeight = 1;
    for (let i = 0; i < raw.length; i++) {
      if (raw[i]!.height > widestHeight) {
        widestHeight = raw[i]!.height;
        widestIndex = i;
      }
    }
    if (widestIndex === -1) break;
    raw[widestIndex]!.height -= 1;
    sum -= 1;
  }
  return raw;
}

function metricValue(bucket: TrendBucket, metric: ChartMetric): number {
  if (metric === "cost") return bucket.cost;
  if (metric === "requests") return bucket.requests;
  return bucket.total;
}

function bucketHintLines(bucket: TrendBucket, showCost: boolean): string[] {
  return [
    showCost
      ? `${bucket.fullTitle} · ${formatUsd(bucket.cost)}`
      : bucket.fullTitle,
    `${uiText("usageLegendInput")} ${formatReportedTokens(bucket.input, bucket)} · ${uiText("usageLegendOutput")} ${formatReportedTokens(bucket.output, bucket)}`,
    `${uiText("usageLegendCacheRead")} ${formatReportedTokens(bucket.cacheRead, bucket)} · ${uiText("usageLegendCacheWrite")} ${formatReportedTokens(bucket.cacheWrite, bucket)}`,
    `${uiText("usageReqCount", { count: formatInt(bucket.requests) })}${bucket.failed > 0 ? ` (${uiText("usageFailedInline", { count: formatInt(bucket.failed) })})` : ""}`,
  ];
}

function bucketDetailLine(bucket: TrendBucket, showCost: boolean): string {
  return [
    bucket.fullTitle,
    ...(showCost ? [formatUsd(bucket.cost)] : []),
    uiText("usageKpiTokenSplit", {
      input: formatReportedTokens(bucket.input, bucket),
      output: formatReportedTokens(bucket.output, bucket),
      cache: formatReportedTokens(bucket.cacheRead + bucket.cacheWrite, bucket),
    }),
    `${uiText("usageReqCount", { count: formatInt(bucket.requests) })}${bucket.failed > 0 ? ` (${uiText("usageFailedInline", { count: formatInt(bucket.failed) })})` : ""}`,
  ].join(" · ");
}

export function TrendCard(props: {
  layout: Layout;
  window: UsageWindow;
  totals: UsageTotals;
  days: readonly UsageDayBucket[];
  asOf: number;
  estimatedCosts?: EstimatedUsageCosts;
  providerFilter: string;
  providersOrder: readonly string[];
  providerName: (id: string) => string;
}) {
  const c = colors();
  const chosenMetric = signal<ChartMetric>("tokens");
  /** No price in the window (subscriptions and gateways report none): no cost chart of zeros. */
  const showCost = () =>
    props.estimatedCosts
      ? (props.estimatedCosts.totalCost ?? 0) > 0
      : props.totals.cost > 0;
  const metric = (): ChartMetric =>
    chosenMetric() === "cost" && !showCost() ? "tokens" : chosenMetric();
  const granularity = signal<ChartGranularity>("daily");
  const activeIndex = signal<number | null>(null);

  const canWeekly = () => props.window === "30d";
  const effectiveGranularity = (): ChartGranularity =>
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

  const activeBucket = () => {
    const idx = activeIndex();
    const list = buckets();
    return idx !== null && idx >= 0 && idx < list.length
      ? list[idx]
      : undefined;
  };

  const totalReadout = () => {
    if (effectiveGranularity() === "heatmap") return "30d";
    if (metric() === "cost")
      return formatUsd(props.estimatedCosts?.totalCost ?? props.totals.cost);
    if (metric() === "requests")
      return uiText("usageReqCount", {
        count: formatInt(props.totals.requests),
      });
    return uiText("usageTokensCount", {
      count: formatReportedTokens(props.totals.total, props.totals),
    });
  };

  const visibleProviders = () => {
    if (props.providerFilter !== "all") return [props.providerFilter];
    const seen = new Set(props.providersOrder);
    for (const b of buckets()) {
      for (const pid of Object.keys(b.costByProvider)) seen.add(pid);
    }
    return [...seen];
  };

  const legendItems = (): { label: string; colorKey: PaletteColorKey }[] => {
    if (metric() === "tokens") {
      return [
        { label: uiText("usageLegendInput"), colorKey: "ink" },
        { label: uiText("usageLegendOutput"), colorKey: "blue" },
        { label: uiText("usageLegendCacheRead"), colorKey: "green" },
        { label: uiText("usageLegendCacheWrite"), colorKey: "warning" },
      ];
    }
    if (metric() === "cost") {
      return visibleProviders().map((id, idx) => ({
        label: props.providerName(id),
        colorKey: providerToneKey(id, idx),
      }));
    }
    return [
      { label: uiText("usageLegendSucceeded"), colorKey: "blue" },
      { label: uiText("usageLegendFailed"), colorKey: "red" },
    ];
  };

  const formatTick = (value: number) => {
    if (metric() === "cost") return formatUsd(value);
    if (metric() === "requests") return formatInt(value);
    return formatTokens(value);
  };

  const ticks = () =>
    axisTicks(
      Math.max(...buckets().map((item) => metricValue(item, metric()))),
      metric() !== "cost",
    );
  const maxVal = () => ticks()[0]!;
  const heatMax = () =>
    Math.max(1, ...buckets().map((item) => metricValue(item, metric())));

  const barWidth = () => {
    const count = buckets().length;
    if (props.layout === "phone") {
      return count > 14 ? BAR_WIDTH.phoneDense : BAR_WIDTH.phoneSparse;
    }
    if (count > 20) return BAR_WIDTH.wideDense;
    if (count > 10) return BAR_WIDTH.wideMedium;
    return BAR_WIDTH.wideSparse;
  };

  const xAxisSummaryLabels = () => {
    const list = buckets();
    if (!list.length) return [];
    if (list.length <= 10) return list.map((b) => b.label);
    const indices = [
      0,
      Math.floor(list.length / 4),
      Math.floor(list.length / 2),
      Math.floor((list.length * 3) / 4),
      list.length - 1,
    ];
    return [...new Set(indices)].map((i) => list[i]!.label);
  };

  const heatCols = () =>
    props.layout === "desktop" ? 15 : props.layout === "tablet" ? 10 : 6;
  const heatRows = () => chunkRows(buckets(), heatCols());

  const metricOptions = () => [
    { value: "tokens" as const, label: uiText("usageMetricTokens") },
    ...(showCost()
      ? [{ value: "cost" as const, label: uiText("usageMetricCost") }]
      : []),
    { value: "requests" as const, label: uiText("usageMetricRequests") },
  ];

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

  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: c().border,
        backgroundColor: c().canvas,
        paddingHorizontal: space[16],
        paddingVertical: space[12],
        gap: space[12],
      }}
    >
      <View
        style={{
          ...row,
          flexWrap: "wrap",
          justifyContent: "space-between",
          gap: space[8],
        }}
      >
        <View style={{ ...row, gap: space[8], alignItems: "baseline" }}>
          <Label variant="body" weight={weight.strong}>
            {effectiveGranularity() === "heatmap"
              ? uiText("usageHeatmapTitle")
              : uiText("usageTrendTitle")}
          </Label>
          <Label variant="small" tone="muted" mono>
            {totalReadout()}
          </Label>
        </View>
        <View
          style={{
            ...row,
            flexWrap: "wrap",
            flexShrink: 1,
            minWidth: 0,
            gap: space[8],
          }}
        >
          <Segmented
            options={metricOptions()}
            value={metric()}
            height={control.md}
            boldActive
            onChange={(next) => {
              chosenMetric.set(next);
              activeIndex.set(null);
            }}
          />
          <Segmented
            options={dimOptions()}
            value={effectiveGranularity()}
            height={control.md}
            boldActive
            onChange={(next) => {
              granularity.set(next);
              activeIndex.set(null);
            }}
          />
        </View>
      </View>

      <If
        when={effectiveGranularity() === "heatmap"}
        else={
          <View style={{ gap: space[4] }}>
            <View
              style={{ ...row, alignItems: "stretch", height: chartPlotHeight }}
            >
              <View
                style={{
                  width: yAxisWidth,
                  paddingRight: space[8],
                  justifyContent: "space-between",
                  alignItems: "flex-end",
                  flexShrink: 0,
                }}
              >
                <Each of={ticks()}>
                  {(tick) => (
                    <Label variant="caption" tone="muted" mono lines={1}>
                      {formatTick(tick())}
                    </Label>
                  )}
                </Each>
              </View>
              <View style={{ flex: 1, minWidth: 0, position: "relative" }}>
                <View
                  accessibilityElementsHidden
                  style={{
                    position: "absolute",
                    top: 0,
                    right: 0,
                    bottom: 0,
                    left: 0,
                    justifyContent: "space-between",
                    pointerEvents: "none",
                  }}
                >
                  <Each of={[0, 1, 2, 3]}>
                    {() => (
                      <View
                        style={{
                          height: 1,
                          width: "100%",
                          backgroundColor: c().border,
                        }}
                      />
                    )}
                  </Each>
                </View>
                <View
                  style={{
                    ...row,
                    alignItems: "flex-end",
                    height: "100%",
                    width: "100%",
                  }}
                >
                  <Each of={buckets()} key={(b) => b.fullTitle}>
                    {(bucket, index) => {
                      const val = () => metricValue(bucket(), metric());
                      const segments = (): StackSegment[] => {
                        if (metric() === "tokens") {
                          return [
                            {
                              key: "cacheWrite",
                              value: bucket().cacheWrite,
                              colorKey: "warning",
                            },
                            {
                              key: "cacheRead",
                              value: bucket().cacheRead,
                              colorKey: "green",
                            },
                            {
                              key: "output",
                              value: bucket().output,
                              colorKey: "blue",
                            },
                            {
                              key: "input",
                              value: bucket().input,
                              colorKey: "ink",
                            },
                          ];
                        }
                        if (metric() === "cost") {
                          return visibleProviders().map((id, idx) => ({
                            key: id,
                            value: bucket().costByProvider[id] ?? 0,
                            colorKey: providerToneKey(id, idx),
                          }));
                        }
                        return [
                          {
                            key: "failed",
                            value: bucket().failed,
                            colorKey: "red",
                          },
                          {
                            key: "succeeded",
                            value: bucket().succeeded,
                            colorKey: "blue",
                          },
                        ];
                      };
                      const bars = () =>
                        segmentHeights(segments(), val(), maxVal());
                      const selected = () => activeIndex() === index();
                      return (
                        <View
                          role="button"
                          focusable
                          accessibilityLabel={bucketDetailLine(
                            bucket(),
                            showCost(),
                          )}
                          accessibilityState={{ selected: selected() }}
                          tooltip={
                            <HintBox
                              lines={bucketHintLines(bucket(), showCost())}
                            />
                          }
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          focusVisibleStyle={focusRing(c(), "inset")}
                          onMouseEnter={() => activeIndex.set(index())}
                          onMouseLeave={() => {
                            if (activeIndex() === index())
                              activeIndex.set(null);
                          }}
                          onFocus={() => activeIndex.set(index())}
                          onBlur={() => {
                            if (activeIndex() === index())
                              activeIndex.set(null);
                          }}
                          onPress={() =>
                            activeIndex.set(selected() ? null : index())
                          }
                          style={{
                            flex: 1,
                            minWidth: 0,
                            height: "100%",
                            justifyContent: "flex-end",
                            alignItems: "center",
                            backgroundColor: selected()
                              ? c().selectedSoft
                              : undefined,
                            cursor: "pointer",
                          }}
                        >
                          <Each of={bars()} key={(seg) => seg.key}>
                            {(seg) => (
                              <View
                                style={{
                                  width: barWidth(),
                                  height: seg().height,
                                  backgroundColor: c()[seg().colorKey],
                                }}
                              />
                            )}
                          </Each>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </View>
            </View>

            <View style={{ ...row, height: xAxisHeight }}>
              <View style={{ width: yAxisWidth, flexShrink: 0 }} />
              <If
                when={buckets().length <= 10}
                else={
                  <View
                    style={{
                      ...row,
                      flex: 1,
                      minWidth: 0,
                      paddingHorizontal: space[8],
                      justifyContent: "space-between",
                    }}
                  >
                    <Each of={xAxisSummaryLabels()}>
                      {(label) => (
                        <Label variant="caption" tone="muted" mono lines={1}>
                          {label()}
                        </Label>
                      )}
                    </Each>
                  </View>
                }
              >
                <View style={{ ...row, flex: 1, minWidth: 0 }}>
                  <Each of={xAxisSummaryLabels()}>
                    {(label) => (
                      <View
                        style={{
                          flex: 1,
                          minWidth: 0,
                          alignItems: "center",
                        }}
                      >
                        <Label variant="caption" tone="muted" mono lines={1}>
                          {label()}
                        </Label>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </View>
          </View>
        }
      >
        <View style={{ gap: space[4] }}>
          <Each of={heatRows()}>
            {(rowItems, rowIndex) => (
              <View style={{ ...row, gap: space[4] }}>
                <Each of={rowItems()} key={(cell) => cell.fullTitle}>
                  {(cell, colIndex) => {
                    const flatIndex = () =>
                      rowIndex() * heatCols() + colIndex();
                    const v = () => metricValue(cell(), metric());
                    const ratio = () => v() / heatMax();
                    const level = () =>
                      v() <= 0
                        ? 0
                        : ratio() < 0.25
                          ? 1
                          : ratio() < 0.5
                            ? 2
                            : ratio() < 0.78
                              ? 3
                              : 4;
                    const display = () =>
                      metric() === "cost"
                        ? formatUsd(v())
                        : metric() === "requests"
                          ? uiText("usageReqCount", { count: formatInt(v()) })
                          : formatReportedTokens(v(), cell());
                    const selected = () => activeIndex() === flatIndex();
                    const textTone = () =>
                      level() === 0
                        ? "muted"
                        : level() === 4
                          ? "buttonInk"
                          : "ink";
                    return (
                      <View
                        role="button"
                        focusable
                        accessibilityLabel={bucketDetailLine(
                          cell(),
                          showCost(),
                        )}
                        accessibilityState={{ selected: selected() }}
                        tooltip={
                          <HintBox
                            lines={bucketHintLines(cell(), showCost())}
                          />
                        }
                        hoverStyle={{ borderColor: c().ink }}
                        focusVisibleStyle={focusRing(c(), "inset")}
                        onMouseEnter={() => activeIndex.set(flatIndex())}
                        onMouseLeave={() => {
                          if (activeIndex() === flatIndex())
                            activeIndex.set(null);
                        }}
                        onFocus={() => activeIndex.set(flatIndex())}
                        onBlur={() => {
                          if (activeIndex() === flatIndex())
                            activeIndex.set(null);
                        }}
                        onPress={() =>
                          activeIndex.set(selected() ? null : flatIndex())
                        }
                        style={{
                          flex: 1,
                          minWidth: 0,
                          height: heatCellHeight,
                          position: "relative",
                          borderWidth: 1,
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
                          cursor: "pointer",
                        }}
                      >
                        <ChromeText>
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
                          <Label
                            variant="caption"
                            tone={textTone()}
                            mono
                            lines={1}
                          >
                            {cell().label}
                          </Label>
                          <Label
                            variant="caption"
                            tone={textTone()}
                            weight={weight.strong}
                            mono
                            lines={1}
                          >
                            {display()}
                          </Label>
                        </ChromeText>
                      </View>
                    );
                  }}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </If>

      <View
        style={{
          ...row,
          flexWrap: "wrap",
          justifyContent: "space-between",
          gap: space[12],
          paddingTop: space[8],
          borderTopWidth: 1,
          borderColor: c().border,
        }}
      >
        <If
          when={effectiveGranularity() === "heatmap"}
          else={
            <View style={{ ...row, flexWrap: "wrap", gap: space[12] }}>
              <Each of={legendItems()} key={(item) => item.label}>
                {(item) => (
                  <View style={{ ...row, gap: space[4] }}>
                    <View
                      style={{
                        width: swatchSize,
                        height: swatchSize,
                        backgroundColor: c()[item().colorKey],
                      }}
                    />
                    <Label variant="caption" tone="muted">
                      {item().label}
                    </Label>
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
                  backgroundColor: c().selected,
                  borderWidth: 1,
                  borderColor: c().border,
                }}
              />
              <Label variant="caption" tone="muted">
                {uiText("usageHeatLow")}
              </Label>
            </View>
            <View
              style={{
                width: swatchSize,
                height: swatchSize,
                backgroundColor: c().blueFill,
              }}
            />
            <View
              style={{
                width: swatchSize,
                height: swatchSize,
                position: "relative",
                backgroundColor: c().canvas,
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
                position: "relative",
                backgroundColor: c().canvas,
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
                  backgroundColor: c().blue,
                }}
              />
              <Label variant="caption" tone="muted">
                {uiText("usageHeatHigh")}
              </Label>
            </View>
          </View>
        </If>
        <If when={activeBucket()}>
          {(bucket) => (
            <Label variant="caption" tone="mutedInk" mono lines={1}>
              {bucketDetailLine(bucket(), showCost())}
            </Label>
          )}
        </If>
      </View>
    </View>
  );
}
