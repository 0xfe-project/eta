import type {
  BoardTaskStatus,
  BoardTaskView,
  TaskMoveAnswer,
  TaskMoveCause,
  TaskRunChoices,
} from "@eta/client-contracts";
import type { TaskMoveOption } from "./inbox-items";
import { signal } from "nsh";
import { taskMoveNeedsConfirm, taskMoveOptions } from "./inbox-items";

export interface TaskConfirmHostLike {
  can: (action: string) => boolean;
  call: <T = unknown>(
    domain: string,
    method: string,
    args?: Record<string, unknown>,
  ) => Promise<T>;
}

export type PendingTaskRunConfirm =
  | {
      kind: "move";
      task: BoardTaskView;
      targetStatus: BoardTaskStatus;
      targetStatusLabel: string;
      executorName: string;
      answer: TaskMoveAnswer;
      options: TaskMoveOption[];
      testID?: string;
      submitTestID?: string;
    }
  | {
      kind: "rerun";
      task: BoardTaskView;
      executorName: string;
      testID?: string;
      submitTestID?: string;
    };

export interface ConfirmMoveResult {
  confirmed: boolean;
  choices: TaskRunChoices;
}

const mountedHosts = signal<symbol[]>([]);

/** Global signal read by `<NextTaskRunConfirm />` to render the active move/rerun prompt. */
export const pendingTaskRunConfirm = signal<PendingTaskRunConfirm | null>(null);

let activeResolver: ((result: ConfirmMoveResult) => void) | null = null;

/** Registers a mounted `<NextTaskRunConfirm />` host so nested routes never render duplicate dialogs. */
export function registerTaskRunConfirmHost(): {
  token: symbol;
  dispose: () => void;
} {
  const token = Symbol("NextTaskRunConfirmHost");
  mountedHosts.set([...mountedHosts(), token]);
  return {
    token,
    dispose: () => {
      mountedHosts.set(mountedHosts().filter((entry) => entry !== token));
    },
  };
}

/** True when `token` is the primary (outermost) mounted `<NextTaskRunConfirm />` host. */
export function isPrimaryTaskRunConfirmHost(token: symbol): boolean {
  return mountedHosts()[0] === token;
}

function enqueueConfirm(
  payload: PendingTaskRunConfirm,
): Promise<ConfirmMoveResult> {
  if (activeResolver) {
    activeResolver({ confirmed: false, choices: {} });
    activeResolver = null;
  }
  pendingTaskRunConfirm.set(payload);
  return new Promise<ConfirmMoveResult>((resolve) => {
    activeResolver = resolve;
  });
}

/** Settles the currently displayed move/rerun confirm dialog and clears global state. */
export function resolveTaskRunConfirm(result: ConfirmMoveResult): void {
  pendingTaskRunConfirm.set(null);
  const finish = activeResolver;
  activeResolver = null;
  finish?.(result);
}

/** Checks `tasks.moveAnswer` and prompts via `<NextTaskRunConfirm />` only when ambiguous or run-stopping. */
export async function confirmNextTaskMove(params: {
  host: TaskConfirmHostLike;
  task: BoardTaskView;
  targetStatus: BoardTaskStatus;
  targetStatusLabel: string;
  executorName: string;
  testID?: string;
  submitTestID?: string;
}): Promise<ConfirmMoveResult> {
  if (!params.host.can("tasks.moveAnswer")) {
    return { confirmed: true, choices: {} };
  }
  const { answer } = await params.host.call<{ answer: TaskMoveAnswer }>(
    "tasks",
    "moveAnswer",
    { taskId: params.task.id, status: params.targetStatus },
  );
  if (!taskMoveNeedsConfirm(answer)) {
    return { confirmed: true, choices: {} };
  }
  return enqueueConfirm({
    kind: "move",
    task: params.task,
    targetStatus: params.targetStatus,
    targetStatusLabel: params.targetStatusLabel,
    executorName: params.executorName,
    answer,
    options: taskMoveOptions(answer),
    testID: params.testID,
    submitTestID: params.submitTestID,
  });
}

/** Prompts before tearing down the existing session to rerun a task from scratch. */
export async function confirmNextTaskRerun(params: {
  task: BoardTaskView;
  executorName: string;
  testID?: string;
  submitTestID?: string;
}): Promise<boolean> {
  const res = await enqueueConfirm({
    kind: "rerun",
    task: params.task,
    executorName: params.executorName,
    testID: params.testID,
    submitTestID: params.submitTestID,
  });
  return res.confirmed;
}

export type TaskMoveCauseMessageKey =
  | "moveWouldStart"
  | "moveWouldContinue"
  | "moveCauseRunGoing"
  | "moveCauseRunQueued"
  | "moveCauseBackground"
  | "moveCauseWaiting";

/** Maps a host `TaskMoveCause` identifier to its localized i18n message key. */
export function taskMoveCauseKey(kind: TaskMoveCause): TaskMoveCauseMessageKey {
  switch (kind) {
    case "run_would_start":
      return "moveWouldStart";
    case "run_would_continue":
      return "moveWouldContinue";
    case "run_going":
      return "moveCauseRunGoing";
    case "run_queued":
      return "moveCauseRunQueued";
    case "background":
      return "moveCauseBackground";
    case "waiting":
      return "moveCauseWaiting";
  }
}
