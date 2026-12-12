import type { UsageTotals, UsageWindow } from "@eta/client-contracts";
import { View } from "nsh";
import { uiText } from "../../../i18n";
import { colors, nextElevation, row } from "../../../shared/theme";
import { radius, space, weight } from "../../../shared/tokens";
import {
  formatInt,
  formatPct,
  formatReportedTokens,
  formatUsd,
} from "../../../shared/usage-format";
import { computeKpiMetrics } from "../../../shared/usage-model";
import { NextText } from "../../ui";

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
}) {
  const c = colors();
  const metrics = () =>
    computeKpiMetrics(props.window, props.totals, props.priorTotals);

  const costSub = () => {
    const delta = metrics().costDelta;
    if (delta !== null) return formatDeltaText(delta, "%");
    return uiText("usageKpiAvgPerReq", { cost: metrics().avgCostText });
  };

  const inputSub = () => {
    const delta = metrics().inputDelta;
    if (delta !== null) return formatDeltaText(delta, "%");
    return uiText("usageTokensCount", {
      count: formatReportedTokens(props.totals.total, props.totals),
    });
  };

  const outputSub = () => {
    const delta = metrics().outputDelta;
    if (delta !== null) return formatDeltaText(delta, "%");
    if (props.totals.failed > 0) {
      return uiText("usageKpiReqSplit", {
        failed: formatInt(props.totals.failed),
        rate: formatPct(metrics().successRate),
      });
    }
    return uiText("usageReqCount", {
      count: formatInt(props.totals.requests),
    });
  };

  const cacheSub = () =>
    uiText("usageKpiCacheSplit", {
      read: formatReportedTokens(props.totals.cacheRead, props.totals),
      write: formatReportedTokens(props.totals.cacheWrite, props.totals),
    });

  const cards = () => [
    {
      key: "cost",
      label: uiText("usageTotalCost"),
      value: formatUsd(props.totals.cost),
      sub: costSub(),
    },
    {
      key: "input",
      label: uiText("usageInputTokens"),
      value: formatReportedTokens(props.totals.input, props.totals),
      sub: inputSub(),
    },
    {
      key: "output",
      label: uiText("usageOutputTokens"),
      value: formatReportedTokens(props.totals.output, props.totals),
      sub: outputSub(),
    },
    {
      key: "cache",
      label: uiText("usageCacheHitShort"),
      value: formatPct(metrics().hitRate),
      sub: cacheSub(),
    },
  ];

  return (
    <View
      testID="next-usage-kpi-strip"
      style={{ ...row, alignItems: "stretch", gap: space[12] }}
    >
      <Each of={cards()} key={(card) => card.key}>
        {(card) => (
          <View
            style={{
              flex: 1,
              flexBasis: 0,
              minWidth: 0,
              ...nextElevation(c()).surfaceStyle,
              borderRadius: radius.lg,
              paddingVertical: space[12],
              paddingHorizontal: space[16],
              gap: space[4],
            }}
          >
            <NextText variant="caption" tone="muted" weight={weight.medium}>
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
            <NextText variant="caption" tone="faint" mono tabular lines={1}>
              {card().sub}
            </NextText>
          </View>
        )}
      </Each>
    </View>
  );
}
