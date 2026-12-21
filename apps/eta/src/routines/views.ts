/**
 * Routines as the wire shows them. Every view is a read of the rows, so a view can never disagree
 * with the database; the only thing computed is the next run, from the schedule and the clock.
 */
import type {
  BriefView,
  FeedbackView,
  RoutineInfo,
  RoutineRunStepView,
  RoutineSummary,
  RunListing,
  RunView,
} from "@eta/client-contracts";
import type {
  BriefRecord,
  FeedbackRecord,
  RoutineRecord,
  RoutineStore,
  RunRecord,
  RunStepSummary,
} from "./store";
import { nextRunAfter } from "./schedule";

export interface ViewDeps {
  store: RoutineStore;
  now: () => number;
  captainAgentId?: (() => string | null) | undefined;
}

/** How many runs a line of the list carries, and how many a routine's own page does. */
const LISTED_RUNS = 14;
const DETAILED_RUNS = 30;

export const listingOf = (
  run: RunRecord,
  summary?: RunStepSummary,
): RunListing => ({
  id: run.id,
  routineId: run.routineId,
  startedBy: run.startedBy,
  status: run.status,
  startedAt: run.startedAt,
  finishedAt: run.finishedAt,
  title: run.title,
  sessionId: run.sessionId,
  ...(run.tokenCount > 0 || (summary !== undefined && summary.stepCount > 0)
    ? { tokenCount: run.tokenCount }
    : {}),
  ...(summary !== undefined && summary.stepCount > 0
    ? { stepCount: summary.stepCount }
    : {}),
  ...(run.status === "running" && summary?.activeStepTitle != null
    ? { activeStepTitle: summary.activeStepTitle }
    : {}),
});

export function infoOf(deps: ViewDeps, routine: RoutineRecord): RoutineInfo {
  const { store } = deps;
  const unseen = store.unseen(routine.id);
  return {
    id: routine.id,
    name: routine.name,
    ...(routine.conversationId === null
      ? {}
      : { conversationId: routine.conversationId }),
    schedule: routine.schedule,
    trigger: store.triggerView(routine.id) ?? null,
    ...(routine.execution === null ? {} : { execution: routine.execution }),
    timezone: routine.timezone,
    enabled: routine.enabled,
    nextRunAt:
      routine.enabled && routine.schedule !== null
        ? nextRunOf(deps, routine)
        : null,
    revising: store.pendingFeedback(routine.id).length > 0,
    unseenReports: unseen.reports,
    unseenFailures: unseen.failures,
    createdAt: routine.createdAt,
    updatedAt: routine.updatedAt,
  };
}

export function summaryOf(
  deps: ViewDeps,
  routine: RoutineRecord,
): RoutineSummary {
  const runs = deps.store.runs(routine.id, LISTED_RUNS);
  const summaries = deps.store.stepSummariesOf(runs.map((run) => run.id));
  return {
    ...infoOf(deps, routine),
    runs: runs.map((run) => listingOf(run, summaries.get(run.id))),
  };
}

export const feedbackViewOf = (feedback: FeedbackRecord): FeedbackView => ({
  id: feedback.id,
  runId: feedback.runId,
  text: feedback.text,
  createdAt: feedback.createdAt,
  briefVersion: feedback.briefVersion,
  revisionFailed: feedback.revisionFailed,
});

export function runsOf(deps: ViewDeps, routineId: string): RunView[] {
  const routine = deps.store.get(routineId);
  const isPromptMode =
    routine === undefined ||
    routine.execution === null ||
    routine.execution.mode === "prompt";
  const runs = deps.store.runs(routineId, DETAILED_RUNS);
  const stepsByRun = deps.store.stepsOf(runs.map((run) => run.id));
  return runs.map((run) => {
    const storedSteps = stepsByRun.get(run.id) ?? [];
    const steps: RoutineRunStepView[] =
      storedSteps.length === 0 && isPromptMode && run.sessionId !== null
        ? [
            {
              id: `prompt-${run.id}`,
              index: 0,
              kind: "agent",
              title: `Captain · ${routine?.name ?? "Routine"}`,
              status:
                run.status === "running"
                  ? "running"
                  : run.status === "failed"
                    ? "failed"
                    : run.status === "skipped"
                      ? "skipped"
                      : "completed",
              startedAt: run.startedAt,
              finishedAt: run.finishedAt,
              durationMs:
                run.finishedAt === null
                  ? null
                  : Math.max(0, run.finishedAt - run.startedAt),
              preview: null,
              commands: [],
              error: run.status === "failed" ? run.error : null,
              skipReason: run.status === "skipped" ? run.error : null,
              agentId: deps.captainAgentId?.() ?? null,
              sessionId: run.sessionId,
              tokenCount: run.tokenCount,
            },
          ]
        : storedSteps;
    let activeStepTitle: string | null = null;
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      if (steps[i]!.status === "running") {
        activeStepTitle = steps[i]!.title;
        break;
      }
    }
    return {
      ...listingOf(run, {
        stepCount: storedSteps.length > 0 ? storedSteps.length : steps.length,
        activeStepTitle,
      }),
      report: run.report,
      // Not the handoff: it is the next run's alone (`tools.ts`), and no view carries it.
      error: run.error,
      gateReason: run.gateReason,
      steps,
      seenAt: run.seenAt,
      feedback: deps.store.feedbackOn(run.id).map(feedbackViewOf),
    };
  });
}

export function briefViewOf(deps: ViewDeps, brief: BriefRecord): BriefView {
  return {
    version: brief.version,
    text: brief.text,
    createdAt: brief.createdAt,
    feedback:
      brief.feedbackId === null
        ? null
        : (deps.store.feedback(brief.feedbackId)?.text ?? null),
  };
}

export function briefsOf(deps: ViewDeps, routineId: string): BriefView[] {
  return deps.store.briefs(routineId).map((brief) => briefViewOf(deps, brief));
}

/** When the clock runs the routine next; null when it has no schedule or no further time. */
function nextRunOf(deps: ViewDeps, routine: RoutineRecord): number | null {
  if (routine.schedule === null) return null;
  try {
    return nextRunAfter(routine.schedule, routine.timezone, deps.now()) ?? null;
  } catch {
    // A zone this runtime no longer knows: there is no next time to promise.
    return null;
  }
}
