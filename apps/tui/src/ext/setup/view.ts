import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { LayerView } from "../../ui/components/layer-view";
import type { Screen } from "../kit/screens";
import type { PersonaCardSummary } from "./first-run";
import { matchesKey } from "@earendil-works/pi-tui";
import { Lines } from "../../ui/components/lines";
import { quietAtFirst } from "../../ui/components/loading";
import { usableModels } from "../kit/models";
import { screenLayer } from "../kit/screens";
import {
  agentsSource,
  modelsSource,
  providersProblemSource,
  targetSource,
} from "../kit/wire-sources";
import { providersPanel } from "../providers/panel";
import { agentsScreen } from "./agents-step";
import { preferredModel } from "./first-run";
import { setupMessages } from "./messages";

export function setupView(ctx: ShellContext, handle: LayerHandle): LayerView {
  const t = ctx.messages(setupMessages);
  const wire = ctx.wire;
  const screens = screenLayer(ctx);
  const locale = () => ctx.locale;
  const models = modelsSource(wire, locale);
  const agents = agentsSource(wire);
  const personas = targetSource(wire, "personas");
  const problem = providersProblemSource(wire, locale);
  const title = () => t("title");
  const usable = () => usableModels(models.get() ?? []);
  const progress = {
    unticked: new Set<string>(),
    created: new Set<string>(),
  };
  let decided = false;

  const leave = () => {
    handle.close();
    ctx.notify(t("left"));
  };

  const heading = (key: "stepAccounts" | "stepAgents") =>
    new Lines(() => `${ctx.styles.bold(t(key))}\n `);

  const accounts = providersPanel(ctx, screens, {
    title,
    heading: [heading("stepAccounts")],
    onLeave: leave,
    leading: {
      label: () => t("next"),
      blockedReason: () =>
        usable().length === 0 ? t("noUsableModel") : undefined,
      onPick: () => screens.show(agentsStep()),
    },
  });

  function agentsStep(): Screen {
    return agentsScreen(ctx, screens, {
      title,
      heading: heading("stepAgents"),
      progress,
      cards: () =>
        personas.get()?.sections.cards as PersonaCardSummary[] | undefined,
      agents: agents.get,
      model: () => preferredModel(models.get() ?? [], agents.get()),
      onBack: () => screens.show(accounts.list()),
      onLeave: leave,
      onDone: (created) => {
        handle.close();
        ctx.notify(t("done", { count: created }));
      },
    });
  }

  const waiting = quietAtFirst(ctx);
  const reading = new Lines(() => {
    const found = problem.get();
    return found === undefined
      ? ctx.styles.muted(waiting(t("loading")) ?? "")
      : ctx.styles.error(t("providersProblem", { problem: found }));
  });
  screens.show({
    title,
    footer: () => "",
    body: () => [reading],
    key: (data) => {
      if (matchesKey(data, "escape")) leave();
    },
  });

  screens.view.watch(personas, () => {});
  screens.view.watch(agents, () => {});
  screens.view.watch(problem, () => {});
  screens.view.watch(models, (found) => {
    if (decided || found === undefined) return;
    decided = true;
    screens.show(usable().length > 0 ? agentsStep() : accounts.list());
  });
  return screens.view;
}
