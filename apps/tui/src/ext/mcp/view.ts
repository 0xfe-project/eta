import type {
  AgentView,
  McpServerRef,
  McpServerView,
} from "@eta/client-contracts";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { LayerView } from "../../ui/components/layer-view";
import type { Screen } from "../kit/screens";
import type { Detail } from "./detail";
import { matchesKey } from "@earendil-works/pi-tui";
import { List } from "../../ui/components/list";
import { withoutCaptainRows } from "../kit/captain";
import { reading } from "../kit/reading";
import { screenLayer } from "../kit/screens";
import { targetSource } from "../kit/wire-sources";
import { detailScreen } from "./detail";
import { mcpMessages } from "./messages";
import { stateText } from "./state";

const keyOf = (ref: McpServerRef) => JSON.stringify([ref.agentId, ref.server]);

export function mcpView(ctx: ShellContext, handle: LayerHandle): LayerView {
  const t = ctx.messages(mcpMessages);
  const wire = ctx.wire;
  const screens = screenLayer(ctx);
  const mcp = targetSource(wire, "mcp");
  const agents = targetSource(wire, "agents");
  let opened: Detail | undefined;

  const servers = () => {
    const all = mcp.get()?.sections.list as McpServerView[] | undefined;
    return all === undefined
      ? undefined
      : withoutCaptainRows(
          all.filter((server) => server.overriddenBy === null),
          agents.get()?.sections.list as AgentView[] | undefined,
        );
  };
  const waiting = reading(ctx, ["mcp"], () =>
    servers() === undefined ? t("loading") : undefined,
  );
  const find = (key: string) =>
    servers()?.find((server) => keyOf(server) === key);

  const open = (key: string) => {
    const server = find(key);
    if (server === undefined) return;
    const target = { agentId: server.agentId, server: server.server };
    opened = detailScreen(ctx, screens, {
      target,
      server: () => find(key),
      onBack: () => {
        opened = undefined;
        screens.show(listScreen());
      },
    });
    screens.show(opened);
  };

  function listScreen(): Screen {
    const rows = new List(ctx, {
      items: () =>
        (servers() ?? []).map((server) => ({
          key: keyOf(server),
          label: t("rowLabel", {
            agent: server.agentName,
            server: server.server,
          }),
          hint: t("row", {
            state: stateText(server.state, t),
            count: server.toolCount,
          }),
          ...(server.auth === "needs_login" ? { tag: t("needsLogin") } : {}),
        })),
      empty: () => waiting() ?? t("empty"),
      onPick: open,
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
  screens.view.watch(mcp, () => {
    opened?.changed();
  });
  screens.view.watch(agents, () => {});
  return screens.view;
}
