/**
 * Deleting a routine asks first. The host deletes its brief versions, runs, reports and feedback
 * with it (`routine` cascades), and refuses while a run is going, so the dialog says both.
 */
import type { RoutineInfo } from "@eta/client-contracts";
import { routinesApi } from "../../api/domains/routines";
import { useSubmit } from "../../api/use-submit";
import { Label } from "../../components";
import { uiText } from "../../i18n";
import { ConfirmDialog } from "../../ui";

export function DeleteRoutine(props: {
  routine: RoutineInfo;
  running: boolean;
  phone: boolean;
  onClose: () => void;
  onDeleted: (id: string) => void;
}) {
  const removal = useSubmit(routinesApi.mutations.remove, {
    errorPolicy: "banner",
  });
  // Deleting ends the dialog's routine: hold on to which one it was.
  const id = props.routine.id;
  function remove() {
    if (props.running) return;
    void removal.run(
      { routineId: id },
      { onSuccess: () => props.onDeleted(id) },
    );
  }
  return (
    <ConfirmDialog
      title={uiText("deleteRoutineTitle", { name: props.routine.name })}
      description={uiText("deleteRoutineBody")}
      confirmLabel={uiText("delete")}
      tone="danger"
      phone={props.phone}
      busy={removal.pending()}
      disabled={props.running}
      onConfirm={remove}
      onClose={props.onClose}
    >
      <If when={props.running}>
        <Label variant="small" tone="warning">
          {uiText("deleteRoutineRunning")}
        </Label>
      </If>
    </ConfirmDialog>
  );
}
