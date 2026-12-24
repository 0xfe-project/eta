import type { JSX, TextStyle, ViewStyle } from "nsh";
import type {
  DiffViewStyles,
  TextViewBlock,
  TextViewCustomNode,
} from "nsh/base";
import type {
  CardItem,
  CardTone,
  MarkdownBlockStateStore,
  PlotSpec,
  TabPanelSpec,
} from "../shared/markdown-blocks";
import {
  Clipboard,
  computed,
  context,
  Scroll,
  signal,
  View,
  windowSize,
} from "nsh";
import { DiffView } from "nsh/base";
import { Area, Bar, Grid, Line, Pie, Plot, PlotAxis } from "nsh/base/plot";
import { uiText } from "../i18n";
import {
  chunkItems,
  computeNicePlotDomain,
  computeStackedAreaSeries,
  diffStateKey,
  ETA_BLOCK_NAMES,
  extractTabPanels,
  formatPlotValue,
  parseCardsSpec,
  parsePlotSpec,
  plotStateKey,
  prepareDiffPatch,
  resolveCardColumns,
  tabsStateKey,
} from "../shared/markdown-blocks";
import { NEXT_PHONE_WIDTH } from "../shared/next-responsive";
import { mixHex } from "../shared/palettes";
import { canHover } from "../shared/pointer";
import { TextSelectable } from "../shared/text-selectable";
import { colors, focusRing, row, textFaces, textStyle } from "../shared/theme";
import { showToast } from "../shared/toast-store";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../shared/tokens";

const plotCanvasHeight = 160;
const pieCanvasHeight = 188;
// design-value: room for formatted y-axis labels with unit
const plotLeftMargin = 52;
const plotBottomMargin = 24;
const plotRightMargin = 12;
const plotTopMargin = space[16];
const diffRowHeight = space[20];
const swatchSize = 8;
const tooltipMinWidth = 112;
const copiedResetMs = 1600;
const skeletonBlockHeight = 120;

const InsideTabPanel = context(false);

type BlockTextTone =
  | "ink"
  | "muted"
  | "mutedInk"
  | "faint"
  | "green"
  | "red"
  | "blue"
  | "warningInk";

type BlockTextVariant = "caption" | "small" | "title";

interface SkinTextProps {
  children: JSX.Element | string | number;
  variant: BlockTextVariant;
  tone?: BlockTextTone;
  weight?: number;
  mono?: boolean;
  tabular?: boolean;
  lines?: number;
  trackingCaps?: boolean;
  style?: TextStyle;
}

/** Visual theme adapter separating Colorful (Next) and Minimalist (Legacy) skins from shared block logic. */
export interface MarkdownBlocksSkin {
  testPrefix: "next" | "legacy";
  isPhone: () => boolean;
  monoFont: () => string;
  seriesPalette: () => string[];
  frameStyle: () => ViewStyle;
  diffFrameStyle?: () => ViewStyle;
  headerBarStyle: () => ViewStyle;
  cardStyle: () => ViewStyle;
  chipActiveStyle: () => ViewStyle;
  chipIdleStyle: () => ViewStyle;
  chipHoverBg: () => string;
  chipRadius: number;
  swatchRadius: number;
  barCornerRadius: number;
  pieStrokeColor: () => string;
  tooltipBoxStyle: () => ViewStyle;
  toneStyle: (tone: CardTone) => {
    bg: string;
    border?: string;
    fg: BlockTextTone;
  };
  promptButtonStyle: () => ViewStyle;
  promptButtonHoverBg: () => string;
  promptButtonTone: BlockTextTone;
  promptIconTone: BlockTextTone;
  cardLabelUppercase: boolean;
  deltaRadius: number;
  buttonRadius: number;
  tabsFrameStyle: () => ViewStyle;
  tabsPanelStyle: () => ViewStyle;
  diffViewStyles: () => DiffViewStyles;
  renderText: (props: SkinTextProps) => JSX.Element;
  renderIcon: (props: {
    name: "copy" | "check" | "right";
    tone: BlockTextTone;
  }) => JSX.Element;
  renderSkeleton: (props: { label: string; height: number }) => JSX.Element;
  renderTabStrip: (props: {
    panels: readonly TabPanelSpec[];
    activeIndex: () => number;
    onChange: (index: number) => void;
  }) => JSX.Element;
}

function FallbackCodeBox(props: {
  skin: MarkdownBlocksSkin;
  raw: string;
  message?: string;
}) {
  const c = colors();
  const TextEl = props.skin.renderText;
  return (
    <View style={{ gap: space[4], padding: space[12] }}>
      <If when={props.message}>
        {(msg) => (
          <TextEl variant="caption" tone="muted">
            {msg()}
          </TextEl>
        )}
      </If>
      <Scroll horizontal scrollbar={false}>
        <TextEl variant="small" tone="ink" mono style={{ color: c().ink }}>
          {props.raw}
        </TextEl>
      </Scroll>
    </View>
  );
}

/** Shared native NSH `<Plot>` renderer for ```` ```plot ```` fences. */
function SharedPlotBlock(props: {
  skin: MarkdownBlocksSkin;
  meta?: string;
  text: string;
  state: MarkdownBlockStateStore;
}) {
  const c = colors();
  const face = textFaces();
  const inTab = InsideTabPanel();
  const { skin } = props;
  const TextEl = skin.renderText;
  const parsed = computed(() => parsePlotSpec(props.meta, props.text));
  const hoveredIndex = signal<number | null>(null);
  const axisLabelStyle = () => ({
    ...textStyle(face("caption")),
    fontFamily: skin.monoFont(),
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
    const seriesColorAt = (idx: number) => {
      const palette = skin.seriesPalette();
      return palette[idx % palette.length] ?? c().blue;
    };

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
      return computeNicePlotDomain(minVal, maxVal);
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
      const boxStyle: ViewStyle = {
        ...skin.tooltipBoxStyle(),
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
                  borderRadius: skin.swatchRadius,
                  backgroundColor: slice.color,
                }}
              />
              <TextEl variant="caption" weight={weight.strong}>
                {slice.label}
              </TextEl>
            </View>
            <TextEl variant="caption" tone="mutedInk" mono tabular>
              {`${formatPlotValue(slice.value, spec.unit)} · ${pct}%`}
            </TextEl>
          </View>
        );
      }
      const datum = spec.rows[idx];
      if (!datum) return undefined;
      return (
        <View style={boxStyle}>
          <TextEl variant="caption" weight={weight.strong}>
            {datum.label}
          </TextEl>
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
                          borderRadius: skin.swatchRadius,
                          backgroundColor: s().color,
                        }}
                      />
                      <TextEl variant="caption" tone="muted">
                        {s().label}
                      </TextEl>
                    </View>
                    <TextEl variant="caption" tone="ink" mono tabular>
                      {formatPlotValue(val()!, spec.unit)}
                    </TextEl>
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
      windowSize().width < NEXT_PHONE_WIDTH
        ? Math.min(4, spec.rows.length)
        : Math.min(8, spec.rows.length);

    return (
      <View
        testID={`${skin.testPrefix}-plot-block`}
        style={{
          ...skin.frameStyle(),
          marginVertical: inTab ? 0 : space[8],
          paddingVertical: space[12],
          paddingHorizontal: space[16],
          gap: space[8],
        }}
      >
        <If
          when={
            spec.title ||
            spec.subtitle ||
            spec.unit ||
            summaryText() ||
            legendItems().length > 1 ||
            isPie
          }
        >
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              alignItems: "center",
              gap: space[8],
              flexWrap: "wrap",
            }}
          >
            <View
              style={{
                ...row,
                alignItems: "baseline",
                gap: space[8],
                flex: 1,
                minWidth: 0,
                flexWrap: "wrap",
              }}
            >
              <If when={spec.title}>
                {(title) => (
                  <TextEl variant="small" weight={weight.strong}>
                    {title()}
                  </TextEl>
                )}
              </If>
              <If when={spec.subtitle}>
                {(subtitle) => (
                  <TextEl variant="caption" tone="muted">
                    {subtitle()}
                  </TextEl>
                )}
              </If>
              <If when={summaryText() || spec.unit}>
                <TextEl
                  variant="caption"
                  tone={summaryText() ? "mutedInk" : "faint"}
                  mono
                  tabular
                  lines={1}
                >
                  {summaryText() || spec.unit || ""}
                </TextEl>
              </If>
            </View>
            <If when={legendItems().length > 1 || isPie}>
              <TextSelectable.Provider value={false}>
                <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
                  <Each of={legendItems()} key={(item) => item.key}>
                    {(item) => (
                      <View
                        testID={`${skin.testPrefix}-plot-series-${item().key}`}
                        role="button"
                        accessibilityLabel={item().label}
                        accessibilityState={{ selected: item().active }}
                        onPress={() => toggleKey(item().key)}
                        hoverStyle={
                          canHover
                            ? { backgroundColor: skin.chipHoverBg() }
                            : undefined
                        }
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          ...row,
                          gap: space[4],
                          height: control.sm,
                          paddingHorizontal: space[8],
                          borderRadius: skin.chipRadius,
                          ...(item().active
                            ? skin.chipActiveStyle()
                            : skin.chipIdleStyle()),
                          opacity: item().active ? 1 : opacity.disabled,
                          cursor: "pointer",
                        }}
                      >
                        <View
                          style={{
                            width: swatchSize,
                            height: swatchSize,
                            borderRadius: skin.swatchRadius,
                            backgroundColor: item().color,
                          }}
                        />
                        <TextEl
                          variant="caption"
                          tone="ink"
                          weight={
                            skin.testPrefix === "legacy"
                              ? weight.regular
                              : weight.medium
                          }
                        >
                          {item().label}
                        </TextEl>
                      </View>
                    )}
                  </Each>
                </View>
              </TextSelectable.Provider>
            </If>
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
              <TextEl variant="small" tone="muted">
                {uiText("plotAllSeriesHidden")}
              </TextEl>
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
                          cornerRadii={{
                            topLeft: skin.barCornerRadius,
                            topRight: skin.barCornerRadius,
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
                    stroke: skin.pieStrokeColor(),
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
            <View
              testID={`${skin.testPrefix}-plot-error`}
              style={{
                ...skin.frameStyle(),
                marginVertical: inTab ? 0 : space[8],
              }}
            >
              <FallbackCodeBox
                skin={skin}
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
            testID={`${skin.testPrefix}-plot-streaming`}
            style={{
              ...skin.frameStyle(),
              marginVertical: inTab ? 0 : space[8],
              paddingVertical: space[12],
              paddingHorizontal: space[16],
              gap: space[8],
            }}
          >
            <TextEl variant="small" tone="muted">
              {parsed().status === "streaming" &&
              (parsed() as { meta: { title?: string } }).meta.title
                ? (parsed() as { meta: { title?: string } }).meta.title!
                : uiText("plotDrawing")}
            </TextEl>
            {skin.renderSkeleton({
              label: uiText("plotDrawing"),
              height: skeletonBlockHeight,
            })}
          </View>
        </If>
      }
    >
      {renderChart((parsed() as { status: "ready"; spec: PlotSpec }).spec)}
    </If>
  );
}

/** Shared native NSH `<DiffView>` block for ```` ```diff ```` fences. */
function SharedDiffBlock(props: {
  skin: MarkdownBlocksSkin;
  meta?: string;
  text: string;
  state: MarkdownBlockStateStore;
}) {
  const c = colors();
  const inTab = InsideTabPanel();
  const { skin } = props;
  const TextEl = skin.renderText;
  const IconEl = skin.renderIcon;
  const prepared = computed(() => prepareDiffPatch(props.meta, props.text));
  const copied = signal(false);
  const collapsedFiles = signal<ReadonlySet<number>>(new Set());
  const diffContainerStyle = () => ({
    ...(skin.diffFrameStyle ? skin.diffFrameStyle() : skin.frameStyle()),
    marginVertical: inTab ? 0 : space[8],
  });

  function toggleFile(index: number) {
    const next = new Set(collapsedFiles());
    if (next.has(index)) next.delete(index);
    else next.add(index);
    collapsedFiles.set(next);
  }

  function handleCopy(raw: string) {
    void Clipboard.writeText(raw).then(() => {
      copied.set(true);
      showToast({ title: uiText("copied") });
      setTimeout(() => copied.set(false), copiedResetMs);
    });
  }

  return (
    <If
      when={prepared().files.length > 0}
      else={
        <View
          testID={`${skin.testPrefix}-diff-fallback`}
          style={diffContainerStyle()}
        >
          <If when={prepared().path}>
            {(path) => (
              <View style={skin.headerBarStyle()}>
                <TextEl variant="caption" tone="mutedInk" mono lines={1}>
                  {path()}
                </TextEl>
              </View>
            )}
          </If>
          <FallbackCodeBox skin={skin} raw={props.text} />
        </View>
      }
    >
      {(() => {
        const spec = () => prepared();
        const key = diffStateKey(props.meta, spec().path, spec().raw);
        const collapsed = props.state.diffCollapsed(key, spec().collapsed);
        const layout = props.state.diffLayout(key, spec().layout);
        const effectiveLayout = () => (skin.isPhone() ? "unified" : layout());
        const totalStats = () => ({
          added: spec().files.reduce((sum, f) => sum + f.added, 0),
          deleted: spec().files.reduce((sum, f) => sum + f.deleted, 0),
        });
        const headerTitle = () =>
          spec().files.length > 1
            ? uiText("diffFilesCount", { count: spec().files.length })
            : (spec().path ?? uiText("diffKind"));

        return (
          <View
            testID={`${skin.testPrefix}-diff-block`}
            style={diffContainerStyle()}
          >
            <View style={skin.headerBarStyle()}>
              <View style={{ ...row, gap: space[8], minWidth: 0, flex: 1 }}>
                <TextEl
                  variant="caption"
                  tone="ink"
                  weight={weight.strong}
                  mono
                  lines={1}
                  style={{ flexShrink: 1, minWidth: 0 }}
                >
                  {headerTitle()}
                </TextEl>
                <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                  <TextEl variant="caption" tone="green" mono tabular>
                    {`+${totalStats().added}`}
                  </TextEl>
                  <TextEl variant="caption" tone="red" mono tabular>
                    {`−${totalStats().deleted}`}
                  </TextEl>
                </View>
              </View>
              <TextSelectable.Provider value={false}>
                <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                  <If when={!skin.isPhone() && !collapsed()}>
                    <View
                      testID={`${skin.testPrefix}-diff-layout-toggle`}
                      role="button"
                      accessibilityLabel={
                        layout() === "split"
                          ? uiText("diffUnified")
                          : uiText("diffSplit")
                      }
                      onPress={() =>
                        layout.update((prev) =>
                          prev === "split" ? "unified" : "split",
                        )
                      }
                      hoverStyle={
                        canHover ? { backgroundColor: c().selected } : undefined
                      }
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        ...row,
                        height: control.sm,
                        paddingHorizontal: space[8],
                        borderRadius: skin.buttonRadius,
                        cursor: "pointer",
                      }}
                    >
                      <TextEl variant="caption" tone="muted">
                        {layout() === "split"
                          ? uiText("diffUnified")
                          : uiText("diffSplit")}
                      </TextEl>
                    </View>
                  </If>
                  <View
                    testID={`${skin.testPrefix}-diff-collapse-toggle`}
                    role="button"
                    accessibilityLabel={
                      collapsed()
                        ? uiText("diffExpand")
                        : uiText("diffCollapse")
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
                      borderRadius: skin.buttonRadius,
                      cursor: "pointer",
                    }}
                  >
                    <TextEl variant="caption" tone="muted">
                      {collapsed()
                        ? uiText("diffExpand")
                        : uiText("diffCollapse")}
                    </TextEl>
                  </View>
                  <View
                    testID={`${skin.testPrefix}-diff-copy-btn`}
                    role="button"
                    accessibilityLabel={uiText("copyDiff")}
                    onPress={() => handleCopy(spec().raw)}
                    hoverStyle={
                      canHover ? { backgroundColor: c().selected } : undefined
                    }
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      gap: space[4],
                      height: control.sm,
                      paddingHorizontal: space[8],
                      borderRadius: skin.buttonRadius,
                      cursor: "pointer",
                    }}
                  >
                    <IconEl
                      name={copied() ? "check" : "copy"}
                      tone={copied() ? "green" : "muted"}
                    />
                    <TextEl variant="caption" tone="muted">
                      {copied() ? uiText("copied") : uiText("copyAction")}
                    </TextEl>
                  </View>
                </View>
              </TextSelectable.Provider>
            </View>
            <If when={!collapsed()}>
              <View testID={`${skin.testPrefix}-diff-body`}>
                <Each
                  of={spec().files}
                  key={(file, idx) => `${idx}:${file.path ?? "file"}`}
                >
                  {(file, idx) => {
                    const isFileCollapsed = () => collapsedFiles().has(idx());
                    const viewTestID = () =>
                      idx() === 0
                        ? `${skin.testPrefix}-diff-view`
                        : `${skin.testPrefix}-diff-view-${idx()}`;
                    return (
                      <View>
                        <If when={spec().files.length > 1}>
                          <TextSelectable.Provider value={false}>
                            <View
                              role="button"
                              accessibilityLabel={
                                file().path ?? uiText("diffKind")
                              }
                              accessibilityState={{
                                expanded: !isFileCollapsed(),
                              }}
                              onPress={() => toggleFile(idx())}
                              hoverStyle={
                                canHover
                                  ? { backgroundColor: c().selectedSoft }
                                  : undefined
                              }
                              focusVisibleStyle={focusRing(c(), "inset")}
                              style={{
                                ...row,
                                justifyContent: "space-between",
                                gap: space[8],
                                paddingVertical: space[4],
                                paddingHorizontal: space[12],
                                borderTopWidth: idx() === 0 ? 0 : border.hair,
                                borderBottomWidth: border.hair,
                                borderColor: c().border,
                                backgroundColor: c().surface,
                                cursor: "pointer",
                              }}
                            >
                              <View
                                style={{
                                  ...row,
                                  gap: space[4],
                                  flex: 1,
                                  minWidth: 0,
                                }}
                              >
                                <TextEl variant="caption" tone="muted" mono>
                                  {isFileCollapsed() ? "▸" : "▾"}
                                </TextEl>
                                <TextEl
                                  variant="caption"
                                  tone="ink"
                                  mono
                                  lines={1}
                                  style={{ flexShrink: 1, minWidth: 0 }}
                                >
                                  {file().path ?? uiText("diffKind")}
                                </TextEl>
                              </View>
                              <View
                                style={{ ...row, gap: space[4], flexShrink: 0 }}
                              >
                                <TextEl
                                  variant="caption"
                                  tone="green"
                                  mono
                                  tabular
                                >
                                  {`+${file().added}`}
                                </TextEl>
                                <TextEl
                                  variant="caption"
                                  tone="red"
                                  mono
                                  tabular
                                >
                                  {`−${file().deleted}`}
                                </TextEl>
                              </View>
                            </View>
                          </TextSelectable.Provider>
                        </If>
                        <If when={!isFileCollapsed()}>
                          <If
                            when={
                              file().oldValue !== undefined &&
                              file().newValue !== undefined
                            }
                            else={
                              <View style={{ overflow: "hidden" }}>
                                <View
                                  style={
                                    file().clipLeadingEmptySeparator
                                      ? { marginTop: -diffRowHeight }
                                      : undefined
                                  }
                                >
                                  <DiffView
                                    testID={viewTestID()}
                                    patch={file().patch}
                                    language={file().path}
                                    layout={effectiveLayout()}
                                    indicators="classic"
                                    inline="wordAlt"
                                    lineHeight={diffRowHeight}
                                    fontFamily={skin.monoFont()}
                                    styles={skin.diffViewStyles()}
                                    renderSeparator={(sep) =>
                                      sep.first && !sep.header ? (
                                        <View />
                                      ) : (
                                        <View
                                          style={{
                                            flex: 1,
                                            flexDirection: "row",
                                            alignItems: "center",
                                            paddingHorizontal: space[8],
                                            backgroundColor: c().surface,
                                          }}
                                        >
                                          <TextEl
                                            variant="caption"
                                            tone="muted"
                                            mono
                                            lines={1}
                                          >
                                            {sep.header || `⋯ ${sep.lines}`}
                                          </TextEl>
                                        </View>
                                      )
                                    }
                                  />
                                </View>
                              </View>
                            }
                          >
                            <DiffView
                              testID={viewTestID()}
                              oldValue={file().oldValue}
                              newValue={file().newValue}
                              expandAll
                              language={file().path}
                              layout={effectiveLayout()}
                              indicators="classic"
                              inline="wordAlt"
                              lineHeight={diffRowHeight}
                              fontFamily={skin.monoFont()}
                              styles={skin.diffViewStyles()}
                            />
                          </If>
                        </If>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </View>
        );
      })()}
    </If>
  );
}

/** Shared responsive KPI / metrics card grid for ```` ```metrics ```` and ```` ```cards ```` fences. */
function SharedCardsBlock(props: {
  skin: MarkdownBlocksSkin;
  meta?: string;
  text: string;
  onDraft?: (text: string) => void;
}) {
  const c = colors();
  const inTab = InsideTabPanel();
  const { skin } = props;
  const TextEl = skin.renderText;
  const IconEl = skin.renderIcon;
  const parsed = computed(() => parseCardsSpec(props.meta, props.text));

  function renderCard(item: CardItem) {
    const toneStyle = skin.toneStyle(item.tone);
    return (
      <View
        testID={`${skin.testPrefix}-metric-card`}
        style={{
          flex: 1,
          minWidth: 0,
          ...skin.cardStyle(),
          paddingVertical: space[12],
          paddingHorizontal: skin.isPhone() ? space[12] : space[16],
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
            <TextEl
              variant="caption"
              tone="muted"
              weight={skin.cardLabelUppercase ? undefined : weight.medium}
              trackingCaps={skin.cardLabelUppercase}
              style={{
                flex: 1,
                minWidth: 0,
                ...(skin.cardLabelUppercase
                  ? { textTransform: "uppercase" as const }
                  : {}),
              }}
            >
              {item.label}
            </TextEl>
            <If when={item.delta}>
              {(delta) => (
                <View
                  style={{
                    paddingVertical: space[1],
                    paddingHorizontal: space[4],
                    borderRadius: skin.deltaRadius,
                    backgroundColor: toneStyle.bg,
                    ...(toneStyle.border
                      ? {
                          borderWidth: border.hair,
                          borderColor: toneStyle.border,
                        }
                      : {}),
                    flexShrink: 0,
                  }}
                >
                  <TextEl
                    variant="caption"
                    tone={toneStyle.fg}
                    weight={skin.cardLabelUppercase ? undefined : weight.medium}
                    mono
                    tabular
                  >
                    {delta()}
                  </TextEl>
                </View>
              )}
            </If>
          </View>
          <TextEl
            variant="title"
            tone="ink"
            weight={weight.strong}
            mono
            tabular
          >
            {item.value}
          </TextEl>
          <If when={item.detail}>
            {(detail) => (
              <TextEl variant="caption" tone="muted">
                {detail()}
              </TextEl>
            )}
          </If>
        </View>
        <If when={item.prompt && props.onDraft}>
          <TextSelectable.Provider value={false}>
            <View
              testID={`${skin.testPrefix}-card-prompt-btn`}
              role="button"
              accessibilityLabel={item.prompt}
              onPress={() => props.onDraft?.(item.prompt!)}
              hoverStyle={
                canHover
                  ? { backgroundColor: skin.promptButtonHoverBg() }
                  : undefined
              }
              focusVisibleStyle={focusRing(c(), "inset")}
              style={{
                ...row,
                alignSelf: "flex-start",
                gap: space[4],
                marginTop: space[4],
                cursor: "pointer",
                ...skin.promptButtonStyle(),
              }}
            >
              <TextEl
                variant="caption"
                tone={skin.promptButtonTone}
                weight={skin.cardLabelUppercase ? undefined : weight.medium}
              >
                {uiText("cardDraftPrompt")}
              </TextEl>
              <IconEl name="right" tone={skin.promptIconTone} />
            </View>
          </TextSelectable.Provider>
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
            <View
              testID={`${skin.testPrefix}-cards-error`}
              style={{
                ...skin.frameStyle(),
                marginVertical: inTab ? 0 : space[8],
              }}
            >
              <FallbackCodeBox
                skin={skin}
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
            testID={`${skin.testPrefix}-cards-streaming`}
            style={{
              ...skin.frameStyle(),
              marginVertical: inTab ? 0 : space[8],
              paddingVertical: space[12],
              paddingHorizontal: space[16],
              gap: space[8],
            }}
          >
            <TextEl variant="small" tone="muted">
              {uiText("cardsDrawing")}
            </TextEl>
            {skin.renderSkeleton({
              label: uiText("cardsDrawing"),
              height: skeletonBlockHeight,
            })}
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
          resolveCardColumns(spec.columns, spec.items.length, skin.isPhone());
        const cardRows = () => chunkItems(spec.items, cols());
        const gridGap = () => (skin.isPhone() ? space[8] : space[12]);
        return (
          <View
            testID={`${skin.testPrefix}-cards-block`}
            style={{
              alignSelf: "stretch",
              minWidth: 0,
              gap: gridGap(),
              marginVertical: inTab ? 0 : space[8],
            }}
          >
            <If when={spec.title}>
              {(title) => (
                <TextEl variant="small" tone="ink" weight={weight.strong}>
                  {title()}
                </TextEl>
              )}
            </If>
            <Each of={cardRows()} key={(_, rowIdx) => `row-${rowIdx}`}>
              {(items) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "stretch",
                    gap: gridGap(),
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

/** Shared `:::tabs` / `:::tab[Label]` container preserving selected tab across streaming updates. */
function SharedTabsBlock(props: {
  skin: MarkdownBlocksSkin;
  node: TextViewCustomNode;
  state: MarkdownBlockStateStore;
  renderNestedBlocks: (blocks: TextViewBlock[]) => JSX.Element;
}) {
  const inTab = InsideTabPanel();
  const { skin } = props;
  const panels = extractTabPanels(props.node.children, (index) =>
    uiText("tabUntitled", { index }),
  );
  const key = tabsStateKey(props.node);
  const active = props.state.tabIndex(key);
  const safeIndex = () =>
    panels.length === 0 ? 0 : Math.min(active(), panels.length - 1);

  if (panels.length === 0) return <View />;

  return (
    <View
      testID={`${skin.testPrefix}-tabs-block`}
      style={{
        ...skin.tabsFrameStyle(),
        marginVertical: inTab ? 0 : space[8],
      }}
    >
      {skin.renderTabStrip({
        panels,
        activeIndex: safeIndex,
        onChange: (next) => active.set(next),
      })}
      <InsideTabPanel.Provider value={true}>
        <View
          testID={`${skin.testPrefix}-tabs-panel`}
          style={skin.tabsPanelStyle()}
        >
          {props.renderNestedBlocks(panels[safeIndex()]?.children ?? [])}
        </View>
      </InsideTabPanel.Provider>
    </View>
  );
}

/** Dispatches custom Eta Markdown UI block nodes through a theme-specific skin. */
export function renderSharedMarkdownBlock(
  node: TextViewCustomNode,
  ctx: {
    skin: MarkdownBlocksSkin;
    state: MarkdownBlockStateStore;
    onDraft?: (text: string) => void;
    renderNestedBlocks: (blocks: TextViewBlock[]) => JSX.Element;
  },
): JSX.Element | undefined {
  switch (node.name) {
    case ETA_BLOCK_NAMES.plot:
      return (
        <SharedPlotBlock
          skin={ctx.skin}
          meta={node.attributes?.meta}
          text={node.text ?? ""}
          state={ctx.state}
        />
      );
    case ETA_BLOCK_NAMES.diff:
      return (
        <SharedDiffBlock
          skin={ctx.skin}
          meta={node.attributes?.meta}
          text={node.text ?? ""}
          state={ctx.state}
        />
      );
    case ETA_BLOCK_NAMES.metrics:
    case ETA_BLOCK_NAMES.cards:
      return (
        <SharedCardsBlock
          skin={ctx.skin}
          meta={node.attributes?.meta}
          text={node.text ?? ""}
          onDraft={ctx.onDraft}
        />
      );
    case ETA_BLOCK_NAMES.tabs:
      return (
        <SharedTabsBlock
          skin={ctx.skin}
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
