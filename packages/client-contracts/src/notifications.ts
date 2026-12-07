/**
 * The `notifications` target: what is worth saying outside the app.
 *
 * The rule lives in the host, so every client raises the same banner instead of each re-deriving
 * what is waiting from its own query cache: a conversation's questions are one notification, not
 * one banner each, and it says how many are waiting.
 */

/**
 * What is waiting for the user, as one notification.
 *
 * `kind` says what it is about; `waiting` is work that cannot move until the user answers, in the
 * `pending` section; `captain` is Captain's latest reply to the user, alone in the `captain`
 * section (its `id` is the message's, `count` is 1). The client says it in the reader's language,
 * from these fields.
 */
export interface NotificationView {
  /** What it is about. */
  kind: "waiting" | "captain";
  /**
   * The burst this notification belongs to. It stays the same while the same questions wait, so a
   * client raises one banner for a burst rather than one per question.
   */
  id: string;
  /** The conversation it is about: where a click should land. Null for a bare session. */
  conversationId: string | null;
  /** The agent that asked, when the question came from one. */
  agentId: string | null;
  /** How many questions are waiting under it. */
  count: number;
  /** The first line of the oldest question: what is waiting, in one line. */
  excerpt: string;
  /** When the oldest of them was asked. */
  askedAt: number;
}
