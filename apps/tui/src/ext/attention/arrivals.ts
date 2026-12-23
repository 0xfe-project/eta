import type { MemberStatus } from "@eta/client-contracts";
import type { TargetState, WireState } from "../../connection/types";
import type { ItemRef } from "../pending/queue";
import { pendingQueue, QUEUE_SOURCES } from "../pending/queue";
import { conversationMembers } from "./members";

export type Arrival =
  | { kind: "waiting"; item: ItemRef }
  | { kind: "replied"; conversationId: string };

const REPLYING: ReadonlySet<MemberStatus> = new Set([
  "working",
  "waiting_for_input",
  "stopping",
]);

export function createArrivals() {
  let stale: Record<string, TargetState> = {};
  const waiting = new Map<string, ReadonlySet<string>>();
  const replying = new Map<string, ReadonlySet<string>>();

  const fresh = (state: WireState, target: string) =>
    state.targets[target] !== undefined &&
    state.targets[target] !== stale[target];

  const newItems = (state: WireState): Arrival[] => {
    const queue = pendingQueue(state);
    return QUEUE_SOURCES.filter((source) => fresh(state, source)).flatMap(
      (source) => {
        const items = queue.filter((item) => item.source === source);
        const known = waiting.get(source);
        waiting.set(source, new Set(items.map((item) => item.key)));
        if (known === undefined) return [];
        return items
          .filter((item) => !known.has(item.key))
          .map((item): Arrival => ({ kind: "waiting", item }));
      },
    );
  };

  const endedReplies = (
    state: WireState,
    open: readonly string[],
  ): Arrival[] => {
    for (const id of replying.keys())
      if (!open.includes(id)) replying.delete(id);
    return open.flatMap((id): Arrival[] => {
      const found = conversationMembers(state, id);
      if (found === undefined || !fresh(state, found.source)) return [];
      const before = replying.get(id);
      replying.set(
        id,
        new Set(
          found.members
            .filter((member) => REPLYING.has(member.status))
            .map((member) => member.agentId),
        ),
      );
      const ended = found.members.some(
        (member) => member.status === "idle" && before?.has(member.agentId),
      );
      return ended ? [{ kind: "replied", conversationId: id }] : [];
    });
  };

  return (state: WireState, open: readonly string[]): Arrival[] => {
    if (state.status !== "open") {
      stale = state.targets;
      waiting.clear();
      replying.clear();
      return [];
    }
    return [...newItems(state), ...endedReplies(state, open)];
  };
}
