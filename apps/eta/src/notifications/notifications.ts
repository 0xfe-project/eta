/**
 * The notifications: what is waiting for the user, one per conversation.
 *
 * The rule is here, in the host, so every client raises the same banner rather than each
 * re-deriving what is waiting from its own query cache. A client decides *when* to show it (its
 * window may be in front of the user already); the host decides *what* is worth saying.
 */
import type {
  InteractionView,
  MessageView,
  NotificationView,
} from "@eta/client-contracts";
import type { Timeline } from "../conversations/timeline";
import { isCaptainOutcome } from "@eta/client-contracts";

/** The longest a preview is: a banner is one line, not the whole question. */
const MAX_EXCERPT = 120;

/**
 * The first line of a question, as a banner can hold it: what is waiting, without the whole
 * question on a lock screen.
 */
export function excerptOf(prompt: string): string {
  const line = prompt.split("\n").find((part) => part.trim() !== "") ?? "";
  const text = line.trim();
  return text.length <= MAX_EXCERPT ? text : `${text.slice(0, MAX_EXCERPT)}...`;
}

/**
 * The notifications to raise: what is waiting for the user, one per conversation.
 *
 * A conversation's questions are one notification: the user gets one banner for a burst, not one
 * per question, and it says how many are waiting. Its id is the oldest question of the burst, so
 * it stays the same while that burst lasts, and a new burst is a new id.
 */
export function notificationsOf(
  pending: readonly InteractionView[],
): NotificationView[] {
  const groups = new Map<string, InteractionView[]>();
  for (const item of pending) {
    const key = item.conversationId ?? "";
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [item]);
    else group.push(item);
  }
  const notifications: NotificationView[] = [];
  for (const group of groups.values()) {
    // The oldest question leads: its id is the burst's, and its prompt is the preview.
    const oldest = group.reduce((first, item) =>
      item.createdAt < first.createdAt ||
      (item.createdAt === first.createdAt && item.id < first.id)
        ? item
        : first,
    );
    notifications.push({
      kind: "waiting",
      id: oldest.id,
      conversationId: oldest.conversationId,
      agentId: oldest.agentId,
      count: group.length,
      excerpt: excerptOf(oldest.prompt),
      askedAt: oldest.createdAt,
    });
  }
  return notifications.sort((a, b) => a.askedAt - b.askedAt);
}

/** How far back Captain's conversation is read for its latest reply. */
const CAPTAIN_WINDOW = 20;

/**
 * Captain's latest finished reply in its conversation with the user, as one notification.
 *
 * Only that conversation counts: Captain also writes in groups, to hand agents their work, and
 * none of that is the user's to read in a banner. Replies to an outcome, a decided draft or an
 * internal note are Captain talking to itself about the board, so they are left out too. The id
 * is the message's, so a client raises a banner once per reply and can baseline what it saw.
 */
export function captainNotificationsOf(
  timeline: Pick<Timeline, "page" | "get">,
  captain: { agentId: string; conversationId: string | null } | undefined,
): NotificationView[] {
  if (captain?.conversationId == null) return [];
  const { messages } = timeline.page(
    captain.conversationId,
    undefined,
    CAPTAIN_WINDOW,
  );
  for (let i = messages.length - 1; i >= 0; i--) {
    const row = messages[i]!;
    if (
      row.kind !== "message" ||
      row.author !== "agent" ||
      row.agentId !== captain.agentId ||
      row.status !== "done" ||
      !isForUser(timeline, row)
    )
      continue;
    return [
      {
        kind: "captain",
        id: row.id,
        conversationId: row.conversationId,
        agentId: row.agentId,
        count: 1,
        excerpt: excerptOf(row.text),
        askedAt: row.updatedAt,
      },
    ];
  }
  return [];
}

function isForUser(timeline: Pick<Timeline, "get">, row: MessageView): boolean {
  if (
    row.text.trim() === "" ||
    row.data.held != null ||
    row.data.internal != null
  )
    return false;
  for (const id of [row.replyToId, row.rootMessageId]) {
    if (id === null || id === row.id) continue;
    const source = timeline.get(id);
    if (
      source !== undefined &&
      (isCaptainOutcome(source) ||
        source.data.event === "task_draft_decided" ||
        source.data.event === "routine_draft_decided" ||
        source.data.internal != null)
    )
      return false;
  }
  return true;
}
