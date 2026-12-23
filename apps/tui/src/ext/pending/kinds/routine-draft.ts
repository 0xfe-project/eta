import type { RoutineDraftData } from "@eta/client-contracts";
import { draftKind } from "./draft";
import { byline, fields } from "./shared";

export const routineDraftKind = draftKind({
  id: "routine-draft",
  target: "routines",
  rowKind: "routine_draft",
  decidedEvent: "routine_draft_decided",
  title: (row, t) => ({
    name: t("routineDraftTitle", { name: String(row.data.name ?? "") }),
  }),
  facts: (row, env) => {
    const draft = row.data as unknown as RoutineDraftData;
    const { t } = env;
    return {
      title: { name: t("routineDraftTitle", { name: draft.name }) },
      conversationId: row.conversationId,
      blocks: [
        byline(env.state(), row.agentId, row.conversationId),
        fields(t, [
          [
            "fieldWhen",
            [draft.scheduleText, draft.triggerSummary]
              .filter(Boolean)
              .join(" + "),
          ],
          ["fieldTimezone", draft.timezone],
          ["fieldMode", draft.modeBadge],
          ["fieldGate", draft.gateReason],
          [
            "fieldWrites",
            draft.proposedWrites?.length
              ? String(draft.proposedWrites.length)
              : "",
          ],
        ]),
        { text: draft.brief.trim() },
        { tone: "muted", text: t("editInWeb", { url: env.webAddress() }) },
      ],
    };
  },
});
