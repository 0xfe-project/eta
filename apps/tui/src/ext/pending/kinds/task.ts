import type {
  BoardTaskStatus,
  BoardTaskView,
  TaskActivityView,
  TaskCommentRoute,
  TaskMoveAnswer,
  TaskRunChoices,
} from "@eta/client-contracts";
import type { PendingMessageKey } from "../messages";
import type { Action, Asking, ItemMode } from "../rules";
import type { Block, Entered, ItemEnv, ItemKind, Row, Targets } from "./types";
import { graphText, statusText } from "../labels";
import {
  agentName,
  isWaitingTask,
  lastComment,
  taskDetail,
  taskList,
} from "../model";
import {
  actionKey,
  commentArgs,
  itemActions,
  needsAsking,
  wakeSummary,
} from "../rules";
import { byline } from "./shared";

const DESCRIPTION_LINES = 8;
const COMMENT_LINES = 4;
const ID_PREFIX = 8;

const CAUSE_TEXT = {
  run_going: "causeRunGoing",
  run_queued: "causeRunQueued",
  background: "causeBackground",
  waiting: "causeWaiting",
  run_would_start: "wouldStart",
  run_would_continue: "wouldContinue",
} as const;

const LEAVES_WORDS: ReadonlySet<Action["kind"]> = new Set([
  "accept",
  "status",
  "rerun",
]);

const ACTIVE: ReadonlySet<string> = new Set(["queued", "starting", "running"]);

const lines = (text: string) => text.split(/\r?\n/);

const listed = (state: Targets, id: string) =>
  taskList(state).find((task) => task.id === id);

const titleOf = (task: BoardTaskView) => `#${task.number} ${task.title}`;

function openTask(id: string, env: ItemEnv, mode: ItemMode) {
  const { t } = env;
  const live = () => {
    const task = listed(env.state(), id);
    return mode === "pending" && task && !isWaitingTask(task)
      ? undefined
      : task;
  };
  let lastSeen = live();
  let asking: Asking | undefined;
  let route: { note: boolean; route: TaskCommentRoute } | undefined;
  let routeKey = "";

  const task = () => {
    lastSeen = live() ?? lastSeen;
    return lastSeen;
  };
  const detail = () => taskDetail(env.state(), id);
  const executorId = () =>
    task()?.assigneeAgentId ?? task()?.createdBy.agentId ?? null;
  const executor = () =>
    agentName(env.state(), executorId()) ?? t("theExecutor");
  const activeRun = () => {
    const runs = detail()?.task.runs.filter((run) => ACTIVE.has(run.status));
    return runs?.find((run) => run.agentId === null) ?? runs?.[0];
  };
  const running = () =>
    detail()?.task.runs.some(
      (run) =>
        run.agentId === null &&
        (run.status === "starting" || run.status === "running"),
    ) ?? false;

  const ask = (next: Asking | undefined) => {
    asking = next;
    env.changed();
  };

  const receipt = (key: PendingMessageKey, status?: BoardTaskStatus) => {
    const known = task();
    const text =
      known === undefined
        ? undefined
        : t(key, {
            task: titleOf(known),
            ...(status === undefined ? {} : { status: t(statusText(status)) }),
          });
    return () => text;
  };

  const moveTo = (status: BoardTaskStatus, choices: TaskRunChoices) => {
    if (env.alive()) ask(undefined);
    env.send(
      "tasks.update",
      { taskId: id, status, ...choices },
      {
        leaves: mode === "pending",
        receipt:
          status === "done"
            ? receipt("receiptAccepted")
            : receipt("receiptMoved", status),
      },
    );
  };

  const tryMove = (status: BoardTaskStatus) => {
    if (!env.can("tasks.moveAnswer")) {
      moveTo(status, {});
      return;
    }
    const known = task();
    const notMoved = () => {
      if (known !== undefined)
        env.notify(t("notMoved", { number: known.number }), "error");
    };
    if (asking !== undefined) ask(undefined);
    env.ask("tasks.moveAnswer", { taskId: id, status }, (result) => {
      const answer = (result as { answer: TaskMoveAnswer } | undefined)?.answer;
      if (answer === undefined) {
        if (!env.alive()) notMoved();
        return;
      }
      const unasked = !needsAsking(answer);
      if (env.alive()) {
        if (unasked) moveTo(status, {});
        else ask({ kind: "confirm", status, answer });
      } else if (unasked && live() !== undefined) moveTo(status, {});
      else notMoved();
    });
  };

  const act = (action: Action, text: string) => {
    switch (action.kind) {
      case "move":
        ask({ kind: "status" });
        return;
      case "status":
        tryMove(action.status);
        return;
      case "choice":
        if (asking?.kind === "confirm") moveTo(asking.status, action.choices);
        return;
      case "back":
        ask(undefined);
        return;
      case "accept":
        tryMove("done");
        return;
      case "interrupt": {
        const run = activeRun();
        if (run)
          env.send(
            "tasks.interrupt",
            { taskId: id, runId: run.id },
            { leaves: false, receipt: receipt("receiptInterrupted") },
          );
        return;
      }
      case "rerun":
        env.send(
          "tasks.rerun",
          { taskId: id },
          { leaves: true, receipt: receipt("receiptRerun") },
        );
        return;
      case "text": {
        const typed = text.trim();
        if (typed !== "" && action.send !== "freeform")
          env.send("tasks.comment", commentArgs(id, typed, action.send), {
            leaves: false,
            receipt: receipt(
              action.send === "note" ? "receiptNoted" : "receiptCommented",
            ),
          });
        break;
      }
      default:
    }
  };

  const label = (action: Action): string => {
    switch (action.kind) {
      case "status":
        return t(statusText(action.status));
      case "choice":
        return t(action.choice, { agent: executor() });
      case "text":
        return action.send === "freeform"
          ? ""
          : `${t(action.reply ? "reply" : action.send)} `;
      case "accept":
      case "move":
      case "back":
      case "interrupt":
      case "rerun":
        return t(action.kind);
      default:
        return "";
    }
  };

  const row = (action: Action): Row => ({
    key: actionKey(action),
    label: label(action),
    ...(action.kind === "text" && action.send !== "freeform"
      ? { input: action.send }
      : {}),
    ...(LEAVES_WORDS.has(action.kind) ? { leavesWords: true } : {}),
    run: (entered: Entered) => act(action, entered.text),
  });

  const offered = (action: Action) => {
    if (action.kind === "rerun") return env.can("tasks.rerun");
    if (action.kind === "interrupt")
      return env.can("tasks.interrupt") && activeRun() !== undefined;
    return true;
  };

  const missing = (actions: readonly Action[]) =>
    actions
      .flatMap((action) =>
        action.kind === "rerun" || action.kind === "interrupt"
          ? [`tasks.${action.kind}`]
          : [],
      )
      .filter((op) => !env.can(op));

  const author = (comment: TaskActivityView) => {
    const { actor } = comment;
    if (actor.kind === "user") return t("authorYou");
    if (actor.kind === "system") return t("authorSystem");
    return (
      agentName(env.state(), actor.agentId) ??
      (actor.agentId ?? "").slice(0, ID_PREFIX)
    );
  };

  const moveBlocks = (number: number, step: Asking): Block[] => {
    if (step.kind === "status")
      return [{ heading: t("moveTo", { number }), text: "" }];
    const { stopsRuns, causes } = step.answer;
    return [
      {
        heading: t("moveAsk", {
          number,
          status: t(statusText(step.status)),
        }),
        text: stopsRuns ? t("stops") : "",
      },
      {
        tone: "muted",
        text: causes
          .map(
            (cause) =>
              `${stopsRuns ? "· " : ""}${t(CAUSE_TEXT[cause], { agent: executor() })}`,
          )
          .join("\n"),
      },
    ];
  };

  const factBlocks = (known: BoardTaskView): Block[] => {
    const detailed = detail();
    if (detailed === undefined) return [];
    const comment = lastComment(detailed.activity);
    const blocked = mode === "pending" && known.status === "blocked";
    const description = lines(detailed.task.description)
      .slice(0, DESCRIPTION_LINES)
      .join("\n")
      .trimEnd();
    const blocks: Block[] = [];
    if (!blocked || comment === undefined) blocks.push({ text: description });
    if (comment !== undefined)
      blocks.push({
        heading: author(comment),
        text: lines(comment.body ?? "")
          .slice(0, COMMENT_LINES)
          .join("\n"),
      });
    if (known.subtasks != null && !ACTIVE.has(known.runStatus ?? ""))
      blocks.push({ tone: "muted", text: t("parentCommentHint") });
    return blocks;
  };

  const movedBy = () => {
    const entry = detail()
      ?.activity.filter((one) => one.kind === "status")
      .at(-1);
    return entry && author(entry);
  };

  return {
    targets: ["tasks", `tasks.${id}`, "agents", "conversations"],
    waiting: () => live() !== undefined,
    back: () => {
      if (asking === undefined) return false;
      ask(undefined);
      return true;
    },
    gone: () => {
      const now = listed(env.state(), id);
      const who = movedBy();
      return now && who !== undefined
        ? t("movedElsewhere", {
            number: now.number,
            status: t(statusText(now.status)),
            who,
          })
        : t("handledElsewhere");
    },
    focus: (focused: Row | undefined) => {
      const known = task();
      const commenting = focused?.input;
      const next =
        known === undefined || commenting === undefined
          ? ""
          : JSON.stringify([known.id, known.status, executorId(), commenting]);
      if (next === routeKey) return;
      routeKey = next;
      if (next === "" || !env.can("tasks.commentRoute")) return;
      const note = commenting === "note";
      env
        .call<{ route: TaskCommentRoute }>("tasks.commentRoute", {
          taskId: id,
          ...(note ? { wake: false } : {}),
        })
        .then(
          (result) => {
            if (!env.alive() || routeKey !== next) return;
            route = { note, route: result.route };
            env.changed();
          },
          () => {},
        );
    },
    hint: (focused: Row | undefined) => {
      const role = focused?.input;
      if (
        role === undefined ||
        route === undefined ||
        route.note !== (role === "note")
      )
        return undefined;
      const name = (agent: string) => agentName(env.state(), agent);
      const { wakes, intoTurn } = wakeSummary(route.route, running());
      const said =
        wakes === undefined
          ? ""
          : wakes.kind === "executor"
            ? t("wakesExecutor", { agent: name(wakes.agentId) ?? executor() })
            : wakes.kind === "mention"
              ? t("wakesMentioned", {
                  agents: wakes.agentIds
                    .map((agent) => name(agent) ?? "?")
                    .join(", "),
                })
              : t(wakes.message);
      return [said, intoTurn ? t("intoTurn", { agent: executor() }) : ""]
        .filter(Boolean)
        .join(" · ");
    },
    card: () => {
      const known = task();
      if (known === undefined) return undefined;
      const actions = itemActions({ kind: "task", task: known }, mode, asking);
      const conversationId =
        known.conversationId ??
        detail()?.task.originConversationId ??
        undefined;
      const absent = missing(actions);
      return {
        title: {
          name: titleOf(known),
          status: known.status,
          after: graphText(known, t),
        },
        conversationId,
        blocks:
          asking === undefined
            ? [
                byline(env.state(), executorId(), conversationId),
                ...factBlocks(known),
                ...(absent.length > 0
                  ? [
                      {
                        tone: "muted" as const,
                        text: t("upgradeHost", { ops: absent.join(", ") }),
                      },
                    ]
                  : []),
              ].filter((block) => block.text !== "" || "heading" in block)
            : moveBlocks(known.number, asking),
        rows: actions.filter(offered).map(row),
        verb: "keyChoose" as const,
        step: asking?.kind ?? "",
        loading: detail() === undefined,
      };
    },
  };
}

export const taskKind: ItemKind = {
  id: "task",
  source: "tasks",
  targets: ["tasks", "agents", "conversations"],
  waiting: (state) =>
    taskList(state)
      .filter(isWaitingTask)
      .map((task) => ({
        id: task.id,
        since: task.updatedAt,
        conversationId: task.conversationId,
      })),
  line: (id, state, t) => {
    const task = listed(state, id);
    return (
      task && {
        name: titleOf(task),
        status: task.status,
        after: graphText(task, t),
      }
    );
  },
  open: openTask,
};
