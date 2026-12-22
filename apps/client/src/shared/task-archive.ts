import { tasksApi } from "../api/domains/tasks";
import { useSubmit } from "../api/use-submit";
import { uiText } from "../i18n";
import { showToast } from "./toast-store";

/**
 * Archives a task ahead of the host (#380): it leaves every list at once and a toast offers to
 * take it back. A refused archive brings it back and says why in a toast, the dialog that asked
 * being gone by then. The returned function works after that dialog is gone too.
 */
export function useArchiveAhead(): (taskId: string) => void {
  const archive = useSubmit(tasksApi.mutations.archive, {
    errorPolicy: "inline",
    lock: "open",
  });
  const unarchive = useSubmit(tasksApi.mutations.unarchive, {
    errorPolicy: "inline",
    lock: "open",
  });
  function archiveAhead(taskId: string) {
    const archived = archive.run(
      { taskId, stopRuns: false },
      {
        onError: (problem) =>
          showToast({
            title: uiText("taskArchiveFailed"),
            body: problem instanceof Error ? problem.message : String(problem),
            tone: "red",
            action: {
              label: uiText("retry"),
              onPress: () => archiveAhead(taskId),
            },
          }),
      },
    );
    showToast({
      title: uiText("taskArchivedToast"),
      action: {
        label: uiText("undo"),
        onPress: () =>
          void archived.then((ok) => ok && unarchive.run({ taskId })),
      },
    });
  }
  return archiveAhead;
}
