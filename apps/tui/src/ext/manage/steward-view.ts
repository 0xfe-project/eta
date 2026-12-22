import type { ConversationInfo } from "@eta/client-contracts";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { LayerView } from "../../ui/components/layer-view";
import type { StewardChoice } from "./actions";
import type { NamedAgent } from "./facts";
import { conversationTarget } from "../conversation/facts";
import { targetSource } from "../kit/wire-sources";
import { setSteward } from "./actions";
import { membersOf, summaryOf } from "./facts";
import { manageMessages } from "./messages";
import { pickView } from "./pick-view";

const NONE = "\0none";

export function stewardView(
  ctx: ShellContext,
  handle: LayerHandle,
  options: {
    conversationId: string;
    conversationName: string;
    allowed: () => boolean;
  },
): LayerView {
  const t = ctx.messages(manageMessages);
  const { conversationId } = options;
  const target = conversationTarget(conversationId);
  const members = (): NamedAgent[] => {
    const state = ctx.wire.store.getState();
    return membersOf(state, summaryOf(state, conversationId));
  };
  const current = () => {
    const info = ctx.wire.store.getState().targets[target]?.sections.info as
      | ConversationInfo
      | undefined;
    return info === undefined ? undefined : (info.stewardId ?? NONE);
  };
  const row = (key: string, label: string) => ({
    key,
    label: key === current() ? `${label}${t("current")}` : label,
  });
  const view = pickView(ctx, handle, {
    title: () => t("stewardTitle", { conversation: options.conversationName }),
    rows: () => [
      ...members().map((agent) => row(agent.id, agent.name)),
      row(NONE, t("noSteward")),
    ],
    empty: () => "",
    allowed: options.allowed,
    choose: async (key) => {
      const agent = members().find((each) => each.id === key);
      const choice: StewardChoice | undefined =
        key === NONE ? { kind: "none" } : agent && { kind: "agent", agent };
      if (choice !== undefined) await setSteward(ctx, conversationId, choice);
    },
  });
  view.watch(targetSource(ctx.wire, target), () => {});
  return view;
}
