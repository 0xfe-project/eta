import type { RoutineSummary, TriggerCatalogItem } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  buildRoutineSchedule,
  buildRoutineTriggerPayload,
  CAPTAIN_SUPERVISOR_SETTING_KEY,
  captainOffReasonText,
  composeBriefWithTarget,
  effectiveTriggerModeOf,
  extractTargetGroupFromBrief,
  formatRunDuration,
  parseRoutineTriggerKind,
  partitionRoutines,
  reportBody,
  routineHealthBars,
  routineIsRunning,
  routineScheduleSummary,
  routineTriggerHasError,
  runHeadline,
  scheduleValidationError,
  triggerAccountOptions,
  triggerCatalogSources,
  validatePollingInterval,
  validateTriggerSelection,
} from "../src/shared/routines/automations";
import { parseTriggerConfigSchema } from "../src/shared/routines/trigger-config";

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

const sampleCatalogItem: TriggerCatalogItem = {
  provider: "github",
  source: "github",
  sourceName: "GitHub",
  trigger: "pr_opened",
  name: "PR Opened",
  description: "Triggered on PR open",
  modes: ["webhook", "poll"],
  configSchema: {
    type: "object",
    required: ["repo"],
    properties: {
      repo: { type: "string", title: "Repository" },
      includeDrafts: {
        type: "boolean",
        title: "Include drafts",
        default: false,
      },
    },
  },
  payloadSchema: {},
  accounts: [
    { id: "acc-1", label: "Work GitHub" },
    { id: "acc-2", label: "Personal GitHub" },
  ],
};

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

test("parseRoutineTriggerKind, buildRoutineSchedule, and scheduleValidationError validate inputs", () => {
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

  expect(
    scheduleValidationError({
      kind: "daily",
      time: "25:99",
      days: [1],
      cron: "",
    }),
  ).not.toBe("");
  expect(
    scheduleValidationError({
      kind: "cron",
      time: "09:00",
      days: [1],
      cron: "0 9 *",
    }),
  ).not.toBe("");
  expect(
    scheduleValidationError({
      kind: "daily",
      time: "09:00",
      days: [1],
      cron: "",
    }),
  ).toBe("");
});

test("reportBody strips duplicate leading heading matching run title", () => {
  expect(
    reportBody({
      title: "CI Summary",
      report: "# CI Summary\n\n## Details\nAll green.",
    }),
  ).toBe("## Details\nAll green.");

  expect(
    reportBody({
      title: "CI Summary",
      report: "## Other Heading\nAll green.",
    }),
  ).toBe("## Other Heading\nAll green.");
});

test("composeBriefWithTarget and extractTargetGroupFromBrief round-trip cleanly", () => {
  const groups = [
    { id: "g1", name: "eta" },
    { id: "g2", name: "ops" },
  ];
  const composed = composeBriefWithTarget("Inspect CI", "eta");
  expect(composed).toContain("eta");

  const extracted = extractTargetGroupFromBrief(composed, groups);
  expect(extracted).toEqual({ body: "Inspect CI", groupId: "g1" });

  // Re-composing with a different target replaces instead of duplicating
  const switched = composeBriefWithTarget(composed, "ops");
  expect(switched).toContain("ops");
  expect(switched).not.toContain("eta");
});

test("trigger catalog, account, polling, and payload helpers enforce parity rules", () => {
  expect(triggerCatalogSources([sampleCatalogItem])).toHaveLength(1);
  expect(triggerAccountOptions(sampleCatalogItem, "acc-legacy")).toHaveLength(
    3,
  );
  expect(effectiveTriggerModeOf(null, sampleCatalogItem)).toBeNull();
  expect(effectiveTriggerModeOf(null, { modes: ["poll"] })).toBe("poll");

  expect(validatePollingInterval("0", true, "poll")).not.toBe("");
  expect(validatePollingInterval("15", true, "poll")).toBe("");
  expect(validatePollingInterval("bad", true, "webhook")).toBe("");

  const fields = parseTriggerConfigSchema(
    "github",
    "pr_opened",
    sampleCatalogItem.configSchema,
  );
  // Missing account when >1 accounts exist -> invalid
  expect(
    validateTriggerSelection({
      usesTrigger: true,
      provider: "github",
      source: "github",
      triggerSlug: "pr_opened",
      accountId: null,
      pollingError: "",
      selectedItem: sampleCatalogItem,
      fields,
      config: { repo: "0xfe-project/eta" },
      drafts: {},
    }),
  ).toBe(false);

  // Valid with account + required config
  expect(
    validateTriggerSelection({
      usesTrigger: true,
      provider: "github",
      source: "github",
      triggerSlug: "pr_opened",
      accountId: "acc-1",
      pollingError: "",
      selectedItem: sampleCatalogItem,
      fields,
      config: { repo: "0xfe-project/eta", includeDrafts: true },
      drafts: {},
    }),
  ).toBe(true);

  const payload = buildRoutineTriggerPayload({
    provider: "github",
    source: "github",
    triggerSlug: "pr_opened",
    accountId: "acc-1",
    effectiveMode: "poll",
    pollingIntervalText: "10",
    fields,
    config: { repo: "0xfe-project/eta", includeDrafts: true },
    drafts: {},
    existingTrigger: null,
    configEdited: true,
  });
  expect(payload.pollingIntervalMinutes).toBe(10);
  expect(payload.accountId).toBe("acc-1");
  expect(payload.config).toEqual({
    repo: "0xfe-project/eta",
    includeDrafts: true,
  });
});

test("status, running, trigger error, and schedule summary helpers work as expected", () => {
  expect(CAPTAIN_SUPERVISOR_SETTING_KEY).toBe("supervisorEnabled");
  expect(
    captainOffReasonText({ captainOn: false, reason: "supervisor_off" }),
  ).not.toBe("");
  expect(
    captainOffReasonText({ captainOn: false, reason: "no_model" }),
  ).not.toBe("");

  const runningRoutine = baseRoutine({
    id: "r-run",
    runs: [
      {
        id: "run-1",
        routineId: "r-run",
        startedBy: "user",
        status: "running",
        startedAt: 1000,
        finishedAt: null,
        title: null,
        sessionId: null,
      },
    ],
  });
  expect(routineIsRunning(runningRoutine)).toBe(true);
  expect(
    routineIsRunning(baseRoutine({ id: "r-local" }), { "r-local": true }),
  ).toBe(true);
  expect(
    routineTriggerHasError(
      baseRoutine({
        trigger: {
          provider: "github",
          source: "github",
          trigger: "pr_opened",
          accountId: null,
          config: {},
          instanceId: null,
          mode: "poll",
          pollingIntervalMinutes: 5,
          fallbackReason: null,
          status: "error",
          lastError: "401 Unauthorized",
          lastEventAt: null,
        },
      }),
    ),
  ).toBe(true);

  expect(routineScheduleSummary(baseRoutine({}))).toContain("09:00");
  expect(
    runHeadline({
      title: null,
      status: "sent",
      report: "# PR Status\nAll checks green.",
    }),
  ).toBe("PR Status");
});
