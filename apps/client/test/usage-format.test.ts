import type { BoardTaskView, TaskUsageBrief } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { usageText } from "../src/pages/tasks/usage";
import { formatTaskUsage } from "../src/shared/task-facts";
import {
  axisTicks,
  EMPTY_USAGE_TOTALS,
  formatReportedTokens,
  hasReportedTokens,
  reportedTaskTokens,
} from "../src/shared/usage-format";
import { buildNextLeaderboardRows } from "../src/shared/usage-model";

function makeTask(usage: TaskUsageBrief | null): BoardTaskView {
  const now = Date.now();
  return {
    id: "t-1",
    number: 1,
    title: "Test task",
    status: "in_review",
    createdBy: { kind: "agent", agentId: "ada" },
    assigneeAgentId: "ada",
    conversationId: "group",
    runStatus: null,
    comments: 0,
    createdAt: now - 60_000,
    updatedAt: now - 60_000,
    usage,
  } as unknown as BoardTaskView;
}

test("usage-format treats all-zero counters with requests/runs > 0 as unreported", () => {
  expect(hasReportedTokens(null)).toBe(false);
  expect(hasReportedTokens(undefined)).toBe(false);
  expect(formatReportedTokens(0, null)).toBe("—");

  // Empty zero-request window preserves "0"
  expect(hasReportedTokens(EMPTY_USAGE_TOTALS)).toBe(true);
  expect(formatReportedTokens(0, EMPTY_USAGE_TOTALS)).toBe("0");

  // Active requests/runs with all-zero counters render "—"
  const unreportedReq = { ...EMPTY_USAGE_TOTALS, requests: 3 };
  expect(hasReportedTokens(unreportedReq)).toBe(false);
  expect(formatReportedTokens(0, unreportedReq)).toBe("—");

  const unreportedRun = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    total: 0,
    runs: 2,
  };
  expect(hasReportedTokens(unreportedRun)).toBe(false);
  expect(formatReportedTokens(0, unreportedRun)).toBe("—");

  // Measured positive tokens render normally
  const measured = {
    ...EMPTY_USAGE_TOTALS,
    requests: 2,
    input: 1_200,
    output: 300,
    total: 1_500,
  };
  expect(hasReportedTokens(measured)).toBe(true);
  expect(formatReportedTokens(measured.total, measured)).toBe("1.5K");
});

test("tasks/usage treats all-zero token counters with runs > 0 as no token data", () => {
  const zeroTokens = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: null,
    total: 0,
  };
  expect(reportedTaskTokens(zeroTokens, 1)).toBeNull();
  expect(reportedTaskTokens(zeroTokens, 0)).toEqual(zeroTokens);

  const unreportedBrief: TaskUsageBrief = {
    tokens: zeroTokens,
    model: "qoder-1",
    models: 1,
    runs: 2,
    runsWithoutData: 0,
    liveSessionId: null,
  };
  expect(usageText({ brief: unreportedBrief, withSubtasks: false })).toBe(
    "No token data",
  );
  expect(
    usageText({ brief: unreportedBrief, withSubtasks: false }, { short: true }),
  ).toBe("No data");
  expect(formatTaskUsage(makeTask(unreportedBrief))).toBe("");

  const measuredBrief: TaskUsageBrief = {
    tokens: {
      input: 1_000,
      output: 500,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: null,
      total: 1_500,
    },
    model: "claude-sonnet-4",
    models: 1,
    runs: 1,
    runsWithoutData: 0,
    liveSessionId: null,
  };
  expect(usageText({ brief: measuredBrief, withSubtasks: false })).toBe(
    "1.5k tok",
  );
  expect(formatTaskUsage(makeTask(measuredBrief))).toBe("1.5k");
});

test("next usage leaderboard formats unreported-zero rows as em dash", () => {
  const rows = buildNextLeaderboardRows({
    report: {
      window: "7d",
      provider: null,
      asOf: Date.now(),
      totals: { ...EMPTY_USAGE_TOTALS, requests: 2 },
      priorTotals: null,
      days: [],
      models: [
        {
          provider: "qoder",
          model: "qoder-cli",
          ...EMPTY_USAGE_TOTALS,
          requests: 2,
        },
        {
          provider: "anthropic",
          model: "claude-sonnet-4",
          ...EMPTY_USAGE_TOTALS,
          requests: 1,
          input: 1_000,
          output: 200,
          total: 1_200,
        },
      ],
      providers: [],
      agents: [],
      routines: [],
    },
    tab: "models",
    metric: "tokens",
    agentName: () => undefined,
    routineName: () => undefined,
    providerName: (id) => id,
  });
  expect(rows.find((r) => r.label === "qoder-cli")?.formatted).toBe("—");
  expect(rows.find((r) => r.label === "claude-sonnet-4")?.formatted).toBe(
    "1.2K",
  );
});

test("a chart's grid lines all read differently where the metric counts", () => {
  for (const highest of [0, 1, 2, 5, 40, 4627]) {
    const ticks = axisTicks(highest, true);
    expect(new Set(ticks.map(Math.round)).size).toBe(4);
    expect(ticks[0]).toBeGreaterThan(highest);
  }
  expect(axisTicks(0.4, false)[0]).toBe(1.12);
});
