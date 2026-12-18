/**
 * The pure arithmetic of when a routine runs, shared by the host clock and the client's week
 * calendar: every schedule shape is written down as five-field cron and `croner` does the
 * arithmetic in the routine's own time zone. Nothing here is a mirror of a library's rules: a
 * daily 02:30 on the night the clocks jump runs once at the first moment that exists afterwards,
 * and one that falls in an hour that happens twice runs the first time round, because that is
 * what the library answers and a schedule that disagreed with its own countdown would be worse
 * than either rule.
 */
import type { RoutineSchedule } from "./routines";
import { Cron } from "croner";

/** The schedule as five-field cron. */
export function cronOf(schedule: RoutineSchedule): string {
  switch (schedule.kind) {
    case "cron":
      return schedule.cron;
    case "hourly":
      return `0 */${schedule.every} * * *`;
    case "daily":
    case "weekly": {
      const [hour, minute] = schedule.time.split(":").map(Number);
      const days = schedule.kind === "weekly" ? schedule.days.join(",") : "*";
      return `${minute} ${hour} * * ${days}`;
    }
  }
}

/**
 * The first time after `after` (epoch ms) that the schedule runs in `timezone`; undefined when it
 * never will (February 30th). An unknown zone or a cron the library rejects throws.
 */
export function nextRunAfter(
  schedule: RoutineSchedule,
  timezone: string,
  after: number,
): number | undefined {
  const next = new Cron(cronOf(schedule), { timezone }).nextRun(
    new Date(after),
  );
  return next === null ? undefined : next.getTime();
}
