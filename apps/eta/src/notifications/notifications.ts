/**
 * The notifications: what is waiting for the user, one per conversation.
 *
 * The rule is here, in the host, so every client raises the same banner rather than each
 * re-deriving what is waiting from its own query cache. A client decides *when* to show it (its
 * window may be in front of the user already); the host decides *what* is worth saying.
 */
import type { InteractionView, NotificationView } from "@eta/client-contracts";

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
