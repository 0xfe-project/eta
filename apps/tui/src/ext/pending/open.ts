import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { ItemContentOptions } from "./item-content";
import type { ItemRef } from "./queue";
import type { ItemMode } from "./rules";
import { LayerView } from "../../ui/components/layer-view";
import { CONVERSATION_VIEW } from "../conversation/kind";
import { createItemContent } from "./item-content";
import { pendingMessages } from "./messages";
import { panelView } from "./panel";
import { pendingQueue } from "./queue";
import { reviewOrder, reviewView } from "./review";
import { taskListView } from "./task-list";

const panels = new WeakMap<ShellContext, true>();

export function openPanel(ctx: ShellContext): void {
  if (panels.has(ctx)) return;
  panels.set(ctx, true);
  ctx.openLayer((handle) => {
    const view = panelView(ctx, handle);
    view.own(() => panels.delete(ctx));
    return view;
  });
}

export function openReview(ctx: ShellContext): void {
  const front =
    ctx.activeTab?.kind === CONVERSATION_VIEW ? ctx.activeTab.id : undefined;
  const first = reviewOrder(pendingQueue(ctx.wire.store.getState()), front)[0];
  if (first === undefined) {
    ctx.notify(ctx.messages(pendingMessages)("nothingWaiting"), "info");
    return;
  }
  ctx.openLayer((handle) => reviewView(ctx, handle, first, front));
}

export function openTaskList(ctx: ShellContext): void {
  ctx.openLayer((handle) => taskListView(ctx, handle));
}

export function goToConversation(
  ctx: ShellContext,
  handles: readonly LayerHandle[],
  conversationId: string,
): void {
  for (const handle of handles) handle.close();
  ctx.openTab({ kind: CONVERSATION_VIEW, id: conversationId });
}

export function openItemLayer(
  ctx: ShellContext,
  item: ItemRef,
  mode: ItemMode,
  below: readonly LayerHandle[] = [],
): void {
  ctx.openLayer((handle) => {
    const options: ItemContentOptions = {
      item,
      mode,
      onFinished: (reason) => {
        handle.close();
        if (reason !== undefined) ctx.notify(reason, "info");
      },
      onLeave: handle.close,
      onOpenConversation: (id) => goToConversation(ctx, [handle, ...below], id),
    };
    const content = createItemContent(ctx, options);
    const view = new LayerView(ctx, content);
    view.own(content.dispose);
    content.start();
    return view;
  });
}
