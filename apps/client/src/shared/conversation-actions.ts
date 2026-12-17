import type { ConversationSummary } from "@eta/client-contracts";
import { signal } from "nsh";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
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
  const busy = signal(false);
  const running = () => runningReplies(props.conversation) > 0;
  const disabled = () =>
    busy() || running() || !host.can("conversations.resetContext");
  const body = () =>
    uiText(
      props.conversation.kind === "captain"
        ? "resetCaptainContextBody"
        : "resetContextBody",
    );
  async function reset() {
    if (disabled()) return;
    const { id, kind } = props.conversation;
    busy.set(true);
    const result = await host.action(() =>
      host.call("conversations", "resetContext", { conversationId: id }),
    );
    busy.set(false);
    if (result === undefined) return;
    props.onClose();
    if (kind === "captain")
      showToast({ title: uiText("captainContextCleared") });
  }
  return { busy, running, disabled, body, reset };
}

/** Archives a group ahead of the host: it leaves the sidebar at once, and a toast can bring it back. */
export function archiveGroupAhead(
  host: ReturnType<typeof useHost>,
  id: string,
): void {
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
