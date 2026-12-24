import type { UsageTotals, UsageWindow } from "@eta/client-contracts";
import type { EstimatedUsageCosts } from "../../../shared/usage-model";
import { signal, View, windowSize } from "nsh";
import { uiText } from "../../../i18n";
import { colors, nextElevation, row } from "../../../shared/theme";
import { radius, space, weight } from "../../../shared/tokens";
import {
  formatInt,
  formatPct,
  formatReportedTokens,
} from "../../../shared/usage-format";
import {
  computeKpiMetrics,
  formatEstimatedCost,
} from "../../../shared/usage-model";
import { NextText } from "../../ui";

/** Narrower than this, a cost in the thousands no longer fits a quarter of the strip. */
const oneRowMinWidth = 640;

function formatDeltaText(delta: number, suffix: "%" | "pp"): string {
  const sign = delta >= 0 ? "+" : "";
  return uiText("usageVsPrior", {
    delta: `${sign}${delta.toFixed(1)}${suffix}`,
  });
}

export function UsageKpiStrip(props: {
  window: UsageWindow;
  totals: UsageTotals;
  priorTotals: UsageTotals | null;
  estimatedCosts?: EstimatedUsageCosts;
}) {
  const c = colors();
  /** The strip's own width: beside the sidebar it is far narrower than the window. */
  const width = signal(windowSize().width);
  const twoRows = () => width() < oneRowMinWidth;
  const metrics = () =>
    computeKpiMetrics(
      props.window,
      props.totals,
      props.priorTotals,
      props.estimatedCosts,
    );

  const costSub = () => {
    const delta = metrics().costDelta;
    if (delta !== null) return formatDeltaText(delta, "%");
    return uiText("usageKpiAvgPerReq", { cost: metrics().avgCostText });
  };

  const totalTokensSub = () => {
    const delta = metrics().totalDelta;
    if (delta !== null) return formatDeltaText(delta, "%");
    return uiText("usageKpiTokenSplit", {
      input: formatReportedTokens(props.totals.input, props.totals),
      output: formatReportedTokens(props.totals.output, props.totals),
      cache: formatReportedTokens(
        props.totals.cacheRead + props.totals.cacheWrite,
        props.totals,
      ),
    });
  };

  const cacheSub = () => {
    const delta = metrics().hitDelta;
    if (delta !== null) return formatDeltaText(delta, "pp");
    return uiText("usageKpiCacheSplit", {
      read: formatReportedTokens(props.totals.cacheRead, props.totals),
      write: formatReportedTokens(props.totals.cacheWrite, props.totals),
    });
  };

  const requestsSub = () => {
    if (props.totals.failed > 0) {
      return uiText("usageKpiReqSplit", {
        failed: formatInt(props.totals.failed),
        rate: formatPct(metrics().successRate),
      });
    }
    const delta = metrics().reqDelta;
    if (delta !== null) return formatDeltaText(delta, "%");
    return uiText("usageReqCount", {
      count: formatInt(props.totals.requests),
    });
  };

  const costValueText = () => {
    if (props.estimatedCosts) {
      return formatEstimatedCost(props.estimatedCosts.totalCost);
    }
    return props.totals.cost > 0
      ? formatEstimatedCost(props.totals.cost)
      : uiText("usageUnknownPrice");
  };

  const cards = () => [
    {
      key: "cost",
      label: uiText("usageTotalCost"),
      value: costValueText(),
      sub: costSub(),
      subTone: "faint" as const,
    },
    {
      key: "tokens",
      label: uiText("usageKpiTotalTokens"),
      value: formatReportedTokens(props.totals.total, props.totals),
      sub: totalTokensSub(),
      subTone: "faint" as const,
    },
    {
      key: "cache",
      label: uiText("usageCacheHitShort"),
      value: formatPct(metrics().hitRate),
      sub: cacheSub(),
      subTone: "faint" as const,
    },
    {
      key: "requests",
      label: uiText("usageKpiRequests"),
      value: formatInt(props.totals.requests),
      sub: requestsSub(),
      subTone: props.totals.failed > 0 ? ("red" as const) : ("faint" as const),
    },
  ];

  const cardRows = () =>
    twoRows() ? [cards().slice(0, 2), cards().slice(2, 4)] : [cards()];

  return (
    <View
      testID="next-usage-kpi-strip"
      onLayout={({ bounds }) => width.set(bounds.size.width)}
      style={{ gap: space[12] }}
    >
      <Each of={cardRows()} key={(group) => group.map((g) => g.key).join("-")}>
        {(group) => (
          <View style={{ ...row, alignItems: "stretch", gap: space[12] }}>
            <Each of={group()} key={(card) => card.key}>
              {(card) => (
                <View
                  style={{
                    flex: 1,
                    flexBasis: 0,
                    minWidth: 0,
                    ...nextElevation(c()).surfaceStyle,
                    borderRadius: radius.lg,
                    paddingVertical: space[12],
                    paddingHorizontal: twoRows() ? space[12] : space[16],
                    gap: space[4],
                  }}
                >
                  <NextText
                    variant="caption"
                    tone="muted"
                    weight={weight.medium}
                  >
                    {card().label}
                  </NextText>
                  <NextText
                    variant="title"
                    weight={weight.strong}
                    mono
                    tabular
                    tracking="tight"
                    lines={1}
                  >
                    {card().value}
                  </NextText>
                  <NextText
                    variant="caption"
                    tone={card().subTone}
                    mono
                    tabular
                    lines={1}
                  >
                    {card().sub}
                  </NextText>
                </View>
              )}
            </Each>
          </View>
        )}
      </Each>
    </View>
  );
}
