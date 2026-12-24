import type { BoardTaskView } from "@eta/client-contracts";
import { mount, View } from "nsh";
import { Tasks } from "../../src/pages/tasks/tasks";
import { createHost, Host } from "../../src/services/host";

// The Minimalist Tasks page with a task in a lane that always stands open and one in a lane that
// starts folded.
const now = Date.now();

const task = (number: number, title: string, status: string) =>
  ({
    id: `t${number}`,
    number,
    title,
    status,
    createdBy: { kind: "user", agentId: null },
    assigneeAgentId: "ada",
    conversationId: null,
    parentId: null,
    archivedAt: null,
    runStatus: null,
    comments: 0,
    dependsOn: [],
    createdAt: now,
    updatedAt: now,
  }) as unknown as BoardTaskView;

function Fixture() {
  const host = createHost();
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: {
        version: 1,
        revisions: {},
        sections: { list: [{ id: "ada", name: "Ada" }] },
      },
      tasks: {
        version: 1,
        revisions: {},
        sections: {
          list: [
            task(1, "Check the contrast", "in_review"),
            task(2, "Later idea", "backlog"),
          ],
        },
      },
    },
  }));
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Tasks layout="desktop" onOpen={() => {}} onCreate={() => {}} />
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
