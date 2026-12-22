import type { TaskActivityView } from "@eta/client-contracts";
import type { ShellContext } from "../../extensions/types";
import type { Part } from "../../ui/components/layer-view";
import type { ItemRef } from "./model";
import type { Action, ItemMode } from "./rules";
import {
  matchesKey,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { formatKeyBinding } from "../../config/keys";
import { areaRows } from "../../ui/components/area";
import { Lines } from "../../ui/components/lines";
import { Spinner } from "../../ui/components/spinner";
import { matchesAction } from "../../ui/keys";
import { oneLine } from "../../ui/text-width";
import { ActionRows } from "./action-rows";
import { createItemFlow } from "./item-flow";
import { graphText, statusPaint, statusText } from "./labels";
import { pendingMessages } from "./messages";
import { agentName, lastComment, questionTitle } from "./model";

const QUESTION_LINES = 12;
const DESCRIPTION_LINES = 8;
const COMMENT_LINES = 4;
const ID_PREFIX = 8;
const TITLE_CHROME = 5;
const ROOMY_ROWS = 12;

const CAUSE_TEXT = {
  run_going: "causeRunGoing",
  run_queued: "causeRunQueued",
  background: "causeBackground",
  waiting: "causeWaiting",
  run_would_start: "wouldStart",
  run_would_continue: "wouldContinue",
} as const;

export interface ItemContentOptions {
  item: ItemRef;
  mode: ItemMode;
  frameTitle?: () => string;
  onFinished: () => void;
  onLeave: () => void;
  onOpenConversation: (conversationId: string) => void;
  onSkip?: () => void;
}

export interface ItemContent {
  title: () => string;
  footer: () => string;
  body: () => readonly Part[];
  pinned: () => readonly Part[];
  onKey: (data: string) => void;
  start: () => void;
  dispose: () => void;
}

const lines = (text: string) => text.split(/\r?\n/);

export function createItemContent(
  ctx: ShellContext,
  options: ItemContentOptions,
): ItemContent {
  const t = ctx.messages(pendingMessages);
  const { styles, tui } = ctx;
  const flow = createItemFlow(ctx, {
    item: options.item,
    mode: options.mode,
    onFinished: options.onFinished,
  });

  const conversationKey = () => {
    const binding = ctx.config.keybindings["pending.openConversation"][0];
    return flow.conversationId() !== undefined && binding !== undefined
      ? formatKeyBinding(binding)
      : undefined;
  };

  const multi = () => {
    const facts = flow.facts();
    return facts?.kind === "question" && facts.interaction.multi;
  };

  const label = (action: Action): string => {
    switch (action.kind) {
      case "option":
        return action.label;
      case "decline":
        return t("decline");
      case "accept":
        return t("accept");
      case "move":
        return t("move");
      case "status":
        return t(statusText(action.status));
      case "choice":
        return t(action.choice, { agent: flow.executor() });
      case "back":
        return t("back");
      case "text":
        if (action.send === "freeform") return "";
        return `${t(action.reply ? "reply" : action.send)} `;
    }
  };

  const rows = new ActionRows(ctx, {
    actions: flow.actions,
    label,
    multi,
    sending: flow.sending,
    onAct: flow.act,
  });

  const commentRole = () => {
    const selected = rows.selected;
    return selected?.kind === "text" ? selected.send : undefined;
  };

  const redraw = () => {
    flow.followRoute(commentRole());
    tui.requestRender();
  };

  let asked: string | undefined;
  const changed = () => {
    if (flow.asking()?.kind !== asked) {
      asked = flow.asking()?.kind;
      rows.reset();
    }
    redraw();
  };

  const itemTitle = (width: number): string => {
    const facts = flow.facts();
    if (facts === undefined) return "";
    const state = ctx.wire.store.getState();
    if (facts.kind === "question")
      return questionTitle(state, facts.interaction);
    const { task } = facts;
    const after = ` · ${statusPaint(task.status, styles)(t(statusText(task.status)))}${graphText(task, t)}`;
    const name = truncateToWidth(
      `#${task.number} ${oneLine(task.title)}`,
      Math.max(1, width - visibleWidth(after)),
      "…",
    );
    return `${name}${after}`;
  };

  const questionBody = (prompt: string) => {
    const all = lines(prompt);
    const [first = "", ...rest] = all.slice(0, QUESTION_LINES);
    const moreKey = conversationKey();
    const more =
      moreKey === undefined ? t("more") : t("moreWithKey", { key: moreKey });
    return [
      styles.bold(first),
      ...rest,
      ...(all.length > QUESTION_LINES ? [more] : []),
    ].join("\n");
  };

  const author = (comment: TaskActivityView) => {
    const { actor } = comment;
    if (actor.kind === "user") return t("authorYou");
    if (actor.kind === "system") return t("authorSystem");
    return (
      agentName(ctx.wire.store.getState(), actor.agentId) ??
      (actor.agentId ?? "").slice(0, ID_PREFIX)
    );
  };

  const taskBody = () => {
    const facts = flow.facts();
    const detail = flow.detail();
    if (facts?.kind !== "task" || detail === undefined) return "";
    const comment = lastComment(detail.activity);
    const blocked =
      options.mode === "pending" && facts.task.status === "blocked";
    const description = lines(detail.task.description)
      .slice(0, DESCRIPTION_LINES)
      .join("\n")
      .trimEnd();
    const parts: string[] = [];
    if ((!blocked || comment === undefined) && description !== "")
      parts.push(description);
    if (comment !== undefined)
      parts.push(
        [
          styles.bold(author(comment)),
          ...lines(comment.body ?? "").slice(0, COMMENT_LINES),
        ].join("\n"),
      );
    if (
      facts.task.subtasks != null &&
      !["queued", "starting", "running"].includes(facts.task.runStatus ?? "")
    )
      parts.push(styles.muted(t("parentCommentHint")));
    return parts.join("\n\n");
  };

  const moveAsk = () => {
    const facts = flow.facts();
    const asking = flow.asking();
    if (facts?.kind !== "task" || asking === undefined) return "";
    const { number } = facts.task;
    const head =
      asking.kind === "status"
        ? t("moveTo", { number })
        : t("moveAsk", { number, status: t(statusText(asking.status)) });
    const causes =
      asking.kind === "confirm"
        ? [
            ...(asking.answer.stopsRuns ? [t("stops")] : []),
            ...asking.answer.causes.map((cause) =>
              styles.muted(
                `${asking.answer.stopsRuns ? "· " : ""}${t(CAUSE_TEXT[cause], { agent: flow.executor() })}`,
              ),
            ),
          ]
        : [];
    return [styles.bold(head), ...causes].join("\n");
  };

  const heading = new Lines((width) =>
    options.frameTitle === undefined ? [] : styles.bold(itemTitle(width)),
  );
  const content = new Lines(() => {
    const facts = flow.facts();
    if (flow.asking() !== undefined) return moveAsk();
    if (facts?.kind === "question")
      return questionBody(facts.interaction.prompt);
    return taskBody() === "" ? [] : taskBody();
  });
  const loading = new Spinner(ctx, () =>
    flow.facts()?.kind === "task" && flow.detail() === undefined
      ? t("loading")
      : undefined,
  );

  const wakeText = () => {
    const wake = flow.wake(commentRole());
    if (wake === undefined) return "";
    const state = ctx.wire.store.getState();
    const name = (id: string) => agentName(state, id);
    const { wakes, intoTurn } = wake;
    const said =
      wakes === undefined
        ? ""
        : wakes.kind === "executor"
          ? t("wakesExecutor", {
              agent: name(wakes.agentId) ?? flow.executor(),
            })
          : wakes.kind === "mention"
            ? t("wakesMentioned", {
                agents: wakes.agentIds.map((id) => name(id) ?? "?").join(", "),
              })
            : t(wakes.message);
    return [said, intoTurn ? t("intoTurn", { agent: flow.executor() }) : ""]
      .filter(Boolean)
      .join(" · ");
  };

  const route = new Lines(() => {
    const text = flow.sending() ? "" : wakeText();
    return text === "" ? [] : styles.muted(text);
  });
  const busy = new Spinner(ctx, () =>
    flow.sending() ? t("sending") : undefined,
  );
  const failure = new Lines(() => {
    const error = flow.sending() ? undefined : flow.error();
    return error === undefined ? [] : styles.error(error);
  });

  flow.own(() => {
    loading.dispose();
    busy.dispose();
  });

  const footer = () => {
    const facts = flow.facts();
    const key = conversationKey();
    const roomy = areaRows(tui) >= ROOMY_ROWS;
    return [
      ...(roomy ? [t("keyMove")] : []),
      t(facts?.kind === "question" ? "keyAnswer" : "keyChoose"),
      ...(multi() ? [t("keyCheck")] : []),
      ...(roomy && key !== undefined ? [t("keyConversation", { key })] : []),
      ...(roomy && options.onSkip !== undefined ? [t("keySkip")] : []),
      t(
        flow.asking() !== undefined
          ? "keyBack"
          : options.onSkip === undefined
            ? "keyClose"
            : "keyLeaveReview",
      ),
    ].join(t("footerSeparator"));
  };

  return {
    title: () =>
      options.frameTitle?.() ?? itemTitle(tui.terminal.columns - TITLE_CHROME),
    footer,
    body: () => (flow.facts() === undefined ? [] : [heading, loading, content]),
    pinned: () =>
      flow.facts() === undefined ? [] : [rows, route, busy, failure],
    onKey: (data) => {
      const conversationId = flow.conversationId();
      if (matchesKey(data, "escape")) {
        if (!flow.back()) options.onLeave();
      } else if (matchesKey(data, "tab")) {
        if (!flow.sending()) options.onSkip?.();
      } else if (
        conversationId !== undefined &&
        matchesAction(data, "pending.openConversation", ctx.config.keybindings)
      )
        options.onOpenConversation(conversationId);
      else {
        rows.handleInput(data);
        redraw();
      }
    },
    start: () => {
      flow.start(changed);
      redraw();
    },
    dispose: flow.dispose,
  };
}
