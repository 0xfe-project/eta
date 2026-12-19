import type { RoutineSummary, RunListing } from "@eta/client-contracts";
import { signal, View } from "nsh";
import { uiText } from "../../../i18n";
import {
  formatRunDuration,
  formatRunStamp,
  runHeadline,
  runIsOk,
} from "../../../shared/routines/automations";
import { colors, focusRing, row } from "../../../shared/theme";
import { border, control, radius, space, weight } from "../../../shared/tokens";
import { NextEmptyState, NextSelect, NextText } from "../../ui";
import { StatusDot } from "./automations-controls";

export type RunsStatusFilter = "all" | "failed" | "running" | "skipped";

interface FeedItem {
  routine: RoutineSummary;
  run: RunListing;
}

interface DayGroup {
  key: "today" | "yesterday" | "earlier";
  label: string;
  items: FeedItem[];
}

const routineFilterWidth = 188;
const maxFeedWidth = 880;
const feedRowHeight = 44;
const routineNameColWidth = 168;
const sourceColWidth = 76;
const timeColWidth = 128;

function dayBucket(startedAt: number, now: number): DayGroup["key"] {
  const startOf = (ts: number) => {
    const d = new Date(ts);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const todayStart = startOf(now);
  const runDayStart = startOf(startedAt);
  if (runDayStart >= todayStart) return "today";
  if (runDayStart >= todayStart - 86_400_000) return "yesterday";
  return "earlier";
}

function runSourceLabel(routine: RoutineSummary, run: RunListing): string {
  if (run.startedBy === "user") return uiText("autoRunSourceManual");
  if (run.startedBy === "trigger") {
    return routine.trigger?.provider || uiText("autoRunSourceTrigger");
  }
  return uiText("autoRunSourceSchedule");
}

function statusDotTone(
  status: RunListing["status"],
): "green" | "blue" | "red" | "strong" {
  if (status === "failed") return "red";
  if (status === "running") return "blue";
  if (runIsOk(status)) return "green";
  return "strong";
}

export function RunsFeedView(props: {
  routines: readonly RoutineSummary[];
  phone?: boolean;
  onSelectRun: (routine: RoutineSummary, runId: string) => void;
}) {
  const c = colors();
  const statusFilter = signal<RunsStatusFilter>("all");
  const routineFilter = signal<string>("__all__");

  const filterOptions: { key: RunsStatusFilter; label: () => string }[] = [
    { key: "all", label: () => uiText("autoRunsFilterAll") },
    { key: "failed", label: () => uiText("autoRunsFilterFailed") },
    { key: "running", label: () => uiText("autoRunsFilterRunning") },
    { key: "skipped", label: () => uiText("autoRunsFilterSkipped") },
  ];

  const routineOptions = () => [
    { value: "__all__", label: uiText("autoRunsAllRoutines") },
    ...props.routines.map((r) => ({ value: r.id, label: r.name })),
  ];

  const allItems = (): FeedItem[] => {
    const out: FeedItem[] = [];
    for (const routine of props.routines) {
      if (routineFilter() !== "__all__" && routine.id !== routineFilter()) {
        continue;
      }
      for (const run of routine.runs) {
        const f = statusFilter();
        if (f !== "all" && run.status !== f) continue;
        out.push({ routine, run });
      }
    }
    out.sort((a, b) => b.run.startedAt - a.run.startedAt);
    return out;
  };

  const groups = (): DayGroup[] => {
    const now = Date.now();
    const map: Record<DayGroup["key"], FeedItem[]> = {
      today: [],
      yesterday: [],
      earlier: [],
    };
    for (const item of allItems()) {
      map[dayBucket(item.run.startedAt, now)].push(item);
    }
    const ordered: { key: DayGroup["key"]; label: string }[] = [
      { key: "today", label: uiText("autoDayToday") },
      { key: "yesterday", label: uiText("autoDayYesterday") },
      { key: "earlier", label: uiText("autoDayEarlier") },
    ];
    return ordered
      .filter((entry) => map[entry.key].length > 0)
      .map((entry) => ({
        key: entry.key,
        label: entry.label,
        items: map[entry.key],
      }));
  };

  return (
    <View
      testID="next-auto-runs-view"
      style={{
        width: "100%",
        maxWidth: maxFeedWidth,
        gap: space[16],
      }}
    >
      {/* Minimal 28px filter bar */}
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          gap: space[12],
          flexWrap: "wrap",
          minHeight: control.md,
        }}
      >
        <View
          role="tablist"
          accessibilityLabel={uiText("autoTabRuns")}
          style={{ ...row, gap: space[4], flexWrap: "wrap" }}
        >
          <Each of={filterOptions} key={(opt) => opt.key}>
            {(opt) => {
              const active = () => statusFilter() === opt().key;
              return (
                <View
                  testID={`next-auto-runs-filter-${opt().key}`}
                  role="tab"
                  accessibilityLabel={opt().label()}
                  accessibilityState={{ selected: active() }}
                  onPress={() => statusFilter.set(opt().key)}
                  hoverStyle={
                    active() ? undefined : { backgroundColor: c().selectedSoft }
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    backgroundColor: active() ? c().selected : "transparent",
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="caption"
                    tone={active() ? "ink" : "muted"}
                    weight={active() ? weight.strong : weight.medium}
                    lines={1}
                  >
                    {opt().label()}
                  </NextText>
                </View>
              );
            }}
          </Each>
        </View>

        <View
          style={{
            width: props.phone ? "100%" : routineFilterWidth,
            flexShrink: 0,
          }}
        >
          <NextSelect
            testID="next-auto-runs-routine-filter"
            label={uiText("autoRunsAllRoutines")}
            fullWidth
            value={routineFilter()}
            options={routineOptions()}
            onChange={(value) => routineFilter.set(value)}
          />
        </View>
      </View>

      <If
        when={groups().length > 0}
        else={
          <NextEmptyState
            testID="next-auto-runs-empty"
            size="page"
            loading={null}
            empty={{
              icon: "routines",
              title: uiText("autoRunsEmptyTitle"),
              description: uiText("autoRunsEmptyBody"),
            }}
          />
        }
      >
        <View style={{ gap: space[20] }}>
          <Each of={groups()} key={(group) => group.key}>
            {(group) => (
              <View
                testID={`next-auto-runs-group-${group().key}`}
                style={{ gap: space[4] }}
              >
                <View style={{ paddingHorizontal: space[4] }}>
                  <NextText
                    variant="caption"
                    tone="faint"
                    weight={weight.strong}
                    tracking="caps"
                    mono
                  >
                    {group().label}
                  </NextText>
                </View>

                <View
                  style={{
                    backgroundColor: c().canvas,
                    borderWidth: border.hair,
                    borderColor: c().border,
                    borderRadius: radius.lg,
                    borderCurve: "continuous",
                    overflow: "hidden",
                  }}
                >
                  <Each
                    of={group().items.map((item, idx) => ({ item, idx }))}
                    key={(entry) =>
                      `${entry.item.routine.id}:${entry.item.run.id}`
                    }
                  >
                    {(entry) => {
                      const routine = () => entry().item.routine;
                      const run = () => entry().item.run;
                      const isFirst = () => entry().idx === 0;
                      const failed = () => run().status === "failed";
                      const running = () => run().status === "running";
                      return (
                        <View
                          testID={`next-auto-run-feed-row-${run().id}`}
                          role="button"
                          accessibilityLabel={`${routine().name} ${runHeadline(run())}`}
                          onPress={() => props.onSelectRun(routine(), run().id)}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          focusVisibleStyle={focusRing(c(), "inset")}
                          style={{
                            ...(props.phone
                              ? {
                                  paddingVertical: space[12],
                                  paddingHorizontal: space[12],
                                  gap: space[4],
                                }
                              : {
                                  ...row,
                                  minHeight: feedRowHeight,
                                  paddingHorizontal: space[16],
                                  gap: space[12],
                                }),
                            borderTopWidth: isFirst() ? 0 : border.hair,
                            borderTopColor: c().border,
                            cursor: "pointer",
                          }}
                        >
                          <If
                            when={props.phone}
                            else={
                              <>
                                <StatusDot tone={statusDotTone(run().status)} />
                                <View
                                  style={{
                                    width: routineNameColWidth,
                                    flexShrink: 0,
                                  }}
                                >
                                  <NextText
                                    variant="small"
                                    tone="ink"
                                    weight={weight.strong}
                                    lines={1}
                                  >
                                    {routine().name}
                                  </NextText>
                                </View>
                                <NextText
                                  variant="small"
                                  tone={
                                    failed()
                                      ? "red"
                                      : running()
                                        ? "blue"
                                        : "muted"
                                  }
                                  lines={1}
                                  style={{ flex: 1, minWidth: 0 }}
                                >
                                  {runHeadline(run())}
                                </NextText>
                                <View
                                  style={{
                                    width: sourceColWidth,
                                    flexShrink: 0,
                                    alignItems: "flex-end",
                                  }}
                                >
                                  <NextText
                                    variant="caption"
                                    tone="faint"
                                    mono
                                    lines={1}
                                  >
                                    {runSourceLabel(routine(), run())}
                                  </NextText>
                                </View>
                                <View
                                  style={{
                                    width: timeColWidth,
                                    flexShrink: 0,
                                    alignItems: "flex-end",
                                  }}
                                >
                                  <NextText
                                    variant="caption"
                                    tone={failed() ? "red" : "faint"}
                                    mono
                                    tabular
                                    lines={1}
                                  >
                                    {[
                                      formatRunDuration(run()),
                                      formatRunStamp(run().startedAt),
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </NextText>
                                </View>
                              </>
                            }
                          >
                            <View
                              style={{
                                ...row,
                                justifyContent: "space-between",
                                gap: space[8],
                              }}
                            >
                              <View
                                style={{
                                  ...row,
                                  gap: space[8],
                                  flex: 1,
                                  minWidth: 0,
                                }}
                              >
                                <StatusDot tone={statusDotTone(run().status)} />
                                <NextText
                                  variant="small"
                                  tone="ink"
                                  weight={weight.strong}
                                  lines={1}
                                >
                                  {routine().name}
                                </NextText>
                              </View>
                              <NextText
                                variant="caption"
                                tone="faint"
                                mono
                                tabular
                                lines={1}
                              >
                                {formatRunStamp(run().startedAt)}
                              </NextText>
                            </View>
                            <NextText
                              variant="caption"
                              tone={
                                failed() ? "red" : running() ? "blue" : "muted"
                              }
                              lines={1}
                            >
                              {[
                                runHeadline(run()),
                                runSourceLabel(routine(), run()),
                                formatRunDuration(run()),
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </NextText>
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}
