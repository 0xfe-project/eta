import type {
  BoardTaskView,
  CaptainOperationView,
  InteractionView,
  RoutineSummary,
} from "@eta/client-contracts";
import { taskExecutorId } from "./chat-helpers";
import { taskNeedsUserAttention } from "./task-facts";

export type InboxFilterGroup = "all" | "question" | "task" | "other";

type InboxVariant = "question" | "review" | "blocked" | "proposal" | "routine";

interface InboxItemBase {
  id: string;
  group: Exclude<InboxFilterGroup, "all">;
  variant: InboxVariant;
  timestamp: number;
  agentId: string | null;
  conversationId: string | null;
  taskId: string | null;
  routineId: string | null;
}

interface QuestionInboxItem extends InboxItemBase {
  group: "question";
  variant: "question";
  interaction: InteractionView;
}

interface ReviewInboxItem extends InboxItemBase {
  group: "task";
  variant: "review";
  task: BoardTaskView;
}

interface BlockedInboxItem extends InboxItemBase {
  group: "task";
  variant: "blocked";
  task: BoardTaskView;
}

interface ProposalInboxItem extends InboxItemBase {
  group: "other";
  variant: "proposal";
  operation: CaptainOperationView;
}

interface RoutineInboxItem extends InboxItemBase {
  group: "other";
  variant: "routine";
  routine: RoutineSummary;
}

export type NextInboxItem =
  | QuestionInboxItem
  | ReviewInboxItem
  | BlockedInboxItem
  | ProposalInboxItem
  | RoutineInboxItem;

/**
 * Aggregates all 5 real pending sources (agent questions, in-review tasks, blocked tasks,
 * pending Captain proposals, and routines with unseen failures/reports) into a single
 * newest-first list for the desktop Inbox page & sidebar badge.
 */
export function buildInboxItems(sources: {
  pending: readonly InteractionView[];
  tasks: readonly BoardTaskView[];
  operations: readonly CaptainOperationView[];
  routines: readonly RoutineSummary[];
}): NextInboxItem[] {
  const items: NextInboxItem[] = [];

  for (const interaction of sources.pending) {
    if (interaction.status !== "pending") continue;
    items.push({
      id: `q:${interaction.id}`,
      group: "question",
      variant: "question",
      timestamp: interaction.updatedAt || interaction.createdAt,
      agentId: interaction.agentId,
      conversationId: interaction.conversationId,
      taskId: null,
      routineId: null,
      interaction,
    });
  }

  for (const task of sources.tasks) {
    if (!taskNeedsUserAttention(task)) continue;
    const variant = task.status === "blocked" ? "blocked" : "review";
    items.push({
      id: `t:${task.id}`,
      group: "task",
      variant,
      timestamp: task.updatedAt || task.createdAt,
      agentId: taskExecutorId(task),
      conversationId: task.conversationId,
      taskId: task.id,
      routineId: null,
      task,
    });
  }

  for (const operation of sources.operations) {
    if (!operation.requiresApproval || operation.status !== "pending") continue;
    const origin =
      typeof operation.payload.originConversationId === "string"
        ? operation.payload.originConversationId
        : null;
    items.push({
      id: `p:${operation.id}`,
      group: "other",
      variant: "proposal",
      timestamp: operation.updatedAt || operation.createdAt,
      agentId: null,
      conversationId: origin,
      taskId: null,
      routineId: null,
      operation,
    });
  }

  for (const routine of sources.routines) {
    if (!routine.unseenFailures && !routine.unseenReports) continue;
    const latestRun = routine.runs[0];
    items.push({
      id: `r:${routine.id}`,
      group: "other",
      variant: "routine",
      timestamp:
        latestRun?.finishedAt ?? latestRun?.startedAt ?? routine.updatedAt,
      agentId: null,
      conversationId: null,
      taskId: null,
      routineId: routine.id,
      routine,
    });
  }

  items.sort((a, b) => b.timestamp - a.timestamp || a.id.localeCompare(b.id));
  return items;
}

/** Filters inbox items by category tab (`all`, `question`, `task`, `other`). */
export function filterInboxItems(
  items: readonly NextInboxItem[],
  filter: InboxFilterGroup,
): NextInboxItem[] {
  if (filter === "all") return [...items];
  return items.filter((item) => item.group === filter);
}
