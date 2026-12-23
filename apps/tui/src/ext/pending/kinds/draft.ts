import type { MessageView, TimelineSection } from "@eta/client-contracts";
import type { Translate } from "../../../i18n/messages";
import type { PendingMessageKey } from "../messages";
import type { Facts } from "./shared";
import type { ItemEnv, ItemKind, KindId, Line, Targets } from "./types";
import { decisionCard, sectionOf } from "./shared";

export interface DraftSpec {
  id: KindId;
  target: "tasks" | "routines";
  rowKind: "task_draft" | "routine_draft";
  decidedEvent: string;
  title: (row: MessageView, t: Translate<PendingMessageKey>) => Line;
  facts: (row: MessageView, env: ItemEnv) => Facts;
}

export function draftKind(spec: DraftSpec): ItemKind {
  const drafts = (state: Targets) =>
    sectionOf<MessageView>(state, spec.target, "drafts").filter(
      (row) => row.kind === spec.rowKind && row.data.discarded !== true,
    );
  return {
    id: spec.id,
    source: spec.target,
    targets: [spec.target, "agents", "conversations"],
    waiting: (state) =>
      drafts(state).map((row) => ({
        id: row.id,
        since: row.createdAt,
        conversationId: row.conversationId,
      })),
    line: (id, state, t) => {
      const row = drafts(state).find((one) => one.id === id);
      return row && spec.title(row, t);
    },
    open: (id, env) => {
      const live = () => drafts(env.state()).find((one) => one.id === id);
      let lastSeen = live();
      const row = () => {
        lastSeen = live() ?? lastSeen;
        return lastSeen;
      };
      const decide = (action: "confirmDraft" | "discardDraft") => {
        const known = row();
        if (known === undefined) return;
        env.send(
          `${spec.target}.${action}`,
          { conversationId: known.conversationId, messageId: known.id },
          {
            leaves: true,
            receipt: () =>
              env.t(
                action === "confirmDraft"
                  ? "receiptConfirmed"
                  : "receiptDiscarded",
                { name: spec.title(known, env.t).name },
              ),
          },
        );
      };
      const decision = decisionCard(env, {
        ops: [`${spec.target}.confirmDraft`, `${spec.target}.discardDraft`],
        facts: () => {
          const known = row();
          return known && spec.facts(known, env);
        },
        confirm: () => decide("confirmDraft"),
        discard: () => decide("discardDraft"),
      });
      const conversation = row()?.conversationId;
      return {
        targets: [
          spec.target,
          "agents",
          "conversations",
          ...(conversation === undefined
            ? []
            : [`conversations.${conversation}`]),
        ],
        waiting: () => live() !== undefined,
        card: decision.card,
        back: decision.back,
        gone: () => {
          const timeline = env.state().targets[`conversations.${conversation}`]
            ?.sections.timeline as TimelineSection | undefined;
          const rows = timeline?.messages ?? [];
          const own = rows.find((one) => one.id === id);
          const decided = rows.find(
            (one) =>
              one.data.event === spec.decidedEvent && one.data.draftId === id,
          );
          const timedOut =
            decided?.data.decidedBy === "timeout" ||
            own?.data.autoHandled === "timeout";
          if (own?.data.discarded === true)
            return env.t(timedOut ? "timedOutDiscarded" : "discardedElsewhere");
          if (own !== undefined && own.kind !== spec.rowKind)
            return env.t(timedOut ? "timedOutConfirmed" : "confirmedElsewhere");
          return undefined;
        },
      };
    },
  };
}
