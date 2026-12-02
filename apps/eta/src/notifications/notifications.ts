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
import type { ConversationStore } from "../conversations/store";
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

/** Live Captain bursts, one bounded entry per conversation, newest latest completion first. */
export class CaptainNotifications {
  readonly #cursors = new Map<string, number>();
  readonly #pending = new Map<string, Set<string>>();
  readonly #bursts = new Map<
    string,
    { root: string; notification: NotificationView }
  >();
  readonly #conversations: ConversationStore;
  readonly #timeline: Timeline;
  readonly #captainId: () => string | undefined;

  constructor(
    conversations: ConversationStore,
    timeline: Timeline,
    captainId: () => string | undefined,
  ) {
    this.#conversations = conversations;
    this.#timeline = timeline;
    this.#captainId = captainId;
    // Existing rows, including unfinished rows recovered on startup, are never replayed.
    for (const conversation of conversations.list())
      this.#cursors.set(conversation.id, conversation.lastSeq);
  }

  current(): NotificationView[] {
    return [...this.#bursts.values()].map((item) => item.notification);
  }

  changed(ids: readonly string[]): boolean {
    let changed = false;
    for (const id of ids) {
      const conversation = this.#conversations.get(id);
      if (conversation === undefined) continue;
      const cursor = this.#cursors.get(id) ?? 0;
      const pending = this.#pending.get(id) ?? new Set<string>();
      const rows = new Map<string, MessageView>();
      // Read every row added since the last change, not only the newest page: a completed
      // Captain reply can be older than a large burst of ordinary messages by the time we look.
      let before: number | undefined;
      for (;;) {
        const page = this.#timeline.page(id, before, 100);
        for (const row of page.messages) rows.set(row.id, row);
        for (const row of page.held) rows.set(row.id, row);
        const oldest = page.messages[0];
        if (!page.hasMore || (oldest !== undefined && oldest.seq <= cursor))
          break;
        if (oldest === undefined) break;
        before = oldest.seq;
      }
      // An unfinished reply keeps its sequence when it finishes. It may have fallen outside
      // the newest page, so read the rows we are already watching directly.
      for (const pendingId of pending) {
        const row = this.#timeline.get(pendingId);
        if (row !== undefined) rows.set(row.id, row);
      }
      for (const row of [...rows.values()].sort((a, b) => a.seq - b.seq)) {
        if (row.seq <= cursor && !pending.has(row.id)) continue;
        if (!this.#isCaptain(row)) {
          pending.delete(row.id);
          continue;
        }
        // A held row is not in the conversation yet. Watch it until it is delivered.
        if (row.data.held != null) {
          pending.add(row.id);
          continue;
        }
        if (row.status !== "done") {
          if (
            row.status === "queued" ||
            row.status === "working" ||
            row.status === "waiting_for_input" ||
            row.status === "stopping"
          )
            pending.add(row.id);
          else pending.delete(row.id);
          continue;
        }
        pending.delete(row.id);
        if (!this.#visible(row)) continue;
        // Root identity is the existing burst boundary: Captain assignments sharing a root are one burst.
        const burstId = row.rootMessageId ?? row.id;
        const previous = this.#bursts.get(id);
        const same =
          previous?.root === burstId ? previous.notification : undefined;
        const notification: NotificationView = {
          kind: "captain",
          id: same?.id ?? row.id,
          conversationId: row.conversationId,
          agentId: row.agentId,
          count: (same?.count ?? 0) + 1,
          excerpt: excerptOf(row.text),
          askedAt: row.updatedAt,
        };
        this.#bursts.delete(id);
        this.#bursts.set(id, { root: burstId, notification });
        // Retain at most 100 conversations, evicting the least recently updated.
        if (this.#bursts.size > 100)
          this.#bursts.delete(this.#bursts.keys().next().value!);
        changed = true;
      }
      for (const pendingId of pending)
        if (!rows.has(pendingId)) pending.delete(pendingId);
      if (pending.size === 0) this.#pending.delete(id);
      else this.#pending.set(id, pending);
      this.#cursors.set(id, conversation.lastSeq);
    }
    return changed;
  }

  #isCaptain(row: MessageView): boolean {
    return (
      row.kind === "message" &&
      row.agentId === this.#captainId() &&
      (row.author === "captain" || row.author === "agent")
    );
  }

  #visible(row: MessageView): boolean {
    if (
      row.text.trim() === "" ||
      row.data.held != null ||
      row.data.internal != null ||
      row.data.event === "task_draft_decided" ||
      isCaptainOutcome(row)
    )
      return false;
    for (const id of [row.replyToId, row.rootMessageId]) {
      if (id === null || id === row.id) continue;
      const source = this.#timeline.get(id);
      if (
        source !== undefined &&
        (isCaptainOutcome(source) ||
          source.data.event === "task_draft_decided" ||
          source.data.internal != null)
      )
        return false;
    }
    return true;
  }
}
