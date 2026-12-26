import type { MemberStatus } from "@eta/client-contracts";
import type { WireState } from "../../connection/types";
import type { Extension, ShellContext } from "../../extensions/types";
import type { Arrival } from "./arrivals";
import { conversationTarget, conversationTitle } from "../conversation/facts";
import { CONVERSATION_VIEW } from "../conversation/kind";
import { pendingMessages } from "../pending/messages";
import { kindOf, pendingCount, QUEUE_TARGETS } from "../pending/queue";
import { createArrivals } from "./arrivals";
import { conversationMembers } from "./members";
import { attentionMessages } from "./messages";
import { terminalTitle } from "./title";

const RUNNING: ReadonlySet<MemberStatus> = new Set([
  "working",
  "queued",
  "stopping",
]);

function activate(ctx: ShellContext): () => void {
  const t = ctx.messages(attentionMessages);
  const pendingText = ctx.messages(pendingMessages);
  const arrivals = createArrivals();
  let seen: readonly unknown[] = [];

  const openConversations = () =>
    ctx.tabs
      .filter((tab) => tab.kind === CONVERSATION_VIEW)
      .map((tab) => tab.id);

  const describe = (state: WireState, arrival: Arrival) => {
    if (arrival.kind === "replied")
      return t("replied", {
        name: conversationTitle(state, arrival.conversationId),
      });
    const { kind, id } = arrival.item;
    return t("waiting", {
      what: kindOf(kind).line(id, state, pendingText)?.name ?? "",
    });
  };

  const titleOf = (state: WireState, open: readonly string[]) => {
    const front = ctx.activeTab;
    return terminalTitle({
      waiting: pendingCount(state),
      running: open.some((id) =>
        conversationMembers(state, id)?.members.some((member) =>
          RUNNING.has(member.status),
        ),
      ),
      name:
        front?.kind === CONVERSATION_VIEW
          ? conversationTitle(state, front.id)
          : "",
    });
  };

  const read = () => {
    const state = ctx.wire.store.getState();
    const open = openConversations();
    const inputs = [
      state.status,
      ctx.tabs,
      ctx.activeTab,
      ...[...QUEUE_TARGETS, ...open.map(conversationTarget)].map(
        (target) => state.targets[target],
      ),
    ];
    if (
      inputs.length === seen.length &&
      inputs.every((input, index) => input === seen[index])
    )
      return;
    seen = inputs;
    const [first] = arrivals(state, open);
    if (first !== undefined) ctx.alertUser(describe(state, first));
    ctx.setTerminalTitle(titleOf(state, open));
  };

  const releases = [ctx.wire.store.subscribe(read), ctx.watchTabs(read)];
  read();
  return () => {
    for (const release of releases) release();
    ctx.setTerminalTitle("eta");
  };
}

const extension: Extension = {
  id: "attention",
  messages: attentionMessages,
  activate,
};

export default extension;
