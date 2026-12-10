import type { UsageTotals, UsageWindow } from "@eta/client-contracts";
import { View } from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import { colors, row } from "../../../shared/theme";
import { radius, space, weight } from "../../../shared/tokens";
import {
  cacheHitRate,
  formatPct,
  formatTokens,
  formatUsd,
  percentDelta,
} from "../../../shared/usage-format";
import { NextText } from "../../ui";

export function UsageKpiStrip(props: {
  window: UsageWindow;
  totals: UsageTotals;
  priorTotals: UsageTotals | null;
}) {
  const c = colors();
  const isZh = () => formatLocale().startsWith("zh");

  const hasPrior = () =>
    (props.window === "24h" || props.window === "7d") &&
    props.priorTotals !== null;

  const costDeltaText = () => {
    if (hasPrior()) {
      const delta = percentDelta(props.totals.cost, props.priorTotals!.cost);
      if (delta !== null) {
        const sign = delta >= 0 ? "+" : "";
        return isZh()
          ? `${sign}${delta.toFixed(1)}% 较上期`
          : `${sign}${delta.toFixed(1)}% vs prior`;
      }
    }
    const avg =
      props.totals.requests > 0
        ? formatUsd(props.totals.cost / props.totals.requests)
        : "—";
    return uiText("usageKpiAvgPerReq", { cost: avg });
  };

  const cards = () => [
    {
      key: "cost",
      label: isZh() ? "总费用" : uiText("usageKpiCost"),
      value: formatUsd(props.totals.cost),
      sub: costDeltaText(),
    },
    {
      key: "input",
      label: isZh() ? "输入 Token" : uiText("usageInput"),
      value: formatTokens(props.totals.input),
      sub: isZh() ? "含上下文与工具结果" : "Context & tool results",
    },
    {
      key: "output",
      label: isZh() ? "输出 Token" : uiText("usageOutput"),
      value: formatTokens(props.totals.output),
      sub: isZh() ? "生成回复与代码" : "Replies & code",
    },
    {
      key: "cache",
      label: isZh() ? "缓存命中" : uiText("usageKpiCacheHit"),
      value: formatPct(cacheHitRate(props.totals)),
      sub: `Prompt Cache · ${formatTokens(props.totals.cacheRead)}`,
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
              backgroundColor: c().surface,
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
