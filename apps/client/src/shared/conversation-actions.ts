import type { ConversationSummary } from "@eta/client-contracts";
import type { useHost } from "../services/host";
import { uiText } from "../i18n";
import { showToast } from "./toast-store";

/** Replies that have not ended yet: archiving only marks the group, so they go on. */
export function runningReplies(group: ConversationSummary): number {
  return group.participants.filter(
    (member) =>
      member.status === "queued" ||
      member.status === "working" ||
      member.status === "waiting_for_input",
  ).length;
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
