/**
 * Deleting an archived task asks first: the task and its activity go for good (`tasks.delete`),
 * and the dialog says what that takes with it and what stays behind.
 */
import type { BoardTaskView } from "@eta/client-contracts";
import { tasksApi } from "../../api/domains/tasks";
import { useSubmit } from "../../api/use-submit";
import { uiText } from "../../i18n";
import { ConfirmDialog } from "../../ui";

export function DeleteArchivedTask(props: {
  task: BoardTaskView;
  phone: boolean;
  onClose: () => void;
  onDeleted: (id: string) => void;
}) {
  const deletion = useSubmit(tasksApi.mutations.remove, {
    errorPolicy: "banner",
  });
  // Deleting ends the dialog's task: hold on to which one it was.
  const id = props.task.id;
  const remove = () =>
    void deletion.run({ taskId: id }, { onSuccess: () => props.onDeleted(id) });
  return (
    <ConfirmDialog
      title={uiText("deleteArchivedTaskTitle", {
        name: `#${props.task.number} ${props.task.title}`,
      })}
      description={uiText("deleteArchivedTaskBody")}
      confirmLabel={uiText("delete")}
      tone="danger"
      phone={props.phone}
      busy={deletion.pending()}
      onConfirm={remove}
      onClose={props.onClose}
    />
  );
}
