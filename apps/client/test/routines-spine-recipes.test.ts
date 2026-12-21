import type { RoutineRunStepView } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { resolveRoutineConversationId } from "../src/shared/routines/automations";
import {
  recipeText,
  resolveStarterRecipe,
  STARTER_RECIPES,
} from "../src/shared/routines/recipes";
import {
  buildSpineFromDryRun,
  buildSpineFromRun,
  buildSpineViewModel,
  dayBucketOf,
  formatStepDuration,
  groupRunsByDay,
  resolveStepIcon,
} from "../src/shared/routines/spine";

function makeStep(
  overrides: Partial<RoutineRunStepView> & { id: string; index: number },
): RoutineRunStepView {
  return {
    kind: "code",
    title: `Step ${overrides.index}`,
    status: "completed",
    startedAt: 1_000,
    finishedAt: 1_064,
    durationMs: 64,
    preview: null,
    commands: [],
    error: null,
    skipReason: null,
    agentId: null,
    sessionId: null,
    tokenCount: 0,
    ...overrides,
  };
}

test("spine: dayBucketOf and groupRunsByDay group into Today, Yesterday, and Earlier with tabular labels", () => {
  const now = new Date(2026, 11, 21, 14, 0, 0).getTime();
  const todayAt = new Date(2026, 11, 21, 10, 5, 0).getTime();
  const yesterdayAt = new Date(2026, 11, 20, 15, 0, 0).getTime();
  const earlierAt = new Date(2026, 11, 18, 9, 0, 0).getTime();

  expect(dayBucketOf(todayAt, now)).toBe("today");
  expect(dayBucketOf(yesterdayAt, now)).toBe("yesterday");
  expect(dayBucketOf(earlierAt, now)).toBe("earlier");

  const groups = groupRunsByDay(
    [
      {
        id: "r-today",
        routineId: "rt-1",
        startedBy: "schedule",
        status: "no_news",
        startedAt: todayAt,
        finishedAt: todayAt + 64,
        title: null,
        sessionId: null,
        gateReason: "All green",
      },
      {
        id: "r-yesterday",
        routineId: "rt-1",
        startedBy: "schedule",
        status: "sent",
        startedAt: yesterdayAt,
        finishedAt: yesterdayAt + 146_000,
        title: "Merged 4 PRs",
        sessionId: "sess-y",
      },
      {
        id: "r-earlier",
        routineId: "rt-1",
        startedBy: "schedule",
        status: "failed",
        startedAt: earlierAt,
        finishedAt: earlierAt + 12_300,
        title: "Failed",
        sessionId: null,
      },
    ],
    now,
  );

  expect(groups.map((g) => g.key)).toEqual(["today", "yesterday", "earlier"]);
  expect(groups[0]!.items[0]!.dotTone).toBe("strong");
  expect(groups[0]!.items[0]!.durationLabel).toBe("64ms");
  expect(groups[1]!.items[0]!.dotTone).toBe("green");
  expect(groups[1]!.items[0]!.durationLabel).toBe("2m 26s");
  expect(groups[2]!.items[0]!.timeLabel).toBe("12-18");
  expect(groups[2]!.items[0]!.dotTone).toBe("red");
  expect(groups[2]!.items[0]!.durationLabel).toBe("12.3s");
});

test("spine: formatStepDuration and resolveStepIcon follow Prototype v5 conventions", () => {
  expect(formatStepDuration(64, "completed")).toBe("64ms");
  expect(formatStepDuration(16_300, "completed")).toBe("16.3s");
  expect(formatStepDuration(38_000, "completed")).toBe("38s");
  expect(formatStepDuration(124_000, "completed")).toBe("2m 04s");
  expect(formatStepDuration(120_000, "completed")).toBe("2m");
  expect(formatStepDuration(0, "skipped")).toMatch(/Skip|跳过/);
  expect(formatStepDuration(null, "running", 10_000, 14_200)).toBe("4.2s");

  expect(resolveStepIcon("code")).toEqual({
    icon: "terminal",
    iconTone: "darkSlate",
  });
  expect(resolveStepIcon("gate")).toEqual({
    icon: "terminal",
    iconTone: "darkSlate",
  });
  expect(resolveStepIcon("agent")).toEqual({
    icon: "captain",
    iconTone: "violet",
  });
});

test("spine: gate-stop placement deduplicates when:false short-circuit and expands failed/agent steps by default", () => {
  // 1. when:false downstream skipped agent step after a completed probe
  const whenSkipped = buildSpineFromRun({
    gateReason: "All checks green",
    steps: [
      makeStep({
        id: "g1",
        index: 0,
        kind: "code",
        title: "Probe PR checks",
        preview: '{"failed":[]}',
      }),
      makeStep({
        id: "g2",
        index: 1,
        kind: "agent",
        title: "Captain · Diagnose",
        status: "skipped",
        durationMs: 0,
        skipReason: "All checks green",
      }),
      makeStep({
        id: "g3",
        index: 2,
        kind: "code",
        title: "Notify",
        status: "skipped",
        durationMs: 0,
        skipReason: "All checks green",
      }),
    ],
  });

  expect(whenSkipped.items.map((item) => item.type)).toEqual([
    "step",
    "gate-stop",
    "step",
    "step",
  ]);
  expect(whenSkipped.items.at(-1)?.hasConnector).toBe(false);
  expect(whenSkipped.items[0]?.hasConnector).toBe(true);
  const g1 = whenSkipped.items[0]!;
  const g2 = whenSkipped.items[2]!;
  expect(g1.type === "step" && g1.step.defaultExpanded).toBe(false);
  expect(g2.type === "step" && g2.step.dashedConnector).toBe(true);
  expect(g2.type === "step" && g2.step.defaultExpanded).toBe(false);

  // 2. check() guard short-circuit -> completed gate step with skipReason places gate-stop after step
  const checkStopped = buildSpineFromDryRun({
    gateReason: "No new red CI",
    steps: [
      makeStep({
        id: "gate-0",
        index: 0,
        kind: "gate",
        title: "Pre-check guard",
        status: "completed",
        skipReason: "No new red CI",
      }),
    ],
  });
  expect(checkStopped.items.map((i) => i.type)).toEqual(["step", "gate-stop"]);
  expect(checkStopped.items[1]?.hasConnector).toBe(false);

  // 3. Failed code step and completed agent step default to expanded
  const mixed = buildSpineViewModel([
    makeStep({
      id: "err-0",
      index: 0,
      kind: "code",
      status: "failed",
      error: "migration modified",
    }),
    makeStep({
      id: "ag-1",
      index: 1,
      kind: "agent",
      status: "completed",
      sessionId: "sess-1",
      commands: ["$ gh pr view 1642"],
    }),
  ]);
  expect(
    mixed.items[0]?.type === "step" && mixed.items[0].step.defaultExpanded,
  ).toBe(true);
  expect(
    mixed.items[1]?.type === "step" && mixed.items[1].step.defaultExpanded,
  ).toBe(true);
});

test("recipes: provides 4 localized Starter Recipes covering all 3 execution modes", () => {
  expect(STARTER_RECIPES).toHaveLength(4);
  const modes = new Set(STARTER_RECIPES.map((r) => r.mode));
  expect(modes).toEqual(new Set(["hybrid", "code-guard-agent", "pure-code"]));

  for (const recipe of STARTER_RECIPES) {
    const en = resolveStarterRecipe(recipe, "UTC", "en-US");
    const zh = resolveStarterRecipe(recipe, "Asia/Shanghai", "zh-CN");
    expect(en.name).toBe(recipeText(recipe.title, "en-US"));
    expect(zh.name).toBe(recipeText(recipe.title, "zh-CN"));
    expect(en.name).not.toBe(zh.name);
    expect(en.execution.mode).toBe("script");
    expect(en.execution.script).toContain('from "eta:routine"');
    expect(en.execution.script).not.toContain("{ eta }");
    expect(en.schedule).not.toBeNull();
    expect(en.timezone).toBe("UTC");
    expect(zh.timezone).toBe("Asia/Shanghai");
    if (recipe.mode === "pure-code") {
      expect(en.execution.script).not.toContain("eta:ai");
      expect(en.execution.budgets?.maxAiCalls).toBe(0);
    } else {
      expect(en.execution.script).toContain('from "eta:ai"');
    }
  }
});

test("automations: resolveRoutineConversationId prefers routine.conversationId over legacy brief suffix", () => {
  const groups = [
    { id: "g-legacy", name: "legacy-group" },
    { id: "g-direct", name: "direct-group" },
  ];
  const briefWithSuffix =
    'Check PR status.\n\nSend the summary to group "legacy-group".';

  // Direct conversationId wins and strips legacy suffix cleanly
  expect(
    resolveRoutineConversationId(
      { conversationId: "g-direct" },
      briefWithSuffix,
      groups,
    ),
  ).toEqual({
    body: "Check PR status.",
    conversationId: "g-direct",
  });

  // Fallback to legacy regex suffix when conversationId is absent/null
  expect(
    resolveRoutineConversationId(
      { conversationId: null },
      briefWithSuffix,
      groups,
    ),
  ).toEqual({
    body: "Check PR status.",
    conversationId: "g-legacy",
  });
  expect(
    resolveRoutineConversationId(undefined, briefWithSuffix, groups),
  ).toEqual({
    body: "Check PR status.",
    conversationId: "g-legacy",
  });
});
