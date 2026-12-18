import type { RoutineSummary } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { demoDefaultForUrl } from "../src/next/pages/automations/calendar-demo";
import {
  CALENDAR_MAX_PER_DAY,
  calendarStatus,
  nowLineScrollY,
  occurrenceOwnClock,
  planCalendarWindow,
} from "../src/next/pages/automations/week-calendar";

const viewerZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;

// A fixed Monday, so the window never moves with the clock the test runs on.
const weekStart = new Date(2026, 11, 14).getTime();
const weekDays = Array.from({ length: 7 }, (_, index) => {
  const day = new Date(weekStart);
  return new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate() + index,
  ).getTime();
});

const routine = (overrides: Partial<RoutineSummary>): RoutineSummary => ({
  id: "r1",
  name: "Daily CI check",
  schedule: { kind: "daily", time: "09:00" },
  trigger: null,
  timezone: viewerZone,
  enabled: true,
  nextRunAt: null,
  revising: false,
  unseenReports: 0,
  unseenFailures: 0,
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_000_000,
  runs: [],
  ...overrides,
});

const allOccurrences = (plan: ReturnType<typeof planCalendarWindow>) =>
  plan.days.flatMap((day) => day.slots.flatMap((slot) => slot.named));

test("a cron that fires more than four times a day goes to the events band, not the hour grid", () => {
  const plan = planCalendarWindow({
    routines: [
      routine({
        id: "flood",
        schedule: { kind: "cron", cron: "*/30 * * * *" },
      }),
    ],
    days: weekDays,
  });
  expect(allOccurrences(plan)).toEqual([]);
  expect(plan.band.map((entry) => entry.routine.id)).toEqual(["flood"]);
  // The band's label is the roster's own schedule summary: the raw cron.
  expect(plan.band[0]?.label).toContain("*/30");
});

test("an hourly schedule on the four-a-day boundary stays in the grid; a denser one floods to the band", () => {
  const sparse = planCalendarWindow({
    routines: [routine({ id: "h6", schedule: { kind: "hourly", every: 6 } })],
    days: weekDays,
  });
  // Four a day, but the window starts exactly at midnight: that run belongs to the boundary
  // itself, so the first day shows 06:00, 12:00, 18:00 and the rest show four.
  const sparseTimes = allOccurrences(sparse);
  expect(sparseTimes).toHaveLength(27);
  expect(new Date(sparseTimes[0]!.at).getHours()).toBe(0 + 6);

  const dense = planCalendarWindow({
    routines: [routine({ id: "h4", schedule: { kind: "hourly", every: 4 } })],
    days: weekDays,
  });
  expect(allOccurrences(dense)).toEqual([]);
  expect(dense.band.map((entry) => entry.routine.id)).toEqual(["h4"]);
  expect(dense.band[0]?.label).toContain("4");
});

test("a paused routine still occupies its schedule's slots, drawn as paused", () => {
  const plan = planCalendarWindow({
    routines: [
      routine({
        id: "paused",
        enabled: false,
        schedule: { kind: "weekly", days: [2], time: "18:00" },
      }),
    ],
    days: weekDays,
  });
  const times = allOccurrences(plan);
  expect(times).toHaveLength(1);
  expect(times[0]?.status).toBe("paused");
  // Tuesday of the window, at the viewer's 18:00.
  expect(new Date(times[0]!.at).getDay()).toBe(2);
  expect(new Date(times[0]!.at).getHours()).toBe(18);
});

test("a trigger-only routine never enters the hour grid; it is a band entry without a clock time", () => {
  const plan = planCalendarWindow({
    routines: [
      routine({
        id: "evented",
        schedule: null,
        trigger: {
          provider: "github",
          source: "github",
          trigger: "pr_opened",
          accountId: null,
          config: {},
          instanceId: "ti-1",
          mode: "webhook",
          pollingIntervalMinutes: null,
          fallbackReason: null,
          status: "active",
          lastError: null,
          lastEventAt: null,
        },
      }),
    ],
    days: weekDays,
  });
  expect(allOccurrences(plan)).toEqual([]);
  expect(plan.band).toHaveLength(1);
  expect(plan.band[0]?.status).toBe("scheduled");
});

test("same-hour slots name at most two routines and fold the rest into +N", () => {
  const plan = planCalendarWindow({
    routines: [
      routine({ id: "a" }),
      routine({ id: "b" }),
      routine({ id: "c" }),
    ],
    days: weekDays,
  });
  for (const day of plan.days) {
    expect(day.slots).toHaveLength(1);
    expect(day.slots[0]?.hour).toBe(9);
    expect(day.slots[0]?.named.map((item) => item.routine.id)).toEqual([
      "a",
      "b",
    ]);
    expect(day.slots[0]?.more).toBe(1);
    expect(day.slots[0]?.occurrences).toHaveLength(3);
  }
});

test("a cron the clock rejects is listed in the events band instead of disappearing", () => {
  const plan = planCalendarWindow({
    routines: [
      routine({
        id: "broken",
        schedule: { kind: "cron", cron: "not a cron" },
      }),
    ],
    days: weekDays,
  });
  expect(allOccurrences(plan)).toEqual([]);
  expect(plan.band.map((entry) => entry.routine.id)).toEqual(["broken"]);
});

test("the now line sits one third of the way down the viewport", () => {
  const dayStart = new Date(2026, 11, 14).getTime();
  const noon = new Date(2026, 11, 14, 12, 0).getTime();
  expect(nowLineScrollY(noon, dayStart, 600, 56)).toBe(12 * 56 - 200);
  expect(nowLineScrollY(noon, dayStart, 0, 56)).toBe(12 * 56 - 112);
  expect(nowLineScrollY(dayStart, dayStart, 600, 56)).toBe(0);
});

test("block state follows the roster's rules: running beats paused, failure turns a live routine red", () => {
  expect(calendarStatus(routine({ enabled: false }), { r1: true })).toBe(
    "running",
  );
  expect(calendarStatus(routine({ enabled: false }))).toBe("paused");
  expect(calendarStatus(routine({ unseenFailures: 1 }))).toBe("failed");
  expect(
    calendarStatus(
      routine({
        runs: [
          {
            id: "run-x",
            routineId: "r1",
            startedBy: "schedule",
            status: "failed",
            startedAt: 1_700_000_000_000,
            finishedAt: 1_700_000_000_000,
            title: null,
            sessionId: null,
          },
        ],
      }),
    ),
  ).toBe("failed");
  expect(calendarStatus(routine({}))).toBe("scheduled");
  expect(CALENDAR_MAX_PER_DAY).toBe(4);
});

test("a block in the viewer's own zone shows no second clock; a foreign zone reads its own clock", () => {
  const at = new Date(2026, 11, 14, 9, 0).getTime();
  expect(
    occurrenceOwnClock(routine({ timezone: viewerZone }), at),
  ).toBeUndefined();
  // An offset zone (the client runtime may not know every IANA name the host accepted).
  const own = occurrenceOwnClock(routine({ timezone: "+01:00" }), at);
  expect(own).toMatch(/^\d{2}:\d{2}$/);
});

test("sample data turns on for the 18790 preview address, and stays off everywhere else", () => {
  expect(demoDefaultForUrl("http://127.0.0.1:18790/routines")).toBe(true);
  expect(demoDefaultForUrl("http://localhost:18790/")).toBe(true);
  expect(demoDefaultForUrl("http://127.0.0.1:18790/routines?caldemo=1")).toBe(
    true,
  );
  expect(demoDefaultForUrl("http://127.0.0.1:8790/routines?caldemo=1")).toBe(
    false,
  );
  expect(demoDefaultForUrl("https://eta.example/routines?caldemo=1")).toBe(
    false,
  );
  expect(demoDefaultForUrl("http://127.0.0.1:8790/routines")).toBe(false);
  expect(demoDefaultForUrl("http://127.0.0.1:3000/routines")).toBe(false);
  expect(demoDefaultForUrl(null)).toBe(false);
});
