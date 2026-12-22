import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { ItemContent } from "./item-content";
import type { PendingItem } from "./model";
import { LayerView } from "../../ui/components/layer-view";
import { createItemContent } from "./item-content";
import { pendingMessages } from "./messages";
import { pendingItems } from "./model";
import { goToConversation, refOf } from "./open";

export function reviewView(
  ctx: ShellContext,
  handle: LayerHandle,
  first: PendingItem,
): LayerView {
  const t = ctx.messages(pendingMessages);
  const skipped = new Set<string>();
  const handled = new Set<string>();
  let shown = first;

  const left = () =>
    pendingItems(ctx.wire.store.getState()).filter(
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
  });

  function contentFor(item: PendingItem): ItemContent {
    return createItemContent(ctx, {
      item: refOf(item),
      mode: "pending",
      frameTitle: () => t("reviewTitle", { count: Math.max(1, count()) }),
      onFinished: () => {
        handled.add(shown.key);
        goOn();
      },
      onLeave: handle.close,
      onSkip: () => {
        skipped.add(shown.key);
        goOn();
      },
      onOpenConversation: (id) => goToConversation(ctx, [handle], id),
    });
  }

  function goOn() {
    const now = left();
    const next = now.find((item) => !skipped.has(item.key));
    if (next === undefined) {
      handle.close();
      ctx.notify(t(now.length > 0 ? "skippedRest" : "allCaughtUp"), "info");
      return;
    }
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
