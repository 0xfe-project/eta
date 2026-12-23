import type { ConversationSummary } from "@eta/client-contracts";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { ListItem } from "../../ui/components/list";
import type { QueueEntry } from "./queue";
import { matchesKey } from "@earendil-works/pi-tui";
import { LayerView } from "../../ui/components/layer-view";
import { List } from "../../ui/components/list";
import { participantsStatus } from "../conversation/facts";
import { CONVERSATION_VIEW } from "../conversation/kind";
import { lineText } from "./labels";
import { oneLetter } from "./letters";
import { pendingMessages } from "./messages";
import { panelConversations } from "./model";
import { openItemLayer } from "./open";
import { kindOf, pendingQueue, QUEUE_TARGETS } from "./queue";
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

  const pendingLine = ({ kind, id }: QueueEntry) => {
    const line = kindOf(kind).line(id, state(), t);
    return line === undefined ? "" : lineText(line, t, styles);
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
    const waiting = pendingQueue(state());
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
    const item = pendingQueue(state()).find((one) => one.key === key);
    if (item !== undefined) openItemLayer(ctx, item, "pending", [handle]);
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
    deafTo: oneLetter,
    onKey: (data) => {
      if (matchesKey(data, "escape")) handle.close();
      else list.handleInput(data);
    },
  });
  view.watch(targetsSource(ctx.wire, QUEUE_TARGETS), () => view.redraw());
  return view;
}
