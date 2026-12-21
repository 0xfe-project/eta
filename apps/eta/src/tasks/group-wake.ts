/**
 * A task speaking in its group: who it may wake there, and how often.
 *
 * A task linked to a group comes back to it with its result (`finish_task`), and mid-task with a
 * question (`ask_group`): the row it posts @-mentions members, who wake in the group's
 * conversation with its whole history. A task that wakes the group, whose members' answers may
 * wake the task again, could go round for ever while the user is away; so a task gets
 * `GROUP_WAKE_BUDGET` automatic wakes of its group, counted since the user last wrote in that
 * group or on that task. Past it the row is still posted, with its mentions, but wakes nobody, and a
 * system notice says so. Each row that woke someone carries `data.taskWake` (the task's id): the
 * count is read from the rows, so it is shared by everything that wakes for the task and survives
 * a restart.
 */
import type { BudgetScope } from "../captain/budget-checkpoint";
import type {
  ConversationRecord,
  ConversationStore,
} from "../conversations/store";
import type { Timeline } from "../conversations/timeline";
import type { TaskRecord, TaskStore } from "./store";
import { resolveNamed } from "../conversations/routing";

/** How many automatic wakes of its group a task gets before Captain checkpoint / stop. */
export const GROUP_WAKE_BUDGET = 3;

/** The group a task is linked to now, if it is linked to one. */
export function linkedGroup(
  task: Pick<TaskRecord, "conversationId">,
  conversations: Pick<ConversationStore, "get">,
): ConversationRecord | undefined {
  if (task.conversationId === null) return undefined;
  const conversation = conversations.get(task.conversationId);
  return conversation?.kind === "group" ? conversation : undefined;
}

/** Monotonic marker of the latest user word in either the group or on the task. */
function taskGroupUserEpoch(
  deps: {
    timeline: Pick<Timeline, "lastUserSeq">;
    tasks: Pick<TaskStore, "activity">;
  },
  taskId: string,
  groupId: string,
): string {
  const groupSeq = deps.timeline.lastUserSeq(groupId);
  let lastTaskAt = 0;
  let lastTaskId = "";
  for (const entry of deps.tasks.activity(taskId)) {
    if (entry.kind === "comment" && entry.actor.kind === "user") {
      if (entry.createdAt >= lastTaskAt) {
        lastTaskAt = entry.createdAt;
        lastTaskId = entry.id;
      }
    }
  }
  return `g:${groupSeq}:t:${lastTaskAt}:${lastTaskId}`;
}

/** Unified budget scope for task-to-group automatic wakes (`finish_task`, `ask_group`, `TaskAsks`). */
export function taskGroupWakeScope(
  deps: {
    timeline: Pick<Timeline, "lastUserSeq">;
    tasks: Pick<TaskStore, "activity">;
  },
  task: Pick<TaskRecord, "id" | "number">,
  group: Pick<ConversationRecord, "id" | "name">,
): BudgetScope {
  return {
    kind: "task_group_wake",
    scopeId: `${task.id}:${group.id}`,
    base: GROUP_WAKE_BUDGET,
    label: `Task #${task.number} -> group "${group.name}"`,
    userEpoch: taskGroupUserEpoch(deps, task.id, group.id),
    conversationId: group.id,
    taskId: task.id,
  };
}

/** How many of its group wakes a task has used since the user last wrote, there or on the task. */
export function groupWakesSpent(
  deps: {
    timeline: Pick<Timeline, "countTaskWakes">;
    tasks: Pick<TaskStore, "activity">;
  },
  taskId: string,
  groupId: string,
): number {
  let since = 0;
  for (const entry of deps.tasks.activity(taskId))
    if (entry.kind === "comment" && entry.actor.kind === "user")
      since = Math.max(since, entry.createdAt);
  return deps.timeline.countTaskWakes(groupId, taskId, since);
}

/**
 * The members of a task's linked group that `names` (names or ids, any case, with or without @)
 * stand for, excluding `self` when non-empty. Cross-scope task-to-group callers omit `self` so an
 * executor in an isolated task session can target its own group session. A name that is not a
 * current member's is refused, with the members there are; so is any name on a task that is not
 * linked to a group.
 */
export function groupMembersNamed(
  names: readonly string[],
  group: ConversationRecord | undefined,
  members: readonly {
    id: string;
    name: string;
    systemRole?: "captain" | null | undefined;
  }[],
  self = "",
): string[] {
  const wanted = names.filter((name) => name.trim() !== "");
  if (wanted.length === 0) return [];
  if (group === undefined)
    throw new Error(
      "this task is not linked to a group, so there is nobody to notify",
    );
  const { ids, unknown } = resolveNamed(wanted, members, self);
  if (unknown.length > 0) {
    const others = members
      .filter((member) => member.id !== self)
      .map((member) => member.name);
    throw new Error(
      `${unknown.join(", ")} ${unknown.length === 1 ? "is" : "are"} not a member of the group "${group.name}"; you can notify: ${others.join(", ") || "(nobody)"}`,
    );
  }
  return ids;
}
