import type { BoardTaskStatus, BoardTaskView } from "@eta/client-contracts";
import type { Translate } from "../../i18n/messages";
import type { Paint, Styles } from "../../ui/styles";
import type { Line } from "./kinds/types";
import type { PendingMessageKey } from "./messages";

type StatusColour =
  | "muted"
  | "text"
  | "accent"
  | "warning"
  | "success"
  | "error";

const STATUS_TEXT: Record<BoardTaskStatus, PendingMessageKey> = {
  backlog: "statusBacklog",
  todo: "statusTodo",
  in_progress: "statusInProgress",
  in_review: "statusInReview",
  blocked: "statusBlocked",
  done: "statusDone",
  cancelled: "statusCancelled",
};

export const statusText = (status: BoardTaskStatus): PendingMessageKey =>
  STATUS_TEXT[status];

const STATUS_PAINT: Record<BoardTaskStatus, StatusColour> = {
  backlog: "muted",
  todo: "text",
  in_progress: "accent",
  in_review: "warning",
  done: "success",
  blocked: "error",
  cancelled: "muted",
};

export const statusPaint = (
  status: BoardTaskStatus,
  styles: Pick<Styles, StatusColour>,
): Paint => styles[STATUS_PAINT[status]];

export function graphText(
  task: Pick<BoardTaskView, "status" | "waitingOn" | "subtasks">,
  t: (
    key: PendingMessageKey,
    values?: Record<string, string | number>,
  ) => string,
): string {
  const parts: string[] = [];
  if (task.subtasks != null) parts.push(t("subtasks", { ...task.subtasks }));
  const open =
    task.status === "todo" ||
    task.status === "blocked" ||
    task.status === "backlog";
  const waits = open ? (task.waitingOn ?? []) : [];
  const named = (state: string) =>
    waits
      .filter((wait) => wait.state === state)
      .map((wait) => `#${wait.number}`)
      .join(", ");
  if (named("cancelled") !== "")
    parts.push(t("dependencyCancelled", { tasks: named("cancelled") }));
  if (named("waiting") !== "")
    parts.push(t("waitingFor", { tasks: named("waiting") }));
  return parts.map((part) => ` · ${part}`).join("");
}

export function lineText(
  line: Line,
  t: Translate<PendingMessageKey>,
  styles: Pick<Styles, StatusColour>,
): string {
  const status =
    line.status === undefined
      ? ""
      : ` · ${statusPaint(line.status, styles)(t(statusText(line.status)))}`;
  return `${line.name}${status}${line.after ?? ""}`;
}
