import type {
  ArtifactView,
  BoardTaskStatus,
  BoardTaskView,
  TaskActivityView,
  TaskActor,
  TaskRunView,
} from "@eta/client-contracts";
import {
  dependencyEntry,
  parentEntry,
  subtaskEntry,
  watchEntry,
} from "@eta/client-contracts";
import { uiText } from "../i18n";
import { problemReason } from "../services/problem-text";
import { watchFutureTime } from "./task-facts";
import { isActiveRunStatus } from "./task-runs";
import { statusKeys, statusName } from "./task-status";

/** The kinds said the same way whatever their data. */
const activityKeys: Partial<
  Record<TaskActivityView["kind"], Parameters<typeof uiText>[0]>
> = {
  description: "activityDescription",
  run_queued: "activityRunQueued",
  run_started: "activityStartedWork",
  run_completed: "activityRunCompleted",
  run_failed: "activityRunFailed",
  run_interrupted: "activityRunInterrupted",
  run_nudged: "activityRunNudged",
  archived: "activityArchived",
  unarchived: "activityUnarchived",
  watch: "activityWatchUpdated",
};

function formatWatchClock(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function formatWatchDeadline(expiresAt: number): string {
  const clock = formatWatchClock(expiresAt);
  const time =
    expiresAt > Date.now()
      ? `${clock} (${watchFutureTime(expiresAt, true)})`
      : clock;
  return uiText("activityWatchUntil", { time });
}

function watchSentence(entry: TaskActivityView): string | undefined {
  const watch = watchEntry(entry.data);
  if (!watch) return undefined;
  const wokeSuffix = watch.wokeExecutor
    ? ` · ${uiText("activityWatchExecutorWoken")}`
    : "";
  switch (watch.event) {
    case "parked": {
      const deadline =
        watch.expiresAt !== undefined
          ? formatWatchDeadline(watch.expiresAt)
          : undefined;
      if (watch.mode === "event" && watch.eventSummary) {
        return deadline
          ? uiText("activityWatchParkedEvent", {
              what: watch.eventSummary,
              summary: watch.summary,
              detail: deadline,
            })
          : uiText("activityWatchParkedEventBare", {
              what: watch.eventSummary,
              summary: watch.summary,
            });
      }
      const parts = [
        watch.state ? `"${watch.state}"` : undefined,
        watch.phaseLabel,
        deadline,
      ].filter((part): part is string => !!part);
      return parts.length > 0
        ? uiText("activityWatchParked", {
            summary: watch.summary,
            detail: parts.join(", "),
          })
        : uiText("activityWatchParkedBare", { summary: watch.summary });
    }
    case "woken": {
      const base =
        watch.mode === "event"
          ? watch.phaseLabel
            ? uiText("activityWatchWokenEventPhase", {
                summary: watch.summary,
                phase: watch.phaseLabel,
              })
            : uiText("activityWatchWokenEvent", { summary: watch.summary })
          : uiText("activityWatchWoken", {
              summary: watch.summary,
              state: watch.state,
            });
      return `${base}${wokeSuffix}`;
    }
    case "timed_out":
      return `${uiText("activityWatchTimedOut", { summary: watch.summary })}${wokeSuffix}`;
    case "blocked":
      return uiText("activityWatchBlocked", {
        summary: watch.summary,
        state: watch.state,
      });
    case "failed":
      return `${uiText("activityWatchFailed", {
        summary: watch.summary,
        count: watch.failures ?? 0,
        error: watch.error || uiText("activityWatchNoAnswer"),
      })}${wokeSuffix}`;
    case "cancelled":
      return `${uiText("activityWatchCancelled", { summary: watch.summary })}${wokeSuffix}`;
  }
}

/** A stopped or failed turn says why in its sentence, one line, not under it. */
function inlineBody(entry: TaskActivityView): boolean {
  return (
    (entry.kind === "run_interrupted" || entry.kind === "run_failed") &&
    !!entry.body?.trim()
  );
}

/**
 * What an entry's sentence names that can be opened: another task (a prerequisite, the parent, a
 * subtask), or the version of an artifact it published. An entry written before the host kept the
 * other task's id names only its number.
 */
export type ActivityTarget =
  | { kind: "task"; taskId: string | null; number: number; title: string }
  | {
      kind: "artifact";
      artifactId: string;
      /** The version the entry was written for; absent on an entry that did not say. */
      version: number | undefined;
      title: string;
    };

export function activityTarget(
  entry: TaskActivityView,
): ActivityTarget | undefined {
  if (entry.kind === "dependency") {
    const edge = dependencyEntry(entry.data);
    if (!edge || edge.number === null || edge.action === "unblocked")
      return undefined;
    return {
      kind: "task",
      taskId: edge.taskId,
      number: edge.number,
      title: edge.title,
    };
  }
  if (entry.kind === "parent") {
    const parent = parentEntry(entry.data);
    const ref = parent?.to ?? parent?.from;
    return ref ? { kind: "task", ...ref } : undefined;
  }
  if (entry.kind === "subtask") {
    const subtask = subtaskEntry(entry.data);
    return subtask && subtask.action !== "all_cancelled"
      ? { kind: "task", ...subtask.task }
      : undefined;
  }
  if (
    entry.kind === "artifact" &&
    typeof entry.data.artifactId === "string" &&
    typeof entry.data.title === "string"
  )
    return {
      kind: "artifact",
      artifactId: entry.data.artifactId,
      version:
        typeof entry.data.version === "number" ? entry.data.version : undefined,
      title: entry.data.title,
    };
  return undefined;
}

/** How a target reads in its sentence: its title, or a task's number when it has none. */
const targetName = (target: ActivityTarget) =>
  target.title || (target.kind === "task" ? `#${target.number}` : "");

/**
 * What an entry says on a desktop task page: a sentence, the task at the other end quoted.
 * `name` stands in for the quoted title, so a caller can find where it goes.
 */
export function taskActivitySentence(
  entry: TaskActivityView,
  name?: string,
): string {
  const quoted = (title: string) => name ?? title;
  if (inlineBody(entry)) {
    // A raw code ("returned 529") is not a reason: the line then just says how the turn ended.
    const reason = problemReason(entry.body!.trim().replace(/\s+/g, " "));
    const failed = entry.kind === "run_failed";
    if (!reason)
      return uiText(
        failed ? "activityTurnFailedBare" : "activityTurnStoppedBare",
      );
    return uiText(failed ? "activityTurnFailed" : "activityTurnStopped", {
      reason,
    });
  }
  if (entry.kind === "status") {
    const from = entry.data.from as BoardTaskStatus;
    const to = entry.data.to as BoardTaskStatus;
    if (Object.hasOwn(statusKeys, from) && Object.hasOwn(statusKeys, to))
      return uiText("activityStatus", {
        from: statusName(from),
        to: statusName(to),
      });
  }
  if (entry.kind === "dependency") {
    const edge = dependencyEntry(entry.data);
    if (edge) {
      const title = quoted(edge.title || `#${edge.number}`);
      if (edge.action === "added")
        return uiText("activityPrerequisiteAdded", { title });
      if (edge.action === "removed" || edge.action === "deleted")
        return uiText("activityPrerequisiteRemoved", { title });
      if (edge.action === "required")
        return uiText("activityPrerequisiteRequired", { title });
      if (edge.action === "blocked")
        return uiText("activityBlocked", { title });
      if (edge.action === "unblocked") return uiText("activityUnblocked");
    }
  }
  if (entry.kind === "parent") {
    const parent = parentEntry(entry.data);
    if (parent?.to)
      return uiText("activityParent", {
        title: quoted(parent.to.title || `#${parent.to.number}`),
      });
    if (parent?.from)
      return uiText("activityParentRemoved", {
        title: quoted(parent.from.title || `#${parent.from.number}`),
      });
  }
  if (entry.kind === "subtask") {
    const subtask = subtaskEntry(entry.data);
    if (subtask?.action === "all_cancelled")
      return uiText("activitySubtasksCancelled");
    if (subtask)
      return uiText(
        subtask.action === "added"
          ? "activitySubtaskAdded"
          : "activitySubtaskRemoved",
        { title: quoted(subtask.task.title || `#${subtask.task.number}`) },
      );
  }
  if (entry.kind === "title" && typeof entry.data.to === "string")
    return uiText("activityRenamed", { title: entry.data.to });
  if (entry.kind === "artifact" && typeof entry.data.title === "string")
    return uiText("activityArtifact", { title: quoted(entry.data.title) });
  if (entry.kind === "conversation")
    return uiText(
      entry.data.to ? "activityConversation" : "activityConversationRemoved",
    );
  if (entry.kind === "watch") {
    const sentence = watchSentence(entry);
    if (sentence) return sentence;
  }
  if (entry.kind === "created") return uiText("activityCreated");
  if (entry.kind === "comment") return uiText("activityCommented");
  return uiText(activityKeys[entry.kind] ?? "activityChanged");
}

/** Stands in for a target's title while a sentence is split around it. */
const slot = "\u0000";

/** An entry's sentence in three parts, its target's name in the middle; undefined when it has none. */
export function sentenceAround(
  entry: TaskActivityView,
): [string, string, string] | undefined {
  const target = activityTarget(entry);
  if (!target) return undefined;
  const sentence = taskActivitySentence(entry, slot);
  const at = sentence.indexOf(slot);
  if (at < 0) return undefined;
  return [
    sentence.slice(0, at),
    targetName(target),
    sentence.slice(at + slot.length),
  ];
}

export type ResolvedActivityTarget =
  | { kind: "task"; taskId: string }
  | { kind: "artifact"; artifact: ArtifactView; version?: number }
  | "gone"
  | undefined;

/**
 * Resolves an activity target against loaded board tasks/artifacts: returns the concrete target
 * when present, `"gone"` when the target has been deleted, or `undefined` while lists are loading.
 */
export function resolveActivityTarget(
  target: ActivityTarget,
  sources: {
    artifacts?: readonly ArtifactView[];
    tasks?: readonly BoardTaskView[];
    archivedTasks?: readonly BoardTaskView[];
  },
): ResolvedActivityTarget {
  if (target.kind === "artifact") {
    const list = sources.artifacts;
    if (!list) return undefined;
    const artifact = list.find((item) => item.id === target.artifactId);
    if (!artifact) return "gone";
    // The version it was written for, or the newest once that one is gone.
    const version =
      Array.isArray(artifact.versions) &&
      artifact.versions.some((item) => item.number === target.version)
        ? target.version
        : undefined;
    return { kind: "artifact", artifact, version };
  }
  const list = sources.tasks;
  if (!list) return undefined;
  const tasks = [...list, ...(sources.archivedTasks ?? [])];
  const task =
    target.taskId === null
      ? tasks.find((item) => item.number === target.number)
      : tasks.find((item) => item.id === target.taskId);
  return task ? { kind: "task", taskId: task.id } : "gone";
}

// --- the thread -------------------------------------------------------------------------
//
// A task's history reads as a thread: what was said is a
// message under its sender's face, open; what was delivered, what failed and what happened to a
// dependency each keep a line of their own; everything else between two of those folds into one
// "N updates" line, closed until pressed. Nothing is said twice: the first message (the
// description) already says who made the task, and a run still going is said under the thread.

/** What the thread gives a line of its own: what was said, what was delivered, what went wrong. */
const standalone = new Set<TaskActivityView["kind"]>([
  "comment",
  "artifact",
  "run_failed",
  "dependency",
  "watch",
]);

/** Never a line: the description already says who made the task, and a queued run is said below. */
const unlisted = new Set<TaskActivityView["kind"]>(["created", "run_queued"]);

/** How many agents a comment's pictures went to as files only (`data.imagesUnseenBy`). */
export const unseenCount = (entry: TaskActivityView) =>
  Array.isArray(entry.data.imagesUnseenBy)
    ? entry.data.imagesUnseenBy.length
    : 0;

/** A sender's comments run together under one face while they follow each other within this. */
const runOn = 5 * 60_000;

/** How long a comment shows before "Expand full text". */
export const commentPreview = 600;

export type ThreadItem =
  | { kind: "message"; entry: TaskActivityView; head: boolean }
  | { kind: "line"; entry: TaskActivityView }
  | { kind: "updates"; entries: TaskActivityView[] };

const sameActor = (a: TaskActor, b: TaskActor) =>
  a.kind === b.kind && (a.agentId ?? null) === (b.agentId ?? null);

/** A timeline row's key: a comment's client id when it has one (`task-detail-state`'s `post`). */
export const rowKey = (entry: TaskActivityView) =>
  entry.kind === "comment" && typeof entry.data.clientId === "string"
    ? `client-${entry.data.clientId}`
    : entry.id;

/** The entries of a task's timeline as the thread lays them out, oldest first. */
export function taskThread(
  entries: TaskActivityView[],
  runs: TaskRunView[],
): ThreadItem[] {
  const going = new Set(
    runs.filter((run) => isActiveRunStatus(run.status)).map((run) => run.id),
  );
  const out: ThreadItem[] = [];
  for (const entry of entries) {
    if (unlisted.has(entry.kind)) continue;
    if (entry.kind === "run_started" && entry.runId && going.has(entry.runId))
      continue;
    const last = out.at(-1);
    if (entry.kind === "comment") {
      const head = !(
        last?.kind === "message" &&
        sameActor(last.entry.actor, entry.actor) &&
        entry.createdAt - last.entry.createdAt < runOn
      );
      out.push({ kind: "message", entry, head });
    } else if (standalone.has(entry.kind)) out.push({ kind: "line", entry });
    else if (last?.kind === "updates") last.entries.push(entry);
    else out.push({ kind: "updates", entries: [entry] });
  }
  return out;
}

type ActivityStepItem =
  | { kind: "line"; entry: TaskActivityView }
  | { kind: "updates"; entries: TaskActivityView[] };

export type ThreadSegment =
  | { kind: "message"; entry: TaskActivityView; head: boolean }
  | { kind: "stepper"; id: string; steps: ActivityStepItem[] };

/** Groups consecutive non-comment thread items into stepper segments broken by messages. */
export function segmentTaskThread(
  items: readonly ThreadItem[],
): ThreadSegment[] {
  const out: ThreadSegment[] = [];
  for (const item of items) {
    if (item.kind === "message") {
      out.push(item);
      continue;
    }
    const prev = out.at(-1);
    if (prev?.kind === "stepper") {
      prev.steps.push(item);
    } else {
      const id =
        item.kind === "updates" ? `u-${item.entries[0]!.id}` : item.entry.id;
      out.push({ kind: "stepper", id, steps: [item] });
    }
  }
  return out;
}

export type ActivityDotTone = "faint" | "blue" | "green" | "warning" | "red";

/** Semantic stepper dot tone for a timeline activity entry. */
export function activityDotTone(entry: TaskActivityView): ActivityDotTone {
  if (entry.kind === "run_failed") return "red";
  if (entry.kind === "run_completed" || entry.kind === "run_nudged")
    return "green";
  if (entry.kind === "run_started" || entry.kind === "artifact") return "blue";
  if (entry.kind === "run_interrupted") return "warning";
  if (entry.kind === "watch") {
    const watch = watchEntry(entry.data);
    if (watch?.event === "blocked" || watch?.event === "failed") return "red";
    if (watch?.event === "parked" || watch?.event === "timed_out")
      return "warning";
    if (watch?.event === "woken") {
      if (/^(?:red|fail|failed|error|conflict|dirty)$/i.test(watch.state))
        return "red";
      if (/^(?:amber|warn|warning|closed)$/i.test(watch.state))
        return "warning";
      return "green";
    }
    return "faint";
  }
  if (entry.kind === "status") {
    const to = entry.data.to as BoardTaskStatus;
    if (to === "in_progress") return "blue";
    if (to === "in_review") return "warning";
    if (to === "done") return "green";
    if (to === "blocked") return "red";
    return "faint";
  }
  if (entry.kind === "dependency") {
    const edge = dependencyEntry(entry.data);
    if (edge?.action === "blocked") return "red";
    if (edge?.action === "unblocked") return "green";
    return "faint";
  }
  return "faint";
}

/** Text tone for a compact timeline activity line. */
export function activityTone(
  entry: TaskActivityView,
): "red" | "warning" | "muted" {
  if (entry.kind === "run_failed") return "red";
  if (entry.kind === "watch") {
    const watch = watchEntry(entry.data);
    if (watch?.event === "blocked" || watch?.event === "failed") return "red";
    if (watch?.event === "timed_out") return "warning";
  }
  return "muted";
}

/** What a run-level entry needs to say whose it is: the task's runs, and its executor. */
export interface RunAttribution {
  /** The task's runs, as its detail carries them. */
  runs?: readonly TaskRunView[] | undefined;
  /**
   * The task's executor (`assigneeAgentId ?? createdBy.agentId`), read only for a host that does
   * not say who works in a run. Never the maker or the last commenter as such.
   */
  executorAgentId?: string | null | undefined;
}

/** The run an entry is about: the one it names, or the one a failed-run block names in its data. */
function entryRunId(entry: TaskActivityView): string | null {
  if (entry.runId) return entry.runId;
  return typeof entry.data.runId === "string" ? entry.data.runId : null;
}

/** Whether an entry is a run's own: its life, or the block its failure put on the task. */
function isRunEntry(entry: TaskActivityView): boolean {
  return (
    entry.kind.startsWith("run_") ||
    (entry.kind === "status" && entry.data.reason === "run_failed")
  );
}

/**
 * Who a run's events read as: the agent that works in the run. An entry the host wrote with an
 * agent of its own keeps it; one written as the system (before the host named the executor) takes
 * the agent from the run it names (`workingAgentId`), and only a host that says nothing of it
 * falls back to the task's executor. The task's maker and its last commenter are never read here:
 * a failed run reads as the agent that ran it.
 */
export function lineActor(
  entry: TaskActivityView,
  attribution: RunAttribution,
): TaskActor {
  if (!isRunEntry(entry) || entry.actor.kind === "agent") return entry.actor;
  const runId = entryRunId(entry);
  const run = runId
    ? attribution.runs?.find((candidate) => candidate.id === runId)
    : undefined;
  const agentId =
    run?.workingAgentId !== undefined
      ? run.workingAgentId
      : (run?.agentId ?? attribution.executorAgentId ?? null);
  return agentId === null ? entry.actor : { kind: "agent", agentId };
}
