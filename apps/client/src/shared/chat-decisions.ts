import type {
  CaptainOperationStatus,
  CaptainOperationView,
  InteractionView,
  MessageView,
} from "@eta/client-contracts";
import type { FoldedTimelineMessage } from "./chat-timeline";
import { captainProposalOf } from "@eta/client-contracts";
import {
  draftData,
  draftTitle,
  routineDraftData,
  routineDraftTitle,
} from "./chat-helpers";
import { proposalDisplayTitle } from "./inbox-items";

export interface ChatFocusTarget {
  conversationId: string;
  messageId?: string;
  seq?: number;
  cardKey?: string;
  token: number;
}

export type PendingDecisionKind =
  | "question"
  | "proposal"
  | "draft"
  | "routine_draft";

export interface PendingChatDecision {
  cardKey: string;
  kind: PendingDecisionKind;
  title: string;
  createdAt: number;
  targetMessageId: string;
  seq?: number;
}

function proposalBelongsToConversation(
  operation: CaptainOperationView,
  conversationId: string,
  isCaptainConversation: boolean,
): boolean {
  const origin =
    typeof operation.payload.originConversationId === "string"
      ? operation.payload.originConversationId
      : undefined;
  if (origin !== undefined) return origin === conversationId;
  return isCaptainConversation;
}

function proposalMessageIdOf(
  operation: CaptainOperationView,
): string | undefined {
  const id = operation.payload.messageId;
  return typeof id === "string" && id.trim() ? id.trim() : undefined;
}

/**
 * Resolves the live `CaptainOperationView` for a proposal card row (`kind: "system"` with
 * `captainProposalOf`), falling back to the embedded `msg.data` payload if `captain.operations`
 * has not loaded or does not include older entries.
 */
export function operationForProposalMessage(
  message: MessageView,
  operations: readonly CaptainOperationView[],
): CaptainOperationView | undefined {
  const proposal = captainProposalOf(message);
  if (!proposal) return undefined;
  const live = operations.find((op) => op.id === proposal.operationId);
  if (live) return live;
  const rawStatus = message.data?.status;
  const status: CaptainOperationStatus =
    typeof rawStatus === "string"
      ? (rawStatus as CaptainOperationStatus)
      : "pending";
  return {
    id: proposal.operationId,
    kind: proposal.kind,
    actorAgentId: message.agentId,
    requiresApproval: true,
    status,
    payload: proposal.proposal,
    result: null,
    error: typeof message.data?.error === "string" ? message.data.error : null,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
  };
}

/**
 * Pending `ask_user` interactions in `conversationId` that have no visible anchor row in the
 * loaded stream (`replyId === null`, or `replyId` missing after paging all older history).
 */
export function unattachedConversationQuestions(params: {
  conversationId: string;
  pending: readonly InteractionView[];
  loadedMessageIds: ReadonlySet<string>;
  historyExhausted: boolean;
}): InteractionView[] {
  return params.pending
    .filter((item) => {
      if (item.status !== "pending") return false;
      if (item.conversationId !== params.conversationId) return false;
      if (item.replyId === null) return true;
      return (
        params.historyExhausted && !params.loadedMessageIds.has(item.replyId)
      );
    })
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/**
 * Pending Captain proposals belonging to `conversationId` that are not attached to any loaded
 * proposal row (`messageId` absent, or absent after paging all older history).
 */
export function unattachedConversationProposals(params: {
  conversationId: string;
  isCaptainConversation: boolean;
  operations: readonly CaptainOperationView[];
  loadedMessages: readonly MessageView[];
  historyExhausted: boolean;
}): CaptainOperationView[] {
  const loadedIds = new Set<string>();
  const renderedOpIds = new Set<string>();
  for (const msg of params.loadedMessages) {
    loadedIds.add(msg.id);
    const prop = captainProposalOf(msg);
    if (prop) renderedOpIds.add(prop.operationId);
  }
  return params.operations
    .filter((op) => {
      if (!op.requiresApproval || op.status !== "pending") return false;
      if (
        !proposalBelongsToConversation(
          op,
          params.conversationId,
          params.isCaptainConversation,
        )
      ) {
        return false;
      }
      if (renderedOpIds.has(op.id)) return false;
      const msgId = proposalMessageIdOf(op);
      if (!msgId) return true;
      return params.historyExhausted && !loadedIds.has(msgId);
    })
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/**
 * Collects all unanswered user decisions (`ask_user`, Captain `proposal`, `task_draft` and
 * `routine_draft`) in a
 * conversation, ordered oldest-first for the unified top-of-screen jump bar.
 */
export function collectPendingChatDecisions(params: {
  conversationId: string;
  isCaptainConversation: boolean;
  pendingQuestions: readonly InteractionView[];
  operations: readonly CaptainOperationView[];
  publishedDrafts: readonly MessageView[] | undefined;
  publishedRoutineDrafts?: readonly MessageView[] | undefined;
  loadedMessages: readonly MessageView[];
  historyExhausted: boolean;
}): PendingChatDecision[] {
  if (!params.conversationId) return [];

  const decisions: PendingChatDecision[] = [];
  const loadedById = new Map<string, MessageView>();
  const proposalMsgByOpId = new Map<string, MessageView>();
  for (const msg of params.loadedMessages) {
    loadedById.set(msg.id, msg);
    const prop = captainProposalOf(msg);
    if (prop) proposalMsgByOpId.set(prop.operationId, msg);
  }

  for (const q of params.pendingQuestions) {
    if (q.status !== "pending" || q.conversationId !== params.conversationId) {
      continue;
    }
    const replyMsg = q.replyId ? loadedById.get(q.replyId) : undefined;
    const useReplyTarget =
      Boolean(q.replyId) &&
      (!params.historyExhausted || replyMsg !== undefined);
    decisions.push({
      cardKey: `q:${q.id}`,
      kind: "question",
      title: q.prompt,
      createdAt: q.createdAt,
      targetMessageId: useReplyTarget ? q.replyId! : `tail:question:${q.id}`,
      seq: replyMsg?.seq,
    });
  }

  const knownOpIds = new Set(params.operations.map((op) => op.id));
  for (const op of params.operations) {
    if (!op.requiresApproval || op.status !== "pending") continue;
    if (
      !proposalBelongsToConversation(
        op,
        params.conversationId,
        params.isCaptainConversation,
      )
    ) {
      continue;
    }
    const opMsgId = proposalMessageIdOf(op);
    const matchedMsg =
      proposalMsgByOpId.get(op.id) ??
      (opMsgId ? loadedById.get(opMsgId) : undefined);
    const rawMsgId = matchedMsg?.id ?? opMsgId;
    const useMsgTarget =
      Boolean(rawMsgId) &&
      (!params.historyExhausted || loadedById.has(rawMsgId!));
    decisions.push({
      cardKey: `p:${op.id}`,
      kind: "proposal",
      title: proposalDisplayTitle(op),
      createdAt: op.createdAt,
      targetMessageId: useMsgTarget ? rawMsgId! : `tail:proposal:${op.id}`,
      seq: matchedMsg?.seq,
    });
  }

  for (const msg of params.loadedMessages) {
    const prop = captainProposalOf(msg);
    if (!prop || knownOpIds.has(prop.operationId)) continue;
    const fallback = operationForProposalMessage(msg, []);
    if (!fallback || fallback.status !== "pending") continue;
    decisions.push({
      cardKey: `p:${prop.operationId}`,
      kind: "proposal",
      title: proposalDisplayTitle(fallback),
      createdAt: msg.createdAt,
      targetMessageId: msg.id,
      seq: msg.seq,
    });
  }

  const draftSources =
    params.publishedDrafts !== undefined
      ? params.publishedDrafts
      : params.loadedMessages;
  const seenDraftIds = new Set<string>();
  for (const row of draftSources) {
    if (
      row.conversationId !== params.conversationId ||
      row.kind !== "task_draft" ||
      draftData(row).discarded === true ||
      seenDraftIds.has(row.id)
    ) {
      continue;
    }
    const local = loadedById.get(row.id);
    if (
      local &&
      local.revision >= row.revision &&
      (local.kind !== "task_draft" || draftData(local).discarded === true)
    ) {
      continue;
    }
    const effective = local && local.revision >= row.revision ? local : row;
    seenDraftIds.add(effective.id);
    decisions.push({
      cardKey: `d:${effective.id}`,
      kind: "draft",
      title: draftTitle(effective),
      createdAt: effective.createdAt,
      targetMessageId: effective.id,
      seq: effective.seq,
    });
  }

  const routineDraftSources =
    params.publishedRoutineDrafts !== undefined
      ? params.publishedRoutineDrafts
      : params.loadedMessages;
  const seenRoutineDraftIds = new Set<string>();
  for (const row of routineDraftSources) {
    if (
      row.conversationId !== params.conversationId ||
      row.kind !== "routine_draft" ||
      routineDraftData(row).discarded === true ||
      seenRoutineDraftIds.has(row.id)
    ) {
      continue;
    }
    const local = loadedById.get(row.id);
    if (
      local &&
      local.revision >= row.revision &&
      (local.kind !== "routine_draft" ||
        routineDraftData(local).discarded === true)
    ) {
      continue;
    }
    const effective = local && local.revision >= row.revision ? local : row;
    seenRoutineDraftIds.add(effective.id);
    decisions.push({
      cardKey: `rd:${effective.id}`,
      kind: "routine_draft",
      title: routineDraftTitle(effective),
      createdAt: effective.createdAt,
      targetMessageId: effective.id,
      seq: effective.seq,
    });
  }

  decisions.sort(
    (a, b) =>
      a.createdAt - b.createdAt ||
      (a.seq ?? Number.MAX_SAFE_INTEGER) - (b.seq ?? Number.MAX_SAFE_INTEGER) ||
      a.cardKey.localeCompare(b.cardKey),
  );
  return decisions;
}

/**
 * Resolves the virtualized list index for a target message ID or sequence number, including
 * consecutive agent cards folded into a group's `cardMessages`, grouped `mediaMessages`,
 * and synthetic tail rows.
 */
export function findStreamEntryIndex(
  entries: readonly FoldedTimelineMessage[],
  target: { messageId?: string; seq?: number },
): number {
  if (target.messageId) {
    const byId = entries.findIndex(
      (entry) =>
        entry.primary.id === target.messageId ||
        entry.cardMessages.some((m) => m.id === target.messageId) ||
        entry.mediaMessages.some((m) => m.id === target.messageId),
    );
    if (byId >= 0) return byId;
  }
  if (target.seq !== undefined) {
    return entries.findIndex(
      (entry) =>
        entry.primary.seq === target.seq ||
        entry.cardMessages.some((m) => m.seq === target.seq) ||
        entry.mediaMessages.some((m) => m.seq === target.seq),
    );
  }
  return -1;
}

const emptyMessageIdSet: ReadonlySet<string> = new Set();

function tailMessageIdFor(
  decision: Pick<PendingChatDecision, "kind" | "cardKey">,
): string | undefined {
  if (decision.kind === "question" && decision.cardKey.startsWith("q:")) {
    return `tail:question:${decision.cardKey.slice(2)}`;
  }
  if (decision.kind === "proposal" && decision.cardKey.startsWith("p:")) {
    return `tail:proposal:${decision.cardKey.slice(2)}`;
  }
  return undefined;
}

/**
 * Whether a pending chat decision card is currently visible on screen in the message stream.
 *
 * Before `<List>` reports its first viewable set (`visibleMessageIds === undefined`), treats
 * loaded messages and synthetic `tail:` rows as tentatively on-screen to prevent a 1-frame
 * jump-bar flash when opening a conversation, while unloaded older-history items surface
 * immediately.
 */
export function isDecisionOnScreen(
  decision: Pick<PendingChatDecision, "kind" | "cardKey" | "targetMessageId">,
  params: {
    visibleMessageIds: ReadonlySet<string> | undefined;
    loadedMessageIds?: ReadonlySet<string>;
  },
): boolean {
  const { visibleMessageIds, loadedMessageIds = emptyMessageIdSet } = params;
  if (visibleMessageIds === undefined) {
    return (
      decision.targetMessageId.startsWith("tail:") ||
      loadedMessageIds.has(decision.targetMessageId)
    );
  }
  if (visibleMessageIds.has(decision.targetMessageId)) {
    return true;
  }
  const tailId = tailMessageIdFor(decision);
  return tailId !== undefined && visibleMessageIds.has(tailId);
}

/**
 * Filters `decisions` down to items that are not currently visible on screen in the message
 * stream, preserving their original oldest-first order.
 */
export function filterOffScreenDecisions(
  decisions: readonly PendingChatDecision[],
  params: {
    visibleMessageIds: ReadonlySet<string> | undefined;
    loadedMessages: readonly Pick<MessageView, "id">[];
  },
): PendingChatDecision[] {
  if (decisions.length === 0) return [];
  const loadedMessageIds =
    params.visibleMessageIds === undefined
      ? new Set(params.loadedMessages.map((m) => m.id))
      : emptyMessageIdSet;
  return decisions.filter(
    (decision) =>
      !isDecisionOnScreen(decision, {
        visibleMessageIds: params.visibleMessageIds,
        loadedMessageIds,
      }),
  );
}
