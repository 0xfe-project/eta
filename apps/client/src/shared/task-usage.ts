import type {
  TaskModelUsage,
  TaskRunUsage,
  TaskTokenTotals,
  TaskUsageGroup,
  TaskUsageView,
} from "@eta/client-contracts";
import { reportedTaskTokens } from "./usage-format";

export const OPEN_RUN_STATUSES = new Set(["queued", "starting", "running"]);

/** Sums two nullable token total records while preserving reasoning presence. */
export function sumTokenTotals(
  a: TaskTokenTotals | null,
  b: TaskTokenTotals | null,
): TaskTokenTotals | null {
  if (!b) return a;
  if (!a) return { ...b };
  const reasoning =
    a.reasoning === null && b.reasoning === null
      ? null
      : (a.reasoning ?? 0) + (b.reasoning ?? 0);
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    reasoning,
    total: a.total + b.total,
  };
}

/** Normalizes unreported all-zero token counters on runs, models, and totals to null. */
export function normalizeUsageView(view: TaskUsageView): TaskUsageView {
  let runsWithoutData = 0;
  const runs = view.runs.map((run) => {
    const runTokens = reportedTaskTokens(run.tokens);
    if (!runTokens) runsWithoutData += 1;
    return {
      ...run,
      tokens: runTokens,
      models: run.models.map((entry) => ({
        ...entry,
        tokens: reportedTaskTokens(entry.tokens),
      })),
    };
  });
  return {
    ...view,
    totals: {
      ...view.totals,
      tokens: reportedTaskTokens(view.totals.tokens, view.totals.runs),
      runsWithoutData,
    },
    models: view.models.map((model) => ({
      ...model,
      tokens: reportedTaskTokens(model.tokens, model.runs),
    })),
    runs,
  };
}

/** Narrows a parent usage view to the task's own runs, recomputing totals and model groups. */
export function ownOnlyUsageView(
  view: TaskUsageView,
  taskId: string,
): TaskUsageView {
  const runs = view.runs.filter((run) => run.taskId === taskId);
  const totals: TaskUsageGroup = { tokens: null, runs: 0, runsWithoutData: 0 };
  const models = new Map<string, TaskModelUsage>();
  for (const run of runs) {
    totals.runs += 1;
    const runTokens = reportedTaskTokens(run.tokens);
    if (!runTokens) totals.runsWithoutData += 1;
    totals.tokens = sumTokenTotals(totals.tokens, runTokens);
    for (const entry of run.models) {
      const key = `${entry.provider}\u0000${entry.model}`;
      const group = models.get(key) ?? {
        provider: entry.provider,
        model: entry.model,
        tokens: null,
        runs: 0,
        runsWithoutData: 0,
      };
      group.runs += 1;
      const entryTokens = reportedTaskTokens(entry.tokens);
      if (!entryTokens) group.runsWithoutData += 1;
      group.tokens = sumTokenTotals(group.tokens, entryTokens);
      models.set(key, group);
    }
  }
  return {
    ...view,
    includesSubtasks: false,
    taskIds: [taskId],
    totals,
    models: [...models.values()].sort(
      (a, b) => (b.tokens?.total ?? -1) - (a.tokens?.total ?? -1),
    ),
    runs,
  };
}

/** Filters models that reported at least some token usage. */
export function reportedUsageModels(view: TaskUsageView): TaskModelUsage[] {
  return view.models.filter((model) => Boolean(model.tokens));
}

/** Elapsed duration in milliseconds for a run that has started. */
export function runDurationMs(
  run: Pick<TaskRunUsage, "startedAt" | "finishedAt">,
  now = Date.now(),
): number | undefined {
  if (run.startedAt === null) return undefined;
  return Math.max(0, (run.finishedAt ?? now) - run.startedAt);
}

/** Formats elapsed run duration as `Xs` or `Xm YYs`. */
export function formatRunDuration(ms: number | undefined): string {
  if (ms === undefined) return "—";
  const seconds = Math.floor(ms / 1000);
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

/** Average output tokens/sec of a finished run (>= 1s, tool time included). */
export function runAverageOutputRate(
  run: Pick<TaskRunUsage, "startedAt" | "finishedAt" | "tokens" | "status">,
  now = Date.now(),
): number | undefined {
  const ms = runDurationMs(run, now);
  if (!run.tokens || !ms || ms < 1000 || OPEN_RUN_STATUSES.has(run.status)) {
    return undefined;
  }
  return Math.round((run.tokens.output / (ms / 1000)) * 10) / 10;
}

/** Display label of the main model (plus overflow count) for a single run. */
export function formatRunModelLabel(run: Pick<TaskRunUsage, "models">): string {
  const first = run.models.find((model) => model.tokens) ?? run.models[0];
  if (!first) return "—";
  const more = run.models.filter((model) => model.tokens).length - 1;
  return more > 0 ? `${first.model} +${more}` : first.model;
}

export interface UsageRunDisplayRow {
  run: TaskRunUsage;
  folded?: TaskRunUsage[];
}

/**
 * Collapses subtasks that ran more than 3 times into a single summary row until expanded.
 */
export function foldSubtaskUsageRuns(
  runs: readonly TaskRunUsage[],
  isParent: boolean,
  unfoldedTaskIds: readonly string[],
): UsageRunDisplayRow[] {
  if (!isParent) return runs.map((run) => ({ run }));
  const count = new Map<string, number>();
  for (const run of runs) {
    count.set(run.taskId, (count.get(run.taskId) ?? 0) + 1);
  }
  const seen = new Set<string>();
  return runs.flatMap((run) => {
    if (
      (count.get(run.taskId) ?? 0) <= 3 ||
      unfoldedTaskIds.includes(run.taskId)
    ) {
      return [{ run }];
    }
    if (seen.has(run.taskId)) return [];
    seen.add(run.taskId);
    return [{ run, folded: runs.filter((r) => r.taskId === run.taskId) }];
  });
}
