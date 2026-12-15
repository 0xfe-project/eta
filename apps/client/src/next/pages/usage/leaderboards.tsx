import type { RoutineSummary, UsageQueryResult } from "@eta/client-contracts";
import type { UsageChartMetric } from "../../../shared/usage-model";
import { signal, View } from "nsh";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { colors, nextElevation, row } from "../../../shared/theme";
import { avatar, opacity, radius, space, weight } from "../../../shared/tokens";
import { pctWidth } from "../../../shared/usage-format";
import { buildNextLeaderboardRows } from "../../../shared/usage-model";
import { NextText, SegControl, WinkfoldAvatar } from "../../ui";

type RightTab = "model" | "routine";

// design-value: concept v73 .lb-row is 116px name + 1fr bar + 68px value, track height 5px
const lbNameWidth = 128;
const lbValWidth = 68;
const lbTrackHeight = 4;

export function UsageLeaderboards(props: {
  report: UsageQueryResult;
  metric: UsageChartMetric;
  loading?: boolean;
  providerName: (id: string) => string;
}) {
  const host = useHost();
  const c = colors();
  const rightTab = signal<RightTab>("model");

  const routines = () => host.list<RoutineSummary>("routines");
  const agentName = (id: string) => host.agent(id)?.name;
  const routineName = (id: string) =>
    routines().find((entry) => entry.id === id)?.name;

  const agentRows = () =>
    buildNextLeaderboardRows({
      report: props.report,
      tab: "agents",
      metric: props.metric,
      agentName,
      routineName,
      providerName: props.providerName,
    });

  const rightRows = () =>
    buildNextLeaderboardRows({
      report: props.report,
      tab: rightTab() === "model" ? "models" : "routines",
      metric: props.metric,
      agentName,
      routineName,
      providerName: props.providerName,
    });

  const rightTabOptions = () =>
    [
      { value: "model" as const, label: uiText("usageTabModels") },
      { value: "routine" as const, label: uiText("usageRoutinesShort") },
    ] as const;

  const emptyMessage = () =>
    props.loading ? uiText("usageLoading") : uiText("usageEmptyWindow");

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
          ...nextElevation(c()).surfaceStyle,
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
            {uiText("usageByAgent")}
          </NextText>
          <NextText variant="caption" tone="faint" mono>
            {props.metric === "cost" ? "COST" : "TOKENS"}
          </NextText>
        </View>

        <If
          when={agentRows().length > 0}
          else={
            <NextText variant="small" tone="muted">
              {emptyMessage()}
            </NextText>
          }
        >
          <View style={{ gap: space[12] }}>
            <Each of={agentRows()} key={(item) => item.key}>
              {(item) => (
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
                      id={
                        item().key !== "__unassigned__" ? item().key : undefined
                      }
                      seed={
                        item().key === "__unassigned__"
                          ? "unassigned"
                          : undefined
                      }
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
                        width: pctWidth(item().barPct),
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
              )}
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
          ...nextElevation(c()).surfaceStyle,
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
              ? uiText("usageByModel")
              : uiText("usageByRoutine")}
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
              {emptyMessage()}
            </NextText>
          }
        >
          <View style={{ gap: space[12] }}>
            <Each of={rightRows()} key={(item) => item.key}>
              {(item) => (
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
                        width: pctWidth(item().barPct),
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
              )}
            </Each>
          </View>
        </If>
      </View>
    </View>
  );
}
