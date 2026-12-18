import type { RoutinesStatus, RoutineSummary } from "@eta/client-contracts";
import type { ScrollRef } from "nsh";
import type { light } from "../../../shared/theme";
import type {
  CalendarStatus as BlockStatus,
  CalendarPlan,
} from "./week-calendar";
import { cleanup, effect, signal, View } from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import { captainOffReasonText } from "../../../shared/routines/automations";
import { clockTime, dayWord, weekday } from "../../../shared/routines/schedule";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  CaptainBloomAvatar,
  NextScroll,
  NextStatusBanner,
  NextText,
} from "../../ui";
import { AutoButton, AutoIconButton, TogglePill } from "./automations-controls";
import {
  CALENDAR_MAX_NAME_ROWS,
  calendarStatus,
  nowLineScrollY,
  occurrenceOwnClock,
  planCalendarWindow,
} from "./week-calendar";

// design-value: the week grid draws one hour as a 56px row on the 4px grid
const hourH = 56;
// design-value: the calendar's status rail is a 200px side column, like concept v73's
const railWidth = 200;
// design-value: the hour ruler labels sit in a 48px column
const rulerWidth = 48;
// design-value: the calendar toolbar is a 40px bar under the 44px page header
const toolbarHeight = 40;
// design-value: hour labels rise 7px (half the 14px caption line) to sit on their slot line
const hourLabelOffset = -7;
// design-value: calendar chips are 16px tall so three stack inside a 56px hour row
const chipHeight = 16;
// design-value: status dots are 6px, the roster's dot size
const statusDotSize = 6;
// design-value: the rail lists at most 8 upcoming runs before it ends
const upcomingLimit = 8;

const hours = Array.from({ length: 24 }, (_, index) => index);
const DAY_MS = 86_400_000;

/** Local midnight of the day containing `at`. */
function startOfDay(at: number) {
  const date = new Date(at);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
}

/** Local midnight of the Monday of the week containing `at` (weeks start Monday). */
function startOfWeek(at: number) {
  const date = new Date(at);
  const mondayShift = (date.getDay() + 6) % 7;
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() - mondayShift,
  ).getTime();
}

/** `n` local midnights from the day containing `at`. */
function dayOffset(at: number, n: number) {
  const date = new Date(at);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + n,
  ).getTime();
}

const dayFormat = () =>
  new Intl.DateTimeFormat(formatLocale(), { month: "numeric", day: "numeric" });

/** The toolbar's month row: "2026年12月", "December 2026", with the visible range in a week. */
function toolbarRange(isWeek: boolean, days: readonly number[]) {
  const first = days[0]!;
  if (!isWeek) {
    return new Intl.DateTimeFormat(formatLocale(), {
      year: "numeric",
      month: "long",
      day: "numeric",
      weekday: "short",
    }).format(new Date(first));
  }
  const middle = days[Math.floor(days.length / 2)]!;
  const last = days[days.length - 1]!;
  return `${new Intl.DateTimeFormat(formatLocale(), { year: "numeric", month: "long" }).format(new Date(middle))} · ${dayFormat().format(new Date(first))} – ${dayFormat().format(new Date(last))}`;
}

const pad2 = (value: number) => String(value).padStart(2, "0");

/** Fill and ink for a block's state; colors mean state only. */
function statusStyle(
  c: typeof light,
  status: BlockStatus,
): {
  bg: string;
  fg: string;
} {
  switch (status) {
    case "running":
      return { bg: c.blueFill, fg: c.blue };
    case "failed":
      return { bg: c.redFill, fg: c.red };
    case "paused":
      return { bg: c.selected, fg: c.muted };
    case "scheduled":
      return { bg: c.warningFill, fg: c.warning };
  }
}

function StatusCountRow(props: {
  testID: string;
  dot: string;
  label: string;
  count: number;
  filterable: boolean;
  hidden: boolean;
  onPress: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <View
      testID={props.testID}
      role={props.filterable ? "button" : undefined}
      accessibilityLabel={props.label}
      accessibilityState={
        props.filterable ? { selected: props.hidden } : undefined
      }
      onPress={props.filterable ? props.onPress : undefined}
      hoverStyle={
        props.filterable ? { backgroundColor: el().cardHover } : undefined
      }
      focusVisibleStyle={props.filterable ? focusRing(c(), "inset") : undefined}
      style={{
        ...row,
        height: control.sm,
        paddingHorizontal: space[8],
        borderRadius: radius.md,
        gap: space[8],
        cursor: props.filterable ? "pointer" : "default",
        opacity: props.hidden ? opacity.muted : 1,
      }}
    >
      <View
        style={{
          width: statusDotSize,
          height: statusDotSize,
          borderRadius: radius.pill,
          backgroundColor: props.dot,
          flexShrink: 0,
        }}
      />
      <NextText
        variant="caption"
        tone={props.hidden ? "faint" : "mutedInk"}
        weight={props.hidden ? weight.regular : weight.medium}
        lines={1}
        style={{ flex: 1, minWidth: 0 }}
      >
        {props.label}
      </NextText>
      <NextText variant="caption" tone="faint" mono tabular>
        {props.count}
      </NextText>
    </View>
  );
}

function BlockChip(props: {
  routine: RoutineSummary;
  at: number;
  status: BlockStatus;
  onOpen: () => void;
}) {
  const c = colors();
  const style = () => statusStyle(c(), props.status);
  const ownClock = () => occurrenceOwnClock(props.routine, props.at);
  return (
    <View
      testID={`next-auto-block-${props.routine.id}`}
      role="button"
      accessibilityLabel={`${props.routine.name}, ${clockTime(props.at)}`}
      onPress={props.onOpen}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        height: chipHeight,
        paddingHorizontal: space[4],
        borderRadius: radius.sm,
        gap: space[4],
        backgroundColor: style().bg,
        cursor: "pointer",
        opacity: props.status === "paused" ? opacity.muted : 1,
        overflow: "hidden",
      }}
    >
      <NextText variant="caption" tone="ink" weight={weight.medium} lines={1}>
        {props.routine.name}
      </NextText>
      <If when={ownClock()}>
        {(clock) => (
          <NextText
            variant="caption"
            mono
            tabular
            lines={1}
            style={{ color: style().fg }}
          >
            {clock()}
          </NextText>
        )}
      </If>
    </View>
  );
}

function BandChip(props: {
  routine: RoutineSummary;
  status: BlockStatus;
  label: string;
  onOpen: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <View
      testID={`next-auto-band-${props.routine.id}`}
      role="button"
      accessibilityLabel={props.routine.name}
      onPress={props.onOpen}
      hoverStyle={{ backgroundColor: el().cardHover }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        height: control.sm,
        paddingHorizontal: space[8],
        borderRadius: radius.md,
        gap: space[8],
        ...el().cardGhostStyle,
        cursor: "pointer",
        opacity: props.status === "paused" ? opacity.muted : 1,
      }}
    >
      <View
        style={{
          width: statusDotSize,
          height: statusDotSize,
          borderRadius: radius.pill,
          backgroundColor: statusStyle(c(), props.status).fg,
          flexShrink: 0,
        }}
      />
      <NextText variant="caption" tone="ink" weight={weight.medium} lines={1}>
        {props.routine.name}
      </NextText>
      <NextText variant="caption" tone="faint" mono tabular lines={1}>
        {props.label}
      </NextText>
    </View>
  );
}

function SelectedStrip(props: {
  routine: RoutineSummary;
  captainOn: boolean;
  canUpdate: boolean;
  canRun: boolean;
  running: boolean;
  onClose: () => void;
  onToggle: () => void;
  onRunNow: () => void;
  onEdit: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const runDisabled = () => !props.captainOn || !props.canRun || props.running;
  return (
    <View
      testID="next-auto-calendar-strip"
      style={{
        ...row,
        height: control.lg,
        marginHorizontal: space[20],
        paddingHorizontal: space[12],
        borderRadius: radius.lg,
        gap: space[8],
        ...el().surfaceStyle,
      }}
    >
      <CaptainBloomAvatar size={avatar.sm} />
      <NextText variant="small" tone="ink" weight={weight.strong} lines={1}>
        {props.routine.name}
      </NextText>
      <View
        style={{ ...row, gap: space[8], marginLeft: "auto", flexShrink: 0 }}
      >
        <TogglePill
          testID={`next-auto-strip-toggle-${props.routine.id}`}
          on={props.routine.enabled}
          disabled={!props.canUpdate}
          label={props.routine.enabled ? uiText("pause") : uiText("resume")}
          onToggle={props.onToggle}
        />
        <AutoButton
          testID={`next-auto-strip-run-${props.routine.id}`}
          label={uiText("autoRunNow")}
          variant="quiet"
          icon="play"
          compact
          disabled={runDisabled()}
          onPress={props.onRunNow}
        />
        <AutoIconButton
          testID={`next-auto-strip-settings-${props.routine.id}`}
          icon="settings"
          label={uiText("autoRuleSettings")}
          onPress={props.onEdit}
        />
        <AutoIconButton
          testID="next-auto-strip-close"
          icon="close"
          label={uiText("close")}
          onPress={props.onClose}
        />
      </View>
    </View>
  );
}

/**
 * The desktop day/week calendar: a status rail whose counts double as block filters, a month
 * toolbar with the viewer's local clock, the events band, and the hour grid. Selecting a block
 * opens its report and keeps a strip of the roster's own controls on the calendar.
 */
export function CalendarView(props: {
  mode: "day" | "week";
  onSwitchToWeek: () => void;
  routines: readonly RoutineSummary[];
  status: RoutinesStatus | undefined;
  captainOn: boolean;
  captainPaused: boolean;
  canTurnCaptainOn: boolean;
  turningCaptainOn: boolean;
  runningIds: Record<string, boolean>;
  canUpdate: boolean;
  canRun: boolean;
  actionError: string;
  onEnableCaptain: () => void;
  onDismissError: () => void;
  onOpenReport: (routine: RoutineSummary) => void;
  onToggle: (routine: RoutineSummary) => void;
  onRunNow: (routine: RoutineSummary) => void;
  onEdit: (routine: RoutineSummary) => void;
}) {
  const c = colors();

  const now = signal(Date.now());
  const timer = setInterval(() => now.set(Date.now()), 30_000);
  cleanup(() => clearInterval(timer));

  const anchor = signal(startOfDay(Date.now()));
  const selectedId = signal<string | null>(null);
  const hiddenFilters = signal<ReadonlySet<BlockStatus>>(new Set());
  const scrollRef = signal<ScrollRef | undefined>(undefined);
  const scrollToken = signal(0);
  const expandedSlots = signal<ReadonlySet<string>>(new Set());
  const viewportH = signal(0);
  let pendingScrollY: number | null = null;
  let initialPlace: "none" | "fallback" | "measured" = "none";

  const isWeek = () => props.mode === "week";
  const days = () => {
    const start = isWeek() ? startOfWeek(anchor()) : startOfDay(anchor());
    const count = isWeek() ? 7 : 1;
    return Array.from({ length: count }, (_, index) => dayOffset(start, index));
  };
  const todayStart = () => startOfDay(now());

  const plan = (): CalendarPlan =>
    planCalendarWindow({
      routines: props.routines,
      days: days(),
      runningIds: props.runningIds,
    });

  const selected = () =>
    props.routines.find((item) => item.id === selectedId()) ?? null;

  const scrollToY = (y: number) => {
    pendingScrollY = Math.max(0, Math.round(y));
    scrollToken.set(scrollToken() + 1);
  };

  effect(() => {
    scrollToken();
    const node = scrollRef();
    if (node && pendingScrollY !== null) {
      node.scrollTo({ y: pendingScrollY, animated: false });
      pendingScrollY = null;
    }
  });

  /** Put `at` about one third of the way down the visible grid. */
  const scrollNear = (at: number, height = viewportH()) => {
    scrollToY(nowLineScrollY(at, startOfDay(at), height, hourH));
  };

  const placeInitial = (height?: number) => {
    const known = height && height > 0 ? height : viewportH();
    if (initialPlace === "measured") return;
    if (known > 0) {
      initialPlace = "measured";
      scrollNear(now(), known);
      return;
    }
    if (initialPlace === "fallback") return;
    initialPlace = "fallback";
    scrollNear(now(), 0);
  };

  const toggleSlot = (key: string) => {
    const next = new Set(expandedSlots());
    if (next.has(key)) next.delete(key);
    else next.add(key);
    expandedSlots.set(next);
  };

  const upcoming = () =>
    props.routines
      .filter((item) => item.nextRunAt !== null)
      .sort((a, b) => a.nextRunAt! - b.nextRunAt!)
      .slice(0, upcomingLimit);

  const counts = () => {
    let scheduled = 0;
    let running = 0;
    let failed = 0;
    let paused = 0;
    for (const item of props.routines) {
      switch (calendarStatus(item, props.runningIds)) {
        case "scheduled":
          scheduled += 1;
          break;
        case "running":
          running += 1;
          break;
        case "failed":
          failed += 1;
          break;
        case "paused":
          paused += 1;
          break;
      }
    }
    return { scheduled, running, failed, paused, events: plan().band.length };
  };

  const toggleFilter = (status: BlockStatus) => {
    const next = new Set(hiddenFilters());
    if (next.has(status)) next.delete(status);
    else next.add(status);
    hiddenFilters.set(next);
  };

  const openUpcoming = (routine: RoutineSummary) => {
    const at = routine.nextRunAt;
    if (at === null) return;
    if (!isWeek()) props.onSwitchToWeek();
    anchor.set(startOfDay(at));
    scrollNear(at);
  };

  const goToday = () => {
    anchor.set(startOfDay(now()));
    scrollNear(now());
  };

  const stepAnchor = (direction: -1 | 1) => {
    anchor.set(dayOffset(anchor(), direction * (isWeek() ? 7 : 1)));
  };

  const renderGrid = () => {
    const lineTop = () => {
      const into = now() - todayStart();
      if (into < 0 || into >= DAY_MS) return undefined;
      return (into / 3_600_000) * hourH;
    };
    return (
      <NextScroll
        style={grow}
        scrollbar={false}
        ref={(node) => scrollRef.set(node ?? undefined)}
        onLayout={(event) => {
          const next = event.bounds.size.height;
          if (next > 0) viewportH.set(next);
          placeInitial(next);
        }}
      >
        <View
          onLayout={() => placeInitial()}
          style={{ ...row, paddingHorizontal: space[20] }}
        >
          <View style={{ width: rulerWidth, flexShrink: 0 }}>
            <Each of={hours} key={(hour) => String(hour)}>
              {(hour) => (
                <View style={{ height: hourH }}>
                  <NextText
                    variant="caption"
                    tone="faint"
                    mono
                    tabular
                    lines={1}
                    style={{ marginTop: hourLabelOffset, textAlign: "right" }}
                  >
                    {`${pad2(hour())}:00`}
                  </NextText>
                </View>
              )}
            </Each>
          </View>
          <View style={{ ...row, flex: 1, minWidth: 0, position: "relative" }}>
            <Each of={hours} key={(hour) => `line-${hour}`}>
              {(hour) => (
                <View
                  style={{
                    position: "absolute",
                    top: hour() * hourH,
                    left: 0,
                    right: 0,
                    height: border.hair,
                    backgroundColor: c().border,
                    pointerEvents: "none",
                  }}
                />
              )}
            </Each>
            <Each of={plan().days} key={(day) => String(day.dayStart)}>
              {(day) => {
                const isFirst = () =>
                  day().dayStart === plan().days[0]!.dayStart;
                const isToday = () => day().dayStart === todayStart();
                return (
                  <View
                    style={{
                      flex: 1,
                      minWidth: 0,
                      position: "relative",
                      height: hours.length * hourH,
                      marginLeft: isFirst() ? 0 : border.hair,
                      backgroundColor: isToday() ? c().overlay : c().canvas,
                    }}
                  >
                    <Each of={day().slots} key={(slot) => String(slot.hour)}>
                      {(slot) => {
                        const slotKey = () =>
                          `${day().dayStart}-${slot().hour}`;
                        const visible = () =>
                          slot().occurrences.filter(
                            (occurrence) =>
                              !hiddenFilters().has(occurrence.status),
                          );
                        const expanded = () => expandedSlots().has(slotKey());
                        const shown = () =>
                          expanded()
                            ? visible()
                            : visible().slice(0, CALENDAR_MAX_NAME_ROWS);
                        const more = () =>
                          expanded()
                            ? 0
                            : Math.max(0, visible().length - shown().length);
                        return (
                          <View
                            style={{
                              position: "absolute",
                              top: slot().hour * hourH + space[2],
                              left: space[2],
                              right: space[2],
                              gap: space[2],
                              zIndex: expanded() ? 2 : 0,
                            }}
                          >
                            <Each
                              of={shown()}
                              key={(occurrence) =>
                                `${occurrence.routine.id}-${occurrence.at}`
                              }
                            >
                              {(occurrence) => (
                                <BlockChip
                                  routine={occurrence().routine}
                                  at={occurrence().at}
                                  status={occurrence().status}
                                  onOpen={() => {
                                    selectedId.set(occurrence().routine.id);
                                    props.onOpenReport(occurrence().routine);
                                  }}
                                />
                              )}
                            </Each>
                            <If when={more() > 0}>
                              <View
                                testID={`next-auto-more-${slot().hour}`}
                                role="button"
                                accessibilityLabel={`+${more()}`}
                                onPress={() => toggleSlot(slotKey())}
                                style={{
                                  ...row,
                                  height: chipHeight,
                                  paddingHorizontal: space[4],
                                  borderRadius: radius.sm,
                                  backgroundColor: c().selected,
                                  cursor: "pointer",
                                }}
                              >
                                <NextText
                                  variant="caption"
                                  tone="muted"
                                  mono
                                  tabular
                                  lines={1}
                                >
                                  {`+${more()}`}
                                </NextText>
                              </View>
                            </If>
                          </View>
                        );
                      }}
                    </Each>
                    <If when={isToday() && lineTop() !== undefined}>
                      <View
                        style={{
                          position: "absolute",
                          top: lineTop(),
                          left: 0,
                          right: 0,
                          height: border.hair,
                          backgroundColor: c().red,
                          pointerEvents: "none",
                        }}
                      />
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </NextScroll>
    );
  };

  return (
    // Stretch (not `row`'s center) so the rail and the grid column fill the height;
    // a centered column would collapse the grid's flex:1 to zero.
    <View
      testID="next-auto-calendar"
      style={{ ...grow, flexDirection: "row", alignItems: "stretch" }}
    >
      {/* Status rail: counts double as block filters; upcoming scrolls the grid to the day. */}
      <View
        style={{
          width: railWidth,
          flexShrink: 0,
          backgroundColor: c().surface,
          padding: space[12],
          gap: space[16],
        }}
      >
        <View style={{ gap: space[4] }}>
          <StatusCountRow
            testID="next-auto-count-scheduled"
            dot={c().warning}
            label={uiText("autoCalCountScheduled")}
            count={counts().scheduled}
            filterable
            hidden={hiddenFilters().has("scheduled")}
            onPress={() => toggleFilter("scheduled")}
          />
          <StatusCountRow
            testID="next-auto-count-running"
            dot={c().blue}
            label={uiText("autoCalCountRunning")}
            count={counts().running}
            filterable
            hidden={hiddenFilters().has("running")}
            onPress={() => toggleFilter("running")}
          />
          <StatusCountRow
            testID="next-auto-count-failed"
            dot={c().red}
            label={uiText("autoCalCountFailed")}
            count={counts().failed}
            filterable
            hidden={hiddenFilters().has("failed")}
            onPress={() => toggleFilter("failed")}
          />
          <StatusCountRow
            testID="next-auto-count-paused"
            dot={c().strong}
            label={uiText("autoCalCountPaused")}
            count={counts().paused}
            filterable
            hidden={hiddenFilters().has("paused")}
            onPress={() => toggleFilter("paused")}
          />
          <StatusCountRow
            testID="next-auto-count-events"
            dot={c().ink}
            label={uiText("autoCalEvents")}
            count={counts().events}
            filterable={false}
            hidden={false}
            onPress={() => {}}
          />
        </View>

        <View style={{ gap: space[4] }}>
          <NextText
            variant="caption"
            tone="mutedInk"
            weight={weight.strong}
            style={{ paddingHorizontal: space[8] }}
          >
            {uiText("autoCalUpcoming")}
          </NextText>
          <If when={upcoming().length === 0}>
            <NextText
              variant="caption"
              tone="faint"
              lines={1}
              style={{ paddingHorizontal: space[8] }}
            >
              —
            </NextText>
          </If>
          <Each of={upcoming()} key={(item) => item.id}>
            {(item) => (
              <View
                testID={`next-auto-upcoming-${item().id}`}
                role="button"
                accessibilityLabel={item().name}
                onPress={() => openUpcoming(item())}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                focusVisibleStyle={focusRing(c(), "inset")}
                style={{
                  paddingHorizontal: space[8],
                  paddingVertical: space[4],
                  borderRadius: radius.md,
                  gap: space[1],
                  cursor: "pointer",
                }}
              >
                <NextText
                  variant="caption"
                  tone="ink"
                  weight={weight.medium}
                  lines={1}
                >
                  {item().name}
                </NextText>
                <NextText variant="caption" tone="faint" mono tabular lines={1}>
                  {`${dayWord(item().nextRunAt!)} ${clockTime(item().nextRunAt!)}`}
                </NextText>
              </View>
            )}
          </Each>
        </View>
      </View>

      {/* Calendar column: banner, selection strip, toolbar, band, then the hour grid. */}
      <View style={{ ...grow, minWidth: 0 }}>
        <If when={props.captainPaused}>
          <View style={{ paddingHorizontal: space[20], paddingTop: space[12] }}>
            <NextStatusBanner
              testID="next-auto-calendar-captain-banner"
              tone="warning"
              title={uiText("captainIsOffSoRoutinesAre")}
              detail={captainOffReasonText(props.status)}
              trailing={
                props.canTurnCaptainOn ? (
                  <AutoButton
                    testID="next-auto-calendar-turn-captain-on"
                    label={uiText("turnCaptainOn")}
                    variant="secondary"
                    compact
                    disabled={props.turningCaptainOn}
                    onPress={props.onEnableCaptain}
                  />
                ) : undefined
              }
              style={{
                paddingVertical: space[12],
                paddingHorizontal: space[16],
              }}
            />
          </View>
        </If>

        <If when={props.actionError}>
          <View style={{ paddingHorizontal: space[20], paddingTop: space[12] }}>
            <NextStatusBanner
              testID="next-auto-calendar-error-banner"
              tone="danger"
              message={props.actionError}
              trailing={
                <AutoIconButton
                  icon="close"
                  label={uiText("close")}
                  onPress={props.onDismissError}
                />
              }
            />
          </View>
        </If>

        <If when={selected()}>
          {(routine) => (
            <View style={{ paddingTop: space[12] }}>
              <SelectedStrip
                routine={routine()}
                captainOn={props.captainOn}
                canUpdate={props.canUpdate}
                canRun={props.canRun}
                running={Boolean(props.runningIds[routine().id])}
                onClose={() => selectedId.set(null)}
                onToggle={() => props.onToggle(routine())}
                onRunNow={() => props.onRunNow(routine())}
                onEdit={() => props.onEdit(routine())}
              />
            </View>
          )}
        </If>

        {/* Toolbar: month and range, today, step buttons, and the viewer's local clock. */}
        <View
          style={{
            ...row,
            height: toolbarHeight,
            paddingHorizontal: space[20],
            gap: space[8],
          }}
        >
          <NextText
            variant="small"
            tone="ink"
            weight={weight.strong}
            tracking="tight"
            lines={1}
          >
            {toolbarRange(isWeek(), days())}
          </NextText>
          <AutoButton
            testID="next-auto-cal-today"
            label={uiText("autoCalToday")}
            variant="secondary"
            compact
            onPress={goToday}
          />
          <AutoIconButton
            testID="next-auto-cal-prev"
            icon="back"
            label={
              isWeek() ? uiText("autoCalPrevWeek") : uiText("autoCalPrevDay")
            }
            onPress={() => stepAnchor(-1)}
          />
          <AutoIconButton
            testID="next-auto-cal-next"
            icon="right"
            label={
              isWeek() ? uiText("autoCalNextWeek") : uiText("autoCalNextDay")
            }
            onPress={() => stepAnchor(1)}
          />
          <View style={{ marginLeft: "auto", ...row }}>
            <NextText variant="caption" tone="faint" mono tabular lines={1}>
              {clockTime(now())}
            </NextText>
          </View>
        </View>

        {/* Events band: triggers and schedules too frequent for an hour grid. */}
        <If when={plan().band.length > 0}>
          <View
            testID="next-auto-band"
            style={{
              ...row,
              flexWrap: "wrap",
              paddingHorizontal: space[20],
              paddingBottom: space[8],
              gap: space[4],
            }}
          >
            <NextText
              variant="caption"
              tone="mutedInk"
              weight={weight.strong}
              style={{ marginRight: space[4] }}
            >
              {uiText("autoCalEvents")}
            </NextText>
            <Each of={plan().band} key={(entry) => entry.routine.id}>
              {(entry) => (
                <If when={!hiddenFilters().has(entry().status)}>
                  <BandChip
                    routine={entry().routine}
                    status={entry().status}
                    label={entry().label}
                    onOpen={() => {
                      selectedId.set(entry().routine.id);
                      props.onOpenReport(entry().routine);
                    }}
                  />
                </If>
              )}
            </Each>
          </View>
        </If>

        {/* Day headers, aligned with the grid columns below. */}
        <View style={{ ...row, paddingHorizontal: space[20] }}>
          <View style={{ width: rulerWidth, flexShrink: 0 }} />
          <Each of={plan().days} key={(day) => String(day.dayStart)}>
            {(day) => {
              const isFirst = () => day().dayStart === plan().days[0]!.dayStart;
              const isToday = () => day().dayStart === todayStart();
              return (
                <View
                  testID={`next-auto-dayhead-${Math.round(
                    (day().dayStart - plan().days[0]!.dayStart) / DAY_MS,
                  )}`}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    alignItems: "center",
                    marginLeft: isFirst() ? 0 : border.hair,
                    paddingBottom: space[4],
                  }}
                >
                  <NextText
                    variant="caption"
                    tone={isToday() ? "ink" : "mutedInk"}
                    weight={isToday() ? weight.strong : weight.medium}
                    lines={1}
                  >
                    {`${weekday(new Date(day().dayStart).getDay())} ${dayFormat().format(new Date(day().dayStart))}`}
                  </NextText>
                </View>
              );
            }}
          </Each>
        </View>

        {renderGrid()}
      </View>
    </View>
  );
}
