import type { JSX } from "nsh";
import type {
  TextViewCodeAction,
  TextViewCodeActionEvent,
  TextViewCustomNode,
  TextViewImage,
  TextViewImageContext,
  TextViewLinkPressEvent,
  TextViewStyles,
} from "nsh/base";
import type {
  CardItem,
  CardTone,
  MarkdownBlockStateStore,
  PlotSpec,
} from "../../shared/markdown-blocks";
import { Clipboard, computed, Scroll, signal, View, windowSize } from "nsh";
import { TextView } from "nsh/base";
import { Area, Bar, Grid, Line, Pie, Plot, PlotAxis } from "nsh/base/plot";
import { uiText } from "../../i18n";
import {
  buildDiffDisplayRows,
  chunkItems,
  computeStackedAreaSeries,
  diffStateKey,
  ETA_BLOCK_NAMES,
  extractTabPanels,
  formatPlotValue,
  parseCardsSpec,
  parseDiffSpec,
  parsePlotSpec,
  plotStateKey,
  resolveCardColumns,
  tabsStateKey,
} from "../../shared/markdown-blocks";
import { NEXT_PHONE_WIDTH } from "../../shared/next-responsive";
import { mixHex } from "../../shared/palettes";
import { canHover } from "../../shared/pointer";
import {
  colors,
  focusRing,
  Fonts,
  monoFontFamily,
  nextElevation,
  nextIconHues,
  nextMonoFont,
  row,
  textFaces,
  textStyle,
} from "../../shared/theme";
import { showToast } from "../../shared/toast-store";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { SegControl } from "./seg-control";
import { NextCardSkeleton } from "./skeleton";
import { NextText } from "./text";

const plotCanvasHeight = 188;
const pieCanvasHeight = 200;
const plotLeftMargin = 48;
const plotBottomMargin = 24;
const plotRightMargin = 12;
const plotTopMargin = 12;
const diffGutterWidth = 36;
const diffMarkerWidth = 16;
const diffRowHeight = 20;
const swatchSize = 8;
const tooltipMinWidth = 112;
const copiedResetMs = 1600;
const skeletonBlockHeight = 120;

function seriesPalette(
  c: ReturnType<ReturnType<typeof colors>>,
  isDark: boolean,
): string[] {
  const hues = nextIconHues(isDark);
  return [
    c.blue,
    hues.teal,
    hues.violet,
    c.warning,
    c.green,
    c.red,
    hues.indigo,
  ];
}

function cardToneColors(
  tone: CardTone,
  c: ReturnType<ReturnType<typeof colors>>,
) {
  switch (tone) {
    case "positive":
      return { bg: c.greenFill, fg: "green" as const };
    case "negative":
      return { bg: c.redFill, fg: "red" as const };
    case "warning":
      return { bg: c.warningFill, fg: "warningInk" as const };
    case "info":
      return { bg: c.blueFill, fg: "blue" as const };
    default:
      return { bg: c.selected, fg: "mutedInk" as const };
  }
}

function blockFrameStyle(c: ReturnType<ReturnType<typeof colors>>) {
  const el = nextElevation(c);
  return {
    alignSelf: "stretch" as const,
    minWidth: 0,
    borderRadius: radius.lg,
    ...el.surfaceStyle,
    marginVertical: space[4],
    overflow: "hidden" as const,
  };
}

function FallbackCodeBox(props: { raw: string; message?: string }) {
  const c = colors();
  return (
    <View style={{ gap: space[4], padding: space[12] }}>
      <If when={props.message}>
        {(msg) => (
          <NextText variant="caption" tone="muted">
            {msg()}
          </NextText>
        )}
      </If>
      <Scroll horizontal scrollbar={false}>
        <NextText variant="small" tone="ink" mono style={{ color: c().ink }}>
          {props.raw}
        </NextText>
      </Scroll>
    </View>
  );
}

/** Native NSH `Plot` renderer for ```` ```plot ```` blocks in Next UI (Colorful). */
function NextPlotBlock(props: {
  meta?: string;
  text: string;
  state: MarkdownBlockStateStore;
}) {
  const c = colors();
  const fonts = Fonts();
  const face = textFaces();
  const el = () => nextElevation(c());
  const parsed = computed(() => parsePlotSpec(props.meta, props.text));
  const hoveredIndex = signal<number | null>(null);

  const mono = () => monoFontFamily(fonts(), nextMonoFont);
  const palette = () => seriesPalette(c(), el().isDark);

  const axisLabelStyle = () => ({
    ...textStyle(face("caption")),
    fontFamily: mono(),
    color: c().muted,
  });

  function renderChart(spec: PlotSpec) {
    const key = plotStateKey(
      props.meta,
      spec.title,
      spec.series.map((s) => s.key),
    );
    const hidden = props.state.hiddenSeries(key);
    const isPie = spec.type === "pie" || spec.type === "donut";
    const seriesColorAt = (idx: number) =>
      palette()[idx % palette().length] ?? c().blue;

    const toggleKey = (entryKey: string) => {
      const current = hidden();
      const next = new Set(current);
      if (next.has(entryKey)) next.delete(entryKey);
      else next.add(entryKey);
      hidden.set(next);
      hoveredIndex.set(null);
    };

    const chartData = computed(() =>
      spec.rows.map((item) => {
        const flat: Record<string, string | number | null> = {
          label: item.label,
        };
        for (const s of spec.series) {
          flat[s.key] = item.values[s.key] ?? null;
        }
        return flat;
      }),
    );

    const visibleSeries = computed(() =>
      spec.series
        .map((s, idx) => ({ ...s, color: seriesColorAt(idx) }))
        .filter((s) => !hidden().has(s.key)),
    );

    const primarySeriesKey = () => spec.series[0]?.key ?? "value";
    const pieSlices = computed(() => {
      const sk = primarySeriesKey();
      return spec.rows
        .map((item, idx) => ({
          label: item.label,
          value: Math.max(0, item.values[sk] ?? 0),
          color: seriesColorAt(idx),
        }))
        .filter((slice) => slice.value > 0 && !hidden().has(slice.label));
    });
    const pieTotal = () =>
      pieSlices().reduce((sum, slice) => sum + slice.value, 0);

    const legendItems = computed(() =>
      isPie
        ? spec.rows
            .map((item, idx) => ({
              key: item.label,
              label: item.label,
              color: seriesColorAt(idx),
              active: !hidden().has(item.label),
            }))
            .filter((_, idx) => {
              const sk = primarySeriesKey();
              return (spec.rows[idx]?.values[sk] ?? 0) > 0;
            })
        : spec.series.map((s, idx) => ({
            key: s.key,
            label: s.label,
            color: seriesColorAt(idx),
            active: !hidden().has(s.key),
          })),
    );

    const stackedBands = computed(() =>
      computeStackedAreaSeries(
        spec.rows,
        visibleSeries().map((s) => s.key),
      ),
    );

    const activeRow = () => {
      const idx = hoveredIndex();
      if (idx === null || idx < 0) return undefined;
      if (isPie) return pieSlices()[idx];
      return spec.rows[idx];
    };

    const yDomain = computed((): [number, number] => {
      const vis = visibleSeries();
      if (vis.length === 0) return [0, 1];
      let minVal = 0;
      let maxVal = 0;
      for (const item of spec.rows) {
        if (spec.stacked && (spec.type === "bar" || spec.type === "area")) {
          let sumPos = 0;
          for (const s of vis) {
            const v = item.values[s.key];
            if (v !== null && v !== undefined && v > 0) sumPos += v;
          }
          if (sumPos > maxVal) maxVal = sumPos;
        } else {
          for (const s of vis) {
            const v = item.values[s.key];
            if (v === null || v === undefined) continue;
            if (v < minVal) minVal = v;
            if (v > maxVal) maxVal = v;
          }
        }
      }
      if (maxVal === minVal) return [0, Math.max(1, maxVal)];
      return [minVal, maxVal * 1.08];
    });

    const tooltipView = () => {
      const idx = hoveredIndex();
      if (idx === null || idx < 0) return undefined;
      if (isPie) {
        const slice = pieSlices()[idx];
        if (!slice) return undefined;
        const pct =
          pieTotal() > 0 ? Math.round((slice.value / pieTotal()) * 100) : 0;
        return (
          <View
            style={{
              ...el().popoverStyle,
              borderRadius: radius.md,
              paddingVertical: space[4],
              paddingHorizontal: space[8],
              gap: space[2],
              minWidth: tooltipMinWidth,
            }}
          >
            <View style={{ ...row, gap: space[4] }}>
              <View
                style={{
                  width: swatchSize,
                  height: swatchSize,
                  borderRadius: radius.sm,
                  backgroundColor: slice.color,
                }}
              />
              <NextText variant="caption" weight={weight.strong}>
                {slice.label}
              </NextText>
            </View>
            <NextText variant="caption" tone="mutedInk" mono tabular>
              {`${formatPlotValue(slice.value, spec.unit)} · ${pct}%`}
            </NextText>
          </View>
        );
      }
      const datum = spec.rows[idx];
      if (!datum) return undefined;
      return (
        <View
          style={{
            ...el().popoverStyle,
            borderRadius: radius.md,
            paddingVertical: space[4],
            paddingHorizontal: space[8],
            gap: space[2],
            minWidth: tooltipMinWidth,
          }}
        >
          <NextText variant="caption" weight={weight.strong}>
            {datum.label}
          </NextText>
          <Each of={visibleSeries()} key={(s) => s.key}>
            {(s) => {
              const val = () => datum.values[s().key];
              return (
                <If when={val() !== null && val() !== undefined}>
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      gap: space[8],
                    }}
                  >
                    <View style={{ ...row, gap: space[4] }}>
                      <View
                        style={{
                          width: swatchSize,
                          height: swatchSize,
                          borderRadius: radius.sm,
                          backgroundColor: s().color,
                        }}
                      />
                      <NextText variant="caption" tone="muted">
                        {s().label}
                      </NextText>
                    </View>
                    <NextText variant="caption" tone="ink" mono tabular>
                      {formatPlotValue(val()!, spec.unit)}
                    </NextText>
                  </View>
                </If>
              );
            }}
          </Each>
        </View>
      );
    };

    const summaryText = () => {
      const idx = hoveredIndex();
      if (idx === null || !activeRow()) return "";
      if (isPie) {
        const slice = pieSlices()[idx];
        return slice
          ? `${slice.label}: ${formatPlotValue(slice.value, spec.unit)}`
          : "";
      }
      const datum = spec.rows[idx];
      if (!datum) return "";
      const parts = visibleSeries()
        .map((s) => {
          const v = datum.values[s.key];
          return v === null || v === undefined
            ? ""
            : `${s.label} ${formatPlotValue(v, spec.unit)}`;
        })
        .filter(Boolean);
      return `${datum.label} · ${parts.join(" · ")}`;
    };

    const xTickFormatter = (value: number) => {
      const idx = Math.round(value);
      return spec.rows[idx]?.label ?? "";
    };

    const xTickLimit = () =>
      windowSize().width < NEXT_PHONE_WIDTH
        ? Math.min(4, spec.rows.length)
        : Math.min(8, spec.rows.length);

    return (
      <View
        testID="next-plot-block"
        style={{
          ...blockFrameStyle(c()),
          padding: space[12],
          gap: space[8],
        }}
      >
        <If when={spec.title || spec.subtitle || spec.unit || summaryText()}>
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[8],
              flexWrap: "wrap",
            }}
          >
            <View style={{ gap: space[2], flex: 1, minWidth: 0 }}>
              <If when={spec.title}>
                {(title) => (
                  <NextText variant="small" weight={weight.strong}>
                    {title()}
                  </NextText>
                )}
              </If>
              <If when={spec.subtitle}>
                {(subtitle) => (
                  <NextText variant="caption" tone="muted">
                    {subtitle()}
                  </NextText>
                )}
              </If>
            </View>
            <If when={summaryText() || spec.unit}>
              <NextText
                variant="caption"
                tone={summaryText() ? "mutedInk" : "faint"}
                mono
                tabular
                lines={1}
              >
                {summaryText() || spec.unit}
              </NextText>
            </If>
          </View>
        </If>

        <If when={legendItems().length > 1 || isPie}>
          <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
            <Each of={legendItems()} key={(item) => item.key}>
              {(item) => (
                <View
                  testID={`next-plot-series-${item().key}`}
                  role="button"
                  accessibilityLabel={item().label}
                  accessibilityState={{ selected: item().active }}
                  onPress={() => toggleKey(item().key)}
                  hoverStyle={
                    canHover ? { backgroundColor: el().cardHover } : undefined
                  }
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    ...(item().active ? el().cardStyle : el().cardGhostStyle),
                    opacity: item().active ? 1 : opacity.disabled,
                    cursor: "pointer",
                  }}
                >
                  <View
                    style={{
                      width: swatchSize,
                      height: swatchSize,
                      borderRadius: radius.sm,
                      backgroundColor: item().color,
                    }}
                  />
                  <NextText variant="caption" tone="ink" weight={weight.medium}>
                    {item().label}
                  </NextText>
                </View>
              )}
            </Each>
          </View>
        </If>

        <If
          when={isPie ? pieSlices().length > 0 : visibleSeries().length > 0}
          else={
            <View
              style={{
                height: skeletonBlockHeight,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <NextText variant="small" tone="muted">
                {uiText("plotAllSeriesHidden")}
              </NextText>
            </View>
          }
        >
          <If
            when={isPie}
            else={
              <View
                style={{
                  alignSelf: "stretch",
                  paddingTop: plotTopMargin,
                  paddingRight: plotRightMargin,
                  paddingBottom: plotBottomMargin,
                  paddingLeft: plotLeftMargin,
                }}
              >
                <Plot
                  data={chartData()}
                  xScale={
                    spec.type === "bar"
                      ? {
                          type: "band",
                          paddingInner: 0.28,
                          paddingOuter: 0.16,
                          groupPadding: 0.12,
                        }
                      : { type: "point" }
                  }
                  yScale={{ type: "linear", domain: yDomain() }}
                  accessibilityLabel={spec.title ?? uiText("plotDrawing")}
                  accessibilityValue={
                    summaryText() ? { text: summaryText() } : undefined
                  }
                  crossLineStyle={{
                    width: border.hair,
                    backgroundColor: c().strong,
                  }}
                  tooltipPlacement="pointer"
                  tooltipOffset={space[8]}
                  tooltipContent={tooltipView()}
                  onHoverChange={({ index }) => hoveredIndex.set(index)}
                  style={{
                    width: "100%",
                    height: plotCanvasHeight,
                  }}
                >
                  <Grid
                    ticks={4}
                    style={{ stroke: c().border, strokeWidth: border.hair }}
                  />
                  <PlotAxis
                    placement="left"
                    ticks={4}
                    format={(value) => formatPlotValue(value, spec.unit)}
                    labelStyle={axisLabelStyle()}
                    lineStyle={{
                      width: border.hair,
                      backgroundColor: c().border,
                    }}
                  />
                  <PlotAxis
                    placement="bottom"
                    ticks={xTickLimit()}
                    format={xTickFormatter}
                    labelStyle={axisLabelStyle()}
                    lineStyle={{
                      height: border.hair,
                      backgroundColor: c().border,
                    }}
                  />
                  <If when={spec.type === "bar"}>
                    <Each of={visibleSeries()} key={(s) => s.key}>
                      {(s) => (
                        <Bar
                          value={s().key}
                          stack={spec.stacked ? "main" : undefined}
                          cornerRadii={{
                            topLeft: radius.sm,
                            topRight: radius.sm,
                          }}
                          style={{ fill: s().color }}
                        />
                      )}
                    </Each>
                  </If>
                  <If when={spec.type === "line"}>
                    <Each of={visibleSeries()} key={(s) => s.key}>
                      {(s) => (
                        <Line
                          y={s().key}
                          curve="linear"
                          style={{
                            stroke: s().color,
                            strokeWidth: border.thick,
                          }}
                          hoverDotStyle={{
                            width: swatchSize,
                            height: swatchSize,
                            borderRadius: radius.pill,
                            backgroundColor: s().color,
                            borderWidth: border.hair,
                            borderColor: c().canvas,
                          }}
                        />
                      )}
                    </Each>
                  </If>
                  <If when={spec.type === "area"}>
                    <Each of={visibleSeries()} key={(s) => s.key}>
                      {(s) => {
                        const areaFill = () =>
                          mixHex(s().color, c().canvas, 0.24);
                        return spec.stacked ? (
                          <Area
                            data={stackedBands()[s().key] ?? []}
                            x="x"
                            y0="y0"
                            y1="y1"
                            curve="linear"
                            style={{
                              fill: areaFill(),
                              stroke: s().color,
                              strokeWidth: border.thick,
                            }}
                            hoverDotStyle={{
                              width: swatchSize,
                              height: swatchSize,
                              borderRadius: radius.pill,
                              backgroundColor: s().color,
                              borderWidth: border.hair,
                              borderColor: c().canvas,
                            }}
                          />
                        ) : (
                          <Area
                            y1={s().key}
                            y0={0}
                            curve="linear"
                            style={{
                              fill: areaFill(),
                              stroke: s().color,
                              strokeWidth: border.thick,
                            }}
                            hoverDotStyle={{
                              width: swatchSize,
                              height: swatchSize,
                              borderRadius: radius.pill,
                              backgroundColor: s().color,
                              borderWidth: border.hair,
                              borderColor: c().canvas,
                            }}
                          />
                        );
                      }}
                    </Each>
                  </If>
                </Plot>
              </View>
            }
          >
            <View
              style={{
                alignSelf: "stretch",
                alignItems: "center",
                paddingVertical: space[8],
              }}
            >
              <Plot
                data={pieSlices()}
                colorScale={{
                  type: "ordinal",
                  domain: pieSlices().map((s) => s.label),
                  range: pieSlices().map((s) => s.color),
                }}
                accessibilityLabel={spec.title ?? uiText("plotDrawing")}
                accessibilityValue={
                  summaryText() ? { text: summaryText() } : undefined
                }
                tooltipPlacement="pointer"
                tooltipOffset={space[8]}
                tooltipContent={tooltipView()}
                onHoverChange={({ index }) => hoveredIndex.set(index)}
                style={{ width: "100%", height: pieCanvasHeight }}
              >
                <Pie
                  value="value"
                  color="label"
                  innerRadius={spec.type === "donut" ? "58%" : 0}
                  padAngle={0.02}
                  sliceStyle={{
                    stroke: el().recessed,
                    strokeWidth: border.hair,
                  }}
                />
              </Plot>
            </View>
          </If>
        </If>
      </View>
    );
  }

  return (
    <If
      when={parsed().status === "ready"}
      else={
        <If
          when={parsed().status === "streaming"}
          else={
            <View testID="next-plot-error" style={blockFrameStyle(c())}>
              <FallbackCodeBox
                raw={props.text}
                message={
                  parsed().status === "error"
                    ? (parsed() as { message: string }).message
                    : uiText("plotInvalid")
                }
              />
            </View>
          }
        >
          <View
            testID="next-plot-streaming"
            style={{
              ...blockFrameStyle(c()),
              padding: space[12],
              gap: space[8],
            }}
          >
            <NextText variant="small" tone="muted">
              {parsed().status === "streaming" &&
              (parsed() as { meta: { title?: string } }).meta.title
                ? (parsed() as { meta: { title?: string } }).meta.title
                : uiText("plotDrawing")}
            </NextText>
            <NextCardSkeleton
              label={uiText("plotDrawing")}
              count={1}
              style={{ height: skeletonBlockHeight }}
            />
          </View>
        </If>
      }
    >
      {renderChart((parsed() as { status: "ready"; spec: PlotSpec }).spec)}
    </If>
  );
}

/** Native unified diff viewer for ```` ```diff ```` blocks in Next UI (Colorful). */
function NextDiffBlock(props: {
  meta?: string;
  text: string;
  state: MarkdownBlockStateStore;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const parsed = computed(() => parseDiffSpec(props.meta, props.text));
  const copied = signal(false);

  function handleCopy(raw: string) {
    void Clipboard.writeText(raw).then(() => {
      copied.set(true);
      showToast({ title: uiText("copied") });
      setTimeout(() => copied.set(false), copiedResetMs);
    });
  }

  return (
    <If
      when={parsed().status === "ready"}
      else={
        <View testID="next-diff-fallback" style={blockFrameStyle(c())}>
          <If when={(parsed() as { status: "fallback"; path?: string }).path}>
            {(path) => (
              <View
                style={{
                  ...row,
                  justifyContent: "space-between",
                  paddingVertical: space[8],
                  paddingHorizontal: space[12],
                  borderBottomWidth: border.hair,
                  borderColor: el().isDark ? el().surfaceBorder : c().border,
                }}
              >
                <NextText variant="caption" tone="mutedInk" mono>
                  {path()}
                </NextText>
              </View>
            )}
          </If>
          <FallbackCodeBox raw={props.text} />
        </View>
      }
    >
      {(() => {
        const spec = (
          parsed() as {
            status: "ready";
            spec: Extract<
              ReturnType<typeof parseDiffSpec>,
              { status: "ready" }
            >["spec"];
          }
        ).spec;
        const key = diffStateKey(props.meta, spec.path, spec.raw);
        const collapsed = props.state.diffCollapsed(key, spec.collapsed);
        const displayRows = computed(() =>
          buildDiffDisplayRows(spec.lines, collapsed()),
        );
        return (
          <View testID="next-diff-block" style={blockFrameStyle(c())}>
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                borderBottomWidth: border.hair,
                borderColor: el().isDark ? el().surfaceBorder : c().border,
                backgroundColor: el().isDark ? el().card : c().canvas,
                flexWrap: "wrap",
              }}
            >
              <View style={{ ...row, gap: space[8], minWidth: 0, flex: 1 }}>
                <NextText
                  variant="caption"
                  tone="ink"
                  weight={weight.strong}
                  mono
                  lines={1}
                  style={{ flexShrink: 1, minWidth: 0 }}
                >
                  {spec.path ?? uiText("diffKind")}
                </NextText>
                <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                  <NextText variant="caption" tone="green" mono tabular>
                    {`+${spec.additions}`}
                  </NextText>
                  <NextText variant="caption" tone="red" mono tabular>
                    {`−${spec.deletions}`}
                  </NextText>
                </View>
              </View>
              <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                <If when={spec.contextCount > 0}>
                  <View
                    testID="next-diff-context-toggle"
                    role="button"
                    accessibilityLabel={
                      collapsed()
                        ? uiText("diffShowContext", {
                            count: spec.contextCount,
                          })
                        : uiText("diffHideContext")
                    }
                    accessibilityState={{ expanded: !collapsed() }}
                    onPress={() => collapsed.update((v) => !v)}
                    hoverStyle={
                      canHover ? { backgroundColor: c().selected } : undefined
                    }
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      height: control.sm,
                      paddingHorizontal: space[8],
                      borderRadius: radius.sm,
                      cursor: "pointer",
                    }}
                  >
                    <NextText variant="caption" tone="muted">
                      {collapsed()
                        ? uiText("diffShowContext", {
                            count: spec.contextCount,
                          })
                        : uiText("diffHideContext")}
                    </NextText>
                  </View>
                </If>
                <View
                  testID="next-diff-copy-btn"
                  role="button"
                  accessibilityLabel={uiText("copyDiff")}
                  onPress={() => handleCopy(spec.raw)}
                  hoverStyle={
                    canHover ? { backgroundColor: c().selected } : undefined
                  }
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderRadius: radius.sm,
                    cursor: "pointer",
                  }}
                >
                  <KubaiIcon
                    name={copied() ? "check" : "copy"}
                    sm
                    tone={copied() ? "green" : "muted"}
                  />
                  <NextText variant="caption" tone="muted">
                    {copied() ? uiText("copied") : uiText("copyAction")}
                  </NextText>
                </View>
              </View>
            </View>
            <Scroll horizontal scrollbar={false}>
              <View style={{ minWidth: "100%", paddingVertical: space[4] }}>
                <Each of={displayRows()} key={(item) => item.key}>
                  {(item) => {
                    if (item().kind === "collapsed") {
                      const count = (
                        item() as { kind: "collapsed"; count: number }
                      ).count;
                      return (
                        <View
                          testID="next-diff-collapsed-row"
                          role="button"
                          accessibilityLabel={uiText("diffUnchangedLines", {
                            count,
                          })}
                          onPress={() => collapsed.set(false)}
                          hoverStyle={
                            canHover
                              ? { backgroundColor: c().selected }
                              : undefined
                          }
                          style={{
                            ...row,
                            minHeight: diffRowHeight,
                            paddingHorizontal: space[12],
                            backgroundColor: c().selectedSoft,
                            cursor: "pointer",
                          }}
                        >
                          <NextText variant="caption" tone="muted" mono>
                            {`⋯ ${uiText("diffUnchangedLines", { count })}`}
                          </NextText>
                        </View>
                      );
                    }
                    const line = (
                      item() as {
                        kind: "line";
                        line: (typeof spec.lines)[number];
                      }
                    ).line;
                    if (line.kind === "hunk") {
                      return (
                        <View
                          style={{
                            ...row,
                            minHeight: diffRowHeight,
                            paddingHorizontal: space[12],
                            backgroundColor: c().blueFill,
                          }}
                        >
                          <NextText variant="caption" tone="blue" mono>
                            {line.text}
                          </NextText>
                        </View>
                      );
                    }
                    const bg =
                      line.kind === "add"
                        ? c().greenFill
                        : line.kind === "del"
                          ? c().redFill
                          : "transparent";
                    const marker =
                      line.kind === "add"
                        ? "+"
                        : line.kind === "del"
                          ? "−"
                          : " ";
                    const markerTone =
                      line.kind === "add"
                        ? ("green" as const)
                        : line.kind === "del"
                          ? ("red" as const)
                          : ("faint" as const);
                    return (
                      <View
                        style={{
                          ...row,
                          minHeight: diffRowHeight,
                          paddingRight: space[12],
                          backgroundColor: bg,
                        }}
                      >
                        <View
                          style={{
                            width: diffGutterWidth,
                            paddingRight: space[4],
                            alignItems: "flex-end",
                            flexShrink: 0,
                          }}
                        >
                          <NextText variant="caption" tone="faint" mono tabular>
                            {line.oldNumber ?? ""}
                          </NextText>
                        </View>
                        <View
                          style={{
                            width: diffGutterWidth,
                            paddingRight: space[4],
                            alignItems: "flex-end",
                            flexShrink: 0,
                          }}
                        >
                          <NextText variant="caption" tone="faint" mono tabular>
                            {line.newNumber ?? ""}
                          </NextText>
                        </View>
                        <View
                          style={{
                            width: diffMarkerWidth,
                            alignItems: "center",
                            flexShrink: 0,
                          }}
                        >
                          <NextText variant="caption" tone={markerTone} mono>
                            {marker}
                          </NextText>
                        </View>
                        <NextText
                          variant="small"
                          tone={line.kind === "note" ? "muted" : "ink"}
                          mono
                        >
                          {line.text || " "}
                        </NextText>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </Scroll>
          </View>
        );
      })()}
    </If>
  );
}

/** Responsive KPI / metrics card grid for ```` ```metrics ```` and ```` ```cards ```` blocks. */
function NextCardsBlock(props: {
  meta?: string;
  text: string;
  onDraft?: (text: string) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const parsed = computed(() => parseCardsSpec(props.meta, props.text));
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;

  function renderCard(item: CardItem) {
    const toneStyle = cardToneColors(item.tone, c());
    return (
      <View
        testID="next-metric-card"
        style={{
          flex: 1,
          minWidth: 0,
          ...el().cardStyle,
          borderRadius: radius.lg,
          padding: space[12],
          gap: space[4],
          justifyContent: "space-between",
        }}
      >
        <View style={{ gap: space[4] }}>
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              gap: space[8],
              alignItems: "flex-start",
            }}
          >
            <NextText
              variant="caption"
              tone="muted"
              weight={weight.medium}
              style={{ flex: 1, minWidth: 0 }}
            >
              {item.label}
            </NextText>
            <If when={item.delta}>
              {(delta) => (
                <View
                  style={{
                    paddingVertical: space[1],
                    paddingHorizontal: space[4],
                    borderRadius: radius.sm,
                    backgroundColor: toneStyle.bg,
                    flexShrink: 0,
                  }}
                >
                  <NextText
                    variant="caption"
                    tone={toneStyle.fg}
                    weight={weight.medium}
                    mono
                    tabular
                  >
                    {delta()}
                  </NextText>
                </View>
              )}
            </If>
          </View>
          <NextText
            variant="title"
            tone="ink"
            weight={weight.strong}
            mono
            tabular
          >
            {item.value}
          </NextText>
          <If when={item.detail}>
            {(detail) => (
              <NextText variant="caption" tone="muted">
                {detail()}
              </NextText>
            )}
          </If>
        </View>
        <If when={item.prompt && props.onDraft}>
          <View
            testID="next-card-prompt-btn"
            role="button"
            accessibilityLabel={item.prompt}
            onPress={() => props.onDraft?.(item.prompt!)}
            hoverStyle={
              canHover ? { backgroundColor: el().cardHover } : undefined
            }
            focusVisibleStyle={focusRing(c(), "inset")}
            style={{
              ...row,
              alignSelf: "flex-start",
              gap: space[4],
              marginTop: space[4],
              paddingVertical: space[2],
              paddingHorizontal: space[8],
              borderRadius: radius.sm,
              backgroundColor: c().selectedSoft,
              cursor: "pointer",
            }}
          >
            <NextText variant="caption" tone="blue" weight={weight.medium}>
              {uiText("cardDraftPrompt")}
            </NextText>
            <KubaiIcon name="right" sm tone="blue" />
          </View>
        </If>
      </View>
    );
  }

  return (
    <If
      when={parsed().status === "ready"}
      else={
        <If
          when={parsed().status === "streaming"}
          else={
            <View testID="next-cards-error" style={blockFrameStyle(c())}>
              <FallbackCodeBox
                raw={props.text}
                message={
                  parsed().status === "error"
                    ? (parsed() as { message: string }).message
                    : uiText("cardsInvalid")
                }
              />
            </View>
          }
        >
          <View
            testID="next-cards-streaming"
            style={{
              ...blockFrameStyle(c()),
              padding: space[12],
              gap: space[8],
            }}
          >
            <NextText variant="small" tone="muted">
              {uiText("cardsDrawing")}
            </NextText>
            <NextCardSkeleton
              label={uiText("cardsDrawing")}
              count={1}
              style={{ height: skeletonBlockHeight }}
            />
          </View>
        </If>
      }
    >
      {(() => {
        const spec = (
          parsed() as {
            status: "ready";
            spec: Extract<
              ReturnType<typeof parseCardsSpec>,
              { status: "ready" }
            >["spec"];
          }
        ).spec;
        const cols = () =>
          resolveCardColumns(spec.columns, spec.items.length, isPhone());
        const cardRows = () => chunkItems(spec.items, cols());
        return (
          <View
            testID="next-cards-block"
            style={{
              alignSelf: "stretch",
              minWidth: 0,
              gap: space[8],
              marginVertical: space[4],
            }}
          >
            <If when={spec.title}>
              {(title) => (
                <NextText variant="small" tone="ink" weight={weight.strong}>
                  {title()}
                </NextText>
              )}
            </If>
            <Each of={cardRows()} key={(_, rowIdx) => `row-${rowIdx}`}>
              {(items) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "stretch",
                    gap: space[8],
                  }}
                >
                  <Each
                    of={items()}
                    key={(card) => `${card.label}:${card.value}`}
                  >
                    {(card) => renderCard(card())}
                  </Each>
                </View>
              )}
            </Each>
          </View>
        );
      })()}
    </If>
  );
}

/** Native tabbed container rendering nested `node.children` (`TextViewBlock[]`) with `SegControl`. */
function NextTabsBlock(props: {
  node: TextViewCustomNode;
  state: MarkdownBlockStateStore;
  styles: TextViewStyles;
  selectable: boolean;
  streaming?: boolean;
  onLinkPress?: (event: TextViewLinkPressEvent) => void;
  renderImage?: (
    value: TextViewImage,
    context: TextViewImageContext,
  ) => JSX.Element;
  onImagePress?: (event: { image: TextViewImage }) => void;
  codeBlockActions?: TextViewCodeAction[];
  renderCodeBlockAction?: (value: TextViewCodeAction) => JSX.Element;
  onCodeBlockAction?: (event: TextViewCodeActionEvent) => void;
  renderCustom: (node: TextViewCustomNode) => JSX.Element;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const panels = extractTabPanels(props.node.children, (index) =>
    uiText("tabUntitled", { index }),
  );
  const key = tabsStateKey(props.node);
  const active = props.state.tabIndex(key);
  const safeIndex = () =>
    panels.length === 0 ? 0 : Math.min(active(), panels.length - 1);
  const options = panels.map((panel, index) => ({
    value: index,
    label: panel.label,
  }));

  if (panels.length === 0) return <View />;

  return (
    <View
      testID="next-tabs-block"
      style={{
        ...blockFrameStyle(c()),
        padding: space[12],
        gap: space[12],
      }}
    >
      <Scroll horizontal scrollbar={false}>
        <SegControl
          testID="next-tabs-control"
          value={safeIndex()}
          options={options}
          onChange={(next) => active.set(next)}
        />
      </Scroll>
      <View
        testID="next-tabs-panel"
        style={{
          paddingTop: space[4],
          borderTopWidth: border.hair,
          borderColor: el().isDark ? el().surfaceBorder : c().border,
        }}
      >
        <TextView
          document={{ blocks: panels[safeIndex()]?.children ?? [] }}
          options={{ html: false, streaming: props.streaming }}
          selectable={props.selectable}
          links="report"
          onLinkPress={props.onLinkPress}
          renderImage={props.renderImage}
          onImagePress={props.onImagePress}
          styles={props.styles}
          codeBlockActions={props.codeBlockActions}
          renderCodeBlockAction={props.renderCodeBlockAction}
          onCodeBlockAction={props.onCodeBlockAction}
          renderCustom={props.renderCustom}
        />
      </View>
    </View>
  );
}

/** Dispatches custom Eta Markdown UI block nodes in Next UI (Colorful). */
export function renderNextMarkdownBlock(
  node: TextViewCustomNode,
  ctx: {
    state: MarkdownBlockStateStore;
    onDraft?: (text: string) => void;
    styles: TextViewStyles;
    selectable: boolean;
    streaming?: boolean;
    onLinkPress?: (event: TextViewLinkPressEvent) => void;
    renderImage?: (
      value: TextViewImage,
      context: TextViewImageContext,
    ) => JSX.Element;
    onImagePress?: (event: { image: TextViewImage }) => void;
    codeBlockActions?: TextViewCodeAction[];
    renderCodeBlockAction?: (value: TextViewCodeAction) => JSX.Element;
    onCodeBlockAction?: (event: TextViewCodeActionEvent) => void;
    renderCustom: (node: TextViewCustomNode) => JSX.Element;
  },
): JSX.Element | undefined {
  switch (node.name) {
    case ETA_BLOCK_NAMES.plot:
      return (
        <NextPlotBlock
          meta={node.attributes?.meta}
          text={node.text ?? ""}
          state={ctx.state}
        />
      );
    case ETA_BLOCK_NAMES.diff:
      return (
        <NextDiffBlock
          meta={node.attributes?.meta}
          text={node.text ?? ""}
          state={ctx.state}
        />
      );
    case ETA_BLOCK_NAMES.metrics:
    case ETA_BLOCK_NAMES.cards:
      return (
        <NextCardsBlock
          meta={node.attributes?.meta}
          text={node.text ?? ""}
          onDraft={ctx.onDraft}
        />
      );
    case ETA_BLOCK_NAMES.tabs:
      return (
        <NextTabsBlock
          node={node}
          state={ctx.state}
          styles={ctx.styles}
          selectable={ctx.selectable}
          streaming={ctx.streaming}
          onLinkPress={ctx.onLinkPress}
          renderImage={ctx.renderImage}
          onImagePress={ctx.onImagePress}
          codeBlockActions={ctx.codeBlockActions}
          renderCodeBlockAction={ctx.renderCodeBlockAction}
          onCodeBlockAction={ctx.onCodeBlockAction}
          renderCustom={ctx.renderCustom}
        />
      );
    case ETA_BLOCK_NAMES.tab:
      return (
        <TextView
          document={{ blocks: node.children ?? [] }}
          options={{ html: false, streaming: ctx.streaming }}
          selectable={ctx.selectable}
          links="report"
          onLinkPress={ctx.onLinkPress}
          renderImage={ctx.renderImage}
          onImagePress={ctx.onImagePress}
          styles={ctx.styles}
          codeBlockActions={ctx.codeBlockActions}
          renderCodeBlockAction={ctx.renderCodeBlockAction}
          onCodeBlockAction={ctx.onCodeBlockAction}
          renderCustom={ctx.renderCustom}
        />
      );
    default:
      return undefined;
  }
}
