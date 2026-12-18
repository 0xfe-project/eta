/**
 * Which routine shows where on the week calendar.
 *
 * The calendar has two places a routine can appear: the hour grid draws the times a schedule
 * fires, and the events band lists everything that has no place in a grid of hours — event
 * triggers (they fire when the world acts, not when the clock does) and schedules that would
 * flood the grid. The times come from the same `nextRunAfter` the host clock runs, so what the
 * calendar draws is what will actually run.
 */
import type { RoutineSummary } from "@eta/client-contracts";
import { nextRunAfter } from "@eta/client-contracts";
import {
  routineHasFailure,
  routineIsRunning,
  routineScheduleSummary,
  routineTriggerHasError,
} from "../../../shared/routines/automations";

/** The most times a schedule may fire inside one day for the grid; past this it floods the grid, so the whole schedule goes to the events band. */
export const CALENDAR_MAX_PER_DAY = 4;
/** The most named blocks one hour slot shows; the rest of the hour collapses into "+N". */
export const CALENDAR_MAX_NAME_ROWS = 2;

/** Why a block is the color it is. Colors mean state only, never the routine. */
export type CalendarStatus = "scheduled" | "running" | "failed" | "paused";

/** One time a schedule fires inside the visible window, drawn in the browser's own zone. */
export interface CalendarOccurrence {
  routine: RoutineSummary;
  at: number;
  status: CalendarStatus;
}

/** A routine in the events band: event triggers, and schedules too frequent for the grid. */
export interface CalendarBandEntry {
  routine: RoutineSummary;
  status: CalendarStatus;
  /** The schedule summary in words: "每 N 小时", the cron text, or the event source. */
  label: string;
}

/** One day's hour grid: only the hours that hold something. */
export interface CalendarDayPlan {
  /** Local midnight of the day. */
  dayStart: number;
  slots: CalendarHourSlot[];
}

export interface CalendarHourSlot {
  /** The hour of the viewer's clock, 0–23. */
  hour: number;
  /** Every occurrence in the hour, earliest first. The view names two and folds the rest. */
  occurrences: CalendarOccurrence[];
  /** The first occurrences of the hour, drawn with their names. */
  named: CalendarOccurrence[];
  /** How many further occurrences this hour hides behind "+N". */
  more: number;
}

export interface CalendarPlan {
  days: CalendarDayPlan[];
  band: CalendarBandEntry[];
}

/** The state a routine's blocks are drawn in, from the same helpers the duty roster uses. */
export function calendarStatus(
  routine: RoutineSummary,
  runningIds?: Readonly<Record<string, boolean>>,
): CalendarStatus {
  if (routineIsRunning(routine, runningIds)) return "running";
  if (!routine.enabled) return "paused";
  if (routineHasFailure(routine) || routineTriggerHasError(routine)) {
    return "failed";
  }
  return "scheduled";
}

/** The routine's own wall-clock reading of a moment ("09:00"), or undefined on the viewer's zone. */
export function occurrenceOwnClock(
  routine: RoutineSummary,
  at: number,
): string | undefined {
  const viewer = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (routine.timezone === viewer) return undefined;
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: routine.timezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(at);
  } catch {
    // The client runtime knows fewer zones than the host that validated this one; the block
    // still draws in the viewer's grid, it just goes unlabeled.
    return undefined;
  }
}

const localDayStart = (at: number) => {
  const date = new Date(at);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
};

/**
 * Lay the routines out over the given days (local midnights, in order). A schedule fires more than
 * `CALENDAR_MAX_PER_DAY` times on any visible day and the whole routine moves to the band, labeled
 * with its schedule summary; a routine without a schedule lives in the band whatever it is.
 */
export function planCalendarWindow(input: {
  routines: readonly RoutineSummary[];
  /** Local midnights of the visible days, in order. */
  days: readonly number[];
  runningIds?: Readonly<Record<string, boolean>>;
}): CalendarPlan {
  const windowStart = input.days[0];
  const lastDay = input.days[input.days.length - 1];
  if (windowStart === undefined || lastDay === undefined) {
    return { days: [], band: [] };
  }
  const windowEnd = lastDay + 86_400_000;

  const grid = new Map<number, CalendarOccurrence[]>();
  for (const day of input.days) grid.set(day, []);
  const band: CalendarBandEntry[] = [];

  for (const routine of input.routines) {
    const status = calendarStatus(routine, input.runningIds);
    if (routine.schedule === null) {
      // Event triggers and manual routines have no clock time to draw: the band says what they are.
      band.push({
        routine,
        status,
        label: routineScheduleSummary(routine),
      });
      continue;
    }
    const perDay = new Map<number, number>();
    let frequent = false;
    let rejected = false;
    let cursor = windowStart;
    // A day can hold CALENDAR_MAX_PER_DAY grid times, so this bound is reached exactly when the
    // routine has flooded its last visible day — or the schedule has none left.
    const maxTimes = input.days.length * (CALENDAR_MAX_PER_DAY + 1);
    const times: number[] = [];
    for (let seen = 0; seen < maxTimes; seen++) {
      let at: number | undefined;
      try {
        at = nextRunAfter(routine.schedule, routine.timezone, cursor);
      } catch {
        // A cron the library rejects has no grid time. The band still lists it.
        rejected = true;
        break;
      }
      if (at === undefined || at >= windowEnd) break;
      const day = localDayStart(at);
      const count = (perDay.get(day) ?? 0) + 1;
      perDay.set(day, count);
      if (count > CALENDAR_MAX_PER_DAY) {
        frequent = true;
        break;
      }
      times.push(at);
      cursor = at + 1;
    }
    if (frequent || rejected) {
      band.push({ routine, status, label: routineScheduleSummary(routine) });
      continue;
    }
    for (const at of times) {
      const day = localDayStart(at);
      grid.get(day)?.push({ routine, at, status });
    }
  }

  const days: CalendarDayPlan[] = input.days.map((dayStart) => {
    const byHour = new Map<number, CalendarOccurrence[]>();
    for (const occurrence of grid.get(dayStart) ?? []) {
      const hour = new Date(occurrence.at).getHours();
      const list = byHour.get(hour);
      if (list) list.push(occurrence);
      else byHour.set(hour, [occurrence]);
    }
    const slots: CalendarHourSlot[] = [...byHour.entries()]
      .sort(([a], [b]) => a - b)
      .map(([hour, occurrences]) => ({
        hour,
        occurrences,
        named: occurrences.slice(0, CALENDAR_MAX_NAME_ROWS),
        more: Math.max(0, occurrences.length - CALENDAR_MAX_NAME_ROWS),
      }));
    return { dayStart, slots };
  });

  return { days, band };
}

/**
 * Scroll offset that puts `at` about one third of the way down the visible grid.
 * A zero viewport falls back to two hour-rows above the line.
 */
export function nowLineScrollY(
  at: number,
  dayStart: number,
  viewportHeight: number,
  hourHeight: number,
): number {
  const line = ((at - dayStart) / 3_600_000) * hourHeight;
  const above = viewportHeight > 0 ? viewportHeight / 3 : 2 * hourHeight;
  return Math.max(0, Math.round(line - above));
}
