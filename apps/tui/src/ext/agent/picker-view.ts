import type { AgentView } from "@eta/client-contracts";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { ListItem } from "../../ui/components/list";
import { matchesKey } from "@earendil-works/pi-tui";
import { LayerView } from "../../ui/components/layer-view";
import { List } from "../../ui/components/list";
import { Spinner } from "../../ui/components/spinner";
import { kitMessages } from "../kit/messages";
import { reading } from "../kit/reading";
import { agentsSource } from "../kit/wire-sources";

export function agentPickerView(
  ctx: ShellContext,
  handle: LayerHandle,
  options: {
    title: () => string;
    initialId?: string;
    onPick: (agent: AgentView) => void;
  },
): LayerView {
  const t = ctx.messages(kitMessages);
  const agents = agentsSource(ctx.wire);
  const list = new List(ctx, {
    items: () =>
      (agents.get() ?? []).map(
        (agent): ListItem => ({
          key: agent.id,
          label: agent.name,
          hint: agent.model ?? undefined,
        }),
      ),
    empty: () => t("agentsEmpty"),
    initialKey: options.initialId,
    onPick: (id) => {
      const agent = agents.get()?.find((each) => each.id === id);
      if (agent !== undefined) options.onPick(agent);
    },
  });
  const loading = new Spinner(
    ctx,
    reading(ctx, ["agents"], () =>
      agents.get() === undefined ? t("agentsLoading") : undefined,
    ),
  );
  const view = new LayerView(ctx, {
    title: options.title,
    footer: () =>
      t(agents.get() === undefined ? "closeFooter" : "pickerFooter"),
    body: () => (agents.get() === undefined ? [loading] : [list]),
    onKey: (data) => {
      if (matchesKey(data, "escape")) handle.close();
      else if (agents.get() !== undefined) list.handleInput(data);
    },
  });
  view.own(() => loading.dispose());
  view.watch(agents, () => {});
  return view;
}
