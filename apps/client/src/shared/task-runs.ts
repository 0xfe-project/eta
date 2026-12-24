import type {
  BoardTaskDetail,
  BoardTaskView,
  RunPendingView,
  TaskRunView,
} from "@eta/client-contracts";
import { cleanup, effect, signal } from "nsh";
import { uiText } from "../i18n";

export function isActiveRunStatus(status: TaskRunView["status"]): boolean {
  return status === "queued" || status === "starting" || status === "running";
}

export function activeTaskRun(run: TaskRunView): boolean {
  return isActiveRunStatus(run.status);
}

/** The task itself and the tasks under it whose run is active. */
export function tasksRunningUnder(
  tasks: readonly BoardTaskView[],
  taskId: string,
): BoardTaskView[] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const under = (task: BoardTaskView | undefined): boolean =>
    task !== undefined &&
    (task.id === taskId || (!!task.parentId && under(byId.get(task.parentId))));
  return tasks.filter(
    (task) =>
      task.runStatus && isActiveRunStatus(task.runStatus) && under(task),
  );
}

/**
 * The host has started the run and it has not ended: the only kind whose clock ticks. A queued run
 * has no `startedAt` yet, so it has no time to show.
 */
export function startedTaskRun(run: TaskRunView): boolean {
  return (
    run.startedAt !== null &&
    (run.status === "starting" || run.status === "running")
  );
}

/** The executor's own runs, oldest first: a mentioned agent answering is not the task running. */
function executorRuns(item: BoardTaskDetail): TaskRunView[] {
  return item.runs.filter((run) => run.agentId === null);
}

/** The executor's newest run: what the task's own run state and timing say. */
export function latestExecutorRun(
  item: BoardTaskDetail,
): TaskRunView | undefined {
  return executorRuns(item).at(-1);
}

/** Which of its agent's runs on the task a run is, from 1: the executor's and each mentioned agent's count apart. */
export function runNumber(runs: TaskRunView[], run: TaskRunView): number {
  const own = runs.filter((other) => other.agentId === run.agentId);
  return Math.max(1, own.findIndex((other) => other.id === run.id) + 1);
}

/**
 * Start timestamp of the next run sharing the same session after `run`, bounding a task run's
 * transcript slice to `[run.startedAt ?? run.createdAt, nextRunAt)`.
 */
export function nextTaskRunAt(
  runs: readonly TaskRunView[],
  run: TaskRunView,
): number | undefined {
  if (!run.sessionId) return undefined;
  const idx = runs.findIndex((entry) => entry.id === run.id);
  if (idx < 0) return undefined;
  for (let i = idx + 1; i < runs.length; i += 1) {
    const next = runs[i]!;
    if (next.sessionId === run.sessionId && next.startedAt !== null) {
      return next.startedAt;
    }
  }
  return undefined;
}

/** A run's name, with whose it is: "Run 2 · Ada", or "Answer 1 · Bob (mentioned)". */
export function runTitle(
  runs: TaskRunView[],
  run: TaskRunView,
  name: string,
): string {
  return uiText(run.agentId === null ? "taskRunExecutor" : "taskRunMentioned", {
    number: runNumber(runs, run),
    name,
  });
}

/** What a run that has not ended is doing; "delivered" is the executor's run once the task is in review. */
export type RunDoing =
  | "working"
  | "answering"
  | "starting"
  | "queued"
  | "delivered";

/**
 * What is going on a task right now, one line per run, as on the web: the executor working, an
 * agent mentioned on the task answering, a run waiting its turn. While the task is in review, its
 * executor's delivered run leads. A mentioned agent's answer never reads as the task running.
 */
export function liveRuns(
  item: BoardTaskDetail,
): { run: TaskRunView; doing: RunDoing }[] {
  const lines = item.runs
    .filter((run) => activeTaskRun(run))
    .map((run) => ({
      run,
      doing: (run.status === "queued"
        ? "queued"
        : run.status === "starting"
          ? "starting"
          : run.agentId === null
            ? "working"
            : "answering") as RunDoing,
    }));
  const own = latestExecutorRun(item);
  if (own && !activeTaskRun(own) && item.status === "in_review")
    lines.unshift({ run: own, doing: "delivered" });
  return lines;
}

/**
 * "Ada is working", "Bob is answering (mentioned)", "Ada is queued"; with " · 2 in background" when
 * the run's runtime runs work in the background (`task.pending`). That is the run's state; the
 * task's status says nothing of it.
 */
export function runDoingText(
  doing: RunDoing,
  name: string,
  task?: { pending?: RunPendingView },
  run?: { id: string },
): string {
  const doingText = doingWords(doing, name);
  const pending = task?.pending;
  return pending !== undefined && run !== undefined && pending.runId === run.id
    ? `${doingText} · ${uiText("taskBackgroundCount", { count: pending.background })}`
    : doingText;
}

function doingWords(doing: RunDoing, name: string): string {
  return uiText(
    doing === "answering"
      ? "taskIsAnswering"
      : doing === "queued"
        ? "taskIsQueued"
        : doing === "starting"
          ? "taskIsStarting"
          : doing === "delivered"
            ? "taskDeliveredTurn"
            : "taskIsWorking",
    { name },
  );
}

/** The time now, ticking each second while `on` holds: what a running run's clock reads. */
export function runClock(on: () => boolean) {
  const now = signal(Date.now());
  effect(() => {
    if (!on()) return;
    now.set(Date.now());
    const timer = setInterval(() => now.set(Date.now()), 1000);
    cleanup(() => clearInterval(timer));
  });
  return now;
}

/**
 * How long a run has gone, or went: "4m 12s", from the host's `startedAt` to its `finishedAt` (or
 * `now`, a ticking clock's reading, for one still going). None for a run the host never started:
 * one still queued, or dropped while it waited.
 */
export function runElapsed(
  run: TaskRunView,
  now = Date.now(),
): string | undefined {
  if (run.startedAt === null) return undefined;
  const seconds = Math.max(
    0,
    Math.floor(((run.finishedAt ?? now) - run.startedAt) / 1000),
  );
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function runState(run: TaskRunView): string {
  switch (run.status) {
    case "completed":
      return uiText("taskRunDone");
    case "failed":
      return uiText("taskRunFailed");
    case "interrupted":
      return uiText("taskRunStopped");
    case "queued":
      return uiText("taskRunQueued");
    default:
      return uiText("taskRunRunning");
  }
}

/** The questions among `pending` that one of `runs` asked (a run's session is its question's), oldest first. */
export function questionsOfRuns<
  T extends { sessionId: string; createdAt: number },
>(pending: readonly T[], runs: readonly { sessionId: string | null }[]): T[] {
  const sessions = new Set(runs.map((run) => run.sessionId));
  return pending
    .filter((item) => sessions.has(item.sessionId))
    .sort((a, b) => a.createdAt - b.createdAt);
}
