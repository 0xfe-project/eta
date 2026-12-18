import type { RoutinesStatus, RoutineSummary } from "@eta/client-contracts";
import type { RoutineDeepLink } from "../../../shared/inbox-items";
import type { SegOption } from "../../ui/seg-control";
import { effect, signal, View, windowSize } from "nsh";
import { uiText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { problemText } from "../../../services/problem-text";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import {
  CAPTAIN_SUPERVISOR_SETTING_KEY,
  captainOffReasonText,
  formatRunStamp,
  partitionRoutines,
  routineHasFailure,
  routineHealthBars,
  routineIsRunning,
  routineNextStatus,
  routineScheduleSummary,
  routineTriggerHasError,
  runHeadline,
} from "../../../shared/routines/automations";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../../shared/theme";
import { avatar, radius, space, weight } from "../../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  NextCardSkeleton,
  NextEmptyState,
  NextScroll,
  NextStatusBanner,
  NextText,
  SegControl,
} from "../../ui";
import {
  AutoButton,
  AutoIconButton,
  HealthStrip,
  StatusPill,
  TogglePill,
  UnreadSquareDot,
} from "./automations-controls";
import {
  buildDemoRoutines,
  isDemoRoutine,
  previewDemoDefault,
  withDemoEnabled,
} from "./calendar-demo";
import { CalendarView } from "./calendar-view";
import { ReportReaderModal } from "./report-reader-modal";
import { RuleEditorModal } from "./rule-editor-modal";

// design-value: concept v73 .ln-header height is 44px
const headerHeight = 44;
// design-value: concept v73 .auto-col max-width is 860px
const rosterMaxWidth = 860;
// design-value: concept v73 .auto-col gap is 22px
const rosterGap = 22;
// design-value: concept v73 .auto-sec gap is 6px
const sectionGap = 6;
// design-value: concept v73 .auto-attn-box padding and gap are 6px
const attnBoxPad = 6;
// design-value: concept v73 .auto-attn-card padding is 11px 14px, gap 14px
const attnCardPadY = 11;
const attnCardPadX = 14;
// design-value: concept v73 .auto-attn-card gap is 14px
const attnCardGap = 14;
// design-value: concept v73 .auto-row height is 44px, horizontal padding 10px
const dutyRowHeight = 44;
const dutyRowPadX = 10;
// design-value: concept v73 duty-roster fixed column widths
const cronColWidth = 116;
// design-value: concept v73 .auto-row-agent width is 82px
const agentColWidth = 82;
// The last column stacks the next-run status over the latest run stamp.
const lastColWidth = 112;
// design-value: concept v73 paused section opacity is 0.75
const pausedOpacity = 0.75;

function AttentionCard(props: {
  routine: RoutineSummary;
  phone?: boolean;
  onOpen: () => void;
  onMarkRead: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const failed = () => routineHasFailure(props.routine);
  const latest = () => props.routine.runs[0];
  const summary = () =>
    latest() ? runHeadline(latest()!) : uiText("noReport");

  return (
    <View
      testID={`next-auto-attn-${props.routine.id}`}
      role="button"
      accessibilityLabel={props.routine.name}
      onPress={props.onOpen}
      hoverStyle={{
        backgroundColor: el().cardHover,
        ...(el().isDark ? { borderColor: el().cardBorderHover } : {}),
      }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...(props.phone
          ? { gap: space[12] }
          : { ...row, justifyContent: "space-between", gap: attnCardGap }),
        paddingVertical: attnCardPadY,
        paddingHorizontal: attnCardPadX,
        borderRadius: radius.lg,
        borderCurve: "continuous",
        ...el().cardStyle,
        cursor: "pointer",
      }}
    >
      <View
        style={{
          ...row,
          alignItems: "flex-start",
          gap: space[12],
          flex: 1,
          minWidth: 0,
        }}
      >
        <View style={{ paddingTop: space[1], flexShrink: 0 }}>
          <CaptainBloomAvatar size={avatar.md} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <View style={{ ...row, gap: space[8], flexWrap: "nowrap" }}>
            <NextText
              variant="small"
              tone="ink"
              weight={weight.strong}
              lines={1}
            >
              {props.routine.name}
            </NextText>
            <StatusPill
              label={
                failed()
                  ? uiText("autoFailedPill")
                  : uiText("autoNewReportPill")
              }
              tone={failed() ? "red" : "blue"}
            />
            <If when={latest()}>
              {(run) => (
                <NextText variant="caption" tone="faint" mono tabular lines={1}>
                  {formatRunStamp(run().startedAt)}
                </NextText>
              )}
            </If>
          </View>
          <NextText variant="small" tone="mutedInk" lines={1}>
            {summary()}
          </NextText>
        </View>
      </View>

      <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
        <AutoButton
          testID={`next-auto-attn-open-${props.routine.id}`}
          label={uiText("autoOpen")}
          variant="secondary"
          compact
          onPress={props.onOpen}
        />
        <AutoButton
          testID={`next-auto-attn-read-${props.routine.id}`}
          label={uiText("autoMarkRead")}
          variant="quiet"
          compact
          onPress={props.onMarkRead}
        />
      </View>
    </View>
  );
}

function DutyRow(props: {
  routine: RoutineSummary;
  captainOn: boolean;
  canUpdate: boolean;
  canRun: boolean;
  running: boolean;
  phone?: boolean;
  onOpenReport: () => void;
  onToggle: () => void;
  onRunNow: () => void;
  onEdit: () => void;
}) {
  const c = colors();
  const hovered = signal(false);
  const unread = () =>
    props.routine.unseenReports > 0 || props.routine.unseenFailures > 0;
  const failed = () => routineHasFailure(props.routine);
  const triggerError = () => routineTriggerHasError(props.routine);
  const latest = () => props.routine.runs[0];
  const trigger = () => props.routine.trigger ?? null;
  const nextStatus = () => routineNextStatus(props.routine);
  // Healthy rows stay one line. Counts (checks, files, events) live in the
  // report. Only a live fallback or trigger error grows the row.
  const dutyNotice = () => {
    const entry = trigger();
    if (!entry) return null;
    const fallback = entry.fallbackReason ?? null;
    const error =
      entry.status === "error" && entry.lastError ? entry.lastError : null;
    if (!fallback && !error) return null;
    return { fallback, error };
  };
  const isRunDisabled = () =>
    !props.captainOn || !props.canRun || props.running;

  return (
    <View style={{ flexShrink: 0 }}>
      <If
        when={props.phone}
        else={
          <View
            testID={`next-auto-row-${props.routine.id}`}
            role="button"
            accessibilityLabel={props.routine.name}
            onPress={props.onOpenReport}
            onMouseEnter={() => hovered.set(true)}
            onMouseLeave={() => hovered.set(false)}
            hoverStyle={{ backgroundColor: c().selectedSoft }}
            focusVisibleStyle={focusRing(c(), "inset")}
            style={{
              ...row,
              height: dutyRowHeight,
              paddingHorizontal: dutyRowPadX,
              borderRadius: radius.lg,
              gap: space[12],
              cursor: "pointer",
            }}
          >
            <TogglePill
              testID={`next-auto-toggle-${props.routine.id}`}
              on={props.routine.enabled}
              disabled={!props.canUpdate}
              label={props.routine.enabled ? uiText("pause") : uiText("resume")}
              onToggle={props.onToggle}
            />

            <View style={{ ...row, flex: 1, minWidth: 0, gap: space[8] }}>
              <NextText
                variant="small"
                tone="ink"
                weight={weight.medium}
                lines={1}
              >
                {props.routine.name}
              </NextText>
              <If when={props.running}>
                <StatusPill label={uiText("autoRunningPill")} tone="blue" />
              </If>
              <If when={!props.running && triggerError()}>
                <StatusPill label={uiText("autoTriggerErrorPill")} tone="red" />
              </If>
              <If when={!props.running && props.routine.enabled && unread()}>
                <UnreadSquareDot tone={failed() ? "red" : "blue"} />
              </If>
            </View>

            <View style={{ width: cronColWidth, flexShrink: 0 }}>
              <NextText variant="caption" tone="muted" lines={1}>
                {routineScheduleSummary(props.routine)}
              </NextText>
            </View>

            <View
              style={{
                ...row,
                width: agentColWidth,
                gap: space[4],
                flexShrink: 0,
              }}
            >
              <CaptainBloomAvatar size={avatar.sm} />
              <NextText variant="caption" tone="muted" lines={1}>
                Captain
              </NextText>
            </View>

            <HealthStrip
              bars={routineHealthBars(props.routine.runs)}
              label={uiText("autoHealthTooltip")}
            />

            <View
              style={{
                width: lastColWidth,
                flexShrink: 0,
                alignItems: "flex-end",
                gap: space[1],
              }}
            >
              <If when={nextStatus()}>
                {(status) => (
                  <NextText
                    variant="caption"
                    tone={status().tone === "red" ? "red" : "mutedInk"}
                    lines={1}
                  >
                    {status().text}
                  </NextText>
                )}
              </If>
              <NextText variant="caption" tone="faint" mono tabular lines={1}>
                {latest() ? formatRunStamp(latest()!.startedAt) : "—"}
              </NextText>
            </View>

            <View
              style={{
                ...row,
                gap: space[2],
                flexShrink: 0,
                opacity: hovered() || props.running ? 1 : 0,
              }}
            >
              <AutoButton
                testID={`next-auto-run-${props.routine.id}`}
                label={uiText("autoRunNow")}
                variant="quiet"
                icon="play"
                compact
                disabled={isRunDisabled()}
                onPress={props.onRunNow}
              />
              <AutoIconButton
                testID={`next-auto-settings-${props.routine.id}`}
                icon="settings"
                label={uiText("autoRuleSettings")}
                onPress={props.onEdit}
              />
            </View>
          </View>
        }
      >
        <View
          testID={`next-auto-row-${props.routine.id}`}
          role="button"
          accessibilityLabel={props.routine.name}
          onPress={props.onOpenReport}
          hoverStyle={{ backgroundColor: c().selectedSoft }}
          focusVisibleStyle={focusRing(c(), "inset")}
          style={{
            paddingVertical: space[12],
            paddingHorizontal: space[12],
            borderRadius: radius.lg,
            borderCurve: "continuous",
            ...nextElevation(c()).surfaceStyle,
            gap: space[8],
            cursor: "pointer",
          }}
        >
          <View
            style={{ ...row, justifyContent: "space-between", gap: space[8] }}
          >
            <View style={{ ...row, flex: 1, minWidth: 0, gap: space[8] }}>
              <TogglePill
                testID={`next-auto-toggle-${props.routine.id}`}
                on={props.routine.enabled}
                disabled={!props.canUpdate}
                label={
                  props.routine.enabled ? uiText("pause") : uiText("resume")
                }
                onToggle={props.onToggle}
              />
              <NextText
                variant="body"
                tone="ink"
                weight={weight.medium}
                lines={1}
                style={{ flex: 1, minWidth: 0 }}
              >
                {props.routine.name}
              </NextText>
              <If when={props.running}>
                <StatusPill label={uiText("autoRunningPill")} tone="blue" />
              </If>
              <If when={!props.running && triggerError()}>
                <StatusPill label={uiText("autoTriggerErrorPill")} tone="red" />
              </If>
              <If when={!props.running && props.routine.enabled && unread()}>
                <UnreadSquareDot tone={failed() ? "red" : "blue"} />
              </If>
            </View>

            <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
              <AutoButton
                testID={`next-auto-run-${props.routine.id}`}
                label={uiText("autoRunNow")}
                variant="quiet"
                icon="play"
                compact
                disabled={isRunDisabled()}
                onPress={props.onRunNow}
              />
              <AutoIconButton
                testID={`next-auto-settings-${props.routine.id}`}
                icon="settings"
                label={uiText("autoRuleSettings")}
                onPress={props.onEdit}
              />
            </View>
          </View>

          <View
            style={{ ...row, justifyContent: "space-between", gap: space[8] }}
          >
            <NextText
              variant="caption"
              tone="muted"
              lines={1}
              style={{ flex: 1, minWidth: 0 }}
            >
              {routineScheduleSummary(props.routine)}
            </NextText>
            <HealthStrip
              bars={routineHealthBars(props.routine.runs)}
              label={uiText("autoHealthTooltip")}
            />
            <If when={nextStatus()}>
              {(status) => (
                <NextText
                  variant="caption"
                  tone={status().tone === "red" ? "red" : "mutedInk"}
                  lines={1}
                >
                  {status().text}
                </NextText>
              )}
            </If>
            <NextText variant="caption" tone="faint" mono tabular lines={1}>
              {latest() ? formatRunStamp(latest()!.startedAt) : "—"}
            </NextText>
          </View>
        </View>
      </If>

      <If when={dutyNotice()}>
        {(notice) => (
          <View
            testID={`next-auto-notice-${props.routine.id}`}
            style={{
              gap: space[2],
              paddingHorizontal: dutyRowPadX,
              paddingBottom: space[8],
            }}
          >
            <If when={notice().fallback}>
              {(reason) => (
                <NextText variant="caption" tone="warningInk" lines={2}>
                  {uiText("triggerFallbackNotice", { reason: reason() })}
                </NextText>
              )}
            </If>
            <If when={notice().error}>
              {(err) => (
                <NextText variant="caption" tone="red" lines={2}>
                  {err()}
                </NextText>
              )}
            </If>
          </View>
        )}
      </If>
    </View>
  );
}

export function AutomationsPage(props: {
  initialTarget?: RoutineDeepLink;
  onConsumeTarget?: () => void;
  /** Opens the Plugins page (a trigger provider erroring out). */
  onOpenPlugins?: () => void;
  /** Opens the Plugins settings section (a provider needing a key, rejected or disabled). */
  onOpenPluginSettings?: () => void;
}) {
  const host = useHost();
  const c = colors();
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;

  follow(() => "routines");
  const listLoad = useLoadState({ targets: () => ["routines"] });

  const routines = () => host.list<RoutineSummary>("routines");
  const status = () => host.section<RoutinesStatus>("routines", "status");
  const partitioned = () => partitionRoutines(routines());

  const pausedOpen = signal(false);
  const reportRoutineId = signal<string | null>(null);
  const reportRunId = signal<string | undefined>(undefined);
  const editorOpen = signal(false);
  const editingRoutineId = signal<string | null>(null);
  const runningIds = signal<Record<string, boolean>>({});
  const turningCaptainOn = signal(false);
  const actionError = signal("");
  /** Day/week calendar on the desktop; the phone keeps its roster. "list" is the duty roster. */
  const viewMode = signal<"day" | "week" | "list">("week");
  const demoChosen = signal(false);
  const showDemo = signal(previewDemoDefault());
  const demoRoutines = signal(showDemo() ? buildDemoRoutines(Date.now()) : []);
  effect(() => {
    if (demoChosen() || showDemo() || !previewDemoDefault()) return;
    demoRoutines.set(buildDemoRoutines(Date.now()));
    showDemo.set(true);
  });
  const calendarRoutines = () =>
    showDemo() ? [...demoRoutines(), ...routines()] : routines();

  const reportRoutine = () => {
    const id = reportRoutineId();
    if (!id) return null;
    return routines().find((item) => item.id === id) ?? null;
  };

  const editingRoutine = () => {
    const id = editingRoutineId();
    if (!id) return null;
    return routines().find((item) => item.id === id) ?? null;
  };

  const captainOn = () => status()?.captainOn ?? true;
  const captainPaused = () => Boolean(status() && !status()?.captainOn);
  const canTurnCaptainOn = () =>
    status()?.reason === "supervisor_off" && host.can("captain.setSetting");
  const canCreate = () =>
    host.can("routines.create") || host.state().ops.length === 0;
  const canUpdate = () =>
    host.can("routines.update") || host.state().ops.length === 0;
  const canRunOp = () =>
    host.can("routines.run") || host.state().ops.length === 0;

  function openReport(routine: RoutineSummary, runId?: string) {
    if (isDemoRoutine(routine.id)) return;
    reportRoutineId.set(routine.id);
    reportRunId.set(runId);
    if (routine.unseenReports > 0 || routine.unseenFailures > 0) {
      void host.action(() =>
        host.call("routines", "seen", { routineId: routine.id }),
      );
    }
  }

  effect(() => {
    const target = props.initialTarget;
    if (!target) return;
    const match = routines().find((item) => item.id === target.routineId);
    if (!match) return;
    openReport(match, target.runId);
    props.onConsumeTarget?.();
  });

  function markRead(routine: RoutineSummary) {
    void host.action(() =>
      host.call("routines", "seen", { routineId: routine.id }),
    );
  }

  function toggleRoutine(routine: RoutineSummary) {
    if (isDemoRoutine(routine.id)) {
      demoRoutines.set(
        demoRoutines().map((item) =>
          item.id === routine.id
            ? withDemoEnabled(item, !item.enabled, Date.now())
            : item,
        ),
      );
      return;
    }
    if (!canUpdate()) return;
    actionError.set("");
    const nextEnabled = !routine.enabled;
    void host
      .optimistic(routine.id, { enabled: nextEnabled }, () =>
        host.call("routines", "update", {
          routineId: routine.id,
          enabled: nextEnabled,
        }),
      )
      .catch((error: unknown) => {
        actionError.set(problemText(error));
      });
  }

  async function runNow(routine: RoutineSummary) {
    if (isDemoRoutine(routine.id)) return;
    if (
      !captainOn() ||
      !canRunOp() ||
      routineIsRunning(routine, runningIds())
    ) {
      return;
    }
    actionError.set("");
    runningIds.set({ ...runningIds(), [routine.id]: true });
    const result = await host.action(() =>
      host.call<{ run: { id: string } }>("routines", "run", {
        routineId: routine.id,
      }),
    );
    const next = { ...runningIds() };
    delete next[routine.id];
    runningIds.set(next);
    if (result?.run?.id) {
      openReport(routine, result.run.id);
    }
  }

  function openEditor(routine: RoutineSummary | null) {
    if (routine && isDemoRoutine(routine.id)) return;
    editingRoutineId.set(routine ? routine.id : null);
    editorOpen.set(true);
  }

  async function enableCaptain() {
    if (turningCaptainOn()) return;
    turningCaptainOn.set(true);
    actionError.set("");
    await host.action(() =>
      host.call("captain", "setSetting", {
        key: CAPTAIN_SUPERVISOR_SETTING_KEY,
        value: true,
      }),
    );
    turningCaptainOn.set(false);
  }

  const viewOptions: readonly SegOption<"day" | "week" | "list">[] = [
    { value: "day", label: uiText("autoViewDay") },
    { value: "week", label: uiText("autoViewWeek") },
    { value: "list", label: uiText("autoViewList") },
  ];
  const rosterShown = () => isPhone() || viewMode() === "list";

  return (
    <View
      testID="next-automations-page"
      style={{
        ...grow,
        minWidth: 0,
        backgroundColor: c().canvas,
        overflow: "hidden",
      }}
    >
      {/* Unified 44px Header */}
      <View
        style={{
          ...row,
          justifyContent: "space-between",
          height: headerHeight,
          paddingHorizontal: isPhone() ? space[12] : space[20],
          gap: space[12],
          flexShrink: 0,
        }}
      >
        <View style={{ ...row, gap: space[8], minWidth: 0 }}>
          <NextText
            variant="body"
            tone="ink"
            weight={weight.bold}
            tracking="tight"
            lines={1}
          >
            {uiText("autoTitle")}
          </NextText>
          <NextText variant="caption" tone="faint" mono tabular lines={1}>
            {uiText("autoActiveCount", { count: partitioned().active.length })}
          </NextText>
        </View>
        <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
          <If when={!isPhone()}>
            <If when={previewDemoDefault()}>
              <AutoButton
                testID="next-auto-cal-demo"
                label={
                  showDemo() ? uiText("autoCalDemoOn") : uiText("autoCalDemo")
                }
                variant={showDemo() ? "secondary" : "quiet"}
                compact
                onPress={() => {
                  if (!previewDemoDefault()) return;
                  demoChosen.set(true);
                  const next = !showDemo();
                  showDemo.set(next);
                  if (next) {
                    if (demoRoutines().length === 0) {
                      demoRoutines.set(buildDemoRoutines(Date.now()));
                    }
                    if (viewMode() === "list") viewMode.set("week");
                  }
                }}
              />
            </If>
            <SegControl
              testID="next-auto-view-seg"
              value={viewMode()}
              options={viewOptions}
              onChange={(next) => viewMode.set(next)}
              accessibilityLabel={uiText("autoTitle")}
            />
          </If>
          <AutoButton
            testID="next-auto-new-btn"
            label={uiText("autoNewBtn")}
            variant="primary"
            icon="plus"
            disabled={!canCreate()}
            onPress={() => openEditor(null)}
          />
        </View>
      </View>

      {/* The week calendar fills the content area on the desktop; the phone keeps its roster. */}
      <If when={!rosterShown()}>
        <CalendarView
          mode={viewMode() === "day" ? "day" : "week"}
          onSwitchToWeek={() => viewMode.set("week")}
          routines={calendarRoutines()}
          status={status()}
          captainOn={captainOn()}
          captainPaused={captainPaused()}
          canTurnCaptainOn={canTurnCaptainOn()}
          turningCaptainOn={turningCaptainOn()}
          runningIds={runningIds()}
          canUpdate={canUpdate()}
          canRun={canRunOp()}
          actionError={actionError()}
          onEnableCaptain={() => void enableCaptain()}
          onDismissError={() => actionError.set("")}
          onOpenReport={openReport}
          onToggle={toggleRoutine}
          onRunNow={(routine) => void runNow(routine)}
          onEdit={openEditor}
        />
      </If>

      {/* Duty roster: the phone's only view, and the desktop's "list" mode. */}
      <If when={rosterShown()}>
        {/* Single-column duty roster */}
        <NextScroll style={grow} scrollbar={false}>
          <View
            style={{
              paddingTop: space[8],
              paddingHorizontal: isPhone() ? space[12] : space[24],
              paddingBottom: space[40],
              alignItems: "center",
            }}
          >
            <View
              style={{
                width: "100%",
                maxWidth: rosterMaxWidth,
                gap: rosterGap,
              }}
            >
              {/* Action error banner */}
              <If when={actionError()}>
                <NextStatusBanner
                  testID="next-auto-error-banner"
                  tone="danger"
                  message={actionError()}
                  trailing={
                    <AutoIconButton
                      icon="close"
                      label={uiText("close")}
                      onPress={() => actionError.set("")}
                    />
                  }
                />
              </If>

              {/* Captain Off Notice */}
              <If when={captainPaused()}>
                <NextStatusBanner
                  testID="next-auto-captain-off-banner"
                  tone="warning"
                  title={uiText("captainIsOffSoRoutinesAre")}
                  detail={captainOffReasonText(status())}
                  trailing={
                    canTurnCaptainOn() ? (
                      <AutoButton
                        testID="next-auto-turn-captain-on"
                        label={uiText("turnCaptainOn")}
                        variant="secondary"
                        compact
                        disabled={turningCaptainOn()}
                        onPress={() => void enableCaptain()}
                      />
                    ) : undefined
                  }
                  style={{
                    paddingVertical: space[12],
                    paddingHorizontal: space[16],
                  }}
                />
              </If>

              {/* Initial loading or load error */}
              <If
                when={routines().length === 0 && listLoad.shown() === "error"}
              >
                <View
                  style={{
                    ...nextElevation(c()).surfaceStyle,
                    borderRadius: radius.lg,
                    paddingVertical: space[24],
                    paddingHorizontal: space[20],
                    alignItems: "center",
                    gap: space[8],
                  }}
                >
                  <NextText variant="small" tone="ink" weight={weight.strong}>
                    {uiText("routinesDidNotLoad")}
                  </NextText>
                  <If when={listLoad.why()}>
                    <NextText variant="caption" tone="muted">
                      {listLoad.why()}
                    </NextText>
                  </If>
                  <View style={{ paddingTop: space[4] }}>
                    <AutoButton
                      label={uiText("retry")}
                      variant="secondary"
                      disabled={listLoad.retrying()}
                      onPress={listLoad.retry}
                    />
                  </View>
                </View>
              </If>

              <If when={routines().length > 0 || listLoad.shown() !== "error"}>
                {/* Section 1: Needs Attention */}
                <If when={partitioned().attention.length > 0}>
                  <View
                    testID="next-auto-attention-sec"
                    style={{ gap: sectionGap }}
                  >
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        paddingHorizontal: space[8],
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="mutedInk"
                        weight={weight.strong}
                      >
                        {uiText("autoNeedsAttention")}
                      </NextText>
                      <NextText variant="caption" tone="faint" mono tabular>
                        {partitioned().attention.length}
                      </NextText>
                    </View>

                    <View
                      style={{
                        ...nextElevation(c()).surfaceStyle,
                        borderRadius: radius.lg,
                        padding: attnBoxPad,
                        gap: attnBoxPad,
                      }}
                    >
                      <Each
                        of={partitioned().attention}
                        key={(item) => item.id}
                      >
                        {(item) => (
                          <AttentionCard
                            routine={item()}
                            phone={isPhone()}
                            onOpen={() => openReport(item())}
                            onMarkRead={() => markRead(item())}
                          />
                        )}
                      </Each>
                    </View>
                  </View>
                </If>

                {/* Section 2: On Duty */}
                <View testID="next-auto-active-sec" style={{ gap: sectionGap }}>
                  <View
                    style={{
                      ...row,
                      justifyContent: "space-between",
                      paddingHorizontal: space[8],
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="mutedInk"
                      weight={weight.strong}
                    >
                      {uiText("autoOnDuty")}
                    </NextText>
                    <NextText variant="caption" tone="faint" mono tabular>
                      {partitioned().active.length}
                    </NextText>
                  </View>

                  <If
                    when={partitioned().active.length > 0}
                    else={
                      <NextEmptyState
                        testID="next-auto-empty"
                        size="page"
                        load={listLoad}
                        loading={
                          <NextCardSkeleton
                            label={uiText("loadingRoutines")}
                            count={3}
                          />
                        }
                        empty={{
                          icon: "routines",
                          title: uiText("autoEmptyTitle"),
                          description: uiText("autoEmptyBody"),
                          actions: canCreate()
                            ? [
                                {
                                  label: uiText("autoNewBtn"),
                                  icon: "plus",
                                  onPress: () => openEditor(null),
                                },
                              ]
                            : undefined,
                        }}
                      />
                    }
                  >
                    <View style={{ gap: space[2] }}>
                      <Each of={partitioned().active} key={(item) => item.id}>
                        {(item) => (
                          <DutyRow
                            routine={item()}
                            captainOn={captainOn()}
                            canUpdate={canUpdate()}
                            canRun={canRunOp()}
                            running={routineIsRunning(item(), runningIds())}
                            phone={isPhone()}
                            onOpenReport={() => openReport(item())}
                            onToggle={() => toggleRoutine(item())}
                            onRunNow={() => void runNow(item())}
                            onEdit={() => openEditor(item())}
                          />
                        )}
                      </Each>
                    </View>
                  </If>
                </View>

                {/* Section 3: Paused (collapsed by default) */}
                <If when={partitioned().paused.length > 0}>
                  <View
                    testID="next-auto-paused-sec"
                    style={{ gap: sectionGap }}
                  >
                    <View
                      testID="next-auto-paused-toggle"
                      role="button"
                      accessibilityLabel={uiText("autoPaused")}
                      accessibilityState={{ expanded: pausedOpen() }}
                      onPress={() => pausedOpen.set(!pausedOpen())}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        alignSelf: "flex-start",
                        gap: space[4],
                        paddingHorizontal: space[8],
                        paddingVertical: space[2],
                        borderRadius: radius.md,
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon
                        name={pausedOpen() ? "down" : "right"}
                        sm
                        tone="muted"
                      />
                      <NextText
                        variant="caption"
                        tone="muted"
                        weight={weight.strong}
                      >
                        {uiText("autoPaused")}
                      </NextText>
                      <NextText variant="caption" tone="faint" mono tabular>
                        {partitioned().paused.length}
                      </NextText>
                    </View>

                    <If when={pausedOpen()}>
                      <View style={{ gap: space[2], opacity: pausedOpacity }}>
                        <Each of={partitioned().paused} key={(item) => item.id}>
                          {(item) => (
                            <DutyRow
                              routine={item()}
                              captainOn={captainOn()}
                              canUpdate={canUpdate()}
                              canRun={canRunOp()}
                              running={routineIsRunning(item(), runningIds())}
                              phone={isPhone()}
                              onOpenReport={() => openReport(item())}
                              onToggle={() => toggleRoutine(item())}
                              onRunNow={() => void runNow(item())}
                              onEdit={() => openEditor(item())}
                            />
                          )}
                        </Each>
                      </View>
                    </If>
                  </View>
                </If>
              </If>
            </View>
          </View>
        </NextScroll>
      </If>

      {/* Modal 1: Pure Report Reader Modal (880px x 80vh) */}
      <If when={reportRoutine()}>
        {(routine) => (
          <ReportReaderModal
            routine={routine()}
            initialRunId={reportRunId()}
            canRetry={
              captainOn() &&
              canRunOp() &&
              !routineIsRunning(routine(), runningIds())
            }
            retrying={Boolean(runningIds()[routine().id])}
            onRetry={() => void runNow(routine())}
            canToggle={canUpdate()}
            onToggle={() => toggleRoutine(routine())}
            onEdit={() => {
              const current = routine();
              reportRoutineId.set(null);
              reportRunId.set(undefined);
              openEditor(current);
            }}
            onClose={() => {
              reportRoutineId.set(null);
              reportRunId.set(undefined);
            }}
          />
        )}
      </If>

      {/* Modal 2: Pure Rule Create / Edit Modal (600px) */}
      <If when={editorOpen()}>
        <RuleEditorModal
          routine={editingRoutine()}
          onClose={() => {
            editorOpen.set(false);
            editingRoutineId.set(null);
          }}
          onSaved={() => {}}
          onDeleted={(deletedId) => {
            if (reportRoutineId() === deletedId) {
              reportRoutineId.set(null);
            }
          }}
          onOpenPlugins={props.onOpenPlugins}
          onOpenPluginSettings={props.onOpenPluginSettings}
        />
      </If>
    </View>
  );
}
