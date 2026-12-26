import type { CaptainOperationView } from "@eta/client-contracts";
import type { Translate } from "../../../i18n/messages";
import type { PendingMessageKey } from "../messages";
import type { Block, ItemEnv, ItemKind, Line, Targets } from "./types";
import { agentName } from "../model";
import { byline, decisionCard, fields, sectionOf } from "./shared";

const TITLES: Readonly<Record<string, PendingMessageKey>> = {
  create_group: "proposalGroup",
  create_agent: "proposalAgent",
  create_routine: "proposalRoutine",
};

const operations = (state: Targets) =>
  sectionOf<CaptainOperationView>(state, "captain", "operations");

const originOf = ({ payload }: CaptainOperationView) =>
  typeof payload.originConversationId === "string"
    ? payload.originConversationId
    : undefined;

const isWaiting = (operation: CaptainOperationView) =>
  operation.requiresApproval && operation.status === "pending";

function title(
  operation: CaptainOperationView,
  t: Translate<PendingMessageKey>,
): Line {
  const { name, title: titled } = operation.payload;
  const named = typeof name === "string" ? name : titled;
  return {
    name: t(TITLES[operation.kind] ?? "proposalOther", {
      name:
        typeof named === "string" && named !== ""
          ? named
          : operation.kind.replaceAll("_", " "),
    }),
  };
}

function details(operation: CaptainOperationView, env: ItemEnv): Block {
  const { payload } = operation;
  const state = env.state();
  const nameOf = (id: unknown) =>
    typeof id === "string" ? (agentName(state, id) ?? id) : "";
  switch (operation.kind) {
    case "create_group":
      return fields(env.t, [
        [
          "fieldDirectory",
          [payload.projectName, payload.path].filter(Boolean).join(" · "),
        ],
        [
          "fieldMembers",
          Array.isArray(payload.memberIds)
            ? payload.memberIds.map(nameOf).join(", ")
            : "",
        ],
        ["fieldSteward", nameOf(payload.stewardId)],
      ]);
    case "create_agent":
      return fields(env.t, [
        ["fieldPurpose", payload.purpose],
        ["fieldPersona", payload.persona],
        ["fieldModel", payload.model],
        ["fieldThinking", payload.thinkingLevel],
        ["fieldRuntime", payload.runtime],
      ]);
    case "create_routine":
      return fields(env.t, [
        ["fieldWhen", payload.scheduleText],
        ["fieldTimezone", payload.timezone],
        ["fieldPurpose", payload.brief],
      ]);
    default:
      return {
        text: Object.entries(payload)
          .filter(([key]) => key !== "originConversationId")
          .map(
            ([key, value]) =>
              `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`,
          )
          .join("\n"),
      };
  }
}

export const proposalKind: ItemKind = {
  id: "proposal",
  source: "captain",
  targets: ["captain", "agents", "conversations"],
  waiting: (state) =>
    operations(state)
      .filter(isWaiting)
      .map((one) => ({
        id: one.id,
        since: one.createdAt,
        conversationId: originOf(one),
      })),
  line: (id, state, t) => {
    const operation = operations(state).find((one) => one.id === id);
    return operation && title(operation, t);
  },
  open: (id, env) => {
    const current = () => operations(env.state()).find((one) => one.id === id);
    let lastSeen = current();
    const operation = () => {
      lastSeen = current() ?? lastSeen;
      return lastSeen;
    };
    const decide = (decision: "approve" | "reject") => {
      const known = operation();
      const done = (result: unknown) =>
        (result as { operation?: CaptainOperationView } | undefined)?.operation;
      env.send(
        "captain.decideOperation",
        { operationId: id, decision },
        {
          leaves: true,
          receipt: (result) =>
            known === undefined || done(result)?.status === "failed"
              ? undefined
              : env.t(
                  decision === "approve"
                    ? "receiptConfirmed"
                    : "receiptDiscarded",
                  { name: title(known, env.t).name },
                ),
          onLanded: (result) => {
            const operationDone = done(result);
            if (operationDone?.status === "failed")
              env.notify(
                env.t("proposalFailed", { error: operationDone.error ?? "" }),
                "error",
              );
          },
        },
      );
    };
    const card = decisionCard(env, {
      ops: ["captain.decideOperation"],
      facts: () => {
        const known = operation();
        if (known === undefined) return undefined;
        const origin = originOf(known);
        return {
          title: title(known, env.t),
          conversationId: origin,
          blocks: [
            byline(env.state(), known.actorAgentId, origin),
            details(known, env),
          ],
        };
      },
      confirm: () => decide("approve"),
      discard: () => decide("reject"),
    });
    return {
      targets: ["captain", "agents", "conversations"],
      waiting: () => {
        const now = current();
        return now !== undefined && isWaiting(now);
      },
      card: card.card,
      back: card.back,
      gone: () => {
        const status = current()?.status;
        if (status === "rejected") return env.t("discardedElsewhere");
        if (status === "failed") return env.t("failedElsewhere");
        if (status === "applied" || status === "approved")
          return env.t("confirmedElsewhere");
        return undefined;
      },
    };
  },
};
