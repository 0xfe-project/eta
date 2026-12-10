import type { RoutineSummary } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  buildRoutineSchedule,
  composeBriefWithTarget,
  formatRunDuration,
  parseReportBlocks,
  parseRoutineTriggerKind,
  partitionRoutines,
  routineHealthBars,
  routineScheduleSummary,
  runHeadline,
} from "../src/shared/routines/automations";

const baseRoutine = (overrides: Partial<RoutineSummary>): RoutineSummary => ({
  id: "r1",
  name: "Daily CI check",
  schedule: { kind: "daily", time: "09:00" },
  trigger: null,
  timezone: "Europe/Berlin",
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

test("partitionRoutines separates attention, active, and paused routines", () => {
  const r1 = baseRoutine({ id: "r1", enabled: true, unseenReports: 1 });
  const r2 = baseRoutine({ id: "r2", enabled: true, unseenFailures: 1 });
  const r3 = baseRoutine({ id: "r3", enabled: true });
  const r4 = baseRoutine({ id: "r4", enabled: false, unseenReports: 1 });

  const result = partitionRoutines([r1, r2, r3, r4]);
  expect(result.attention.map((r) => r.id)).toEqual(["r1", "r2"]);
  expect(result.active.map((r) => r.id)).toEqual(["r1", "r2", "r3"]);
  expect(result.paused.map((r) => r.id)).toEqual(["r4"]);
});

test("routineHealthBars pads to 7 bars oldest-to-newest", () => {
  const bars = routineHealthBars([
    { status: "failed" },
    { status: "sent" },
    { status: "no_news" },
  ]);
  expect(bars).toEqual(["skip", "skip", "skip", "skip", "ok", "ok", "fail"]);
});

test("formatRunDuration formats milliseconds, seconds, and minutes", () => {
  expect(
    formatRunDuration({ startedAt: 1000, finishedAt: 1420, status: "sent" }),
  ).toBe("420ms");
  expect(
    formatRunDuration({ startedAt: 1000, finishedAt: 39_000, status: "sent" }),
  ).toBe("38s");
  expect(
    formatRunDuration({ startedAt: 1000, finishedAt: 73_000, status: "sent" }),
  ).toBe("1m 12s");
  expect(
    formatRunDuration({ startedAt: 1000, finishedAt: null, status: "running" }),
  ).toBeUndefined();
});

test("parseRoutineTriggerKind and buildRoutineSchedule validate inputs", () => {
  expect(parseRoutineTriggerKind(baseRoutine({}))).toBe("schedule");
  expect(
    parseRoutineTriggerKind(
      baseRoutine({
        schedule: null,
        trigger: {
          provider: "github",
          source: "github",
          trigger: "pr_opened",
          accountId: null,
          config: {},
          instanceId: null,
          mode: "webhook",
          pollingIntervalMinutes: null,
          fallbackReason: null,
          status: "active",
          lastError: null,
          lastEventAt: null,
        },
      }),
    ),
  ).toBe("trigger");

  expect(
    buildRoutineSchedule({
      kind: "weekly",
      time: "09:30",
      days: [5, 1, 3],
      every: 1,
      cron: "",
    }),
  ).toEqual({ kind: "weekly", time: "09:30", days: [1, 3, 5] });

  expect(
    buildRoutineSchedule({
      kind: "cron",
      time: "09:00",
      days: [1],
      every: 1,
      cron: "0 9 * * *",
    }),
  ).toEqual({ kind: "cron", cron: "0 9 * * *" });

  expect(
    buildRoutineSchedule({
      kind: "cron",
      time: "09:00",
      days: [1],
      every: 1,
      cron: "bad cron",
    }),
  ).toBeUndefined();
});

test("parseReportBlocks splits markdown into heading, list, code, and paragraph blocks", () => {
  const blocks = parseReportBlocks(
    "## Summary\n\nAll green.\n\n- Check A\n- Check B\n\n```\nbun test\n```",
  );
  expect(blocks).toEqual([
    { kind: "heading", text: "Summary" },
    { kind: "paragraph", text: "All green." },
    { kind: "list", items: ["Check A", "Check B"] },
    { kind: "code", text: "bun test" },
  ]);
});

test("routineScheduleSummary, runHeadline, and composeBriefWithTarget format cleanly", () => {
  expect(routineScheduleSummary(baseRoutine({}))).toContain("09:00");
  expect(
    runHeadline({
      title: null,
      status: "sent",
      report: "# PR Status\nAll checks green.",
    }),
  ).toBe("PR Status");
  expect(composeBriefWithTarget("Inspect CI", "eta")).toContain("eta");
});
