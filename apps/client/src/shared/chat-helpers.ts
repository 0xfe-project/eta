import type {
  BoardTaskStatus,
  BoardTaskView,
  ContextReading,
  MessageView,
  TaskDraftData,
} from "@eta/client-contracts";
import { displayContext, savedSteps } from "@eta/client-contracts";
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

/** Returns the effective executor agentId for a `BoardTaskView`. */
export function taskExecutorId(task: BoardTaskView): string | null {
  if (task.assigneeAgentId) return task.assigneeAgentId;
  if (task.createdBy.kind === "agent") return task.createdBy.agentId;
  return null;
}

/** Extracts the step summary list from a message's saved process steps. */
export function messageProcessSteps(message: MessageView): {
  count: number;
  summary: string;
  items: { cmd: string; res: string; failed: boolean }[];
} | null {
  const blocks = savedSteps({
    thinking: message.thinking ?? "",
    data: message.data ?? {},
  });
  if (!blocks.length) return null;
  const items: { cmd: string; res: string; failed: boolean }[] = [];
  for (const block of blocks) {
    if (block.type === "tool") {
      const res =
        block.status === "failed"
          ? "failed"
          : block.status === "running"
            ? "running"
            : "ok";
      items.push({
        cmd: block.name,
        res,
        failed: block.status === "failed",
      });
    } else if (block.type === "thinking") {
      const preview = (block.text ?? "").trim().split("\n")[0]?.slice(0, 64);
      if (preview) {
        items.push({
          cmd: preview,
          res: "ok",
          failed: false,
        });
      }
    }
  }
  if (!items.length) return null;
  const lastTitle = items.at(-1)?.cmd ?? "";
  return {
    count: items.length,
    summary: lastTitle,
    items,
  };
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
