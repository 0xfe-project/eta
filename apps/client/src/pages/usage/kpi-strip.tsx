import type { UsageTotals, UsageWindow } from "@eta/client-contracts";
import type { Layout } from "../../components";
import { View } from "nsh";
import { colors, Label, row } from "../../components";
import { space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import {
  chunkRows,
  formatInt,
  formatPct,
  formatTokens,
  formatUsd,
} from "./format";

function percentDelta(current: number, prior: number): number | null {
  return prior > 0 ? ((current - prior) / prior) * 100 : null;
}

function cacheHitRate(totals: UsageTotals): number {
  const denom = totals.input + totals.cacheRead + totals.cacheWrite;
  return denom > 0 ? (totals.cacheRead / denom) * 100 : 0;
}

export function KpiStrip(props: {
  layout: Layout;
  window: UsageWindow;
  totals: UsageTotals;
  priorTotals: UsageTotals | null;
}) {
  const c = colors();
  const hasPrior = () =>
    (props.window === "24h" || props.window === "7d") &&
    props.priorTotals !== null;

  const avgCostText = () =>
    props.totals.requests > 0
      ? formatUsd(props.totals.cost / props.totals.requests)
      : "—";
  const hitRate = () => cacheHitRate(props.totals);
  const successRate = () =>
    props.totals.requests > 0
      ? ((props.totals.requests - props.totals.failed) /
          props.totals.requests) *
        100
      : 100;

  const costDelta = () =>
    hasPrior()
      ? percentDelta(props.totals.cost, props.priorTotals!.cost)
      : null;
  const tokDelta = () =>
    hasPrior()
      ? percentDelta(props.totals.total, props.priorTotals!.total)
      : null;
  const hitDelta = () => {
    if (!hasPrior()) return null;
    const prev = props.priorTotals!;
    const prevDenom = prev.input + prev.cacheRead + prev.cacheWrite;
    if (prev.total <= 0 || prevDenom <= 0) return null;
    return hitRate() - cacheHitRate(prev);
  };
  const reqDelta = () =>
    hasPrior()
      ? percentDelta(props.totals.requests, props.priorTotals!.requests)
      : null;

  /** No price in the window (subscriptions and gateways report none): no $0.00 cell. */
  const costCell = () =>
    props.totals.cost > 0
      ? [
          {
            key: "cost",
            label: uiText("usageKpiCost"),
            value: formatUsd(props.totals.cost),
            delta: costDelta(),
            deltaSuffix: "%",
            sub: uiText("usageKpiAvgPerReq", { cost: avgCostText() }),
          },
        ]
      : [];

  const cells = (): KpiItem[] => [
    ...costCell(),
    {
      key: "tokens",
      label: uiText("usageKpiTotalTokens"),
      value: formatTokens(props.totals.total),
      delta: tokDelta(),
      deltaSuffix: "%",
      sub: uiText("usageKpiTokenSplit", {
        input: formatTokens(props.totals.input),
        output: formatTokens(props.totals.output),
        cache: formatTokens(props.totals.cacheRead + props.totals.cacheWrite),
      }),
    },
    {
      key: "cache",
      label: uiText("usageKpiCacheHit"),
      value: formatPct(hitRate()),
      delta: hitDelta(),
      deltaSuffix: "pp",
      sub: uiText("usageKpiCacheSplit", {
        read: formatTokens(props.totals.cacheRead),
        write: formatTokens(props.totals.cacheWrite),
      }),
    },
    {
      key: "requests",
      label: uiText("usageKpiRequests"),
      value: formatInt(props.totals.requests),
      delta: reqDelta(),
      deltaSuffix: "%",
      sub: uiText("usageKpiReqSplit", {
        failed: formatInt(props.totals.failed),
        rate: formatPct(successRate()),
      }),
    },
  ];

  return (
    <View
      accessibilityLabel={uiText("usageModelUsageHeading")}
      style={{
        borderWidth: 1,
        borderColor: c().border,
        backgroundColor: c().canvas,
      }}
    >
      <If
        when={props.layout === "desktop"}
        else={
          // Two to a row; a cell left alone takes the whole row.
          <View>
            <Each of={chunkRows(cells(), 2)} key={(pair) => pair[0]!.key}>
              {(pair, index) => (
                <View
                  style={{
                    ...row,
                    alignItems: "stretch",
                    borderTopWidth: index() === 0 ? 0 : 1,
                    borderColor: c().border,
                  }}
                >
                  <Each of={pair()} key={(item) => item.key}>
                    {(item, at) => (
                      <KpiCell
                        item={item()}
                        borderRight={at() < pair().length - 1}
                        phone={props.layout === "phone"}
                      />
                    )}
                  </Each>
                </View>
              )}
            </Each>
          </View>
        }
      >
        <View style={{ ...row, alignItems: "stretch" }}>
          <Each of={cells()} key={(item) => item.key}>
            {(item, at) => (
              <KpiCell item={item()} borderRight={at() < cells().length - 1} />
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

interface KpiItem {
  key: string;
  label: string;
  value: string;
  delta: number | null;
  deltaSuffix: string;
  sub: string;
}

function KpiCell(props: {
  item: KpiItem;
  borderRight?: boolean;
  phone?: boolean;
}) {
  const c = colors();
  return (
    <View
      style={{
        flex: 1,
        minWidth: 0,
        paddingHorizontal: props.phone ? space[12] : space[16],
        paddingVertical: space[12],
        gap: space[4],
        borderRightWidth: props.borderRight ? 1 : 0,
        borderColor: c().border,
      }}
    >
      <Label variant="caption" tone="muted" lines={1}>
        {props.item.label}
      </Label>
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          alignItems: "baseline",
          gap: space[8],
        }}
      >
        <Label
          variant="title"
          weight={weight.strong}
          mono
          tracking="tight"
          lines={1}
        >
          {props.item.value}
        </Label>
        <If when={props.item.delta !== null}>
          <DeltaChip
            value={props.item.delta!}
            suffix={props.item.deltaSuffix}
          />
        </If>
      </View>
      <Label variant="caption" tone="muted" mono lines={props.phone ? 2 : 1}>
        {props.item.sub}
      </Label>
    </View>
  );
}

function DeltaChip(props: { value: number; suffix: string }) {
  const c = colors();
  const up = () => props.value >= 0;
  const text = () =>
    `${up() ? "+" : ""}${props.value.toFixed(1)}${props.suffix}`;
  return (
    <View
      style={{
        paddingHorizontal: space[4],
        paddingVertical: 1,
        backgroundColor: up() ? c().blueFill : c().greenFill,
        flexShrink: 0,
      }}
    >
      <Label variant="caption" tone={up() ? "blue" : "green"} mono>
        {text()}
      </Label>
    </View>
  );
}
