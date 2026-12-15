import type { BoardTaskView } from "@eta/client-contracts";
import { View } from "nsh";
import { colors, Label, row } from "../../components";
import { dotSize } from "../../components/status-dot";
import { space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { useHost } from "../../services/host";

/**
 * A task's run state beside its status: "Ada working · 2 in background" while its live run has the
 * runtime run work in the background. The status and the running clock above it stay as they are:
 * the run is not the task. Nothing without background work.
 */
export function RunBackground(props: { task: BoardTaskView }) {
  const host = useHost();
  const c = colors();
  const name = () =>
    (props.task.assigneeAgentId === null
      ? undefined
      : host.agent(props.task.assigneeAgentId)?.name) ?? uiText("agent");
  return (
    <View style={{ ...row, gap: space[4], minWidth: 0 }}>
      <View
        accessibilityElementsHidden
        style={{
          width: dotSize,
          height: dotSize,
          borderWidth: 1,
          borderColor: c().blue,
          flexShrink: 0,
        }}
      />
      <Label variant="small" tone="blue" lines={1} style={{ flexShrink: 1 }}>
        {uiText("taskRunBackground", {
          name: name(),
          count: props.task.pending?.background ?? 0,
        })}
      </Label>
    </View>
  );
}
