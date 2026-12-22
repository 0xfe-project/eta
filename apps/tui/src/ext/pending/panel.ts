import type { ConversationSummary } from "@eta/client-contracts";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { ListItem } from "../../ui/components/list";
import type { PendingItem } from "./model";
import { matchesKey } from "@earendil-works/pi-tui";
import { LayerView } from "../../ui/components/layer-view";
import { List } from "../../ui/components/list";
import { participantsStatus } from "../conversation/facts";
import { CONVERSATION_VIEW } from "../conversation/kind";
import { graphText, statusPaint, statusText } from "./labels";
import { pendingMessages } from "./messages";
import {
  firstLine,
  panelConversations,
  pendingItems,
  questionTitle,
} from "./model";
import { openItemLayer, refOf } from "./open";
import { targetsSource } from "./sources";

const STATUS_MARK = {
  waiting: { mark: "!", paint: "warning" },
  running: { mark: "●", paint: "accent" },
} as const;

const CONVERSATION_KEY = "conversation:";

export function panelView(ctx: ShellContext, handle: LayerHandle): LayerView {
  const t = ctx.messages(pendingMessages);
  const { styles } = ctx;
  const state = () => ctx.wire.store.getState();

  const pendingLine = (item: PendingItem) => {
    if (item.kind === "question")
      return `? ${questionTitle(state(), item.interaction)}  ${firstLine(item.interaction.prompt)}`;
    const { task } = item;
    const status = statusPaint(task.status, styles)(t(statusText(task.status)));
    return `#${task.number} ${task.title}  ${status}${graphText(task, t)}`;
  };

  const conversationLine = (conversation: ConversationSummary) => {
    const status = participantsStatus(conversation.participants);
    const mark =
      status === "waiting" || status === "running"
        ? STATUS_MARK[status]
        : undefined;
    const tab = ctx.tabs.findIndex(
      (one) => one.kind === CONVERSATION_VIEW && one.id === conversation.id,
    );
    return [
      conversation.name,
      mark === undefined ? "" : ` ${styles[mark.paint](mark.mark)}`,
      conversation.unread > 0
        ? `  ${t("unread", { count: conversation.unread })}`
        : "",
      tab === -1 ? "" : `  [${tab + 1}]`,
    ].join("");
  };

  const items = (): ListItem[] => {
    const waiting = pendingItems(state());
    const conversations = panelConversations(state());
    return [
      ...(waiting.length > 0
        ? [
            { heading: t("waitingHeading") },
            ...waiting.map((item) => ({
              key: item.key,
              label: pendingLine(item),
            })),
          ]
        : []),
      ...(conversations.length > 0
        ? [
            { heading: t("conversationsHeading") },
            ...conversations.map((conversation) => ({
              key: CONVERSATION_KEY + conversation.id,
              label: conversationLine(conversation),
            })),
          ]
        : []),
    ];
  };

  const pick = (key: string) => {
    if (key.startsWith(CONVERSATION_KEY)) {
      handle.close();
      ctx.openTab({
        kind: CONVERSATION_VIEW,
        id: key.slice(CONVERSATION_KEY.length),
      });
      return;
    }
    const item = pendingItems(state()).find((one) => one.key === key);
    if (item !== undefined)
      openItemLayer(ctx, refOf(item), "pending", [handle]);
  };

  const list = new List(ctx, {
    items,
    empty: () => t("noConversations"),
    onPick: pick,
  });
  const view = new LayerView(ctx, {
    title: () => t("panelTitle"),
    footer: () =>
      [t("keyMove"), t("keyPage"), t("keyOpen"), t("keyClose")].join(
        t("footerSeparator"),
      ),
    body: () => [list],
    onKey: (data) => {
      if (matchesKey(data, "escape")) handle.close();
      else list.handleInput(data);
    },
  });
  view.watch(
    targetsSource(ctx.wire, ["inbox", "tasks", "agents", "conversations"]),
    () => view.redraw(),
  );
  return view;
}
