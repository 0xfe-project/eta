import type {
  RoutineSchedule,
  RoutineSummary,
  RunListing,
  RunStatus,
} from "@eta/client-contracts";
import type { Translate } from "../../i18n/messages";
import type { routinesMessages } from "./messages";
import { WATCH_TRIGGER_PROVIDER } from "@eta/client-contracts";

export type RoutinesText = Translate<keyof (typeof routinesMessages)["en"]>;

const DAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
] as const;

const RESULTS = {
  failed: "failed",
  sent: "sent",
  no_news: "noNews",
  running: "running",
  skipped: "skipped",
} as const satisfies Record<RunStatus, string>;

export function timeText(epochMs: number): string {
  const at = new Date(epochMs);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
}

function clockText(schedule: RoutineSchedule, t: RoutinesText): string {
  switch (schedule.kind) {
    case "daily":
      return t("daily", { time: schedule.time });
    case "weekly":
      return t("weekly", {
        days: schedule.days
          .flatMap((day) => (DAYS[day] === undefined ? [] : [t(DAYS[day])]))
          .join(t("daySeparator")),
        time: schedule.time,
      });
    case "hourly":
      return schedule.every === 1
        ? t("everyHour")
        : t("everyHours", { count: schedule.every });
    case "cron":
      return t("cron", { cron: schedule.cron });
    default: {
      const newer: { kind: string } = schedule;
      return newer.kind;
    }
  }
}

export function scheduleText(routine: RoutineSummary, t: RoutinesText): string {
  const { schedule, trigger } = routine;
  return [
    schedule === null ? "" : clockText(schedule, t),
    !trigger
      ? ""
      : trigger.provider === WATCH_TRIGGER_PROVIDER
        ? t("watching")
        : t("onEvent", { event: trigger.trigger }),
  ]
    .filter((part) => part !== "")
    .join(" · ");
}

export function resultText(status: RunStatus, t: RoutinesText): string {
  const known: (typeof RESULTS)[RunStatus] | undefined = Object.hasOwn(
    RESULTS,
    status,
  )
    ? RESULTS[status]
    : undefined;
  return known === undefined ? status : t(known);
}

export function lastFinished(routine: RoutineSummary): RunListing | undefined {
  return routine.runs.find((run) => run.status !== "running");
}

export function hasFailed(routine: RoutineSummary): boolean {
  return (
    lastFinished(routine)?.status === "failed" ||
    routine.trigger?.status === "error"
  );
}

export function failuresFirst(
  routines: readonly RoutineSummary[],
): RoutineSummary[] {
  return [...routines].sort(
    (a, b) => Number(hasFailed(b)) - Number(hasFailed(a)),
  );
}
