import type { JSX } from "nsh";
import type { TextViewBlock, TextViewCustomNode } from "nsh/base";
import type {
  CardItem,
  CardTone,
  MarkdownBlockStateStore,
  PlotSpec,
} from "../../../shared/markdown-blocks";
import type { TextPlugin } from "../plugin";
import { Clipboard, computed, Scroll, signal, View, windowSize } from "nsh";
import { Area, Bar, Grid, Line, Pie, Plot, PlotAxis } from "nsh/base/plot";
import { uiText } from "../../../i18n";
import {
  buildDiffDisplayRows,
  chunkItems,
  computeStackedAreaSeries,
  createMarkdownBlockStateStore,
  diffStateKey,
  ETA_BLOCK_NAMES,
  ETA_MARKDOWN_EXTENSIONS,
  extractTabPanels,
  formatPlotValue,
  parseCardsSpec,
  parseDiffSpec,
  parsePlotSpec,
  plotStateKey,
  resolveCardColumns,
  tabsStateKey,
} from "../../../shared/markdown-blocks";
import { mixHex } from "../../../shared/palettes";
import { Icon, Label } from "../../../ui/text";
import { SkeletonBar } from "../../loading-skeleton";
import { canHover } from "../../menu";
import {
  colors,
  focusRing,
  Fonts,
  isDarkCanvas,
  monoFontFamily,
  nextIconHues,
  row,
  Screen,
  textFaces,
  textStyle,
} from "../../theme";
import { showToast } from "../../toast";
import {
  border,
  control,
  icon,
  opacity,
  shadow,
  space,
  weight,
} from "../../tokens";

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
const phoneBreakpoint = 600;

function legacySeriesPalette(
  c: ReturnType<ReturnType<typeof colors>>,
): string[] {
  const hues = nextIconHues(isDarkCanvas(c.canvas));
  return [c.ink, c.blue, c.green, c.warning, hues.teal, c.red, hues.violet];
}

function legacyToneStyle(
  tone: CardTone,
  c: ReturnType<ReturnType<typeof colors>>,
) {
  switch (tone) {
    case "positive":
      return {
        bg: c.greenFill,
        border: c.green,
        fg: "green" as const,
      };
    case "negative":
      return {
        bg: c.redFill,
        border: c.red,
        fg: "red" as const,
      };
    case "warning":
      return {
        bg: c.warningFill,
        border: c.warning,
        fg: "warningInk" as const,
      };
    case "info":
      return {
        bg: c.blueFill,
        border: c.blue,
        fg: "blue" as const,
      };
    default:
      return {
        bg: c.selected,
        border: c.border,
        fg: "muted" as const,
      };
  }
}

function legacyFrameStyle(c: ReturnType<ReturnType<typeof colors>>) {
  return {
    alignSelf: "stretch" as const,
    minWidth: 0,
    borderWidth: border.hair,
    borderColor: c.border,
    borderRadius: 0,
    backgroundColor: c.canvas,
    marginVertical: space[4],
  };
}

function LegacyFallbackCode(props: { raw: string; message?: string }) {
  return (
    <View style={{ gap: space[4], padding: space[12] }}>
      <If when={props.message}>
        {(msg) => (
          <Label variant="caption" tone="muted">
            {msg()}
          </Label>
        )}
      </If>
      <Scroll horizontal scrollbar={false}>
        <Label variant="small" mono>
          {props.raw}
        </Label>
      </Scroll>
    </View>
  );
}

/** Minimalist flat `0px`-corner native `Plot` block for Legacy UI. */
function LegacyPlotBlock(props: {
  meta?: string;
  text: string;
  state: MarkdownBlockStateStore;
}) {
  const c = colors();
  const fonts = Fonts();
  const face = textFaces();
  const parsed = computed(() => parsePlotSpec(props.meta, props.text));
  const hoveredIndex = signal<number | null>(null);
  const mono = () => monoFontFamily(fonts());
  const palette = () => legacySeriesPalette(c());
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
      palette()[idx % palette().length] ?? c().ink;

    const toggleKey = (entryKey: string) => {
      const next = new Set(hidden());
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
        for (const s of spec.series) flat[s.key] = item.values[s.key] ?? null;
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

    const summaryText = () => {
      const idx = hoveredIndex();
      if (idx === null || idx < 0) return "";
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

    const tooltipView = () => {
      const idx = hoveredIndex();
      if (idx === null || idx < 0) return undefined;
      const boxStyle = {
        backgroundColor: c().canvas,
        borderWidth: border.hair,
        borderColor: c().border,
        borderRadius: 0,
        boxShadow: [shadow.popover],
        paddingVertical: space[4],
        paddingHorizontal: space[8],
        gap: space[2],
        minWidth: tooltipMinWidth,
      };
      if (isPie) {
        const slice = pieSlices()[idx];
        if (!slice) return undefined;
        const pct =
          pieTotal() > 0 ? Math.round((slice.value / pieTotal()) * 100) : 0;
        return (
          <View style={boxStyle}>
            <View style={{ ...row, gap: space[4] }}>
              <View
                style={{
                  width: swatchSize,
                  height: swatchSize,
                  backgroundColor: slice.color,
                }}
              />
              <Label variant="caption" weight={weight.strong}>
                {slice.label}
              </Label>
            </View>
            <Label variant="caption" tone="muted" mono tabular>
              {`${formatPlotValue(slice.value, spec.unit)} · ${pct}%`}
            </Label>
          </View>
        );
      }
      const datum = spec.rows[idx];
      if (!datum) return undefined;
      return (
        <View style={boxStyle}>
          <Label variant="caption" weight={weight.strong}>
            {datum.label}
          </Label>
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
                          backgroundColor: s().color,
                        }}
                      />
                      <Label variant="caption" tone="muted">
                        {s().label}
                      </Label>
                    </View>
                    <Label variant="caption" tone="ink" mono tabular>
                      {formatPlotValue(val()!, spec.unit)}
                    </Label>
                  </View>
                </If>
              );
            }}
          </Each>
        </View>
      );
    };

    const xTickFormatter = (value: number) =>
      spec.rows[Math.round(value)]?.label ?? "";

    const xTickLimit = () =>
      windowSize().width < phoneBreakpoint
        ? Math.min(4, spec.rows.length)
        : Math.min(8, spec.rows.length);

    return (
      <View
        testID="legacy-plot-block"
        style={{
          ...legacyFrameStyle(c()),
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
                  <Label variant="small" weight={weight.strong}>
                    {title()}
                  </Label>
                )}
              </If>
              <If when={spec.subtitle}>
                {(subtitle) => (
                  <Label variant="caption" tone="muted">
                    {subtitle()}
                  </Label>
                )}
              </If>
            </View>
            <If when={summaryText() || spec.unit}>
              <Label
                variant="caption"
                tone={summaryText() ? "ink" : "faint"}
                mono
                tabular
                lines={1}
              >
                {summaryText() || spec.unit || ""}
              </Label>
            </If>
          </View>
        </If>

        <If when={legendItems().length > 1 || isPie}>
          <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
            <Each of={legendItems()} key={(item) => item.key}>
              {(item) => (
                <View
                  testID={`legacy-plot-series-${item().key}`}
                  role="button"
                  accessibilityLabel={item().label}
                  accessibilityState={{ selected: item().active }}
                  onPress={() => toggleKey(item().key)}
                  hoverStyle={
                    canHover ? { backgroundColor: c().selected } : undefined
                  }
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    gap: space[4],
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderWidth: border.hair,
                    borderColor: item().active ? c().strong : c().border,
                    backgroundColor: item().active ? c().surface : c().canvas,
                    opacity: item().active ? 1 : opacity.disabled,
                    cursor: "pointer",
                  }}
                >
                  <View
                    style={{
                      width: swatchSize,
                      height: swatchSize,
                      backgroundColor: item().color,
                    }}
                  />
                  <Label variant="caption" tone="ink">
                    {item().label}
                  </Label>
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
              <Label variant="small" tone="muted">
                {uiText("plotAllSeriesHidden")}
              </Label>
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
                    backgroundColor: c().ink,
                  }}
                  tooltipPlacement="pointer"
                  tooltipOffset={space[8]}
                  tooltipContent={tooltipView()}
                  onHoverChange={({ index }) => hoveredIndex.set(index)}
                  style={{ width: "100%", height: plotCanvasHeight }}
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
                          cornerRadii={0}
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
                          mixHex(s().color, c().canvas, 0.2);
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
                    stroke: c().canvas,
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
            <View testID="legacy-plot-error" style={legacyFrameStyle(c())}>
              <LegacyFallbackCode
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
            testID="legacy-plot-streaming"
            style={{
              ...legacyFrameStyle(c()),
              padding: space[12],
              gap: space[8],
            }}
          >
            <Label variant="small" tone="muted">
              {parsed().status === "streaming" &&
              (parsed() as { meta: { title?: string } }).meta.title
                ? (parsed() as { meta: { title?: string } }).meta.title!
                : uiText("plotDrawing")}
            </Label>
            <SkeletonBar width="100%" height={skeletonBlockHeight} />
          </View>
        </If>
      }
    >
      {renderChart((parsed() as { status: "ready"; spec: PlotSpec }).spec)}
    </If>
  );
}

/** Minimalist flat `0px`-corner unified diff block for Legacy UI. */
function LegacyDiffBlock(props: {
  meta?: string;
  text: string;
  state: MarkdownBlockStateStore;
}) {
  const c = colors();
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
        <View testID="legacy-diff-fallback" style={legacyFrameStyle(c())}>
          <If when={(parsed() as { status: "fallback"; path?: string }).path}>
            {(path) => (
              <View
                style={{
                  ...row,
                  paddingVertical: space[8],
                  paddingHorizontal: space[12],
                  backgroundColor: c().surface,
                  borderBottomWidth: border.hair,
                  borderColor: c().border,
                }}
              >
                <Label variant="caption" tone="muted" mono>
                  {path()}
                </Label>
              </View>
            )}
          </If>
          <LegacyFallbackCode raw={props.text} />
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
          <View testID="legacy-diff-block" style={legacyFrameStyle(c())}>
            <View
              style={{
                ...row,
                justifyContent: "space-between",
                gap: space[8],
                paddingVertical: space[8],
                paddingHorizontal: space[12],
                backgroundColor: c().surface,
                borderBottomWidth: border.hair,
                borderColor: c().border,
                flexWrap: "wrap",
              }}
            >
              <View style={{ ...row, gap: space[8], minWidth: 0, flex: 1 }}>
                <Label
                  variant="caption"
                  weight={weight.strong}
                  mono
                  lines={1}
                  style={{ flexShrink: 1, minWidth: 0 }}
                >
                  {spec.path ?? uiText("diffKind")}
                </Label>
                <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                  <Label variant="caption" tone="green" mono tabular>
                    {`+${spec.additions}`}
                  </Label>
                  <Label variant="caption" tone="red" mono tabular>
                    {`−${spec.deletions}`}
                  </Label>
                </View>
              </View>
              <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                <If when={spec.contextCount > 0}>
                  <View
                    testID="legacy-diff-context-toggle"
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
                      borderWidth: border.hair,
                      borderColor: c().strong,
                      backgroundColor: c().canvas,
                      cursor: "pointer",
                    }}
                  >
                    <Label variant="caption" tone="ink">
                      {collapsed()
                        ? uiText("diffShowContext", {
                            count: spec.contextCount,
                          })
                        : uiText("diffHideContext")}
                    </Label>
                  </View>
                </If>
                <View
                  testID="legacy-diff-copy-btn"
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
                    borderWidth: border.hair,
                    borderColor: c().strong,
                    backgroundColor: c().canvas,
                    cursor: "pointer",
                  }}
                >
                  <Icon
                    name={copied() ? "check" : "copy"}
                    size={icon.sm}
                    tone={copied() ? "green" : "muted"}
                  />
                  <Label variant="caption" tone="ink">
                    {copied() ? uiText("copied") : uiText("copyAction")}
                  </Label>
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
                          testID="legacy-diff-collapsed-row"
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
                            backgroundColor: c().surface,
                            cursor: "pointer",
                          }}
                        >
                          <Label variant="caption" tone="muted" mono>
                            {`⋯ ${uiText("diffUnchangedLines", { count })}`}
                          </Label>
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
                          <Label variant="caption" tone="blue" mono>
                            {line.text}
                          </Label>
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
                          <Label variant="caption" tone="faint" mono tabular>
                            {String(line.oldNumber ?? "")}
                          </Label>
                        </View>
                        <View
                          style={{
                            width: diffGutterWidth,
                            paddingRight: space[4],
                            alignItems: "flex-end",
                            flexShrink: 0,
                          }}
                        >
                          <Label variant="caption" tone="faint" mono tabular>
                            {String(line.newNumber ?? "")}
                          </Label>
                        </View>
                        <View
                          style={{
                            width: diffMarkerWidth,
                            alignItems: "center",
                            flexShrink: 0,
                          }}
                        >
                          <Label variant="caption" tone={markerTone} mono>
                            {marker}
                          </Label>
                        </View>
                        <Label
                          variant="small"
                          tone={line.kind === "note" ? "muted" : "ink"}
                          mono
                        >
                          {line.text || " "}
                        </Label>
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

/** Minimalist flat `0px`-corner metrics/cards grid for Legacy UI. */
function LegacyCardsBlock(props: {
  meta?: string;
  text: string;
  onDraft?: (text: string) => void;
}) {
  const c = colors();
  const screen = Screen();
  const parsed = computed(() => parseCardsSpec(props.meta, props.text));
  const isPhone = () =>
    screen() === "phone" || windowSize().width < phoneBreakpoint;

  function renderCard(item: CardItem) {
    const toneStyle = legacyToneStyle(item.tone, c());
    return (
      <View
        testID="legacy-metric-card"
        style={{
          flex: 1,
          minWidth: 0,
          borderWidth: border.hair,
          borderColor: c().border,
          borderRadius: 0,
          backgroundColor: c().canvas,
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
            <Label
              variant="caption"
              tone="muted"
              tracking="caps"
              style={{
                flex: 1,
                minWidth: 0,
                textTransform: "uppercase",
              }}
            >
              {item.label}
            </Label>
            <If when={item.delta}>
              {(delta) => (
                <View
                  style={{
                    paddingVertical: space[1],
                    paddingHorizontal: space[4],
                    borderWidth: border.hair,
                    borderColor: toneStyle.border,
                    backgroundColor: toneStyle.bg,
                    flexShrink: 0,
                  }}
                >
                  <Label variant="caption" tone={toneStyle.fg} mono tabular>
                    {delta()}
                  </Label>
                </View>
              )}
            </If>
          </View>
          <Label variant="title" weight={weight.strong} mono tabular>
            {item.value}
          </Label>
          <If when={item.detail}>
            {(detail) => (
              <Label variant="caption" tone="muted">
                {detail()}
              </Label>
            )}
          </If>
        </View>
        <If when={item.prompt && props.onDraft}>
          <View
            testID="legacy-card-prompt-btn"
            role="button"
            accessibilityLabel={item.prompt}
            onPress={() => props.onDraft?.(item.prompt!)}
            hoverStyle={
              canHover ? { backgroundColor: c().selected } : undefined
            }
            focusVisibleStyle={focusRing(c(), "inset")}
            style={{
              ...row,
              alignSelf: "flex-start",
              gap: space[4],
              marginTop: space[4],
              height: control.sm,
              paddingHorizontal: space[8],
              borderWidth: border.hair,
              borderColor: c().strong,
              backgroundColor: c().canvas,
              cursor: "pointer",
            }}
          >
            <Label variant="caption" tone="ink">
              {uiText("cardDraftPrompt")}
            </Label>
            <Icon name="right" size={icon.sm} tone="muted" />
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
            <View testID="legacy-cards-error" style={legacyFrameStyle(c())}>
              <LegacyFallbackCode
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
            testID="legacy-cards-streaming"
            style={{
              ...legacyFrameStyle(c()),
              padding: space[12],
              gap: space[8],
            }}
          >
            <Label variant="small" tone="muted">
              {uiText("cardsDrawing")}
            </Label>
            <SkeletonBar width="100%" height={skeletonBlockHeight} />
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
            testID="legacy-cards-block"
            style={{
              alignSelf: "stretch",
              minWidth: 0,
              gap: space[8],
              marginVertical: space[4],
            }}
          >
            <If when={spec.title}>
              {(title) => (
                <Label variant="small" weight={weight.strong}>
                  {title()}
                </Label>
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

/** Minimalist monochrome underline tab strip (`:::tabs` / `:::tab[Label]`) for Legacy UI. */
function LegacyTabsBlock(props: {
  node: TextViewCustomNode;
  state: MarkdownBlockStateStore;
  renderNestedBlocks: (blocks: TextViewBlock[]) => JSX.Element;
}) {
  const c = colors();
  const panels = extractTabPanels(props.node.children, (index) =>
    uiText("tabUntitled", { index }),
  );
  const key = tabsStateKey(props.node);
  const active = props.state.tabIndex(key);
  const safeIndex = () =>
    panels.length === 0 ? 0 : Math.min(active(), panels.length - 1);

  if (panels.length === 0) return <View />;

  return (
    <View testID="legacy-tabs-block" style={legacyFrameStyle(c())}>
      <Scroll horizontal scrollbar={false}>
        <View
          role="tablist"
          style={{
            ...row,
            minWidth: "100%",
            paddingHorizontal: space[12],
            gap: space[4],
            borderBottomWidth: border.hair,
            borderColor: c().border,
            backgroundColor: c().surface,
          }}
        >
          <Each of={panels} key={(panel, index) => `${index}:${panel.label}`}>
            {(panel, index) => {
              const selected = () => safeIndex() === index();
              return (
                <View
                  testID={`legacy-tab-${index()}`}
                  role="tab"
                  accessibilityLabel={panel().label}
                  accessibilityState={{ selected: selected() }}
                  onPress={() => active.set(index())}
                  hoverStyle={
                    canHover && !selected()
                      ? { backgroundColor: c().selected }
                      : undefined
                  }
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    borderBottomWidth: border.thick,
                    borderColor: selected() ? c().ink : "transparent",
                    cursor: "pointer",
                  }}
                >
                  <Label
                    variant="small"
                    tone={selected() ? "ink" : "muted"}
                    weight={selected() ? weight.strong : weight.regular}
                  >
                    {panel().label}
                  </Label>
                </View>
              );
            }}
          </Each>
        </View>
      </Scroll>
      <View testID="legacy-tabs-panel" style={{ padding: space[12] }}>
        {props.renderNestedBlocks(panels[safeIndex()]?.children ?? [])}
      </View>
    </View>
  );
}

/** Dispatches custom Eta Markdown UI block nodes in Minimalist Legacy UI. */
export function renderLegacyMarkdownCustomBlock(
  node: TextViewCustomNode,
  ctx: {
    state: MarkdownBlockStateStore;
    onDraft?: (text: string) => void;
    renderNestedBlocks: (blocks: TextViewBlock[]) => JSX.Element;
  },
): JSX.Element | undefined {
  switch (node.name) {
    case ETA_BLOCK_NAMES.plot:
      return (
        <LegacyPlotBlock
          meta={node.attributes?.meta}
          text={node.text ?? ""}
          state={ctx.state}
        />
      );
    case ETA_BLOCK_NAMES.diff:
      return (
        <LegacyDiffBlock
          meta={node.attributes?.meta}
          text={node.text ?? ""}
          state={ctx.state}
        />
      );
    case ETA_BLOCK_NAMES.metrics:
    case ETA_BLOCK_NAMES.cards:
      return (
        <LegacyCardsBlock
          meta={node.attributes?.meta}
          text={node.text ?? ""}
          onDraft={ctx.onDraft}
        />
      );
    case ETA_BLOCK_NAMES.tabs:
      return (
        <LegacyTabsBlock
          node={node}
          state={ctx.state}
          renderNestedBlocks={ctx.renderNestedBlocks}
        />
      );
    case ETA_BLOCK_NAMES.tab:
      return ctx.renderNestedBlocks(node.children ?? []);
    default:
      return undefined;
  }
}

/** `TextPlugin` wiring `plot`, `diff`, `metrics`/`cards`, and `:::tabs` into Legacy `createTextSystem`. */
export function markdownBlocks(): TextPlugin {
  return {
    name: "markdownBlocks",
    view: {
      extensions: [...ETA_MARKDOWN_EXTENSIONS],
      shown(view) {
        const state = createMarkdownBlockStateStore();
        const draw = (node: TextViewCustomNode) =>
          renderLegacyMarkdownCustomBlock(node, {
            state,
            onDraft: view.onDraft,
            renderNestedBlocks: (blocks) =>
              view.renderNestedBlocks?.(blocks) ?? <View />,
          }) ?? <View />;
        return {
          renderCustom: {
            [ETA_BLOCK_NAMES.plot]: draw,
            [ETA_BLOCK_NAMES.diff]: draw,
            [ETA_BLOCK_NAMES.metrics]: draw,
            [ETA_BLOCK_NAMES.cards]: draw,
            [ETA_BLOCK_NAMES.tabs]: draw,
            [ETA_BLOCK_NAMES.tab]: draw,
          },
        };
      },
    },
  };
}
