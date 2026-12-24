import type {
  AgentView,
  BoardTaskDetail,
  BoardTaskStatus,
  BoardTaskView,
  ProjectView,
  TaskActivityView,
  TaskUsageBrief,
  TaskWatchDetailView,
  TaskWatchSummaryView,
} from "@eta/client-contracts";
import { TASK_STATUSES } from "@eta/client-contracts";
import { formatLocale, localizedText, uiText } from "../i18n";
import { clock } from "../services/host";
import { formatElapsed, taskExecutorId, taskStatusLabel } from "./chat-helpers";
import { reportedTaskTokens } from "./usage-format";

/** When a task last moved, said in full: "6 minutes ago", or the day (11-17) once a day has passed or it is over. */
export function taskTime(task: BoardTaskView) {
  const minutes = Math.floor(Math.abs(Date.now() - task.updatedAt) / 60_000);
  if (task.status === "done" || task.status === "cancelled" || minutes >= 1440)
    return taskDay(task.updatedAt);
  if (minutes < 1) return uiText("taskJustNow");
  if (minutes < 60)
    return uiText(minutes === 1 ? "taskMinuteAgo" : "taskMinutesAgo", {
      count: minutes,
    });
  const hours = Math.floor(minutes / 60);
  return uiText(hours === 1 ? "taskHourAgo" : "taskHoursAgo", {
    count: hours,
  });
}

/** Compact timestamp for Linear-style list/board columns ("刚刚"/"now", "24m", "3h", "12-10"). */
export function taskCompactTime(task: BoardTaskView, now = Date.now()): string {
  const minutes = Math.floor(Math.abs(now - task.updatedAt) / 60_000);
  if (task.status === "done" || task.status === "cancelled" || minutes >= 1440)
    return taskDay(task.updatedAt);
  if (minutes < 1) return uiText("taskJustNow");
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h`;
}

export function taskDay(at: number) {
  const date = new Date(at);
  return `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/**
 * "Running 1 min": since its executor's run started. A mentioned agent answering is not the task
 * running, so its run does not restart the clock. A host older than `runStartedAt` only says when
 * the task last moved, which a run's start does (and a comment during the run, too).
 */
export function runningFor(task: BoardTaskView) {
  const since = task.runStartedAt ?? task.updatedAt;
  const minutes = Math.max(
    1,
    Math.floor(Math.abs(Date.now() - since) / 60_000),
  );
  return uiText("taskRunningFor", {
    time:
      minutes < 60
        ? uiText("taskMinutes", { count: minutes })
        : uiText("taskHours", { count: Math.floor(minutes / 60) }),
  });
}

/**
 * An index built once per task list and kept while that list is the one in use: the host sends a
 * new array whenever the board changes, so the same array always means the same tasks.
 */
function perList<T>(build: (tasks: BoardTaskView[]) => T) {
  const built = new WeakMap<BoardTaskView[], T>();
  return (tasks: BoardTaskView[]) => {
    let index = built.get(tasks);
    if (index === undefined) {
      index = build(tasks);
      built.set(tasks, index);
    }
    return index;
  };
}

const waitingOn = perList((tasks) => {
  const dependents = new Map<string, BoardTaskView[]>();
  for (const other of tasks) {
    if (other.status === "done" || other.status === "cancelled") continue;
    for (const id of new Set(other.dependsOn?.map((edge) => edge.taskId))) {
      const list = dependents.get(id);
      if (list) list.push(other);
      else dependents.set(id, [other]);
    }
  }
  return dependents;
});

/** The tasks that wait for this one and are not over. */
export function dependentsOf(task: BoardTaskView, tasks: BoardTaskView[]) {
  return waitingOn(tasks).get(task.id) ?? [];
}

export function isWaiting(task: BoardTaskView) {
  return task.status === "todo" && !!task.waitingOn?.length;
}

function isRunActive(status: BoardTaskView["runStatus"]): boolean {
  return status === "queued" || status === "starting" || status === "running";
}

export function activeExternalWait(
  task: BoardTaskView,
): TaskWatchSummaryView | undefined {
  if (task.status !== "in_progress") return undefined;
  if (isRunActive(task.runStatus)) return undefined;
  return task.activeWatch;
}

/** What a parked task waits for: its phase, or a state its agent named; a timer's own is no news. */
export function externalWaitText(watch: TaskWatchSummaryView): string {
  const phase =
    watch.phaseLabel?.trim() ||
    (watch.currentState === "waiting" ? "" : watch.currentState);
  return phase
    ? uiText("taskExternalWait", { phase })
    : uiText("taskExternalWaiting");
}

export function watchFutureTime(at: number, expired?: boolean): string {
  const diff = at - Date.now();
  if (diff <= 0) return uiText(expired ? "watchExpired" : "watchDueNow");
  const minutes = Math.max(1, Math.round(diff / 60_000));
  if (minutes < 60) return uiText("watchInMinutes", { count: minutes });
  return uiText("watchInHours", { count: Math.round(minutes / 60) });
}

/** Whether a task requires user attention (review or blocked). */
export function taskNeedsUserAttention(task: BoardTaskView): boolean {
  return (
    !task.archivedAt &&
    (task.status === "in_review" || task.status === "blocked")
  );
}

/**
 * Each task's step among its siblings: one after the furthest task it waits for. The plan draws
 * one column per step; a cycle is cut where it closes.
 */
export function planLevels(
  tasks: { id: string; dependsOn?: { taskId: string }[] }[],
) {
  const ids = new Set(tasks.map((task) => task.id));
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const levels = new Map<string, number>();
  const parents = new Map<string, string>();
  const inStack = new Set<string>();
  function level(id: string): number {
    const known = levels.get(id);
    if (known !== undefined) return known;
    if (inStack.has(id)) return 0;
    inStack.add(id);
    let next = 0;
    for (const edge of byId.get(id)?.dependsOn ?? []) {
      if (!ids.has(edge.taskId)) continue;
      const depth = level(edge.taskId) + 1;
      if (depth > next) {
        next = depth;
        parents.set(id, edge.taskId);
      }
    }
    inStack.delete(id);
    levels.set(id, next);
    return next;
  }
  for (const task of tasks) level(task.id);
  return { levels, parents };
}

const stepsByParent = perList((tasks) => {
  const siblings = new Map<string, BoardTaskView[]>();
  for (const task of tasks) {
    if (!task.parentId) continue;
    const group = siblings.get(task.parentId);
    if (group) group.push(task);
    else siblings.set(task.parentId, [task]);
  }
  const steps = new Map<string, number>();
  for (const group of siblings.values())
    for (const [id, level] of planLevels(group).levels)
      steps.set(id, level + 1);
  return steps;
});

/** A subtask's step in its parent's plan, from 1; undefined for a task without a parent. */
export function stepOf(task: BoardTaskView, tasks: BoardTaskView[]) {
  if (!task.parentId) return undefined;
  return stepsByParent(tasks).get(task.id) ?? 1;
}

export interface StandalonePlanChain {
  key: string;
  terminal: BoardTaskView;
  tasks: BoardTaskView[];
  active: boolean;
}

/**
 * Top-level (non-parent, non-subtask-of-present-parent) non-cancelled tasks connected via
 * `dependsOn` edges, grouped into connected components of size >= 2 and split into active vs.
 * all-done chains (each sorted newest-first by highest task number).
 */
export function standaloneDependencyChains(
  items: BoardTaskView[],
  parentIds: ReadonlySet<string> = new Set(),
): {
  active: StandalonePlanChain[];
  completed: StandalonePlanChain[];
} {
  const itemIds = new Set(items.map((task) => task.id));
  const standalone = items.filter(
    (task) =>
      task.status !== "cancelled" &&
      !parentIds.has(task.id) &&
      !(task.parentId && itemIds.has(task.parentId)),
  );
  const byId = new Map(standalone.map((task) => [task.id, task]));
  const neighbors = new Map<string, Set<string>>();
  for (const task of standalone) neighbors.set(task.id, new Set());
  for (const task of standalone) {
    for (const edge of task.dependsOn ?? []) {
      if (edge.taskId === task.id || !byId.has(edge.taskId)) continue;
      neighbors.get(task.id)!.add(edge.taskId);
      neighbors.get(edge.taskId)!.add(task.id);
    }
  }

  const visited = new Set<string>();
  const active: StandalonePlanChain[] = [];
  const completed: StandalonePlanChain[] = [];

  for (const root of standalone) {
    if (visited.has(root.id)) continue;
    const queue = [root.id];
    visited.add(root.id);
    const component: BoardTaskView[] = [];
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i]!;
      const task = byId.get(id);
      if (task) component.push(task);
      for (const next of neighbors.get(id) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    if (component.length < 2) continue;

    component.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
    const { levels } = planLevels(component);
    let terminal = component[0]!;
    let bestLevel = -1;
    for (const task of component) {
      const level = levels.get(task.id) ?? 0;
      if (
        level > bestLevel ||
        (level === bestLevel && task.number >= terminal.number)
      ) {
        bestLevel = level;
        terminal = task;
      }
    }
    const isActive = component.some(
      (task) => task.status !== "done" && task.status !== "cancelled",
    );
    const chain: StandalonePlanChain = {
      key: terminal.id,
      terminal,
      tasks: component,
      active: isActive,
    };
    if (isActive) active.push(chain);
    else completed.push(chain);
  }

  const byNewest = (a: StandalonePlanChain, b: StandalonePlanChain) => {
    const maxA = Math.max(...a.tasks.map((task) => task.number));
    const maxB = Math.max(...b.tasks.map((task) => task.number));
    return maxB - maxA || a.key.localeCompare(b.key);
  };
  active.sort(byNewest);
  completed.sort(byNewest);
  return { active, completed };
}

/** What a list row or a plan card says of a task after its number. */
export function taskHint(task: BoardTaskView, tasks: BoardTaskView[]) {
  const cancelled = task.waitingOn?.find((edge) => edge.state === "cancelled");
  if (task.status === "blocked" && cancelled)
    return uiText("prerequisiteCancelled", { title: cancelled.title });
  const wait = task.waitingOn?.[0];
  if (isWaiting(task) && wait)
    return uiText("waitsForTask", { title: wait.title });
  if (task.status === "in_review") {
    const dependents = dependentsOf(task, tasks).length;
    return dependents
      ? `${uiText("forYouToCheck2")} · ${uiText("taskLetGo", { count: dependents })}`
      : uiText("forYouToCheck2");
  }
  if (task.status === "in_progress" && !task.subtasks?.total)
    return runningFor(task);
  if (task.status === "cancelled") return uiText("taskDropped");
  return undefined;
}

/** An exact moment: "Today 11:55 PM", or "11-17 9:02 AM" on another day. */
export function taskMoment(at: number) {
  const date = new Date(at);
  return date.toDateString() === new Date().toDateString()
    ? uiText("taskToday", { time: clock(at) })
    : `${taskDay(at)} ${clock(at)}`;
}

/** When something happened, on a phone task page: "26 minutes ago" within the hour, then "Today 10:20 PM", "Yesterday 11:55 PM" or the day. */
export function taskWhen(at: number) {
  const minutes = Math.floor(Math.max(0, Date.now() - at) / 60_000);
  if (minutes < 1) return uiText("taskJustNow");
  if (minutes < 60)
    return uiText(minutes === 1 ? "taskMinuteAgo" : "taskMinutesAgo", {
      count: minutes,
    });
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return new Date(at).toDateString() === yesterday.toDateString()
    ? uiText("taskYesterday", { time: clock(at) })
    : taskMoment(at);
}

/* ------------------------------------------------------------------ Next Tasks pure helpers */

export type TaskFilterTab = "all" | "in_progress" | "in_review" | "blocked";
export type TaskGroupBy = "status" | "parent";
export type TaskViewMode = "list" | "board" | "plan";

/** Whether a card in the Board view can be dragged to another status column. */
export function canDragBoardTask(
  task: Pick<BoardTaskView, "id" | "archivedAt">,
  allTasks: readonly Pick<BoardTaskView, "parentId">[],
): boolean {
  if (task.archivedAt) return false;
  return !allTasks.some((candidate) => candidate.parentId === task.id);
}

export interface TaskDisplayProps {
  run: boolean;
  usage: boolean;
  time: boolean;
}

export interface TaskGroup {
  key: string;
  label: string;
  glyph: BoardTaskStatus;
  items: BoardTaskView[];
}

export interface TaskBoardColumn {
  key: BoardTaskStatus;
  label: string;
  items: BoardTaskView[];
}

/** Compact token count string ("2.4M", "18.4k", "512"). Strictly tokens, never fabricated currency. */
export function formatCompactTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

/** Compact real usage string for a task row/card (e.g. "18.4k tok" or empty when unavailable). */
export function formatTaskUsage(task: BoardTaskView): string {
  const brief =
    task.subtasks?.total && task.usageWithSubtasks
      ? task.usageWithSubtasks
      : task.usage;
  const reported = reportedTaskTokens(brief?.tokens, brief?.runs);
  if (!reported) return "";
  return formatCompactTokens(reported.total);
}

/**
 * Real run state pill for a `BoardTaskView` (running, starting, queued, failed). A failed run
 * says whose it was when the caller knows the name of the agent that ran it.
 */
export function taskRunTag(
  task: BoardTaskView,
  now = Date.now(),
  failedBy?: string,
): { label: string; tone: "live" | "wait" | "err" } | null {
  if (task.runStatus === "running" || task.runStatus === "starting") {
    const start = task.runStartedAt ?? task.updatedAt;
    return {
      label: `${uiText("running")} ${formatElapsed(start, now)}`,
      tone: "live",
    };
  }
  if (task.runStatus === "queued") {
    return { label: uiText("queued"), tone: "wait" };
  }
  if (task.runStatus === "failed") {
    return {
      label: failedBy
        ? uiText("taskRunFailedBy", { name: failedBy })
        : uiText("taskRunFailed"),
      tone: "err",
    };
  }
  return null;
}

/**
 * The agent whose run failed, when the task's newest executor run failed: who a failure belongs
 * to. Null while that run did not fail (or nothing ran). The run record says who worked in it
 * (`workingAgentId`); a run from a host that does not say falls back to the task's executor —
 * never to its maker or last commenter as such.
 */
export function failedRunAgentId(
  task: BoardTaskView,
  detail: BoardTaskDetail | undefined,
): string | null {
  const runs = detail?.runs;
  if (!runs) return null;
  const last = [...runs].reverse().find((run) => run.agentId === null);
  if (!last || last.status !== "failed") return null;
  return last.workingAgentId ?? taskExecutorId(task);
}

/** Short waiting chip label for a task that waits on another task (e.g. "等待 #12"). */
export function taskWaitingLabel(task: BoardTaskView): string | null {
  const wait = task.waitingOn?.[0];
  if (!wait) return null;
  return `${localizedText("Waiting", "等待")} #${wait.number}`;
}

export const ALL_TASK_STATUSES: readonly BoardTaskStatus[] = TASK_STATUSES;

/** Whether a task's status follows from its subtasks: it is not run, sent back or moved itself. */
export const followsSubtasks = (task: Pick<BoardTaskView, "subtasks">) =>
  !!task.subtasks?.total;

/** The statuses a task can be moved to. One with subtasks can only be cancelled, with all of them. */
export const reachableStatuses = (
  task: Pick<BoardTaskView, "subtasks" | "status">,
): readonly BoardTaskStatus[] =>
  followsSubtasks(task) && task.status !== "cancelled"
    ? ALL_TASK_STATUSES.filter(
        (status) => status === task.status || status === "cancelled",
      )
    : ALL_TASK_STATUSES;

/** Filters board tasks by archived state, tab, showDone, agentId, and search query. */
export function filterBoardTasks(
  tasks: readonly BoardTaskView[],
  opts: {
    filter: TaskFilterTab;
    showDone: boolean;
    showArchived?: boolean;
    agentId: string;
    query: string;
  },
): BoardTaskView[] {
  const q = opts.query.trim().toLowerCase();
  return tasks
    .filter((t) => {
      if (!opts.showArchived && t.archivedAt) return false;
      if (!opts.showDone && (t.status === "done" || t.status === "cancelled"))
        return false;
      if (opts.filter !== "all" && t.status !== opts.filter) return false;
      if (opts.agentId && taskExecutorId(t) !== opts.agentId) return false;
      if (q) {
        const hay = `#${t.number} ${t.title}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

const LIST_STATUS_ORDER: readonly BoardTaskStatus[] = [
  "in_progress",
  "in_review",
  "blocked",
  "todo",
  "backlog",
  "done",
  "cancelled",
];

const BOARD_STATUS_ORDER: readonly BoardTaskStatus[] = [
  "todo",
  "in_progress",
  "in_review",
  "blocked",
];

/** The board's quiet lanes after the core four: parked, and dropped. */
const BOARD_TAIL_STATUS_ORDER: readonly BoardTaskStatus[] = [
  "backlog",
  "cancelled",
];

/** Groups filtered tasks by status or by parent task. */
export function groupBoardTasks(
  visible: readonly BoardTaskView[],
  allTasks: readonly BoardTaskView[],
  groupBy: TaskGroupBy,
  standaloneLabel: string,
): TaskGroup[] {
  if (groupBy === "parent") {
    const byId = new Map(allTasks.map((t) => [t.id, t]));
    const map = new Map<
      string,
      { label: string; glyph: BoardTaskStatus; items: BoardTaskView[] }
    >();
    for (const t of visible) {
      const parent = t.parentId ? byId.get(t.parentId) : undefined;
      const key = parent ? `p:${parent.id}` : "p:standalone";
      let entry = map.get(key);
      if (!entry) {
        entry = {
          label: parent ? `#${parent.number} ${parent.title}` : standaloneLabel,
          glyph: parent?.status ?? t.status,
          items: [],
        };
        map.set(key, entry);
      }
      entry.items.push(t);
    }
    return [...map.entries()].map(([key, val]) => ({
      key,
      label: val.label,
      glyph: val.glyph,
      items: val.items,
    }));
  }

  const groups: TaskGroup[] = [];
  for (const st of LIST_STATUS_ORDER) {
    const items = visible.filter((t) => t.status === st);
    if (items.length > 0) {
      groups.push({
        key: st,
        label: taskStatusLabel(st),
        glyph: st,
        items,
      });
    }
  }
  return groups;
}

/** Builds Kanban board columns (always showing the 4 core lanes + optional Done lane). */
export function buildBoardColumns(
  visible: readonly BoardTaskView[],
  showDone: boolean,
): TaskBoardColumn[] {
  const statuses: BoardTaskStatus[] = [
    ...BOARD_STATUS_ORDER,
    ...(showDone ? (["done"] as const) : []),
    ...BOARD_TAIL_STATUS_ORDER,
  ];
  return statuses.map((status) => ({
    key: status,
    label: taskStatusLabel(status),
    items: visible.filter((t) => t.status === status),
  }));
}

/** Collects unique executor agentIds present on the board (for the compact avatar filter). */
export function boardExecutorIds(tasks: readonly BoardTaskView[]): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const t of tasks) {
    if (t.archivedAt) continue;
    const exec = taskExecutorId(t);
    if (exec && !seen.has(exec)) {
      seen.add(exec);
      ids.push(exec);
    }
  }
  return ids;
}

/**
 * The agents the host takes as a task's executor: never Captain, only members in a group (none, when
 * it has no member left who can), and only those who may run in the project.
 */
export function eligibleTaskExecutors(
  agents: readonly AgentView[],
  conversation:
    | { kind?: string; participants: readonly { agentId: string }[] }
    | undefined,
  project: Pick<ProjectView, "machineId" | "ownerAgentId"> | undefined,
  agentAllowed: (
    agent: AgentView,
    project: Pick<ProjectView, "machineId" | "ownerAgentId"> | undefined,
  ) => boolean,
): AgentView[] {
  const allowed = agents.filter(
    (entry) => entry.systemRole !== "captain" && agentAllowed(entry, project),
  );
  if (conversation?.kind !== "group") return allowed;
  const members = new Set(
    conversation.participants.map((member) => member.agentId),
  );
  return allowed.filter((entry) => members.has(entry.id));
}

/** Whether an external watch view represents an active (cancellable) wait. */
export function isWatchActive(
  watch: TaskWatchSummaryView | TaskWatchDetailView,
): boolean {
  return !("status" in watch) || watch.status === "active";
}

/** Extracts an artifact reference from a task activity entry, if present. */
export function extractActivityArtifactRef(ev: TaskActivityView): {
  artifactId: string;
  title: string;
  version?: number;
} | null {
  if (
    ev.kind === "artifact" &&
    typeof ev.data.artifactId === "string" &&
    ev.data.artifactId.length > 0
  ) {
    return {
      artifactId: ev.data.artifactId,
      title:
        typeof ev.data.title === "string" && ev.data.title.trim()
          ? ev.data.title.trim()
          : ev.data.artifactId,
      version:
        typeof ev.data.version === "number" ? ev.data.version : undefined,
    };
  }
  return null;
}

/** Extracts whether a comment activity entry was recorded quietly (`wake: false`). */
export function isQuietCommentActivity(ev: TaskActivityView): boolean {
  return ev.kind === "comment" && ev.data.wake === false;
}

/** Extracts the human-readable block reason from a task's runs or cancelled dependencies. */
export function taskBlockReason(
  task: BoardTaskView,
  detail: BoardTaskDetail | undefined,
): string {
  const runs = detail?.runs;
  const failed = runs ? [...runs].reverse().find((r) => r.error) : undefined;
  if (failed?.error) return failed.error;
  const cancelled = task.waitingOn?.find((w) => w.state === "cancelled");
  if (cancelled) return `#${cancelled.number} ${cancelled.title}`;
  return "";
}

/* ------------------------------------------------------------------ shared status helpers */

/** The palette keys a status speaks in, where a board, a list or a progress bar tones by it. */
const taskStatusTones = {
  backlog: "faint",
  todo: "ink",
  in_progress: "blue",
  in_review: "warning",
  blocked: "red",
  done: "green",
  cancelled: "muted",
} as const satisfies Record<BoardTaskStatus, string>;

/**
 * A subtask's segment in its parent's progress bar: what is not started yet stays grey.
 * `c` is the palette (`colors()`), read by key.
 */
export function boardProgressColor(
  status: BoardTaskStatus,
  c: Readonly<Record<string, string>>,
) {
  return status === "todo" || status === "backlog" || status === "cancelled"
    ? c.strong
    : c[taskStatusTones[status]];
}

/* ------------------------------------------------------------------ usage hover lines */

/** The exact count, grouped: 2 431 906. */
function exactTokens(count: number): string {
  return count.toLocaleString(formatLocale());
}

function runsSummary(group: { runs: number; runsWithoutData: number }): string {
  const runs =
    group.runs === 1
      ? uiText("usageRun")
      : uiText("usageRuns", { count: group.runs });
  return group.runsWithoutData && group.runsWithoutData < group.runs
    ? uiText("usageRunsWithout", { runs, count: group.runsWithoutData })
    : runs;
}

/** "in 1.2M · out 98.1k · cache 1.1M", with the exact counts. */
function usageBreakdownExact(
  totals: NonNullable<TaskUsageBrief["tokens"]>,
): string {
  return uiText("usageBreakdown", {
    input: exactTokens(totals.input),
    output: exactTokens(totals.output),
    cache: exactTokens(totals.cacheRead + totals.cacheWrite),
  });
}

/**
 * What a card's usage line says a task used: its own runs, or for a parent (which does no work
 * itself) its subtasks' together. Undefined when none of them ran, or from a host that does not
 * say.
 */
export function taskUsageBrief(
  task: Pick<BoardTaskView, "subtasks" | "usage" | "usageWithSubtasks">,
): { brief: TaskUsageBrief; withSubtasks: boolean } | undefined {
  if (task.subtasks?.total && task.usageWithSubtasks)
    return { brief: task.usageWithSubtasks, withSubtasks: true };
  return task.usage ? { brief: task.usage, withSubtasks: false } : undefined;
}

/**
 * The lines of a card's usage hover, as the simple shell says them: the exact total and runs
 * (with the runs without data), the split, then the models.
 */
export function taskUsageHintLines(
  brief: TaskUsageBrief | null | undefined,
): string[] {
  if (!brief) return [];
  const reported = reportedTaskTokens(brief.tokens, brief.runs);
  if (!reported) return [uiText("usageNoData"), runsSummary(brief)];
  return [
    `${uiText("usageExact", { count: exactTokens(reported.total) })} · ${runsSummary(brief)}`,
    usageBreakdownExact(reported),
    ...(brief.model
      ? [brief.models > 1 ? `${brief.model} +${brief.models - 1}` : brief.model]
      : []),
  ];
}
