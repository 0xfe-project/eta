import type { TaskWatchSummaryView } from "@eta/client-contracts";
import { View } from "nsh";
import { colors, Label, row } from "../../components";
import { dotSize } from "../../components/status-dot";
import { space } from "../../components/tokens";
import { uiText } from "../../i18n";
import { externalWaitPhase } from "./facts";

/**
 * A task's external wait state beside its status: "Waiting externally · <phaseLabel>" while its
 * run is parked on `wait_external` and no run is active. Same visual weight and placement as
 * `RunBackground`.
 */
export function RunExternalWait(props: { watch: TaskWatchSummaryView }) {
  const c = colors();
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
        {uiText("taskExternalWait", { phase: externalWaitPhase(props.watch) })}
      </Label>
    </View>
  );
}
