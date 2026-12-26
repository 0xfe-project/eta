import { Button } from "../../components";
import { control } from "../../components/tokens";
import { useTaskSource } from "../../shared/task-source";

export function TaskSourceButton(props: { taskId: string }) {
  const source = useTaskSource(() => props.taskId);
  return (
    <If when={source()}>
      {(action) => (
        <Button
          testID="task-view-source"
          label={action().label}
          size={control.sm}
          labelVariant="caption"
          onPress={action().open}
        />
      )}
    </If>
  );
}
