/**
 * The `notifications` target: what is worth saying outside the app.
 *
 * The rule lives in the host, so every client raises the same banner instead of each re-deriving
 * what is waiting from its own query cache: a conversation's questions are one notification, not
 * one banner each, and it says how many are waiting.
 */

/**
 * A notification for the user. `waiting` is work needing an answer; `captain` is a message.
 * Waiting entries are in `pending`; Captain entries are in the separate `captain` section so older
 * clients do not mistake them for questions. Clients baseline their first Captain snapshot and
 * keep offered ids across reconnects, so messages that arrived while away are still announced.
 */
export interface NotificationView {
  /** What it is about. */
  kind: "waiting" | "captain";
  /**
   * The burst this notification belongs to. It stays the same while the same questions wait or
   * the same Captain root keeps producing replies, so a client raises one banner for a burst.
   */
  id: string;
  /** The conversation it is about: where a click should land. Null for a bare session. */
  conversationId: string | null;
  /** The agent that asked or wrote it, when the notification came from one. */
  agentId: string | null;
  /** How many questions or Captain messages are coalesced under it. */
  count: number;
  /** The preview line: the oldest waiting question, or the latest Captain message in the burst. */
  excerpt: string;
  /** When the leading item was asked or completed. */
  askedAt: number;
}
