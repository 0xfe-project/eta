import type {
  BoardTaskStatus,
  BoardTaskView,
  ContextReading,
  MessageView,
  RoutineCardData,
  RoutineDraftData,
  RunBlock,
  TaskDraftData,
} from "@eta/client-contracts";
import { displayContext } from "@eta/client-contracts";
import { formatLocale, uiText } from "../i18n";

/** Extracts the display title of a `task_draft` message. */
export function draftTitle(message: MessageView): string {
  const title = message.data?.title;
  if (typeof title === "string" && title.trim()) return title;
  const text = message.text ?? "";
  return text.trim() ? text : uiText("draftNoTitle");
}

/** Extracts typed `TaskDraftData` from a `task_draft` message. */
export function draftData(message: MessageView): TaskDraftData {
  return (message.data ?? {}) as unknown as TaskDraftData;
}

/** Extracts typed `RoutineDraftData` from a `routine_draft` message. */
export function routineDraftData(message: MessageView): RoutineDraftData {
  return (message.data ?? {}) as unknown as RoutineDraftData;
}

/** Extracts the display name of a `routine_draft` or `routine_card` message. */
export function routineDraftTitle(message: MessageView): string {
  const name = message.data?.name;
  if (typeof name === "string" && name.trim()) return name.trim();
  const text = message.text ?? "";
  return text.trim() ? text : uiText("draftNoTitle");
}

/** Extracts typed `RoutineCardData` from a `routine_card` message. */
export function routineCardData(message: MessageView): RoutineCardData {
  return (message.data ?? {}) as unknown as RoutineCardData;
}

/** Returns the effective executor agentId for a `BoardTaskView`. */
export function taskExecutorId(task: BoardTaskView): string | null {
  if (task.assigneeAgentId) return task.assigneeAgentId;
  if (task.createdBy.kind === "agent") return task.createdBy.agentId;
  return null;
}

/** Computes context window percentage (0–100) from a `ContextReading`, or null if unavailable. */
export function contextUsagePercent(
  reading: ContextReading | undefined,
  session: string | null | undefined,
): number | null {
  if (!reading || !session) return null;
  const info = displayContext(reading, session, formatLocale());
  if (info.label === "N/A") return null;
  return Math.max(0, Math.min(100, Math.round(info.fraction * 100)));
}

/** Whether a task run status represents live work. */
export function isActiveRun(status: string | null | undefined): boolean {
  return status === "running" || status === "queued";
}

/** Formats elapsed seconds since `startedAt` as a compact string (`12s`, `4m`, `1h 20m`). */
export function formatElapsed(startedAt: number, now = Date.now()): string {
  const secs = Math.max(0, Math.floor((now - startedAt) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`;
}

/** Picks the primary live run label for a board task (if any). */
export function taskRunBadge(
  task: BoardTaskView,
  now = Date.now(),
): { label: string; live: boolean; warn: boolean } | null {
  if (task.runStatus === "running") {
    const start = task.runStartedAt ?? task.updatedAt;
    return {
      label: `${uiText("running")} ${formatElapsed(start, now)}`,
      live: true,
      warn: false,
    };
  }
  if (task.runStatus === "queued") {
    return { label: uiText("queued"), live: false, warn: true };
  }
  return null;
}

/** Localized label for a `BoardTaskStatus`. */
export function taskStatusLabel(status: BoardTaskStatus | string): string {
  const zh = formatLocale().startsWith("zh");
  switch (status) {
    case "backlog":
      return zh ? "待定" : "Backlog";
    case "todo":
      return zh ? "待办" : "To do";
    case "in_progress":
      return zh ? "进行中" : "In progress";
    case "in_review":
      return zh ? "待审核" : "In review";
    case "blocked":
      return zh ? "卡住" : "Blocked";
    case "done":
      return zh ? "已完成" : "Done";
    case "cancelled":
      return zh ? "已取消" : "Cancelled";
    default:
      return status;
  }
}

/** A board task created by a `create_task` tool call in a reply's steps. */
export interface CreatedTaskRef {
  id?: string;
  number?: number;
}

const CREATE_TASK_TOOL_RE = /^(?:mcp__eta__|eta_{1,3})?create_task$/;
const CREATED_TASK_NUMBER_RE = /Created task #(\d+)/;

/**
 * Extracts deduplicated board task references created by completed `create_task` tool calls
 * in `steps`, preferring structured `{ id, number }` details and falling back to
 * `Created task #<n>` in the tool result text.
 */
export function createdTaskRefs(steps: readonly RunBlock[]): CreatedTaskRef[] {
  const out: CreatedTaskRef[] = [];
  const seenIds = new Set<string>();
  const seenNumbers = new Set<number>();

  for (const block of steps) {
    if (
      block.type !== "tool" ||
      block.status !== "completed" ||
      !CREATE_TASK_TOOL_RE.test(block.name)
    ) {
      continue;
    }

    const details =
      typeof block.details === "object" && block.details !== null
        ? (block.details as { id?: unknown; number?: unknown })
        : undefined;
    const id =
      typeof details?.id === "string" && details.id.trim() !== ""
        ? details.id
        : undefined;
    let number =
      typeof details?.number === "number" &&
      Number.isInteger(details.number) &&
      details.number > 0
        ? details.number
        : undefined;

    if (number === undefined && typeof block.output === "string") {
      const match = CREATED_TASK_NUMBER_RE.exec(block.output);
      if (match) {
        const parsed = Number(match[1]);
        if (Number.isInteger(parsed) && parsed > 0) number = parsed;
      }
    }

    if (id === undefined && number === undefined) continue;
    if (id !== undefined && seenIds.has(id)) continue;
    if (number !== undefined && seenNumbers.has(number)) continue;

    if (id !== undefined) seenIds.add(id);
    if (number !== undefined) seenNumbers.add(number);
    out.push({
      ...(id === undefined ? {} : { id }),
      ...(number === undefined ? {} : { number }),
    });
  }

  return out;
}
