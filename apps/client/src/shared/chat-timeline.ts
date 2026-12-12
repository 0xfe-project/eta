import type { ChannelMessageMark, MessageView } from "@eta/client-contracts";
import type { HistoryWindow } from "./history-window";
import {
  captainProposalOf,
  isCaptainOutcome,
  isHiddenFromQueue,
  publishedRefs,
  savedArtifacts,
  savedSteps,
  systemNoticeOf,
  uniqueArtifactRefs,
} from "@eta/client-contracts";
import { uiText } from "../i18n";
import { shownRows } from "./history-window";

/**
 * What a channel wrote: a row the host authored (`author` is "system"; its `kind` is "message" as
 * written today, "system" is read the same) whose `data.channel` only the host sets. Other rows the
 * host authors have no `data.channel`, which is what tells them apart.
 */
export function channelMarkOf(
  message: Pick<MessageView, "author" | "data">,
): ChannelMessageMark | undefined {
  if (message.author !== "system") return undefined;
  const mark = message.data.channel as Partial<ChannelMessageMark> | undefined;
  return typeof mark?.channelId === "string" &&
    typeof mark.platform === "string" &&
    typeof mark.senderId === "string" &&
    typeof mark.senderName === "string"
    ? (mark as ChannelMessageMark)
    : undefined;
}

/** A row drawn as a notice: a system row, except Captain's proposals, which stay cards. */
export function isSystemNotice(
  message: Pick<MessageView, "kind" | "data">,
): boolean {
  return message.kind === "system" && captainProposalOf(message) === undefined;
}

/**
 * Whether a timeline row is hidden from the visible transcript.
 *
 * Captain's proposal outcome is context for Captain's next turn; the proposal card already
 * shows how it ended, so the timeline skips it. `task_draft_decided` is likewise a machine-facing
 * decision marker whose outcome is already shown on the draft card itself.
 */
export function isHiddenTimelineMessage(
  message: Pick<MessageView, "author" | "kind" | "text" | "data">,
): boolean {
  return (
    isCaptainOutcome(message) || message.data?.event === "task_draft_decided"
  );
}

/**
 * Filters out held messages and any agent reply rows queued under them.
 *
 * A message that waits for a lane is not in the conversation yet, and neither is the reply the
 * host queued for it. The host leaves the message out of the window but not the reply rows under
 * it (they carry no `held` of their own), so they are held back here: otherwise the transcript
 * draws an empty turn, as if the message had gone out.
 */
export function filterHeldMessages(
  rows: readonly MessageView[],
  held: readonly MessageView[],
): MessageView[] {
  if (held.length === 0) return [...rows];
  const waiting = new Set(held.map((message) => message.id));
  return rows.filter(
    (message) =>
      !waiting.has(message.id) &&
      !(
        message.author === "agent" &&
        (waiting.has(message.rootMessageId ?? "") ||
          waiting.has(message.replyToId ?? ""))
      ),
  );
}

/**
 * Filters a timeline slice for display: suppresses held messages, held agent reply rows,
 * and hidden internal system rows (such as Captain proposal outcomes).
 */
export function filterTimelineMessages(
  rows: readonly MessageView[],
  held: readonly MessageView[] = [],
): MessageView[] {
  return filterHeldMessages(rows, held).filter(
    (message) => !isHiddenTimelineMessage(message),
  );
}

/**
 * Computes the visible timeline rows for a history window, combining `shownRows`,
 * held-row suppression, and hidden-system-message filtering.
 */
export function visibleTimelineRows(
  state: HistoryWindow,
  timeline: readonly MessageView[],
  held: readonly MessageView[] = [],
): MessageView[] {
  return filterTimelineMessages(shownRows(state, timeline), held);
}

/**
 * Held messages listed in the queue above the composer (excludes Captain messages and
 * internal agent notices).
 */
export function visibleQueueMessages(
  held: readonly MessageView[],
): MessageView[] {
  return held.filter((message) => !isHiddenFromQueue(message));
}

/**
 * Formats a visible system notice into localized display text.
 * Agents are named by what they are called now via `agentName`.
 */
export function systemNoticeText(
  message: Pick<MessageView, "data" | "text">,
  agentName: (id: string) => string | undefined,
): string {
  const name = (id: string) => agentName(id) ?? uiText("taskDeletedAgent");
  const notice = systemNoticeOf(message);
  switch (notice.kind) {
    case "stewardChanged":
      return uiText("systemStewardChanged", {
        to: name(notice.to),
        from: name(notice.from),
      });
    case "stewardSet":
      return uiText("systemStewardSet", { to: name(notice.to) });
    case "stewardCleared":
      return uiText("systemStewardCleared", { from: name(notice.from) });
    case "stewardLeft":
      return uiText("systemStewardLeft", { from: name(notice.from) });
    case "wakeBudget":
      return uiText("systemWakeBudget", { budget: notice.budget });
    case "taskWakeBudget":
      return notice.taskNumber === null
        ? uiText("systemTaskWakeBudgetBare", { budget: notice.budget })
        : uiText("systemTaskWakeBudget", {
            number: notice.taskNumber,
            budget: notice.budget,
          });
    case "createdByCaptain":
      return uiText("systemCreatedByCaptain");
    case "routineReport":
      return notice.title === null
        ? uiText("systemRoutineReportUntitled", { name: notice.name })
        : uiText("systemRoutineReport", {
            name: notice.name,
            title: notice.title,
          });
    case "text":
      return notice.text;
  }
}

/** A timeline entry whose consecutive same-agent card-only rows are folded into `cardMessages`. */
export interface FoldedTimelineMessage {
  primary: MessageView;
  cardMessages: MessageView[];
  cardOnly: boolean;
}

function isAgentOrCaptain(message: Pick<MessageView, "author">): boolean {
  return message.author === "agent" || message.author === "captain";
}

function sameAgentAuthor(
  a: Pick<MessageView, "author" | "agentId">,
  b: Pick<MessageView, "author" | "agentId">,
): boolean {
  if (!isAgentOrCaptain(a) || !isAgentOrCaptain(b)) return false;
  if (a.author !== b.author) return false;
  if (a.author === "captain") return a.agentId === b.agentId;
  return a.agentId !== null && a.agentId === b.agentId;
}

/**
 * Whether an agent/captain message is card-only (`task_draft`, `task_card`, Captain dispatch card,
 * or an artifact-only row with no text, file attachments, or process steps).
 */
export function isCardOnlyMessage(message: MessageView): boolean {
  if (!isAgentOrCaptain(message)) return false;
  if (message.kind === "task_draft" || message.kind === "task_card") {
    return true;
  }
  if ((message.text ?? "").trim() !== "") return false;
  const data = message.data ?? {};
  if (Array.isArray(data.attachments) && data.attachments.length > 0) {
    return false;
  }
  const steps = savedSteps({ thinking: message.thinking ?? "", data });
  if (steps.length > 0) return false;

  if (
    message.kind === "message" &&
    message.author === "captain" &&
    typeof data.captainAssignmentId === "string" &&
    typeof data.taskId === "string"
  ) {
    return true;
  }

  const refs = uniqueArtifactRefs([
    ...savedArtifacts(data),
    ...publishedRefs(steps),
  ]);
  return refs.length > 0;
}

/**
 * Folds consecutive card-only messages (`task_draft`, `task_card`, artifact-only) authored by the
 * same agent onto the immediately preceding message (or card-group) from that same agent.
 */
export function foldConsecutiveAgentCards(
  messages: readonly MessageView[],
): FoldedTimelineMessage[] {
  const groups: FoldedTimelineMessage[] = [];
  for (const message of messages) {
    const cardOnly = isCardOnlyMessage(message);
    const prev = groups.at(-1);
    if (
      cardOnly &&
      prev &&
      !isSystemNotice(prev.primary) &&
      !channelMarkOf(prev.primary) &&
      sameAgentAuthor(prev.primary, message)
    ) {
      prev.cardMessages.push(message);
      continue;
    }
    groups.push({
      primary: message,
      cardMessages: [message],
      cardOnly,
    });
  }
  return groups;
}
