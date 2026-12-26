import type {
  BoardTaskStatus,
  BoardTaskView,
  TaskCommentRoute,
  TaskMoveAnswer,
  TaskRunChoices,
  TaskRunStatus,
} from "@eta/client-contracts";
import type { PendingMessageKey } from "./messages";
import type { ItemFacts } from "./model";
import { APPROVAL_PREFIX } from "../kit/approval";

export type ItemMode = "pending" | "read";

export type TextRole = "freeform" | "comment" | "note";

export type ChoiceKind =
  | "startRun"
  | "continueRun"
  | "onlyStatus"
  | "keepRun"
  | "stopRun"
  | "moveAndStop";

export type Action =
  | { kind: "option"; index: number; label: string }
  | { kind: "text"; send: TextRole; reply: boolean }
  | { kind: "accept" }
  | { kind: "decline" }
  | { kind: "move" }
  | { kind: "interrupt" }
  | { kind: "rerun" }
  | { kind: "status"; status: BoardTaskStatus }
  | { kind: "choice"; choice: ChoiceKind; choices: TaskRunChoices }
  | { kind: "back" };

export type Asking =
  | { kind: "status" }
  | { kind: "confirm"; status: BoardTaskStatus; answer: TaskMoveAnswer };

const STATUSES: readonly BoardTaskStatus[] = [
  "backlog",
  "todo",
  "in_progress",
  "in_review",
  "blocked",
  "done",
  "cancelled",
];

const BACK: Action = { kind: "back" };

export function actionKey(action: Action): string {
  switch (action.kind) {
    case "option":
      return `option:${action.index}`;
    case "status":
      return `status:${action.status}`;
    case "choice":
      return `choice:${action.choice}`;
    case "text":
      return `text:${action.send}`;
    default:
      return action.kind;
  }
}

const choice = (kind: ChoiceKind, choices: TaskRunChoices = {}): Action => ({
  kind: "choice",
  choice: kind,
  choices,
});

function moveChoices(answer: TaskMoveAnswer): Action[] {
  if (answer.choices.includes("start"))
    return [
      choice(
        answer.causes.includes("run_would_continue")
          ? "continueRun"
          : "startRun",
        { start: true },
      ),
      choice("onlyStatus"),
      BACK,
    ];
  if (answer.choices.includes("stopRun"))
    return [choice("keepRun"), choice("stopRun", { stopRun: true }), BACK];
  return [choice("moveAndStop"), BACK];
}

function text(send: TextRole, reply = false): Action {
  return { kind: "text", send, reply };
}

const ACTIVE_RUNS: ReadonlySet<TaskRunStatus> = new Set([
  "queued",
  "starting",
  "running",
]);

function runActions(task: BoardTaskView): Action[] {
  if (task.runStatus == null) return [];
  return [{ kind: ACTIVE_RUNS.has(task.runStatus) ? "interrupt" : "rerun" }];
}

function taskActions(task: BoardTaskView, mode: ItemMode): Action[] {
  if (mode === "pending" && task.status === "in_review")
    return [
      { kind: "accept" },
      text("comment"),
      text("note"),
      ...runActions(task),
    ];
  if (mode === "pending" && task.status === "blocked")
    return [text("comment", true), text("note"), ...runActions(task)];
  return [
    text("comment"),
    text("note"),
    ...runActions(task),
    ...(task.subtasks == null ? [{ kind: "move" } as const] : []),
  ];
}

export function itemActions(
  facts: ItemFacts,
  mode: ItemMode,
  asking: Asking | undefined,
): Action[] {
  if (facts.kind === "question") {
    const { options, questionId } = facts.interaction;
    const answers: Action[] = options.map((label, index) => ({
      kind: "option",
      index,
      label,
    }));
    if (answers.length === 0 || !questionId.startsWith(APPROVAL_PREFIX))
      answers.push(text("freeform"));
    return [...answers, { kind: "decline" }];
  }
  if (asking?.kind === "status")
    return [
      ...STATUSES.filter((status) => status !== facts.task.status).map(
        (status): Action => ({ kind: "status", status }),
      ),
      BACK,
    ];
  if (asking?.kind === "confirm") return moveChoices(asking.answer);
  return taskActions(facts.task, mode);
}

export function needsAsking(answer: TaskMoveAnswer): boolean {
  return answer.ambiguous || answer.stopsRuns;
}

export function commentArgs(taskId: string, body: string, role: TextRole) {
  return { taskId, body, ...(role === "note" ? { wake: false } : {}) };
}

export type Wakes =
  | { kind: "executor"; agentId: string }
  | { kind: "mention"; agentIds: string[] }
  | { kind: "quiet"; message: PendingMessageKey };

export function wakeSummary(
  route: TaskCommentRoute,
  running: boolean,
): { wakes: Wakes | undefined; intoTurn: boolean } {
  const wakes = (): Wakes | undefined => {
    if (route.reason === "executor") {
      const [first] = route.recipients;
      return running || first === undefined
        ? undefined
        : { kind: "executor", agentId: first.agentId };
    }
    if (route.reason === "mention")
      return {
        kind: "mention",
        agentIds: route.recipients.map((recipient) => recipient.agentId),
      };
    const message =
      route.quiet === "wake_off"
        ? "quietNote"
        : route.quiet === "not_worked"
          ? "quietNotWorked"
          : route.quiet === "no_executor"
            ? "quietNoExecutor"
            : "wakesNobody";
    return { kind: "quiet", message };
  };
  return { wakes: wakes(), intoTurn: running };
}
