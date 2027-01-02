import type {
  AttachmentView,
  MemberStatus,
  MemberView,
  MessageKind,
  MessageStatus,
  MessageView,
} from "@eta/client-contracts";
import type { PasteRange } from "@eta/client-contracts/composer-draft";
/**
 * The timeline: what was said in a conversation, in the order it is read.
 *
 * A row is written once and then, for a reply, changed in place: it takes its `seq` when the
 * reply is queued and keeps it while the reply works, so the answer appears where the question
 * left room for it, and `revision` is what tells a newer copy from a second one. The statuses a
 * reply moves through are this file's whole state machine; the runner decides *when*, this
 * decides what is allowed.
 */
import type { Database } from "bun:sqlite";
import { Buffer } from "node:buffer";
import { pasteBlocksOf } from "@eta/client-contracts/composer-draft";
import { previewText } from "./preview";

/** Statuses of a reply that has not ended. */
export const IN_FLIGHT: readonly MessageStatus[] = [
  "queued",
  "working",
  "waiting_for_input",
  "stopping",
];

const IN_FLIGHT_SQL = IN_FLIGHT.map((status) => `'${status}'`).join(", ");

interface Row {
  id: string;
  conversation_id: string;
  seq: number;
  kind: string;
  author: string;
  agent_id: string | null;
  text: string;
  thinking: string;
  status: string;
  revision: number;
  mentions: string;
  root_message_id: string | null;
  reply_to_id: string | null;
  data: string;
  created_at: number;
  updated_at: number;
}

/** A column that holds JSON can hold anything; a bad one degrades to empty. */
function parse<T>(
  raw: string,
  fallback: T,
  valid: (value: unknown) => boolean,
) {
  try {
    const value: unknown = JSON.parse(raw);
    return valid(value) ? (value as T) : fallback;
  } catch {
    return fallback;
  }
}

const viewOf = (row: Row): MessageView => ({
  id: row.id,
  conversationId: row.conversation_id,
  seq: row.seq,
  kind: row.kind as MessageKind,
  author: row.author as MessageView["author"],
  agentId: row.agent_id,
  text: row.text,
  thinking: row.thinking,
  status: row.status as MessageStatus,
  revision: row.revision,
  mentions: parse<string[]>(
    row.mentions,
    [],
    (value) =>
      Array.isArray(value) && value.every((id) => typeof id === "string"),
  ),
  rootMessageId: row.root_message_id,
  replyToId: row.reply_to_id,
  data: parse<Record<string, unknown>>(
    row.data,
    {},
    (value) =>
      typeof value === "object" && value !== null && !Array.isArray(value),
  ),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export interface NewRow {
  /** The id to write the row under; a retried send finds its row by it. */
  id?: string | undefined;
  conversationId: string;
  kind: MessageKind;
  author: MessageView["author"];
  agentId?: string | null | undefined;
  text?: string | undefined;
  status?: MessageStatus | undefined;
  mentions?: readonly string[] | undefined;
  rootMessageId?: string | null | undefined;
  replyToId?: string | null | undefined;
  data?: Record<string, unknown> | undefined;
}

export type HistoryAnchor =
  | { kind: "newest" }
  | { kind: "before" | "around" | "after"; seq: number };

export interface HistoryPage {
  messages: MessageView[];
  hasMore: boolean;
  hasNewer: boolean;
  held: MessageView[];
}

/**
 * Byte budgets (UTF-8) for timeline windows and history pages so `conversations.<id>` state
 * frames and `conversations.history` replies stay well under the client WebSocket runtime's 8 MiB
 * per-message limit (#1872). Older rows trimmed from a page remain accessible via `beforeSeq`
 * (`hasMore: true`).
 */
const TIMELINE_PAGE_MAX_BYTES = 2 * 1024 * 1024;
const TIMELINE_ROW_MAX_BYTES = 512 * 1024;
const TRUNCATED_SUFFIX = "\n… [truncated]";

function truncateUtf8(value: string, maxBytes: number): string {
  if (Buffer.byteLength(value, "utf8") <= maxBytes) return value;
  const suffixBytes = Buffer.byteLength(TRUNCATED_SUFFIX, "utf8");
  const budget = Math.max(0, maxBytes - suffixBytes);
  const buf = Buffer.from(value, "utf8");
  let end = Math.min(buf.byteLength, budget);
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end -= 1;
  return `${buf.subarray(0, end).toString("utf8")}${TRUNCATED_SUFFIX}`;
}

function clampTimelineRow(row: MessageView): MessageView {
  if (Buffer.byteLength(JSON.stringify(row), "utf8") <= TIMELINE_ROW_MAX_BYTES)
    return row;
  const fieldBudget = Math.floor(TIMELINE_ROW_MAX_BYTES * 0.4);
  const { process: _droppedProcess, ...restData } = row.data;
  const nextData =
    Buffer.byteLength(JSON.stringify(restData), "utf8") <= fieldBudget
      ? restData
      : {};
  return {
    ...row,
    text: truncateUtf8(row.text, fieldBudget),
    thinking: truncateUtf8(row.thinking, Math.floor(fieldBudget / 2)),
    data: nextData,
  };
}

function boundTimelinePage(
  rows: readonly MessageView[],
  anchor: HistoryAnchor,
): MessageView[] {
  if (rows.length === 0) return [];
  if (anchor.kind === "after") {
    const kept: MessageView[] = [];
    let totalBytes = 0;
    for (const row of rows) {
      const clamped = clampTimelineRow(row);
      const rowBytes = Buffer.byteLength(JSON.stringify(clamped), "utf8") + 1;
      if (kept.length > 0 && totalBytes + rowBytes > TIMELINE_PAGE_MAX_BYTES)
        break;
      kept.push(clamped);
      totalBytes += rowBytes;
    }
    return kept;
  }
  if (anchor.kind === "around") {
    let center = 0;
    let bestDist = Infinity;
    for (let i = 0; i < rows.length; i += 1) {
      const dist = Math.abs(rows[i]!.seq - anchor.seq);
      if (dist < bestDist) {
        bestDist = dist;
        center = i;
      }
    }
    const centerRow = clampTimelineRow(rows[center]!);
    let totalBytes = Buffer.byteLength(JSON.stringify(centerRow), "utf8") + 1;
    const before: MessageView[] = [];
    const after: MessageView[] = [];
    let left = center - 1;
    let right = center + 1;
    while (left >= 0 || right < rows.length) {
      let progressed = false;
      if (left >= 0) {
        const clamped = clampTimelineRow(rows[left]!);
        const rowBytes = Buffer.byteLength(JSON.stringify(clamped), "utf8") + 1;
        if (totalBytes + rowBytes <= TIMELINE_PAGE_MAX_BYTES) {
          before.push(clamped);
          totalBytes += rowBytes;
          left -= 1;
          progressed = true;
        } else {
          left = -1;
        }
      }
      if (right < rows.length) {
        const clamped = clampTimelineRow(rows[right]!);
        const rowBytes = Buffer.byteLength(JSON.stringify(clamped), "utf8") + 1;
        if (totalBytes + rowBytes <= TIMELINE_PAGE_MAX_BYTES) {
          after.push(clamped);
          totalBytes += rowBytes;
          right += 1;
          progressed = true;
        } else {
          right = rows.length;
        }
      }
      if (!progressed) break;
    }
    before.reverse();
    return [...before, centerRow, ...after];
  }
  const kept: MessageView[] = [];
  let totalBytes = 0;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const clamped = clampTimelineRow(rows[i]!);
    const rowBytes = Buffer.byteLength(JSON.stringify(clamped), "utf8") + 1;
    if (kept.length > 0 && totalBytes + rowBytes > TIMELINE_PAGE_MAX_BYTES)
      break;
    kept.push(clamped);
    totalBytes += rowBytes;
  }
  kept.reverse();
  return kept;
}

export class Timeline {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  get(id: string): MessageView | undefined {
    const row = this.#db
      .query<Row, [string]>("SELECT * FROM message WHERE id = ?")
      .get(id);
    return row === null ? undefined : viewOf(row);
  }

  /**
   * Look up a sent message by its `clientId`, including rows whose own id was absorbed into a
   * coalesced message (`data.mergedIds`). Checks exact `id` first so cross-conversation `clientId`
   * collisions are still caught.
   */
  findByClientId(
    conversationId: string,
    clientId: string,
  ): MessageView | undefined {
    const direct = this.get(clientId);
    if (direct !== undefined) return direct;
    const row = this.#db
      .query<Row, [string, string]>(
        `SELECT * FROM message
          WHERE conversation_id = ?
            AND json_type(data, '$.mergedIds') = 'array'
            AND EXISTS (SELECT 1 FROM json_each(data, '$.mergedIds') WHERE value = ?)
          LIMIT 1`,
      )
      .get(conversationId, clientId);
    return row === null ? undefined : viewOf(row);
  }

  /** The newest row, including a held message or an unfinished reply. */
  latest(conversationId: string): MessageView | undefined {
    const row = this.#db
      .query<Row, [string]>(
        `SELECT * FROM message WHERE conversation_id = ?
          ORDER BY seq DESC LIMIT 1`,
      )
      .get(conversationId);
    return row === null ? undefined : viewOf(row);
  }

  /** Write a row at the end of the timeline. The seq is taken in the same statement that bumps the count. */
  append(input: NewRow): MessageView {
    const id = input.id ?? crypto.randomUUID();
    const now = Date.now();
    this.#db.transaction(() => {
      const taken = this.#db
        .query<{ last_seq: number }, [number, string]>(
          "UPDATE conversation SET last_seq = last_seq + 1, updated_at = ? WHERE id = ? RETURNING last_seq",
        )
        .get(now, input.conversationId);
      if (taken === null)
        throw new Error(`no such conversation: ${input.conversationId}`);
      this.#db
        .query(
          `INSERT INTO message
             (id, conversation_id, seq, kind, author, agent_id, text, status, mentions,
              root_message_id, reply_to_id, data, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.conversationId,
          taken.last_seq,
          input.kind,
          input.author,
          input.agentId ?? null,
          input.text ?? "",
          input.status ?? "done",
          JSON.stringify(input.mentions ?? []),
          input.rootMessageId ?? null,
          input.replyToId ?? null,
          JSON.stringify(input.data ?? {}),
          now,
          now,
        );
    })();
    return this.get(id)!;
  }

  /** A system row: something that happened to the conversation, not something said in it. */
  system(
    conversationId: string,
    text: string,
    data: Record<string, unknown>,
  ): MessageView {
    return this.append({
      conversationId,
      kind: "system",
      author: "system",
      text,
      data,
    });
  }

  /**
   * A reply, queued: its place in the timeline is taken now, and its text comes later. It descends
   * from the same user row as the row that woke it, which is what the wake budget counts under.
   */
  queueReply(
    conversationId: string,
    agentId: string,
    to: MessageView,
  ): MessageView {
    return this.append({
      conversationId,
      kind: "message",
      author: "agent",
      agentId,
      status: "queued",
      rootMessageId: to.rootMessageId ?? to.id,
      replyToId: to.id,
    });
  }

  /** Move a reply from one of the statuses in `from` to `to`. Undefined when it was not in one of them. */
  transition(
    id: string,
    from: readonly MessageStatus[],
    to: MessageStatus,
  ): MessageView | undefined {
    const placeholders = from.map(() => "?").join(", ");
    const changed = this.#db
      .query(
        `UPDATE message SET status = ?, revision = revision + 1, updated_at = ?
          WHERE id = ? AND status IN (${placeholders})`,
      )
      .run(to, Date.now(), id, ...from).changes;
    return changed === 0 ? undefined : this.get(id);
  }

  /** The reply ends. Only a reply that has not ended can: the second write of a race is dropped. */
  finish(
    id: string,
    result: {
      status: "done" | "failed" | "stopped";
      text: string;
      thinking?: string | undefined;
      data?: Record<string, unknown> | undefined;
    },
  ): MessageView | undefined {
    const current = this.get(id);
    if (current === undefined) return undefined;
    // A handoff is recorded while the reply runs, after the engine took its opening snapshot.
    const handoff = current.data.taskHandoff;
    const data = { ...(result.data ?? current.data) };
    let text = result.text;
    if (handoff === "pending" || handoff === "failed") {
      data.taskHandoff = "failed";
      // Only a rollback marks a still-running reply failed. Its cleared receipt wins over
      // a late #number. A pending handoff that never created a task keeps the agent's reason.
      if (handoff === "failed") text = current.text;
    } else if (typeof handoff === "number") {
      data.taskHandoff = handoff;
      if (result.status === "done") text = `#${handoff}`;
    } else delete data.taskHandoff;
    const changed = this.#db
      .query(
        `UPDATE message SET status = ?, text = ?, thinking = ?, data = ?, revision = revision + 1, updated_at = ?
          WHERE id = ? AND status IN (${IN_FLIGHT_SQL})`,
      )
      .run(
        result.status,
        text,
        result.thinking ?? "",
        JSON.stringify(data),
        Date.now(),
        id,
      ).changes;
    return changed === 0 ? undefined : this.get(id);
  }

  setData(
    id: string,
    data: Record<string, unknown>,
    text?: string,
  ): MessageView | undefined {
    const changed = this.#db
      .query(
        "UPDATE message SET data = ?, text = COALESCE(?, text), revision = revision + 1, updated_at = ? WHERE id = ?",
      )
      .run(JSON.stringify(data), text ?? null, Date.now(), id).changes;
    return changed === 0 ? undefined : this.get(id);
  }

  /**
   * Make a row another kind of row, keeping its place: a task draft becomes its card. The
   * revision moves like any other change, so a client holding the draft knows the card is newer.
   */
  retype(
    id: string,
    kind: MessageKind,
    data: Record<string, unknown>,
  ): MessageView | undefined {
    const changed = this.#db
      .query(
        "UPDATE message SET kind = ?, data = ?, revision = revision + 1, updated_at = ? WHERE id = ?",
      )
      .run(kind, JSON.stringify(data), Date.now(), id).changes;
    return changed === 0 ? undefined : this.get(id);
  }

  /** All drafts still waiting for a decision, oldest first. */
  pendingDrafts(): MessageView[] {
    return this.#db
      .query<Row, []>(
        `SELECT * FROM message
          WHERE kind = 'task_draft'
            AND COALESCE(json_extract(data, '$.discarded'), 0) = 0
          ORDER BY created_at, seq`,
      )
      .all()
      .map(viewOf);
  }

  /** Drafts still waiting for a decision that were written at or before `cutoff`, oldest first. */
  pendingDraftsBefore(cutoff: number): MessageView[] {
    return this.#db
      .query<Row, [number]>(
        `SELECT * FROM message
          WHERE kind = 'task_draft' AND created_at <= ?
            AND COALESCE(json_extract(data, '$.discarded'), 0) = 0
          ORDER BY created_at, seq`,
      )
      .all(cutoff)
      .map(viewOf);
  }

  /** The cards that show a task, one per conversation it was confirmed in. */
  cardsOf(taskId: string): MessageView[] {
    return this.#db
      .query<Row, [string]>(
        `SELECT * FROM message
          WHERE kind = 'task_card' AND json_extract(data, '$.taskId') = ?
          ORDER BY conversation_id, seq`,
      )
      .all(taskId)
      .map(viewOf);
  }

  /** A historical tool call can only belong to a reply that spanned the task's creation. */
  repliesAt(
    conversationId: string,
    agentId: string,
    at: number,
  ): MessageView[] {
    return this.#db
      .query<Row, [string, string, number, number]>(
        `SELECT * FROM message
          WHERE conversation_id = ? AND agent_id = ? AND author = 'agent'
            AND created_at <= ? AND updated_at >= ?
            AND json_type(data, '$.activity') = 'array'
          ORDER BY seq`,
      )
      .all(conversationId, agentId, at, at)
      .map(viewOf);
  }

  /** All routine drafts still waiting for a decision, oldest first. */
  pendingRoutineDrafts(): MessageView[] {
    return this.#db
      .query<Row, []>(
        `SELECT * FROM message
          WHERE kind = 'routine_draft'
            AND COALESCE(json_extract(data, '$.discarded'), 0) = 0
          ORDER BY created_at, seq`,
      )
      .all()
      .map(viewOf);
  }

  /** The cards that show a confirmed routine across conversations. */
  routineCardsOf(routineId: string): MessageView[] {
    return this.#db
      .query<Row, [string]>(
        `SELECT * FROM message
          WHERE kind = 'routine_card' AND json_extract(data, '$.routineId') = ?
          ORDER BY conversation_id, seq`,
      )
      .all(routineId)
      .map(viewOf);
  }

  repliesTo(messageId: string): MessageView[] {
    return this.#db
      .query<Row, [string]>(
        "SELECT * FROM message WHERE reply_to_id = ? ORDER BY seq",
      )
      .all(messageId)
      .map(viewOf);
  }

  /** The proposal card row for a Captain operation in a conversation, if present. */
  proposalRowOf(
    conversationId: string,
    operationId: string,
  ): MessageView | undefined {
    const row = this.#db
      .query<Row, [string, string]>(
        `SELECT * FROM message
          WHERE conversation_id = ?
            AND kind = 'system'
            AND json_extract(data, '$.operationId') = ?
            AND json_extract(data, '$.event') IN ('captain_proposal', 'captain_group_proposal', 'captain_agent_proposal')
            AND json_extract(data, '$.held') IS NULL
          ORDER BY seq DESC LIMIT 1`,
      )
      .get(conversationId, operationId);
    return row === null ? undefined : viewOf(row);
  }

  /** The replies that have not ended: in one conversation, or everywhere. */
  active(conversationId?: string): MessageView[] {
    const rows =
      conversationId === undefined
        ? this.#db
            .query<Row, []>(
              `SELECT * FROM message WHERE status IN (${IN_FLIGHT_SQL}) ORDER BY conversation_id, seq`,
            )
            .all()
        : this.#db
            .query<Row, [string]>(
              `SELECT * FROM message WHERE conversation_id = ? AND status IN (${IN_FLIGHT_SQL}) ORDER BY seq`,
            )
            .all(conversationId);
    return rows.map(viewOf);
  }

  /** The newest `limit` rows, oldest first, and whether older ones exist. */
  window(
    conversationId: string,
    limit: number,
  ): { messages: MessageView[]; hasMore: boolean; held: MessageView[] } {
    return this.page(conversationId, undefined, limit);
  }

  /** The `limit` rows before `beforeSeq` (the newest when omitted), oldest first. */
  page(
    conversationId: string,
    beforeSeq: number | undefined,
    limit: number,
  ): { messages: MessageView[]; hasMore: boolean; held: MessageView[] } {
    const { messages, hasMore, held } = this.history(
      conversationId,
      beforeSeq === undefined
        ? { kind: "newest" }
        : { kind: "before", seq: beforeSeq },
      limit,
    );
    return { messages, hasMore, held };
  }

  history(
    conversationId: string,
    anchor: HistoryAnchor,
    limit: number,
  ): HistoryPage {
    const messages = boundTimelinePage(
      this.#pageRows(conversationId, anchor, limit),
      anchor,
    );
    const { hasMore, hasNewer } = this.#flags(conversationId, anchor, messages);
    return { messages, hasMore, hasNewer, held: this.held(conversationId) };
  }

  #flags(
    conversationId: string,
    anchor: HistoryAnchor,
    messages: MessageView[],
  ): { hasMore: boolean; hasNewer: boolean } {
    const first = messages[0];
    const last = messages.at(-1);
    if (first === undefined || last === undefined)
      return this.#emptyFlags(conversationId, anchor);
    return {
      hasMore: this.#hasVisible(conversationId, "<", first.seq),
      hasNewer: this.#hasVisible(conversationId, ">", last.seq),
    };
  }

  #emptyFlags(
    conversationId: string,
    anchor: HistoryAnchor,
  ): { hasMore: boolean; hasNewer: boolean } {
    switch (anchor.kind) {
      case "newest":
        return { hasMore: false, hasNewer: false };
      case "before":
        return {
          hasMore: false,
          hasNewer: this.#hasVisible(conversationId, ">=", anchor.seq),
        };
      case "after":
        return {
          hasMore: this.#hasVisible(conversationId, "<=", anchor.seq),
          hasNewer: false,
        };
      case "around":
        return {
          hasMore: this.#hasVisible(conversationId, "<", anchor.seq),
          hasNewer: this.#hasVisible(conversationId, ">", anchor.seq),
        };
    }
  }

  #pageRows(
    conversationId: string,
    anchor: HistoryAnchor,
    limit: number,
  ): MessageView[] {
    switch (anchor.kind) {
      case "newest":
        return this.#rowsBefore(conversationId, Number.MAX_SAFE_INTEGER, limit);
      case "before":
        return this.#rowsBefore(conversationId, anchor.seq, limit);
      case "after":
        return this.#rowsAfter(conversationId, anchor.seq, limit);
      case "around": {
        const before = Math.floor((limit - 1) / 2);
        const center = this.#visibleRow(conversationId, anchor.seq);
        return [
          ...this.#rowsBefore(conversationId, anchor.seq, before),
          ...(center === undefined ? [] : [center]),
          ...this.#rowsAfter(conversationId, anchor.seq, limit - 1 - before),
        ];
      }
    }
  }

  #rowsBefore(
    conversationId: string,
    seq: number,
    limit: number,
  ): MessageView[] {
    return this.#db
      .query<Row, [string, number, number]>(
        `SELECT * FROM message WHERE conversation_id = ? AND seq < ?
          AND json_extract(data, '$.held') IS NULL
          ORDER BY seq DESC LIMIT ?`,
      )
      .all(conversationId, seq, limit)
      .map(viewOf)
      .reverse();
  }

  #rowsAfter(
    conversationId: string,
    seq: number,
    limit: number,
  ): MessageView[] {
    return this.#db
      .query<Row, [string, number, number]>(
        `SELECT * FROM message WHERE conversation_id = ? AND seq > ?
          AND json_extract(data, '$.held') IS NULL
          ORDER BY seq ASC LIMIT ?`,
      )
      .all(conversationId, seq, limit)
      .map(viewOf);
  }

  #visibleRow(conversationId: string, seq: number): MessageView | undefined {
    const row = this.#db
      .query<Row, [string, number]>(
        `SELECT * FROM message WHERE conversation_id = ? AND seq = ?
          AND json_extract(data, '$.held') IS NULL`,
      )
      .get(conversationId, seq);
    return row === null ? undefined : viewOf(row);
  }

  #hasVisible(
    conversationId: string,
    comparison: "<" | "<=" | ">" | ">=",
    seq: number,
  ): boolean {
    return (
      this.#db
        .query<{ seq: number }, [string, number]>(
          `SELECT seq FROM message WHERE conversation_id = ? AND seq ${comparison} ?
            AND json_extract(data, '$.held') IS NULL LIMIT 1`,
        )
        .get(conversationId, seq) !== null
    );
  }

  /**
   * A message that was held because every lane was busy has reached one: it is no longer waiting,
   * so it becomes a message of the conversation. Idempotent — a replay calls it again.
   */
  deliver(id: string): void {
    this.#db
      .query(
        "UPDATE message SET data = json_remove(data, '$.held'), revision = revision + 1, updated_at = ? WHERE id = ? AND json_extract(data, '$.held') IS NOT NULL",
      )
      .run(Date.now(), id);
  }

  /**
   * Atomically deliver the held message a queued reply answers, coalescing any consecutive
   * compatible held messages behind it into one delivered message and deleting their queued
   * triggers/replies. Returns `undefined` if `replyId` is missing or no longer `queued`.
   */
  deliverAndCoalesce(
    replyId: string,
    reassignAttachments?: (
      owner: { conversationId: string },
      fromMessageIds: readonly string[],
      toMessageId: string,
    ) => void,
  ):
    | {
        reply: MessageView;
        delivered: MessageView | undefined;
        absorbedIds: string[];
        changed: boolean;
      }
    | undefined {
    return this.#db.transaction(() => {
      const reply = this.get(replyId);
      if (reply === undefined || reply.status !== "queued") return undefined;
      const answeredId = reply.replyToId ?? reply.rootMessageId;
      if (answeredId === null) {
        return {
          reply,
          delivered: undefined,
          absorbedIds: [],
          changed: false,
        };
      }
      const first = this.get(answeredId);
      if (first === undefined || first.data.held === undefined) {
        return {
          reply,
          delivered: undefined,
          absorbedIds: [],
          changed: false,
        };
      }

      const firstKey = coalesceEligibility(first, reply.agentId);
      const absorbed: MessageView[] = [];
      if (firstKey !== undefined && reply.agentId !== null) {
        const firstReplies = this.repliesTo(first.id);
        const firstReady =
          firstReplies.length > 0 &&
          firstReplies.every((row) => row.status === "queued") &&
          replyAgentKey(firstReplies) === firstKey.wokeKey;
        if (firstReady) {
          const candidates = this.#db
            .query<Row, [string, string, number]>(
              `SELECT * FROM message
                WHERE conversation_id = ? AND agent_id = ? AND status = 'queued' AND seq > ?
                ORDER BY seq ASC`,
            )
            .all(reply.conversationId, reply.agentId, reply.seq)
            .map(viewOf);
          const seenIds = new Set<string>([first.id]);
          let prev = first;
          for (const candReply of candidates) {
            if (candReply.replyToId === null) break;
            const cand = this.get(candReply.replyToId);
            if (
              cand === undefined ||
              cand.data.held === undefined ||
              seenIds.has(cand.id)
            )
              break;
            const candKey = coalesceEligibility(cand, reply.agentId);
            if (candKey === undefined || !sameCoalesceKey(firstKey, candKey))
              break;
            // Stop if any unrelated row sits between `prev` and `cand`, preserving strict timeline order.
            const barrier = this.#db
              .query<{ n: number }, [string, number, number, string]>(
                `SELECT 1 AS n FROM message
                  WHERE conversation_id = ? AND seq > ? AND seq < ?
                    AND COALESCE(reply_to_id, '') <> ?
                  LIMIT 1`,
              )
              .get(reply.conversationId, prev.seq, cand.seq, prev.id);
            if (barrier !== null) break;
            const candReplies = this.repliesTo(cand.id);
            if (
              candReplies.length === 0 ||
              !candReplies.every((row) => row.status === "queued") ||
              replyAgentKey(candReplies) !== firstKey.wokeKey
            )
              break;
            seenIds.add(cand.id);
            absorbed.push(cand);
            prev = cand;
          }
        }
      }

      if (absorbed.length === 0) {
        this.deliver(first.id);
        return {
          reply,
          delivered: this.get(first.id),
          absorbedIds: [],
          changed: true,
        };
      }

      const merged = coalesceMessageParts([first, ...absorbed]);
      this.#db
        .query(
          `UPDATE message
            SET text = ?, mentions = ?, data = ?, revision = revision + 1, updated_at = ?
            WHERE id = ?`,
        )
        .run(
          merged.text,
          JSON.stringify(merged.mentions),
          JSON.stringify(merged.data),
          Date.now(),
          first.id,
        );
      reassignAttachments?.(
        { conversationId: reply.conversationId },
        merged.absorbedIds,
        first.id,
      );
      for (const id of merged.absorbedIds) {
        this.#db
          .query(
            "DELETE FROM message WHERE reply_to_id = ? AND status = 'queued'",
          )
          .run(id);
        this.#db.query("DELETE FROM message WHERE id = ?").run(id);
      }
      return {
        reply,
        delivered: this.get(first.id),
        absorbedIds: merged.absorbedIds,
        changed: true,
      };
    })();
  }

  /**
   * Take a held message back out. It was never a message of the conversation, so this is not a
   * deletion from the record: the reply that was waiting on it goes too, or it would answer words
   * nobody says any more.
   */
  recall(conversationId: string, id: string): boolean {
    return this.#db.transaction(() => {
      const held = this.#db
        .query<Row, [string, string]>(
          "SELECT * FROM message WHERE id = ? AND conversation_id = ? AND json_extract(data, '$.held') IS NOT NULL",
        )
        .get(id, conversationId);
      if (held === null) return false;
      this.#db
        .query(
          "DELETE FROM message WHERE reply_to_id = ? AND status = 'queued'",
        )
        .run(id);
      this.#db.query("DELETE FROM message WHERE id = ?").run(id);
      return true;
    })();
  }

  /**
   * Nothing is running in a process that has just started, so nothing is going to pick a held
   * message up: it stops waiting and becomes a message. Its reply was failed by the restart, which
   * is what says why it never got an answer.
   */
  releaseHeld(): void {
    this.#db
      .query(
        "UPDATE message SET data = json_remove(data, '$.held') WHERE json_extract(data, '$.held') IS NOT NULL",
      )
      .run();
  }

  /** The messages still waiting for a lane, oldest first: what the composer shows above the box. */
  held(conversationId: string): MessageView[] {
    const rows = this.#db
      .query<Row, [string]>(
        `SELECT * FROM message WHERE conversation_id = ? AND json_extract(data, '$.held') IS NOT NULL ORDER BY seq`,
      )
      .all(conversationId)
      .map(viewOf);
    return rows;
  }

  /** Everything past `seq`, oldest first. */
  after(conversationId: string, seq: number): MessageView[] {
    return this.#db
      .query<Row, [string, number]>(
        `SELECT * FROM message WHERE conversation_id = ? AND seq > ?
          AND json_extract(data, '$.held') IS NULL ORDER BY seq`,
      )
      .all(conversationId, seq)
      .map(viewOf);
  }

  /** The sequence number of the user's latest message in a conversation (0 if none). */
  lastUserSeq(conversationId: string): number {
    return (
      this.#db
        .query<{ seq: number }, [string]>(
          "SELECT COALESCE(MAX(seq), 0) AS seq FROM message WHERE conversation_id = ? AND author = 'user'",
        )
        .get(conversationId)?.seq ?? 0
    );
  }

  /** How many agent-to-agent mentions descending from a root row actually woke at least one member. */
  countWokenMentions(
    conversationId: string,
    rootMessageId: string,
    sinceSeq = 0,
  ): number {
    return this.#db
      .query<{ n: number }, [string, string, number]>(
        `SELECT COUNT(*) AS n FROM message m
          WHERE m.conversation_id = ? AND m.root_message_id = ? AND m.kind = 'mention'
            AND m.seq > ?
            AND EXISTS (
              SELECT 1 FROM message r
               WHERE r.conversation_id = m.conversation_id AND r.reply_to_id = m.id
            )`,
      )
      .get(conversationId, rootMessageId, sinceSeq)!.n;
  }

  /**
   * How many rows a task posted in a conversation woke someone (`data.taskWake` is the task's id),
   * since the user last wrote there and after `since` (ms; the user's last word on the task).
   */
  countTaskWakes(
    conversationId: string,
    taskId: string,
    since: number,
  ): number {
    return this.#db
      .query<{ n: number }, [string, string, string, number]>(
        `SELECT COUNT(*) AS n FROM message
          WHERE conversation_id = ? AND json_extract(data, '$.taskWake') = ?
            AND seq > COALESCE(
              (SELECT MAX(seq) FROM message WHERE conversation_id = ? AND author = 'user'), 0)
            AND created_at > ?`,
      )
      .get(conversationId, taskId, conversationId, since)!.n;
  }

  /** What a conversation list shows about a timeline. */
  digest(
    conversationId: string,
    readSeq: number,
  ): { unread: number; preview: string; lastMessageAt: number | null } {
    const unread = this.#db
      .query<{ n: number }, [string, number]>(
        `SELECT COUNT(*) AS n FROM message
          WHERE conversation_id = ? AND seq > ? AND author = 'agent'
            AND status IN ('done', 'failed', 'stopped')`,
      )
      .get(conversationId, readSeq)!.n;
    const last = this.#db
      .query<{ created_at: number }, [string]>(
        "SELECT created_at FROM message WHERE conversation_id = ? ORDER BY seq DESC LIMIT 1",
      )
      .get(conversationId);
    const spoken = this.#db
      .query<{ text: string }, [string]>(
        `SELECT text FROM message
          WHERE conversation_id = ? AND author <> 'system' AND text <> ''
            AND status <> 'failed'
          ORDER BY seq DESC LIMIT 1`,
      )
      .get(conversationId);
    return {
      unread,
      preview: previewText(spoken?.text ?? ""),
      lastMessageAt: last?.created_at ?? null,
    };
  }

  /** Where each agent stands in a conversation, by what it has in flight there. */
  memberActivity(conversationId: string) {
    const activity = new Map<
      string,
      Pick<MemberView, "status" | "activeReplyId">
    >();
    for (const row of this.active(conversationId)) {
      if (row.agentId === null) continue;
      const known = activity.get(row.agentId);
      if (known && row.status === "queued") continue;
      const status =
        known && rank(known.status) > rank(row.status)
          ? known.status
          : (row.status as MemberStatus);
      // Queued turns may follow the running one. Never choose between two live replies.
      const target =
        (!known || known.status === "queued") &&
        (row.status === "working" || row.status === "waiting_for_input");
      activity.set(
        row.agentId,
        target ? { status, activeReplyId: row.id } : { status },
      );
    }
    return activity;
  }

  /** What each agent is doing anywhere: waiting on the user outranks working. */
  agentStatuses(): Map<string, "working" | "waiting_for_input"> {
    const statuses = new Map<string, "working" | "waiting_for_input">();
    for (const row of this.active()) {
      if (row.agentId === null) continue;
      if (row.status === "waiting_for_input")
        statuses.set(row.agentId, "waiting_for_input");
      else if (row.status === "working" || row.status === "stopping") {
        if (!statuses.has(row.agentId)) statuses.set(row.agentId, "working");
      }
    }
    return statuses;
  }

  /**
   * Replies a dead process left in flight end here: nothing is running them, so they can only be
   * failures, and saying so is better than a row that says `working` forever. One the user was
   * stopping is what they asked for: it ends as stopped, with `stopNote` saying why it ended here.
   * Returns the conversations that had one.
   */
  failInterrupted(text: string, stopNote: string): string[] {
    const now = Date.now();
    const ids = new Set<string>();
    this.#db.transaction(() => {
      for (const row of this.active()) {
        const stopped = row.status === "stopping";
        this.#db
          .query(
            `UPDATE message SET status = ?, text = ?, data = ?, revision = revision + 1, updated_at = ?
              WHERE id = ?`,
          )
          .run(
            stopped ? "stopped" : "failed",
            stopped ? row.text : text,
            JSON.stringify({
              ...row.data,
              code: "restart",
              ...(stopped ? { stopNote } : {}),
            }),
            now,
            row.id,
          );
        ids.add(row.conversationId);
      }
    })();
    return [...ids];
  }
}

/** Which of two in-flight statuses a member should be shown as. */
function rank(status: string): number {
  switch (status) {
    case "waiting_for_input":
      return 4;
    case "working":
      return 3;
    case "stopping":
      return 2;
    case "queued":
      return 1;
    default:
      return 0;
  }
}

interface ChannelIdentity {
  channelId: string;
  platform: string;
  senderId: string;
  chat: string | undefined;
  header: string;
  body: string;
}

type CoalesceKey =
  | { author: "user"; wokeKey: string }
  | {
      author: "system";
      wokeKey: string;
      channel: Omit<ChannelIdentity, "body">;
    };

function parseChannelText(
  text: string,
): { header: string; body: string } | undefined {
  if (!text.startsWith("> ")) return undefined;
  const sep = text.indexOf("\n\n");
  if (sep !== -1) {
    const header = text.slice(0, sep);
    if (header.length <= 2 || header.includes("\n")) return undefined;
    return { header, body: text.slice(sep + 2) };
  }
  if (!text.includes("\n") && text.length > 2)
    return { header: text, body: "" };
  return undefined;
}

function parseChannelIdentity(row: MessageView): ChannelIdentity | undefined {
  if (row.author !== "system") return undefined;
  const raw = row.data.channel;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return undefined;
  const ch = raw as Record<string, unknown>;
  if (
    typeof ch.channelId !== "string" ||
    ch.channelId === "" ||
    typeof ch.platform !== "string" ||
    ch.platform === "" ||
    typeof ch.senderId !== "string" ||
    ch.senderId === "" ||
    (ch.chat !== undefined && typeof ch.chat !== "string")
  )
    return undefined;
  const parsed = parseChannelText(row.text);
  if (parsed === undefined) return undefined;
  return {
    channelId: ch.channelId,
    platform: ch.platform,
    senderId: ch.senderId,
    chat: ch.chat,
    header: parsed.header,
    body: parsed.body,
  };
}

function sameChannelIdentity(
  a: Omit<ChannelIdentity, "body">,
  b: Omit<ChannelIdentity, "body">,
): boolean {
  return (
    a.channelId === b.channelId &&
    a.platform === b.platform &&
    a.senderId === b.senderId &&
    a.chat === b.chat &&
    a.header === b.header
  );
}

function wokeKey(row: MessageView): string | undefined {
  const raw = row.data.woke;
  if (
    !Array.isArray(raw) ||
    raw.length === 0 ||
    !raw.every((id): id is string => typeof id === "string")
  )
    return undefined;
  return JSON.stringify([...new Set(raw)].sort());
}

function replyAgentKey(replies: readonly MessageView[]): string | undefined {
  if (replies.length === 0) return undefined;
  const seen = new Set<string>();
  for (const row of replies) {
    if (row.author !== "agent" || row.agentId === null || seen.has(row.agentId))
      return undefined;
    seen.add(row.agentId);
  }
  return JSON.stringify([...seen].sort());
}

function coalesceEligibility(
  row: MessageView,
  agentId: string | null,
): CoalesceKey | undefined {
  if (agentId === null || row.kind !== "message") return undefined;
  if (
    row.data.into !== undefined ||
    row.data.event !== undefined ||
    row.data.captainReview !== undefined ||
    row.data.captainOutcome !== undefined
  )
    return undefined;
  if (Array.isArray(row.data.joined) && row.data.joined.length > 0)
    return undefined;
  const key = wokeKey(row);
  if (key === undefined || !(row.data.woke as string[]).includes(agentId))
    return undefined;
  if (row.author === "user" && row.data.channel === undefined) {
    return { author: "user", wokeKey: key };
  }
  if (row.author === "system") {
    const ch = parseChannelIdentity(row);
    if (ch === undefined) return undefined;
    return {
      author: "system",
      wokeKey: key,
      channel: {
        channelId: ch.channelId,
        platform: ch.platform,
        senderId: ch.senderId,
        chat: ch.chat,
        header: ch.header,
      },
    };
  }
  return undefined;
}

function sameCoalesceKey(a: CoalesceKey, b: CoalesceKey): boolean {
  if (a.author !== b.author || a.wokeKey !== b.wokeKey) return false;
  if (a.author === "system" && b.author === "system")
    return sameChannelIdentity(a.channel, b.channel);
  return true;
}

function isAttachmentView(value: unknown): value is AttachmentView {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === "string" &&
    typeof v.name === "string" &&
    typeof v.contentType === "string" &&
    typeof v.size === "number"
  );
}

/**
 * Merge consecutive compatible held messages into one delivered payload, preserving blank-line
 * separation, paste-block UTF-16 offsets, mentions, attachments, and `mergedIds`.
 */
export function coalesceMessageParts(parts: readonly MessageView[]): {
  text: string;
  mentions: string[];
  data: Record<string, unknown>;
  absorbedIds: string[];
} {
  if (parts.length === 0)
    throw new Error("coalesceMessageParts requires at least one message");
  const first = parts[0]!;
  let text = "";
  const mergedBlocks: PasteRange[] = [];

  const firstChannel = parseChannelIdentity(first);
  const channelParts =
    firstChannel === undefined
      ? undefined
      : parts.map((part) => parseChannelIdentity(part));
  const allMatchingChannel =
    firstChannel !== undefined &&
    channelParts !== undefined &&
    channelParts.every(
      (ch): ch is ChannelIdentity =>
        ch !== undefined && sameChannelIdentity(firstChannel, ch),
    );

  if (allMatchingChannel) {
    const joinedBody = channelParts
      .map((ch) => ch.body)
      .filter((body) => body.length > 0)
      .join("\n\n");
    text =
      joinedBody.length === 0
        ? firstChannel.header
        : `${firstChannel.header}\n\n${joinedBody}`;
  } else {
    for (const part of parts) {
      if (part.text.length === 0) continue;
      if (text.length > 0) text += "\n\n";
      const offset = text.length;
      text += part.text;
      const blocks = pasteBlocksOf(part.data, part.text);
      if (blocks !== undefined) {
        for (const [start, end] of blocks) {
          mergedBlocks.push([start + offset, end + offset]);
        }
      }
    }
  }

  const mentionSet = new Set<string>();
  for (const part of parts) {
    for (const id of part.mentions) mentionSet.add(id);
  }
  const mentions = [...mentionSet];

  const attachments: AttachmentView[] = [];
  const attachmentIds = new Set<string>();
  for (const part of parts) {
    const raw = part.data.attachments;
    if (!Array.isArray(raw)) continue;
    for (const entry of raw) {
      if (!isAttachmentView(entry) || attachmentIds.has(entry.id)) continue;
      attachmentIds.add(entry.id);
      attachments.push(entry);
    }
  }

  const absorbedIds = parts.slice(1).map((part) => part.id);
  const mergedIdSet = new Set<string>();
  for (const part of parts) {
    if (!Array.isArray(part.data.mergedIds)) continue;
    for (const id of part.data.mergedIds) {
      if (typeof id === "string" && id !== first.id) mergedIdSet.add(id);
    }
  }
  for (const id of absorbedIds) {
    if (id !== first.id) mergedIdSet.add(id);
  }
  const mergedIds = [...mergedIdSet];

  const {
    held: _held,
    blocks: _blocks,
    attachments: _attachments,
    mergedIds: _mergedIds,
    ...rest
  } = first.data;
  const data: Record<string, unknown> = {
    ...rest,
    ...(mergedBlocks.length > 0 ? { blocks: mergedBlocks } : {}),
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(mergedIds.length > 0 ? { mergedIds } : {}),
  };

  return { text, mentions, data, absorbedIds };
}
