import type { RoutineSummary, UsageQueryResult } from "@eta/client-contracts";
import type { UsageMetric } from "./daily-trend";
import { signal, View } from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { colors, row } from "../../../shared/theme";
import { avatar, opacity, radius, space, weight } from "../../../shared/tokens";
import {
  formatTokens,
  formatUsd,
  pctWidth,
} from "../../../shared/usage-format";
import { NextText, SegControl, WinkfoldAvatar } from "../../ui";

type RightTab = "model" | "routine";

// design-value: concept v73 .lb-row is 116px name + 1fr bar + 68px value, track height 5px
const lbNameWidth = 128;
const lbValWidth = 68;
const lbTrackHeight = 4;
const maxLeaderboardRows = 8;

interface BoardRow {
  key: string;
  label: string;
  seed?: string;
  value: number;
  formatted: string;
}

export function UsageLeaderboards(props: {
  report: UsageQueryResult;
  metric: UsageMetric;
}) {
  const host = useHost();
  const c = colors();
  const isZh = () => formatLocale().startsWith("zh");
  const rightTab = signal<RightTab>("model");

  const routines = () => host.list<RoutineSummary>("routines");

  const formatMetric = (cost: number, total: number) =>
    props.metric === "cost" ? formatUsd(cost) : formatTokens(total);
  const pickValue = (cost: number, total: number) =>
    props.metric === "cost" ? cost : total;

  const agentRows = (): BoardRow[] =>
    props.report.agents
      .map((item) => {
        const agent = item.agentId ? host.agent(item.agentId) : undefined;
        const name = item.agentId
          ? (agent?.name ?? item.agentId)
          : uiText("usageUnassignedSession");
        return {
          key: item.agentId ?? "__unassigned__",
          label: name,
          seed: agent?.name ?? item.agentId ?? "unassigned",
          value: pickValue(item.cost, item.total),
          formatted: formatMetric(item.cost, item.total),
        };
      })
      .sort((a, b) => b.value - a.value)
      .slice(0, maxLeaderboardRows);

  const modelRows = (): BoardRow[] =>
    props.report.models
      .map((item) => ({
        key: `${item.provider}:${item.model}`,
        label: item.model,
        value: pickValue(item.cost, item.total),
        formatted: formatMetric(item.cost, item.total),
      }))
      .sort((a, b) => b.value - a.value)
      .slice(0, maxLeaderboardRows);

  const routineRows = (): BoardRow[] =>
    props.report.routines
      .map((item) => {
        const routine = routines().find((entry) => entry.id === item.routineId);
        return {
          key: item.routineId,
          label: routine?.name ?? item.routineId,
          value: pickValue(item.cost, item.total),
          formatted: formatMetric(item.cost, item.total),
        };
      })
      .sort((a, b) => b.value - a.value)
      .slice(0, maxLeaderboardRows);

  const rightRows = () =>
    rightTab() === "model" ? modelRows() : routineRows();

  const maxOf = (rows: readonly BoardRow[]) =>
    Math.max(0.0001, ...rows.map((r) => r.value));

  const rightTabOptions = () =>
    [
      { value: "model" as const, label: isZh() ? "模型" : "Models" },
      { value: "routine" as const, label: isZh() ? "自动化" : "Routines" },
    ] as const;

  return (
    <View
      testID="next-usage-leaderboards"
      style={{ ...row, alignItems: "stretch", gap: space[12] }}
    >
      {/* Left: By Agent */}
      <View
        style={{
          flex: 1,
          flexBasis: 0,
          minWidth: 0,
          backgroundColor: c().surface,
          borderRadius: radius.lg,
          paddingVertical: space[16],
          paddingHorizontal: space[16],
          gap: space[12],
        }}
      >
        <View
          style={{ ...row, justifyContent: "space-between", gap: space[8] }}
        >
          <NextText variant="small" weight={weight.strong}>
            {isZh() ? "按智能体" : "By Agent"}
          </NextText>
          <NextText variant="caption" tone="faint" mono>
            {props.metric === "cost" ? "COST" : "TOKENS"}
          </NextText>
        </View>

        <If
          when={agentRows().length > 0}
          else={
            <NextText variant="small" tone="muted">
              {uiText("usageEmptyWindow")}
            </NextText>
          }
        >
          <View style={{ gap: space[12] }}>
            <Each of={agentRows()} key={(item) => item.key}>
              {(item) => {
                const pct = () => (item().value / maxOf(agentRows())) * 100;
                return (
                  <View style={{ ...row, gap: space[12] }}>
                    <View
                      style={{
                        ...row,
                        width: lbNameWidth,
                        gap: space[8],
                        flexShrink: 0,
                        minWidth: 0,
                      }}
                    >
                      <WinkfoldAvatar
                        seed={item().seed ?? item().label}
                        size={avatar.sm}
                      />
                      <NextText
                        variant="small"
                        weight={weight.medium}
                        lines={1}
                        style={{ flex: 1, minWidth: 0 }}
                      >
                        {item().label}
                      </NextText>
                    </View>
                    <View
                      style={{
                        flex: 1,
                        height: lbTrackHeight,
                        borderRadius: radius.sm,
                        backgroundColor: c().selected,
                        overflow: "hidden",
                      }}
                    >
                      <View
                        style={{
                          height: "100%",
                          width: pctWidth(pct()),
                          borderRadius: radius.sm,
                          backgroundColor: c().ink,
                          opacity: opacity.muted,
                        }}
                      />
                    </View>
                    <NextText
                      variant="small"
                      tone="mutedInk"
                      mono
                      tabular
                      lines={1}
                      style={{
                        width: lbValWidth,
                        textAlign: "right",
                        flexShrink: 0,
                      }}
                    >
                      {item().formatted}
                    </NextText>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>

      {/* Right: By Model / By Routine */}
      <View
        style={{
          flex: 1,
          flexBasis: 0,
          minWidth: 0,
          backgroundColor: c().surface,
          borderRadius: radius.lg,
          paddingVertical: space[16],
          paddingHorizontal: space[16],
          gap: space[12],
        }}
      >
        <View
          style={{ ...row, justifyContent: "space-between", gap: space[8] }}
        >
          <NextText variant="small" weight={weight.strong}>
            {rightTab() === "model"
              ? isZh()
                ? "按模型"
                : "By Model"
              : isZh()
                ? "按自动化"
                : "By Routine"}
          </NextText>
          <SegControl
            testID="next-usage-lb-seg"
            value={rightTab()}
            options={rightTabOptions()}
            onChange={rightTab.set}
          />
        </View>

        <If
          when={rightRows().length > 0}
          else={
            <NextText variant="small" tone="muted">
              {uiText("usageEmptyWindow")}
            </NextText>
          }
        >
          <View style={{ gap: space[12] }}>
            <Each of={rightRows()} key={(item) => item.key}>
              {(item) => {
                const pct = () => (item().value / maxOf(rightRows())) * 100;
                return (
                  <View style={{ ...row, gap: space[12] }}>
                    <NextText
                      variant="small"
                      mono={rightTab() === "model"}
                      lines={1}
                      style={{
                        width: lbNameWidth,
                        flexShrink: 0,
                      }}
                    >
                      {item().label}
                    </NextText>
                    <View
                      style={{
                        flex: 1,
                        height: lbTrackHeight,
                        borderRadius: radius.sm,
                        backgroundColor: c().selected,
                        overflow: "hidden",
                      }}
                    >
                      <View
                        style={{
                          height: "100%",
                          width: pctWidth(pct()),
                          borderRadius: radius.sm,
                          backgroundColor: c().blue,
                          opacity: opacity.muted,
                        }}
                      />
                    </View>
                    <NextText
                      variant="small"
                      tone="mutedInk"
                      mono
                      tabular
                      lines={1}
                      style={{
                        width: lbValWidth,
                        textAlign: "right",
                        flexShrink: 0,
                      }}
                    >
                      {item().formatted}
                    </NextText>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>
    </View>
  );
}
