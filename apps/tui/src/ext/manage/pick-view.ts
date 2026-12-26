import type { LayerHandle, ShellContext } from "../../extensions/types";
import { matchesKey } from "@earendil-works/pi-tui";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { Spinner } from "../../ui/components/spinner";
import { decisionGuard } from "../../ui/decision-guard";
import { createHostCall } from "../kit/host-call";
import { manageMessages } from "./messages";

export interface PickRow {
  key: string;
  label: string;
}

export function pickView(
  ctx: ShellContext,
  handle: LayerHandle,
  options: {
    title: () => string;
    rows: () => readonly PickRow[];
    empty: () => string;
    allowed: () => boolean;
    choose: (key: string) => Promise<void>;
  },
): LayerView {
  const t = ctx.messages(manageMessages);
  let redraw = () => {};
  const call = createHostCall(
    () => ctx.locale,
    () => redraw(),
    (error) => ctx.notify(error, "error"),
  );

  const choose = (key: string) => {
    if (!options.allowed()) {
      handle.close();
      return;
    }
    call.run(async () => options.choose(key), handle.close);
  };

  const list = new List(ctx, {
    items: options.rows,
    empty: options.empty,
    onPick: choose,
  });
  const waiting = new Spinner(ctx, () => (call.busy ? t("saving") : undefined));
  const failure = new Lines(() =>
    call.error === undefined ? [] : ctx.styles.error(call.error),
  );

  const view: LayerView = new LayerView(ctx, {
    title: options.title,
    footer: () => t(call.busy ? "closeFooter" : "pickFooter"),
    body: () => [list, waiting, failure],
    onKey: (data) => {
      const guard = decisionGuard(ctx.tui);
      if (matchesKey(data, "escape")) handle.close();
      else if (call.busy) guard.unheard(data);
      else if (!matchesKey(data, "enter") || guard.takes())
        list.handleInput(data);
    },
  });
  redraw = () => view.redraw();
  view.own(() => {
    call.leave();
    waiting.dispose();
  });
  view.own(ctx.wire.store.subscribe(() => view.redraw()));
  return view;
}
