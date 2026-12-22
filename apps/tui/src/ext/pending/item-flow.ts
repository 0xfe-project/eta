import type {
  BoardTaskStatus,
  InboxResponse,
  TaskCommentRoute,
  TaskMoveAnswer,
  TaskRunChoices,
} from "@eta/client-contracts";
import type { ShellContext } from "../../extensions/types";
import type { Entered } from "./action-rows";
import type { ItemFacts, ItemRef } from "./model";
import type { Action, Asking, ItemMode, TextRole } from "./rules";
import { select } from "../../extensions/source";
import { Lifecycle } from "../../extensions/view";
import { callsFor, showItem, startCall } from "./calls";
import { pendingMessages } from "./messages";
import { agentName, itemConversationId, keyOf, taskDetail } from "./model";
import {
  commentArgs,
  itemActions,
  liveFacts,
  needsAsking,
  wakeSummary,
} from "./rules";
import { targetsSource } from "./sources";

export interface ItemFlowOptions {
  item: ItemRef;
  mode: ItemMode;
  onFinished: () => void;
}

export function createItemFlow(ctx: ShellContext, options: ItemFlowOptions) {
  const { item, mode } = options;
  const wire = ctx.wire;
  const t = ctx.messages(pendingMessages);
  const key = keyOf(item);
  const calls = callsFor(wire);
  const lifecycle = new Lifecycle(ctx.tui);
  const landedBefore = calls.getState().landed[key] ?? 0;
  const failuresBefore = calls.getState().failures;
  const state = () => wire.store.getState();
  const live = () => liveFacts(state(), item, mode);
  let lastSeen: ItemFacts | undefined = live();
  let asking: Asking | undefined;
  let route: { note: boolean; route: TaskCommentRoute } | undefined;
  let routeKey = "";
  let finished = false;
  let changed = () => {};

  const facts = () => {
    lastSeen = live() ?? lastSeen;
    return lastSeen;
  };
  const task = () => {
    const known = facts();
    return known?.kind === "task" ? known.task : undefined;
  };
  const detail = () =>
    item.kind === "task" ? taskDetail(state(), item.id) : undefined;
  const executorId = () =>
    task()?.assigneeAgentId ?? task()?.createdBy.agentId ?? null;
  const executor = () => agentName(state(), executorId()) ?? t("theExecutor");
  const sending = () => calls.getState().sending[key] === true;
  const actions = (): Action[] => {
    const known = facts();
    return known === undefined ? [] : itemActions(known, mode, asking);
  };

  const finish = () => {
    if (finished || lifecycle.disposed) return;
    finished = true;
    options.onFinished();
  };

  const settle = () => {
    if (finished) return;
    const { landed, ours } = calls.getState();
    if ((landed[key] ?? 0) > landedBefore) {
      finish();
      return;
    }
    if (live() !== undefined || sending()) return;
    if (ours[key] !== true) ctx.notify(t("handledElsewhere"), "info");
    finish();
  };

  const send = (
    op: string,
    action: string,
    args: unknown,
    leaves: boolean,
    onLanded: (result: unknown) => void = () => {},
  ) => {
    if (sending()) return;
    const name = `${op}.${action}`;
    if (!wire.can(name)) {
      ctx.notify(t("tooOld", { ops: name }), "error");
      return;
    }
    startCall({
      wire,
      key,
      target: op,
      action,
      args,
      leaves,
      onLanded,
      onFailed: (message, shown) => {
        if (shown) return;
        const gone = live() === undefined;
        ctx.notify(
          gone ? t("handledElsewhere") : message,
          gone ? "info" : "error",
        );
      },
    });
  };

  const answer = (response: InboxResponse) =>
    send("inbox", "answer", { id: item.id, response }, true, (result) => {
      const reply = result as
        | { answered?: boolean; interaction?: { status?: string } }
        | undefined;
      if (reply?.answered !== false) return;
      ctx.notify(
        t(
          reply.interaction?.status === "expired"
            ? "expired"
            : "alreadyAnswered",
        ),
        "info",
      );
    });

  const ask = (next: Asking | undefined) => {
    asking = next;
    changed();
  };

  const moveTo = (status: BoardTaskStatus, choices: TaskRunChoices) => {
    ask(undefined);
    send(
      "tasks",
      "update",
      { taskId: item.id, status, ...choices },
      mode === "pending",
    );
  };

  const tryMove = (status: BoardTaskStatus) => {
    if (!wire.can("tasks.moveAnswer")) {
      moveTo(status, {});
      return;
    }
    wire
      .call<{ answer: TaskMoveAnswer }>("tasks", "moveAnswer", {
        taskId: item.id,
        status,
      })
      .then(
        (result) => {
          if (lifecycle.disposed) return;
          if (needsAsking(result.answer))
            ask({ kind: "confirm", status, answer: result.answer });
          else moveTo(status, {});
        },
        () => {
          if (!lifecycle.disposed) moveTo(status, {});
        },
      );
  };

  const act = (action: Action, { checked, text }: Entered) => {
    const known = facts();
    if (known === undefined) return;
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
      case "option": {
        if (known.kind !== "question") return;
        const { multi, options: offered } = known.interaction;
        if (!multi) {
          answer({ kind: "selection", selections: [action.label] });
          return;
        }
        const selections = offered.filter((_, index) => checked.has(index));
        if (selections.length > 0) answer({ kind: "selection", selections });
        return;
      }
      case "decline":
        answer({ kind: "none" });
        return;
      case "accept":
        tryMove("done");
        return;
      case "text": {
        const typed = text.trim();
        if (typed === "") return;
        if (action.send === "freeform")
          answer({ kind: "freeform", text: typed });
        else
          send(
            "tasks",
            "comment",
            commentArgs(item.id, typed, action.send),
            false,
          );
      }
    }
  };

  const followRoute = (role: TextRole | undefined) => {
    const known = task();
    const commenting = role === "freeform" ? undefined : role;
    const next =
      known === undefined || commenting === undefined
        ? ""
        : JSON.stringify([known.id, known.status, executorId(), commenting]);
    if (next === routeKey) return;
    routeKey = next;
    if (next === "" || known === undefined) return;
    if (!wire.can("tasks.commentRoute")) return;
    const note = commenting === "note";
    wire
      .call<{ route: TaskCommentRoute }>("tasks", "commentRoute", {
        taskId: known.id,
        ...(note ? { wake: false } : {}),
      })
      .then(
        (result) => {
          if (lifecycle.disposed || routeKey !== next) return;
          route = { note, route: result.route };
          changed();
        },
        () => {},
      );
  };

  return {
    facts,
    actions,
    detail,
    executor,
    sending,
    asking: () => asking,
    error: () => {
      const failure = calls.getState().errors[key];
      return failure !== undefined && failure.number > failuresBefore
        ? failure.message
        : undefined;
    },
    conversationId: () => {
      const known = facts();
      return known && itemConversationId(known, detail()?.task);
    },
    followRoute,
    wake: (role: TextRole | undefined) => {
      if (
        role === undefined ||
        role === "freeform" ||
        route === undefined ||
        route.note !== (role === "note")
      )
        return undefined;
      const running =
        detail()?.task.runs.some(
          (run) =>
            run.agentId === null &&
            (run.status === "starting" || run.status === "running"),
        ) ?? false;
      return wakeSummary(route.route, running);
    },
    act,
    back: () => {
      if (asking === undefined) return false;
      ask(undefined);
      return true;
    },
    own: (release: () => void) => lifecycle.own(release),
    start: (onChange: () => void) => {
      changed = onChange;
      lifecycle.own(showItem(calls, key));
      if (item.kind === "task")
        lifecycle.own(wire.subscribe(`tasks.${item.id}`));
      const refresh = () => {
        facts();
        settle();
        changed();
      };
      lifecycle.watch(
        targetsSource(wire, [
          "inbox",
          "tasks",
          "agents",
          "conversations",
          `tasks.${item.id}`,
        ]),
        refresh,
      );
      lifecycle.watch(
        select(calls, (s) => s),
        refresh,
      );
    },
    dispose: () => lifecycle.dispose(),
  };
}
