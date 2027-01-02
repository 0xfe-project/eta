import type { MessageView } from "@eta/client-contracts";
import {
  captainOutcomeOperationId,
  captainProposalOf,
  isCaptainOutcome,
  isWatchWake,
  isWorkerCallback,
} from "@eta/client-contracts";
import { reviewItemsOf } from "./captain-review";

function withData(message: MessageView): MessageView {
  return message.data ? message : { ...message, data: {} };
}

function isAnchorCandidate(message: MessageView): boolean {
  const safe = withData(message);
  if (
    safe.data.event === "task_draft_decided" ||
    safe.data.event === "routine_draft_decided" ||
    isCaptainOutcome(safe) ||
    isWatchWake(safe) ||
    isWorkerCallback(safe)
  )
    return false;
  return (
    safe.author === "user" ||
    reviewItemsOf(safe).length > 0 ||
    captainProposalOf(safe) !== undefined ||
    (safe.author === "agent" && safe.kind === "message")
  );
}

/**
 * Indexes timeline messages for steer/insert:
 * - hides `task_draft_decided` machine rows
 * - folds `data.into` user follow-ups into `additions` keyed by anchor message ID
 * - resolves active (`working` / `waiting_for_input`) reply `recipients` per anchor message
 */
export function indexInserts(messages: MessageView[]) {
  const byId = new Map(messages.map((message) => [message.id, message]));
  const proposalByOpId = new Map<string, string>();
  for (const message of messages) {
    const proposal = captainProposalOf(withData(message));
    if (proposal !== undefined)
      proposalByOpId.set(proposal.operationId, message.id);
  }
  const anchors = new Set(
    messages.filter(isAnchorCandidate).map((message) => message.id),
  );
  const resolveFoldTarget = (message: MessageView): string | undefined => {
    const into = message.data?.into;
    if (message.author !== "user" || typeof into !== "string") return undefined;
    let curId = into;
    if (curId === message.id || !anchors.has(curId)) return undefined;
    const seen = new Set<string>([message.id]);
    for (let hops = 0; hops < 4; hops++) {
      if (seen.has(curId)) break;
      seen.add(curId);
      const cur = byId.get(curId);
      const curInto = cur?.data?.into;
      if (
        cur !== undefined &&
        cur.author === "user" &&
        typeof curInto === "string" &&
        curInto !== cur.id &&
        anchors.has(curInto)
      ) {
        curId = curInto;
        continue;
      }
      break;
    }
    return curId !== message.id && anchors.has(curId) ? curId : undefined;
  };
  const additions = new Map<string, MessageView[]>();
  const foldedTo = new Map<string, string>();
  const rows = messages.filter((message) => {
    // Written for the agent that drafted the task, woke from a watch, or received a worker callback: not shown.
    if (
      message.data?.event === "task_draft_decided" ||
      message.data?.event === "routine_draft_decided" ||
      isWatchWake(withData(message)) ||
      isWorkerCallback(withData(message))
    )
      return false;
    const target = resolveFoldTarget(message);
    if (target !== undefined) {
      foldedTo.set(message.id, target);
      const list = additions.get(target) ?? [];
      list.push(message);
      additions.set(target, list);
      return false;
    }
    return true;
  });
  const visibleRows = new Set(rows.map((item) => item.id));
  const resolveReplyAnchor = (message: MessageView): string => {
    const trigger = message.replyToId ? byId.get(message.replyToId) : undefined;
    const root = message.rootMessageId
      ? byId.get(message.rootMessageId)
      : undefined;
    if (trigger !== undefined && isCaptainOutcome(withData(trigger))) {
      const opId = captainOutcomeOperationId(withData(trigger));
      return (opId ? proposalByOpId.get(opId) : undefined) ?? message.id;
    }
    if (trigger !== undefined) {
      const folded = foldedTo.get(trigger.id);
      if (folded !== undefined) return folded;
      if (
        visibleRows.has(trigger.id) &&
        anchors.has(trigger.id) &&
        trigger.author !== "agent"
      )
        return trigger.id;
    }
    if (root !== undefined) {
      if (isCaptainOutcome(withData(root))) {
        const opId = captainOutcomeOperationId(withData(root));
        return (opId ? proposalByOpId.get(opId) : undefined) ?? message.id;
      }
      const folded = foldedTo.get(root.id);
      if (folded !== undefined) return folded;
      if (
        visibleRows.has(root.id) &&
        anchors.has(root.id) &&
        root.author !== "agent"
      )
        return root.id;
    }
    return message.id;
  };
  const recipients = new Map<string, string[]>();
  for (const message of rows) {
    if (
      message.author === "agent" &&
      message.kind === "message" &&
      message.agentId &&
      (message.status === "working" || message.status === "waiting_for_input")
    ) {
      const anchorId = resolveReplyAnchor(message);
      const ids = recipients.get(anchorId) ?? [];
      if (!ids.includes(message.agentId)) ids.push(message.agentId);
      recipients.set(anchorId, ids);
    }
  }
  return { rows, additions, recipients };
}
