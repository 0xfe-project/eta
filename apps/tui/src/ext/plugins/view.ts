import type { AgentView, PluginView } from "@eta/client-contracts";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { LayerView } from "../../ui/components/layer-view";
import type { Screen } from "../kit/screens";
import { matchesKey } from "@earendil-works/pi-tui";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { callErrorText } from "../kit/errors";
import { createHostCall } from "../kit/host-call";
import { reading } from "../kit/reading";
import { screenLayer } from "../kit/screens";
import { agentsSource, targetSource } from "../kit/wire-sources";
import { pluginsMessages } from "./messages";

interface Refusal {
  agent: string;
  error: string;
}

function withPlugin(agent: AgentView, name: string, on: boolean): string[] {
  const others = agent.plugins.filter((plugin) => plugin !== name);
  return on ? [...others, name] : others;
}

export function pluginsView(ctx: ShellContext, handle: LayerHandle): LayerView {
  const t = ctx.messages(pluginsMessages);
  const wire = ctx.wire;
  const screens = screenLayer(ctx);
  const source = targetSource(wire, "plugins");
  const agents = agentsSource(wire);
  const plugins = () => source.get()?.sections.list as PluginView[] | undefined;
  const agentsWaiting = reading(ctx, ["agents"], () =>
    agents.get() === undefined ? t("loading") : undefined,
  );
  const pluginsWaiting = reading(ctx, ["plugins"], () =>
    plugins() === undefined ? t("loading") : undefined,
  );

  function detailScreen(name: string): Screen {
    const plugin = () => plugins()?.find((entry) => entry.name === name);
    const needsConfig = () => plugin()?.state === "needs_config";
    const hasOn = (agent: AgentView) => agent.plugins.includes(name);
    const wanted = new Map<string, boolean>();
    let refusals: Refusal[] = [];
    const call = createHostCall(
      () => ctx.locale,
      () => screens.view.redraw(),
      (error) => ctx.notify(error, "error"),
    );
    const tellRefusal = (refusal: Refusal) =>
      ctx.notify(t("applyFailed", { plugin: name, ...refusal }), "error");
    const ticked = (agent: AgentView) => wanted.get(agent.id) ?? hasOn(agent);

    const toggle = (agentId: string, next: boolean) => {
      const agent = agents.get()?.find((entry) => entry.id === agentId);
      if (agent === undefined) return;
      if (next === hasOn(agent) && !call.busy) wanted.delete(agentId);
      else wanted.set(agentId, next);
    };

    const apply = () => {
      const changed = (agents.get() ?? []).filter(
        (agent) =>
          wanted.has(agent.id) && wanted.get(agent.id) !== hasOn(agent),
      );
      if (changed.length === 0) return;
      const asked = new Map(wanted);
      const started = call.run(
        async () =>
          Promise.allSettled(
            changed.map(async (agent) =>
              wire.call("agents", "update", {
                agentId: agent.id,
                plugins: withPlugin(agent, name, asked.get(agent.id) === true),
              }),
            ),
          ),
        (outcomes) => {
          refusals = outcomes.flatMap((outcome, index) =>
            outcome.status === "rejected"
              ? [
                  {
                    agent: changed[index]!.name,
                    error: callErrorText(outcome.reason, ctx.locale),
                  },
                ]
              : [],
          );
          for (const [id, on] of asked)
            if (wanted.get(id) === on) wanted.delete(id);
          if (call.left) refusals.forEach(tellRefusal);
          screens.view.redraw();
        },
      );
      if (started) refusals = [];
    };

    const list = new List(ctx, {
      items: () => {
        const found = plugin();
        return (agents.get() ?? []).map((agent) => ({
          key: agent.id,
          label: agent.name,
          disabled: found === undefined || (needsConfig() && !hasOn(agent)),
        }));
      },
      empty: () => agentsWaiting() ?? t("noAgents"),
      onPick: () => {},
      check: {
        checked: () =>
          new Set((agents.get() ?? []).filter(ticked).map((agent) => agent.id)),
        onToggle: toggle,
        onConfirm: apply,
      },
    });

    const about = new Lines(() => {
      const { muted, error, warning, bold } = ctx.styles;
      const found = plugin();
      const lines: string[] = [];
      if (found === undefined) lines.push(muted(t("gone")));
      else {
        if (found.description !== "") lines.push(found.description);
        lines.push(
          muted(
            t("counts", {
              skills: found.skills.length,
              servers: found.servers.length,
            }),
          ),
        );
        if (found.problem !== null)
          lines.push(error(t("problem", { problem: found.problem })));
        if (needsConfig()) lines.push(warning(t("configureFirst")));
      }
      lines.push("", bold(t("agentsHeading")));
      return lines.join("\n");
    });
    const refused = new Lines(() =>
      refusals.length === 0
        ? []
        : ctx.styles.error(
            [
              "",
              t("refused"),
              ...refusals.map((refusal) => t("refusedAgent", { ...refusal })),
            ].join("\n"),
          ),
    );

    return {
      leave: () => call.leave(),
      title: () => name,
      footer: () => t(call.busy ? "applyingFooter" : "detailFooter"),
      body: () => [about, list, refused],
      waiting: () => (call.busy ? t("applying") : undefined),
      key: (data) => {
        if (matchesKey(data, "escape")) screens.show(listScreen());
        else list.handleInput(data);
      },
    };
  }

  function listScreen(): Screen {
    const rows = new List(ctx, {
      items: () =>
        (plugins() ?? []).map((plugin) => {
          const facts = {
            version: plugin.version ?? t("unknownVersion"),
            state: plugin.state === "ready" ? t("ready") : t("needsConfig"),
            count: plugin.agents.length,
          };
          return {
            key: plugin.name,
            label: plugin.name,
            hint:
              plugin.problem === null
                ? t("row", facts)
                : t("rowProblem", { ...facts, problem: plugin.problem }),
          };
        }),
      empty: () => pluginsWaiting() ?? t("empty"),
      onPick: (name) => screens.show(detailScreen(name)),
    });
    return {
      title: () => t("title"),
      footer: () => t("listFooter"),
      body: () => [rows],
      key: (data) => {
        if (matchesKey(data, "escape")) handle.close();
        else rows.handleInput(data);
      },
    };
  }

  screens.show(listScreen());
  screens.view.watch(source, () => {});
  screens.view.watch(agents, () => {});
  return screens.view;
}
