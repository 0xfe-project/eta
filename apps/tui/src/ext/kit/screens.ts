import type { ShellContext } from "../../extensions/types";
import type { Part } from "../../ui/components/layer-view";
import { LayerView } from "../../ui/components/layer-view";
import { Lines } from "../../ui/components/lines";
import { Spinner } from "../../ui/components/spinner";
import { decisionGuard } from "../../ui/decision-guard";

export interface Screen {
  title: () => string;
  footer: () => string;
  body: () => readonly Part[];
  key: (data: string) => void;
  waiting?: () => string | undefined;
  failure?: () => string | undefined;
  leave?: () => void;
}

export interface Screens {
  readonly view: LayerView;
  show: (screen: Screen) => void;
}

const NOTHING: Screen = {
  title: () => "",
  footer: () => "",
  body: () => [],
  key: () => {},
};

export function screenLayer(ctx: ShellContext): Screens {
  let current = NOTHING;
  const spinner = new Spinner(ctx, () => current.waiting?.());
  const failure = new Lines(() => {
    const error = current.failure?.();
    return error === undefined ? [] : ctx.styles.error(error);
  });
  const view = new LayerView(ctx, {
    title: () => current.title(),
    footer: () => current.footer(),
    body: () => [...current.body(), spinner, failure],
    onKey: (data) => current.key(data),
  });
  view.own(() => {
    const last = current;
    current = NOTHING;
    spinner.dispose();
    last.leave?.();
  });
  return {
    view,
    show: (screen) => {
      current.leave?.();
      current = screen;
      decisionGuard(ctx.tui).stepped();
      view.rewind();
      view.redraw();
    },
  };
}
