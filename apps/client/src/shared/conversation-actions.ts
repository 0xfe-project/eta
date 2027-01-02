import type { ConversationSummary, MessageView } from "@eta/client-contracts";
import { signal } from "nsh";
import { conversationsApi } from "../api/domains/conversations";
import { useSubmit } from "../api/use-submit";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import { problemText } from "../services/problem-text";
import { showToast } from "./toast-store";

/** Replies that have not ended yet: archiving only marks the group, so they go on. */
export function runningReplies(group: ConversationSummary): number {
  return group.participants.filter(
    (member) =>
      member.status === "queued" ||
      member.status === "working" ||
      member.status === "waiting_for_input" ||
      member.status === "stopping",
  ).length;
}

/** Both shells use the live conversation while the confirmation is open. */
export function useContextReset(props: {
  conversation: ConversationSummary;
  onClose: () => void;
}) {
  const host = useHost();
  const submit = useSubmit(conversationsApi.mutations.resetContext, {
    errorPolicy: "banner",
  });
  const busy = () => submit.pending();
  const running = () => runningReplies(props.conversation) > 0;
  const disabled = () =>
    busy() || running() || !host.can("conversations.resetContext");
  const body = () =>
    uiText(
      props.conversation.kind === "captain"
        ? "resetCaptainContextBody"
        : "resetContextBody",
    );
  function reset() {
    if (disabled()) return;
    const { id, kind } = props.conversation;
    void submit.run(
      { conversationId: id },
      {
        onSuccess: () => {
          props.onClose();
          if (kind === "captain")
            showToast({ title: uiText("captainContextCleared") });
        },
      },
    );
  }
  return { busy, running, disabled, body, reset };
}

/**
 * Stops one running reply. The press stays asked until the host says the reply is stopping; only a
 * refusal takes it back.
 */
export function useStopReply() {
  const submit = useSubmit(conversationsApi.mutations.stop, {
    errorPolicy: "banner",
    lock: "open",
  });
  const asked = signal(false);
  return {
    asked: () => asked(),
    /** For a row that now shows another message. */
    forget: () => asked.set(false),
    stop(vars: Parameters<typeof submit.run>[0]) {
      asked.set(true);
      void submit.run(vars, { onError: () => asked.set(false) });
    },
  };
}

/** The composer and its draft are independent of this reply-scoped action. */
export function useMoveToTask(
  message: () => MessageView,
  stopping: () => boolean,
) {
  const host = useHost();
  const submit = useSubmit(conversationsApi.mutations.moveToTask, {
    errorPolicy: "silent",
    lock: "each",
    key: (vars) => vars.replyId,
  });
  const requested = signal<string | undefined>(undefined);
  // The first streaming frame may arrive before the reply metadata.
  const state = () => message().data?.taskHandoff;
  const visible = () => {
    const row = message();
    if (
      row.author !== "agent" ||
      !row.agentId ||
      row.status !== "working" ||
      stopping() ||
      (state() !== "available" && state() !== "pending")
    )
      return false;
    const group = host.conversation(row.conversationId);
    return (
      group?.kind === "group" &&
      !group.archived &&
      host.can("conversations.moveToTask") &&
      host.can("tasks.create")
    );
  };
  const pending = () => state() === "pending" || requested() === message().id;
  return {
    visible,
    pending,
    failed: () => state() === "failed",
    label: () => uiText(pending() ? "handingOff" : "moveToTask"),
    move() {
      if (!visible() || pending()) return;
      const { id: replyId, conversationId } = message();
      requested.set(replyId);
      void submit.run(
        { conversationId, replyId },
        {
          onError: () => {
            if (requested() === replyId) requested.set(undefined);
            showToast({ title: uiText("handoffUnavailable"), tone: "red" });
          },
        },
      );
    },
  };
}

/** The rename dialog's field, and the save that reports a name already taken. */
export function useRenameGroup(props: {
  group: ConversationSummary;
  onClose: () => void;
}) {
  const submit = useSubmit(conversationsApi.mutations.updateAfterAnswer, {
    errorPolicy: "inline",
  });
  const name = signal(props.group.name);
  const error = signal("");
  const valid = () => !!name().trim() && name().trim() !== props.group.name;
  return {
    name,
    error,
    valid,
    busy: () => submit.pending(),
    edit(value: string) {
      name.set(value);
      error.set("");
    },
    save() {
      if (!valid()) return;
      void submit.run(
        { conversationId: props.group.id, name: name().trim() },
        {
          onSuccess: () => props.onClose(),
          // The host refuses a live group's name in the same project.
          onError: (problem) => {
            const message =
              problem instanceof Error ? problem.message : String(problem);
            error.set(
              /already exists/.test(message)
                ? uiText("groupNameTaken")
                : problemText(problem),
            );
          },
        },
      );
    },
  };
}

/** Archives the group its dialog was opened for. */
export function useArchiveGroup(props: {
  group: ConversationSummary;
  onClose: () => void;
  onArchived: (id: string) => void;
}) {
  const host = useHost();
  const submit = useSubmit(conversationsApi.mutations.updateAfterAnswer, {
    errorPolicy: "banner",
  });
  // Closing ends the dialog's group: hold on to which one it was.
  const id = props.group.id;
  const running = () => runningReplies(props.group);
  const done = () => {
    props.onArchived(id);
    props.onClose();
  };
  return {
    busy: () => submit.pending(),
    running,
    archive() {
      if (submit.pending()) return;
      // A group with no reply running is archived ahead of the host (#380), with a toast to take it
      // back; stopping replies cannot be taken back quietly, so that one waits for the host.
      if (!running()) {
        archiveGroupAhead(host, id);
        done();
        return;
      }
      void submit.run(
        { conversationId: id, archived: true },
        { onSuccess: done },
      );
    },
  };
}

/** Archives a group ahead of the host: it leaves the sidebar at once, and a toast can bring it back. */
function archiveGroupAhead(host: ReturnType<typeof useHost>, id: string): void {
  const update = (archived: boolean) =>
    host.optimistic(id, { archived }, () =>
      host.call("conversations", "update", { conversationId: id, archived }),
    );
  const archived = update(true);
  archived.catch((problem: unknown) =>
    showToast({
      title: uiText("groupArchiveFailed"),
      body: problem instanceof Error ? problem.message : String(problem),
      tone: "red",
      action: {
        label: uiText("retry"),
        onPress: () => archiveGroupAhead(host, id),
      },
    }),
  );
  showToast({
    title: uiText("groupArchivedToast"),
    action: {
      label: uiText("undo"),
      onPress: () => void archived.then(() => update(false)).catch(() => {}),
    },
  });
}
