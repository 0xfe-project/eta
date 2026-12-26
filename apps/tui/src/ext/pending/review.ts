import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { ItemContent } from "./item-content";
import type { QueueEntry } from "./queue";
import { LayerView } from "../../ui/components/layer-view";
import { createItemContent } from "./item-content";
import { pendingMessages } from "./messages";
import { goToConversation } from "./open";
import { pendingQueue } from "./queue";

export function reviewOrder(
  queue: readonly QueueEntry[],
  front: string | undefined,
): QueueEntry[] {
  const elsewhere = (item: QueueEntry) =>
    front === undefined || item.conversationId !== front ? 1 : 0;
  return [...queue].sort((a, b) => elsewhere(a) - elsewhere(b));
}

export function reviewView(
  ctx: ShellContext,
  handle: LayerHandle,
  first: QueueEntry,
  front: string | undefined,
): LayerView {
  const t = ctx.messages(pendingMessages);
  const skipped = new Set<string>();
  const handled = new Set<string>();
  let shown = first;

  const left = () =>
    reviewOrder(pendingQueue(ctx.wire.store.getState()), front).filter(
      (item) => !handled.has(item.key),
    );
  const count = () => left().filter((item) => !skipped.has(item.key)).length;

  let content = contentFor(first);

  const view: LayerView = new LayerView(ctx, {
    title: () => content.title(),
    footer: () => content.footer(),
    body: () => content.body(),
    pinned: () => content.pinned(),
    onKey: (data) => content.onKey(data),
    deafTo: (key) => content.deafTo(key),
  });

  function contentFor(item: QueueEntry): ItemContent {
    return createItemContent(ctx, {
      item,
      mode: "pending",
      frameTitle: () => t("reviewTitle", { count: Math.max(1, count()) }),
      onFinished: (reason) => {
        handled.add(shown.key);
        goOn(reason);
      },
      onLeave: handle.close,
      onSkip: () => {
        skipped.add(shown.key);
        goOn();
      },
      onOpenConversation: (id) => goToConversation(ctx, [handle], id),
    });
  }

  function goOn(reason?: string) {
    const now = left();
    const next = now.find((item) => !skipped.has(item.key));
    if (next === undefined) {
      handle.close();
      const done = t(now.length > 0 ? "skippedRest" : "allCaughtUp");
      ctx.notify(
        reason === undefined ? done : `${reason}${t("footerSeparator")}${done}`,
        "info",
      );
      return;
    }
    if (reason !== undefined) ctx.notify(reason, "info");
    content.dispose();
    shown = next;
    content = contentFor(next);
    view.rewind();
    content.start();
    view.redraw();
  }

  view.own(() => content.dispose());
  content.start();
  return view;
}
