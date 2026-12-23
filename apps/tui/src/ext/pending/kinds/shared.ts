import type { ConversationSummary } from "@eta/client-contracts";
import type { Translate } from "../../../i18n/messages";
import type { PendingMessageKey } from "../messages";
import type { Block, Card, ItemEnv, Row, Targets } from "./types";
import { agentName, conversationName } from "../model";

export function sectionOf<T>(
  state: Targets,
  target: string,
  section = "list",
): readonly T[] {
  return (state.targets[target]?.sections[section] as T[] | undefined) ?? [];
}

const placeName = (state: Targets, id: string) =>
  sectionOf<ConversationSummary>(state, "conversations").find(
    (one) => one.id === id,
  )?.name ?? conversationName(state, id);

export function byline(
  state: Targets,
  agent: string | null,
  conversationId: string | null | undefined,
): Block {
  const who = agentName(state, agent) ?? agent?.slice(0, 8);
  return {
    tone: "muted",
    text: [
      ...(who === undefined ? [] : [who]),
      ...(conversationId ? [placeName(state, conversationId)] : []),
    ].join(" · "),
  };
}

export function fields(
  t: Translate<PendingMessageKey>,
  values: readonly (readonly [PendingMessageKey, unknown])[],
): Block {
  return {
    text: values
      .flatMap(([key, value]) =>
        typeof value === "string" && value.trim() !== ""
          ? [t(key, { value: value.trim() })]
          : [],
      )
      .join("\n"),
  };
}

export type Facts = Pick<Card, "title" | "blocks" | "conversationId">;

export interface Decision {
  ops: readonly string[];
  facts: () => Facts | undefined;
  confirm: () => void;
  discard: () => void;
}

export function decisionCard(env: ItemEnv, decision: Decision) {
  const { t } = env;
  let asking = false;
  const ask = (next: boolean) => {
    asking = next;
    env.changed();
  };
  const row = (
    key: string,
    label: PendingMessageKey,
    hotkey: NonNullable<Row["hotkey"]>,
    run: () => void,
  ): Row => ({ key, label: t(label), hotkey, run });
  return {
    card: (): Card | undefined => {
      const facts = decision.facts();
      if (facts === undefined) return undefined;
      const missing = decision.ops.filter((op) => !env.can(op));
      const rows =
        missing.length > 0
          ? []
          : asking
            ? [
                row("back", "keepIt", { key: "n", hint: "keyKeep" }, () =>
                  ask(false),
                ),
                row(
                  "discard",
                  "discard",
                  { key: "y", hint: "keyDiscardYes" },
                  () => {
                    ask(false);
                    decision.discard();
                  },
                ),
              ]
            : [
                row(
                  "confirm",
                  "confirm",
                  { key: "y", hint: "keyConfirm" },
                  decision.confirm,
                ),
                row(
                  "discard",
                  "discard",
                  { key: "n", hint: "keyDiscard" },
                  () => ask(true),
                ),
              ];
      const note: Block[] =
        missing.length > 0
          ? [
              {
                tone: "error",
                text: t("upgradeHost", { ops: missing.join(", ") }),
              },
            ]
          : asking
            ? [{ tone: "bold", text: t("discardAsk") }]
            : [];
      return {
        ...facts,
        blocks: [
          ...note,
          ...facts.blocks.filter((block) => block.text !== "" || block.heading),
        ],
        rows,
        verb: "keyChoose",
        step: asking ? "discard" : "",
        loading: false,
      };
    },
    back: () => {
      if (!asking) return false;
      ask(false);
      return true;
    },
  };
}
