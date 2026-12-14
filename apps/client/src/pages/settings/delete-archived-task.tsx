/**
 * Deleting an archived task asks first: the task and its activity go for good (`tasks.delete`),
 * and the dialog says what that takes with it and what stays behind.
 */
import type { BoardTaskView } from "@eta/client-contracts";
import { signal } from "nsh";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";
import { ConfirmDialog } from "../../ui";

export function DeleteArchivedTask(props: {
  task: BoardTaskView;
  phone: boolean;
  onClose: () => void;
  onDeleted: (id: string) => void;
}) {
  const host = useHost();
  const busy = signal(false);
  // Deleting ends the dialog's task: hold on to which one it was.
  const id = props.task.id;
  async function remove() {
    if (busy()) return;
    busy.set(true);
    const result = await host.action(() =>
      host.call("tasks", "delete", { taskId: id }),
    );
    busy.set(false);
    if (result !== undefined) props.onDeleted(id);
  }
  return (
    <ConfirmDialog
      title={uiText("deleteArchivedTaskTitle", {
        name: `#${props.task.number} ${props.task.title}`,
      })}
      description={uiText("deleteArchivedTaskBody")}
      confirmLabel={uiText("delete")}
      tone="danger"
      phone={props.phone}
      busy={busy()}
      onConfirm={() => void remove()}
      onClose={props.onClose}
    />
  );
}
