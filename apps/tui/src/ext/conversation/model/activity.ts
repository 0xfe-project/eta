import type {
  BackgroundTaskView,
  ConversationWatchView,
  MessageView,
} from "@eta/client-contracts";
import type { Locale } from "../../../config/types";
import type { FeedState } from "../feed/store";
import { translatorFor } from "../../../i18n/messages";
import { conversationMessages } from "../messages";
import { renderMessages } from "../render/messages";
import { toolTitle } from "../render/tool";
import { liveStepsOf } from "./items";
import { RUNNING_STATUSES } from "./timeline";

export interface RunningReply {
  rowId: string;
  agentId: string;
  name: string;
  since: number;
  state: "replying" | "waiting" | "stopping";
  doing: string | undefined;
}

export interface Waiting {
  id: string;
  agentId: string;
  name: string;
  summary: string;
  since: number;
}

export interface BackgroundWork {
  agentId: string;
  name: string;
  sessionId: string | null;
  task: BackgroundTaskView;
}

export interface Activity {
  running: readonly RunningReply[];
  waits: readonly Waiting[];
  background: readonly BackgroundWork[];
}

export type ActivityState = Pick<
  FeedState,
  "rows" | "members" | "agents" | "sessions" | "watches"
>;

const ID_PREFIX = 8;

function doingOf(
  state: ActivityState,
  row: MessageView,
  locale: Locale,
): string | undefined {
  const t = translatorFor(conversationMessages, locale);
  const step = liveStepsOf(state, row).at(-1);
  if (step?.kind === "thinking") return t("thinking");
  if (step?.kind === "text") return t("writing");
  if (step?.kind === "tool" && step.tool.status === "running")
    return toolTitle(step.tool, translatorFor(renderMessages, locale));
  return undefined;
}

function replyState(row: MessageView): RunningReply["state"] {
  if (row.status === "waiting_for_input") return "waiting";
  return row.status === "stopping" ? "stopping" : "replying";
}

export function activityOf(state: ActivityState, locale: Locale): Activity {
  const nameOf = (agentId: string) =>
    state.agents.find((agent) => agent.id === agentId)?.name ??
    agentId.slice(0, ID_PREFIX);
  return {
    running: state.rows.flatMap((row) =>
      row.author === "agent" &&
      row.agentId !== null &&
      RUNNING_STATUSES.has(row.status)
        ? [
            {
              rowId: row.id,
              agentId: row.agentId,
              name: nameOf(row.agentId),
              since: row.createdAt,
              state: replyState(row),
              doing:
                row.status === "working"
                  ? doingOf(state, row, locale)
                  : undefined,
            },
          ]
        : [],
    ),
    waits: state.watches.map((watch: ConversationWatchView) => ({
      id: watch.id,
      agentId: watch.agentId,
      name: nameOf(watch.agentId),
      summary: watch.summary,
      since: watch.createdAt,
    })),
    background: state.members.flatMap((member) =>
      (member.pending?.tasks ?? []).map((task) => ({
        agentId: member.agentId,
        name: nameOf(member.agentId),
        sessionId: member.sessionId,
        task,
      })),
    ),
  };
}
