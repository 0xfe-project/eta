import type {
  InboxArgs,
  MessageView,
  TaskArgs,
  TaskResults,
} from "@eta/client-contracts";
import type { SubmitLock } from "../api/use-submit";
import { draftStatus } from "@eta/client-contracts";
import { captainApi } from "../api/domains/captain";
import { inboxApi } from "../api/domains/inbox";
import { routinesApi } from "../api/domains/routines";
import { tasksApi } from "../api/domains/tasks";
import { createSubmitLock, useSubmit } from "../api/use-submit";
import { draftData, draftTitle } from "./chat-helpers";

/** Answers a question. `busy` tells a skip from an answer. */
export function useAnswerQuestion(lock?: SubmitLock) {
  const submit = useSubmit(inboxApi.mutations.answer, {
    errorPolicy: "banner",
    lock,
    key: (vars: InboxArgs["answer"]) =>
      vars.response.kind === "none" ? "skip" : "answer",
  });
  const busy = () =>
    submit.pending("skip") ? "skip" : submit.pending("answer") ? "answer" : "";
  return { run: submit.run, busy };
}

/** Approves or rejects Captain's proposal, one decision at a time. */
export function useOperationDecision(lock?: SubmitLock) {
  const submit = useSubmit(captainApi.mutations.decideOperation, {
    errorPolicy: "banner",
    lock,
    key: (vars) => vars.decision,
  });
  const busy = () =>
    submit.pending("approve")
      ? "approve"
      : submit.pending("reject")
        ? "reject"
        : "";
  return { run: submit.run, busy };
}

/** Confirms or discards a task draft: one at a time, unless `lock` says otherwise. */
export function useTaskDraftSubmits(
  lock: SubmitLock | "open" = createSubmitLock(),
) {
  const confirm = useSubmit(tasksApi.mutations.confirmDraft, {
    errorPolicy: "banner",
    lock,
  });
  const discard = useSubmit(tasksApi.mutations.discardDraft, {
    errorPolicy: "banner",
    lock,
  });
  const busy = () =>
    confirm.pending() ? "confirm" : discard.pending() ? "discard" : "";
  return { confirm, discard, busy };
}

/** Confirms or discards a routine draft, one at a time. */
export function useRoutineDraftSubmits(lock: SubmitLock = createSubmitLock()) {
  const confirm = useSubmit(routinesApi.mutations.confirmDraft, {
    errorPolicy: "banner",
    lock,
  });
  const discard = useSubmit(routinesApi.mutations.discardDraft, {
    errorPolicy: "banner",
    lock,
  });
  const busy = () =>
    confirm.pending() ? "confirm" : discard.pending() ? "discard" : "";
  return { confirm, discard, busy };
}

/** Confirms a task draft as it was drafted. */
export function draftAsDrafted(message: MessageView): TaskArgs["confirmDraft"] {
  const data = draftData(message);
  return {
    conversationId: message.conversationId,
    messageId: message.id,
    edits: {
      title: draftTitle(message),
      description: data.description ?? "",
      status: draftStatus(data),
    },
  };
}

/** The confirmed draft's message, naming the task's assignee where the message does not yet. */
export function settledDraftMessage({
  message,
  task,
}: TaskResults["confirmDraft"]): MessageView | undefined {
  const assignee = task?.assigneeAgentId;
  if (!message || !assignee || message.data?.assigneeAgentId !== undefined)
    return message;
  return { ...message, data: { ...message.data, assigneeAgentId: assignee } };
}
