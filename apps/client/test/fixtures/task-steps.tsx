import type { TaskStepView } from "@eta/client-contracts";
import { mount, View } from "nsh";
import { Palette, palette } from "../../src/components";
import { TaskStepsBlock } from "../../src/pages/tasks/steps-block";
import { createHost, Host } from "../../src/services/host";

const longStep =
  "Compare the two sample documents, identify every material difference, and explain which differences affect the recommendation. Include the supporting passage from each document so the conclusion can be checked against the source text.";
const steps: TaskStepView[] = [
  { id: "t1", content: longStep, status: "completed" },
  { id: "t2", content: "Summarize the recommendation.", status: "pending" },
];

function Fixture() {
  const host = createHost();
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      "tasks.task-1": {
        version: 1,
        revisions: {},
        sections: { steps },
      },
    },
  }));
  return (
    <Host.Provider value={host}>
      <View style={{ width: 360, flex: 1 }}>
        <TaskStepsBlock taskId="task-1" />
      </View>
    </Host.Provider>
  );
}

mount(() => (
  <Palette.Provider value={() => palette("light")}>
    <Fixture />
  </Palette.Provider>
));
