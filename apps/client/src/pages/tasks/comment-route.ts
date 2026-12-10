/**
 * Whom a comment being written would wake, said under the comment box before it is sent (#790).
 * The rule is the host's (`tasks.commentRoute`): asked again whenever what decides it changes (the
 * draft's @mentions, the note toggle, the task's status and executor). A run of the executor that
 * is going reads every comment on the task, woken or not, so that is said too.
 */
import type { TaskCommentRoute } from "@eta/client-contracts";
import type { TaskDetailState } from "./task-detail-state";
import { effect, signal } from "nsh";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { isActiveRunStatus } from "./run-log";

export function useCommentRoute(
  state: TaskDetailState,
  mentions: () => readonly string[],
  note: () => boolean,
) {
  const host = useHost();
  const route = signal<TaskCommentRoute | undefined>(undefined);
  let asked = 0;
  let last = "";
  effect(() => {
    const task = state.task();
    if (!task || !host.can("tasks.commentRoute")) return;
    const wanted = {
      taskId: state.id,
      mentions: [...mentions()],
      wake: note() ? (false as const) : undefined,
    };
    // What the answer depends on: asked again only when one of these changes.
    const key = JSON.stringify([
      wanted.mentions,
      note(),
      task.status,
      task.assigneeAgentId,
      task.subtasks?.total ?? 0,
    ]);
    if (key === last) return;
    last = key;
    const mine = ++asked;
    host
      .call<{ route: TaskCommentRoute }>("tasks", "commentRoute", wanted)
      .then(
        (answer) => {
          if (mine === asked) route.set(answer.route);
        },
        () => {
          if (mine === asked) route.set(undefined);
        },
      );
  });
  /** The executor's run that is going, which reads the comment in its turn. */
  const running = () =>
    state
      .task()
      ?.runs.some(
        (run) => run.agentId === null && isActiveRunStatus(run.status),
      ) ?? false;
  const name = (agentId: string) =>
    host.agent(agentId)?.name ?? uiText("theExecutor");
  /** The line under the box, or "" until the host has answered. */
  const line = () => {
    const now = route();
    if (!now) return "";
    const executor = state.executor();
    const into = running()
      ? uiText("commentIntoTurn", {
          agent: executor?.name ?? uiText("theExecutor"),
        })
      : "";
    let wakes: string;
    if (now.reason === "executor")
      // A running executor is not woken: it reads the comment in the turn it is in.
      wakes = into
        ? ""
        : uiText("commentWakesExecutor", {
            agent: name(now.recipients[0]!.agentId),
          });
    else if (now.reason === "mention")
      wakes = uiText("commentWakesMentioned", {
        agents: now.recipients
          .map((recipient) => name(recipient.agentId))
          .join(uiText("listSeparator")),
      });
    else
      wakes = uiText(
        now.quiet === "wake_off"
          ? "commentQuietNote"
          : now.quiet === "not_worked"
            ? "commentQuietNotWorked"
            : now.quiet === "no_executor"
              ? "commentQuietNoExecutor"
              : "commentWakesNobody",
      );
    return [wakes, into].filter(Boolean).join(" · ");
  };
  return { route, line, running };
}
