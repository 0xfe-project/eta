import type { UsageTotals, UsageWindow } from "@eta/client-contracts";
import type { Layout } from "../../components";
import type { EstimatedUsageCosts } from "../../shared/usage-model";
import { View } from "nsh";
import { colors, Label, row } from "../../components";
import { space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import {
  computeKpiMetrics,
  formatEstimatedCost,
} from "../../shared/usage-model";
import {
  chunkRows,
  formatInt,
  formatPct,
  formatReportedTokens,
} from "./format";

export function KpiStrip(props: {
  layout: Layout;
  window: UsageWindow;
  totals: UsageTotals;
  priorTotals: UsageTotals | null;
  estimatedCosts?: EstimatedUsageCosts;
}) {
  const c = colors();
  const metrics = () =>
    computeKpiMetrics(
      props.window,
      props.totals,
      props.priorTotals,
      props.estimatedCosts,
    );

  const costCell = () => {
    const est = props.estimatedCosts;
    if (est) {
      if (est.totalCost !== null && (est.hasCatalog || props.totals.cost > 0)) {
        return [
          {
            key: "cost",
            label: uiText("usageKpiCost"),
            value: formatEstimatedCost(est.totalCost),
            delta: metrics().costDelta,
            deltaSuffix: "%",
            sub: uiText("usageKpiAvgPerReq", { cost: metrics().avgCostText }),
          },
        ];
      }
      if (est.hasCatalog && props.totals.requests > 0) {
        return [
          {
            key: "cost",
            label: uiText("usageKpiCost"),
            value: formatEstimatedCost(null),
            delta: null,
            deltaSuffix: "%",
            sub: uiText("usageKpiAvgPerReq", { cost: metrics().avgCostText }),
          },
        ];
      }
      return [];
    }
    return props.totals.cost > 0
      ? [
          {
            key: "cost",
            label: uiText("usageKpiCost"),
            value: formatEstimatedCost(props.totals.cost),
            delta: metrics().costDelta,
            deltaSuffix: "%",
            sub: uiText("usageKpiAvgPerReq", { cost: metrics().avgCostText }),
          },
        ]
      : [];
  };

  const cells = (): KpiItem[] => [
    ...costCell(),
    {
      key: "tokens",
      label: uiText("usageKpiTotalTokens"),
      value: formatReportedTokens(props.totals.total, props.totals),
      delta: metrics().totalDelta,
      deltaSuffix: "%",
      sub: uiText("usageKpiTokenSplit", {
        input: formatReportedTokens(props.totals.input, props.totals),
        output: formatReportedTokens(props.totals.output, props.totals),
        cache: formatReportedTokens(
          props.totals.cacheRead + props.totals.cacheWrite,
          props.totals,
        ),
      }),
    },
    {
      key: "cache",
      label: uiText("usageKpiCacheHit"),
      value: formatPct(metrics().hitRate),
      delta: metrics().hitDelta,
      deltaSuffix: "pp",
      sub: uiText("usageKpiCacheSplit", {
        read: formatReportedTokens(props.totals.cacheRead, props.totals),
        write: formatReportedTokens(props.totals.cacheWrite, props.totals),
      }),
    },
    {
      key: "requests",
      label: uiText("usageKpiRequests"),
      value: formatInt(props.totals.requests),
      delta: metrics().reqDelta,
      deltaSuffix: "%",
      sub: uiText("usageKpiReqSplit", {
        failed: formatInt(props.totals.failed),
        rate: formatPct(metrics().successRate),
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
