import type { BriefView, RoutineSummary, RunView } from "@eta/client-contracts";
import type { RailRunItemVM } from "../../../shared/routines/spine";
import { effect, signal, View, windowSize } from "nsh";
import { PaneHandle } from "../../../app/split-pane";
import { uiText } from "../../../i18n";
import { useAgentMentions } from "../../../services/agent-mentions";
import { follow, useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import {
  fallbackInnerAvailableWidth,
  nextAutomationsRailLimits,
  nextAutomationsRailWidth,
} from "../../../shared/next-sidebar-width";
import {
  formatRunStamp,
  reportBody,
  routineTriggerObservation,
  runHeadline,
  runStatusBadge,
} from "../../../shared/routines/automations";
import {
  runStartedByLabel,
  triggerTargetLabel,
} from "../../../shared/routines/schedule";
import {
  buildSpineFromRun,
  formatStepDuration,
  groupRunsByDay,
  runDotToneOf,
} from "../../../shared/routines/spine";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../../shared/theme";
import { border, control, radius, space, weight } from "../../../shared/tokens";
import {
  KubaiIcon,
  NextBottomSheet,
  NextMarkdown,
  NextScroll,
  NextText,
} from "../../ui";
import { AutoButton, StatusDot } from "./automations-controls";
import { PipelineSpine } from "./pipeline-spine";

// design-value: Prototype v5 collapses run rail to .phone-run-picker below 768px
const phoneRailCollapseWidth = 768;
// design-value: Desktop vs Tablet breakpoint matching architecture plan (1200px)
const desktopRailThreshold = 1200;
// design-value: Prototype v5 .ed-wrap max-width is 680px
const editorialMaxWidth = 680;
// design-value: Prototype v5 .ed-wrap padding is 24px 36px 64px (Desktop), 20px 24px 64px (Tablet), 20px 18px 40px (Phone)
const editorialPadXDesktop = 36;
const editorialPadXTablet = 24;
const editorialPadXPhone = 18;
// design-value: Prototype v5 .rail-item horizontal padding is 10px
const railItemPadX = 10;
// design-value: Prototype v5 .rail-day top spacing is 14px
const railDayPadTop = 14;
const reportEmptyMinHeight = 240;
// design-value: Prototype v5 .brief-toggle / chevron size is 13px
const smallChevronSize = 13;

export function RuleReportView(props: {
  routine: RoutineSummary;
  initialRunId?: string;
  canRetry?: boolean;
  retrying?: boolean;
  phone?: boolean;
  onRetry?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const agentMentions = useAgentMentions();
  const target = () => `routines.${props.routine.id}`;
  follow(target);

  const selectedRunId = signal<string | undefined>(props.initialRunId);
  const briefExpanded = signal(false);
  const runPickerOpen = signal(false);

  const width = () => windowSize().width;
  const containerWidth = signal(0);
  const availableWidth = () =>
    containerWidth() > 0
      ? containerWidth()
      : fallbackInnerAvailableWidth(width());
  const collapseRail = () =>
    Boolean(props.phone) || width() < phoneRailCollapseWidth;
  const railLimits = () => nextAutomationsRailLimits(availableWidth(), width());
  const railWidth = () => nextAutomationsRailWidth(availableWidth(), width());

  const briefs = () => host.list<BriefView>(target(), "briefs");
  const currentBrief = () => briefs()[0];

  const fullRuns = () => host.list<RunView>(target(), "runs");
  const detailHere = () => host.section(target(), "runs") !== undefined;
  const runs = (): RunView[] => {
    const detailed = fullRuns();
    if (detailed.length > 0) return detailed;
    return props.routine.runs.map((item) => ({
      ...item,
      report: null,
      error: null,
      gateReason: null,
      steps: [],
      seenAt: null,
      feedback: [],
    }));
  };

  effect(() => {
    if (props.initialRunId) {
      selectedRunId.set(props.initialRunId);
    }
  });

  const selectedIdx = () => {
    const list = runs();
    if (list.length === 0) return 0;
    const currentId = selectedRunId();
    if (currentId) {
      const idx = list.findIndex((item) => item.id === currentId);
      if (idx >= 0) return idx;
    }
    return 0;
  };

  const activeRun = () => runs()[selectedIdx()];
  const dayGroups = () => groupRunsByDay(runs());
  const activeRunItem = (): RailRunItemVM<RunView> | undefined => {
    const current = activeRun();
    if (!current) return undefined;
    for (const group of dayGroups()) {
      const match = group.items.find((entry) => entry.id === current.id);
      if (match) return match;
    }
    return undefined;
  };

  const activeSpine = () => {
    const run = activeRun();
    return run ? buildSpineFromRun(run) : { items: [] };
  };

  const spineShowsError = () => {
    const run = activeRun();
    if (!run?.error?.trim()) return false;
    const normalized = run.error.trim();
    return activeSpine().items.some(
      (item) =>
        item.type === "step" &&
        item.step.status === "failed" &&
        item.step.error?.trim() === normalized,
    );
  };

  const markdownBody = () => {
    const run = activeRun();
    if (!run?.report?.trim()) return "";
    return reportBody(run).trim();
  };

  const errorBody = () => {
    const run = activeRun();
    if (!run) return "";
    if (run.error?.trim()) return problemText(run.error);
    if (run.status === "skipped") return uiText("theRoutineWasSkipped");
    return "";
  };

  const editorialPadX = () =>
    collapseRail()
      ? editorialPadXPhone
      : width() < desktopRailThreshold
        ? editorialPadXTablet
        : editorialPadXDesktop;

  const renderRunListItems = (onPicked?: () => void) => (
    <View style={{ gap: space[4] }}>
      <Each of={dayGroups()} key={(group) => group.key}>
        {(group) => (
          <View style={{ gap: space[2] }}>
            <View
              style={{
                paddingTop: railDayPadTop,
                paddingBottom: space[4],
                paddingHorizontal: railItemPadX,
              }}
            >
              <NextText variant="caption" tone="faint" weight={weight.medium}>
                {group().label}
              </NextText>
            </View>
            <Each of={group().items} key={(entry) => entry.id}>
              {(entry) => {
                const isSelected = () => entry().id === activeRun()?.id;
                return (
                  <View
                    testID={
                      onPicked
                        ? `next-auto-run-sheet-item-${entry().id}`
                        : `next-auto-run-rail-item-${entry().id}`
                    }
                    role="option"
                    accessibilityLabel={entry().pickerLabel}
                    accessibilityState={{ selected: isSelected() }}
                    onPress={() => {
                      selectedRunId.set(entry().id);
                      onPicked?.();
                    }}
                    hoverStyle={
                      isSelected()
                        ? undefined
                        : { backgroundColor: c().selectedSoft }
                    }
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      height: onPicked ? control.touch : control.lg,
                      paddingHorizontal: railItemPadX,
                      justifyContent: "space-between",
                      gap: space[8],
                      borderRadius: radius.md,
                      borderWidth: el().isDark ? border.hair : 0,
                      borderColor:
                        el().isDark && isSelected()
                          ? el().cardBorder
                          : "transparent",
                      backgroundColor: isSelected()
                        ? el().recessed
                        : "transparent",
                      ...(isSelected()
                        ? { boxShadow: [...el().shadow.btn] }
                        : {}),
                      cursor: "pointer",
                    }}
                  >
                    <View
                      style={{ ...row, gap: space[8], flex: 1, minWidth: 0 }}
                    >
                      <StatusDot tone={entry().dotTone} />
                      <NextText
                        variant="small"
                        tone="ink"
                        weight={isSelected() ? weight.medium : weight.regular}
                        mono
                        tabular
                        lines={1}
                      >
                        {onPicked ? entry().pickerLabel : entry().timeLabel}
                      </NextText>
                    </View>
                    <NextText
                      variant="caption"
                      tone="muted"
                      mono
                      tabular
                      lines={1}
                    >
                      {entry().durationLabel}
                    </NextText>
                  </View>
                );
              }}
            </Each>
          </View>
        )}
      </Each>
    </View>
  );

  return (
    <View
      testID="next-auto-report-view"
      onLayout={({ bounds }) => containerWidth.set(bounds.size.width)}
      style={{
        ...grow,
        width: "100%",
        backgroundColor: c().canvas,
        ...(collapseRail() ? {} : { ...row, alignItems: "stretch" }),
      }}
    >
      {/* Phone < 768px collapsed run picker bar */}
      <If when={collapseRail() && runs().length > 0}>
        <View
          testID="next-auto-phone-run-picker"
          role="button"
          accessibilityLabel={uiText("autoSelectRunTitle")}
          onPress={() => runPickerOpen.set(true)}
          hoverStyle={{ backgroundColor: c().selected }}
          focusVisibleStyle={focusRing(c(), "inset")}
          style={{
            ...row,
            justifyContent: "space-between",
            paddingVertical: space[12],
            paddingHorizontal: editorialPadXPhone,
            backgroundColor: el().recessed,
            flexShrink: 0,
            cursor: "pointer",
          }}
        >
          <View style={{ ...row, gap: space[8], minWidth: 0 }}>
            <StatusDot tone={activeRunItem()?.dotTone ?? "strong"} />
            <NextText
              variant="small"
              tone="ink"
              weight={weight.medium}
              mono
              tabular
              lines={1}
            >
              {activeRunItem()?.pickerLabel ?? "—"}
            </NextText>
          </View>
          <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
            <NextText variant="caption" tone="muted" mono tabular lines={1}>
              {activeRunItem()?.durationLabel ?? "—"}
            </NextText>
            <KubaiIcon name="down" size={smallChevronSize} tone="muted" />
          </View>
        </View>
      </If>

      {/* Inherited draggable Left Run Rail */}
      <If when={!collapseRail() && runs().length > 0}>
        <View
          testID="next-auto-runs-rail"
          role="listbox"
          accessibilityLabel={uiText("autoRecentRuns")}
          style={{
            position: "relative",
            width: railWidth(),
            flexShrink: 0,
            backgroundColor: c().canvas,
            minHeight: 0,
          }}
        >
          <NextScroll style={grow} scrollbar={false}>
            <View
              testID="next-auto-run-selector"
              style={{
                paddingTop: space[4],
                paddingHorizontal: railItemPadX,
                paddingBottom: space[20],
              }}
            >
              {renderRunListItems()}
            </View>
          </NextScroll>
          <If when={railLimits().draggable}>
            <PaneHandle
              pane="sidebar"
              testID="pane-handle-automations"
              min={railLimits().min}
              max={railLimits().max}
            />
          </If>
        </View>
      </If>

      {/* Editorial 680px reading column */}
      <NextScroll style={grow} scrollbar={false}>
        <View
          style={{
            width: "100%",
            maxWidth: editorialMaxWidth + editorialPadX() * 2,
            alignSelf: "center",
            paddingTop: space[20],
            paddingHorizontal: editorialPadX(),
            paddingBottom: collapseRail() ? space[40] : space[64],
          }}
        >
          <View style={{ width: "100%", maxWidth: editorialMaxWidth }}>
            {/* Trigger observation caption */}
            <If when={props.routine.trigger}>
              {(trigger) => (
                <View
                  testID={`next-auto-observation-${props.routine.id}`}
                  style={{ marginBottom: space[12] }}
                >
                  <NextText variant="caption" tone="muted" lines={2}>
                    {routineTriggerObservation(trigger())}
                  </NextText>
                </View>
              )}
            </If>

            {/* Borderless inline collapsible Brief vN disclosure */}
            <If when={currentBrief()}>
              {(brief) => (
                <View
                  testID="next-auto-brief-header"
                  style={{ marginBottom: space[12], gap: space[8] }}
                >
                  <View
                    testID="next-auto-brief-read-btn"
                    role="button"
                    accessibilityLabel={
                      briefExpanded()
                        ? uiText("autoHideBrief")
                        : uiText("readBrief")
                    }
                    accessibilityState={{ expanded: briefExpanded() }}
                    onPress={() => briefExpanded.set(!briefExpanded())}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      alignSelf: "flex-start",
                      gap: space[4],
                      paddingVertical: space[2],
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon
                      name={briefExpanded() ? "down" : "right"}
                      size={smallChevronSize}
                      tone="muted"
                    />
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.medium}
                      tabular
                    >
                      {uiText("briefV", { value1: brief().version })}
                    </NextText>
                  </View>

                  <If when={briefExpanded()}>
                    <View
                      testID="next-auto-brief-body"
                      style={{
                        paddingVertical: space[12],
                        paddingHorizontal: space[16],
                        borderRadius: radius.md,
                        backgroundColor: el().recessed,
                      }}
                    >
                      <NextMarkdown
                        text={{ text: brief().text, mentions: agentMentions() }}
                        label={uiText("routineBrief")}
                      />
                    </View>
                  </If>
                </View>
              )}
            </If>

            {/* Run editorial header + borderless Pipeline Spine + report prose */}
            <If
              when={activeRun()}
              else={
                <View
                  style={{
                    minHeight: reportEmptyMinHeight,
                    paddingVertical: space[24],
                    paddingHorizontal: space[20],
                    borderRadius: radius.lg,
                    backgroundColor: el().recessed,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <NextText variant="small" tone="muted">
                    {uiText("autoNoReportsYet")}
                  </NextText>
                </View>
              }
            >
              {(run) => {
                const badge = () => runStatusBadge(run());
                const isFailed = () => run().status === "failed";
                const isSkipped = () => run().status === "skipped";
                const duration = () =>
                  run().finishedAt !== null &&
                  run().finishedAt! >= run().startedAt &&
                  run().status !== "skipped"
                    ? formatStepDuration(
                        run().finishedAt! - run().startedAt,
                        "completed",
                      )
                    : "";
                return (
                  <View testID="next-auto-report-doc" style={{ width: "100%" }}>
                    <NextText
                      variant="title"
                      tone="ink"
                      weight={weight.strong}
                      tracking="tight"
                      style={{ marginBottom: space[8] }}
                    >
                      {runHeadline(run())}
                    </NextText>

                    <View
                      style={{
                        ...row,
                        gap: space[8],
                        flexWrap: "wrap",
                        marginBottom: space[24],
                      }}
                    >
                      <StatusDot tone={runDotToneOf(run())} />
                      <NextText variant="caption" tone="muted" mono tabular>
                        {formatRunStamp(run().startedAt)}
                      </NextText>
                      <If when={duration()}>
                        {(dur) => (
                          <>
                            <NextText variant="caption" tone="faint" mono>
                              ·
                            </NextText>
                            <NextText
                              variant="caption"
                              tone="muted"
                              mono
                              tabular
                            >
                              {dur()}
                            </NextText>
                          </>
                        )}
                      </If>
                      <NextText variant="caption" tone="faint" mono>
                        ·
                      </NextText>
                      <NextText
                        variant="caption"
                        tone={isFailed() ? "red" : "muted"}
                        mono
                      >
                        {badge().label}
                      </NextText>
                      <If when={run().startedBy !== "schedule"}>
                        <NextText variant="caption" tone="faint" mono>
                          ·
                        </NextText>
                        <NextText variant="caption" tone="muted" mono>
                          {runStartedByLabel(run().startedBy)}
                        </NextText>
                      </If>
                      <If
                        when={
                          run().startedBy === "trigger"
                            ? props.routine.trigger
                            : undefined
                        }
                      >
                        {(trigger) => (
                          <NextText variant="caption" tone="faint" mono>
                            {triggerTargetLabel(trigger())}
                          </NextText>
                        )}
                      </If>
                    </View>

                    <If when={activeSpine().items.length > 0}>
                      <View style={{ marginBottom: space[24] }}>
                        <PipelineSpine
                          testID="next-auto-report-spine"
                          idPrefix="next-auto-spine"
                          spine={activeSpine()}
                        />
                      </View>
                    </If>

                    <If when={markdownBody()}>
                      {(body) => (
                        <NextMarkdown
                          text={{ text: body(), mentions: agentMentions() }}
                          label={runHeadline(run())}
                          streaming={run().status === "running"}
                        />
                      )}
                    </If>

                    <If when={!markdownBody() && errorBody()}>
                      <View
                        style={{
                          padding: space[16],
                          borderRadius: radius.md,
                          backgroundColor: isFailed()
                            ? c().redFill
                            : el().recessed,
                          gap: space[12],
                        }}
                      >
                        <If when={!spineShowsError()}>
                          <NextText
                            variant="small"
                            tone={isFailed() ? "red" : "mutedInk"}
                            mono
                          >
                            {errorBody()}
                          </NextText>
                        </If>
                        <If when={(isFailed() || isSkipped()) && props.onRetry}>
                          <View
                            style={{ ...row, gap: space[8], flexWrap: "wrap" }}
                          >
                            <AutoButton
                              testID="next-auto-report-retry-btn"
                              label={uiText("retry")}
                              variant="secondary"
                              icon="play"
                              compact
                              disabled={!props.canRetry || props.retrying}
                              onPress={() => props.onRetry?.()}
                            />
                          </View>
                        </If>
                      </View>
                    </If>

                    <If when={!markdownBody() && !errorBody()}>
                      <NextText variant="small" tone="muted">
                        {run().status === "running"
                          ? (run().activeStepTitle ?? runHeadline(run()))
                          : uiText(
                              detailHere() ? "noReport" : "loadingEllipsis",
                            )}
                      </NextText>
                    </If>
                  </View>
                );
              }}
            </If>
          </View>
        </View>
      </NextScroll>

      {/* Phone Bottom Sheet Run Picker */}
      <If when={runPickerOpen()}>
        <NextBottomSheet
          testID="next-auto-phone-run-sheet"
          heightFraction={0.62}
          onClose={() => runPickerOpen.set(false)}
        >
          {(close) => (
            <View style={{ ...grow, paddingHorizontal: space[16] }}>
              <View
                style={{
                  ...row,
                  justifyContent: "space-between",
                  paddingBottom: space[8],
                }}
              >
                <NextText variant="body" tone="ink" weight={weight.strong}>
                  {uiText("autoSelectRunTitle")}
                </NextText>
              </View>
              <NextScroll style={grow} scrollbar={false}>
                <View style={{ paddingBottom: space[24] }}>
                  {renderRunListItems(close)}
                </View>
              </NextScroll>
            </View>
          )}
        </NextBottomSheet>
      </If>
    </View>
  );
}
