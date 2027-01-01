import type { BoardTaskDetail } from "@eta/client-contracts";
import { mount, View, windowSize } from "nsh";
import { TabletOverview } from "../../src/pages/tasks/tablet-overview";
import { createTaskDetailState } from "../../src/pages/tasks/task-detail-state";
import { TaskRail } from "../../src/pages/tasks/task-fields";
import { createHost, Host } from "../../src/services/host";

const at = Date.UTC(2026, 10, 21, 0, 34);
const ada = { kind: "agent" as const, agentId: "ada" };

/** A failed run (so it can start over) and a dependent whose title is longer than the column. */
const task = {
  id: "t1",
  number: 1,
  title: "Audit grid",
  status: "in_progress",
  createdBy: ada,
  assigneeAgentId: "ada",
  conversationId: "group",
  originConversationId: "group",
  runStatus: "failed",
  comments: 0,
  createdAt: at,
  updatedAt: at,
  description: "",
  artifacts: [],
  projectId: null,
  workspace: {
    mode: "local",
    base: { kind: "head" },
    path: null,
    branch: null,
  },
  dependents: [
    {
      taskId: "t2",
      number: 2,
      title: "Smoke-test the capture script presets on every platform",
      status: "todo",
    },
  ],
  runs: [
    {
      id: "r1",
      agentId: null,
      status: "failed",
      sessionId: null,
      createdAt: at,
      startedAt: at,
      finishedAt: at + 60_000,
    },
  ],
} as unknown as BoardTaskDetail;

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
        sections: { list: [{ id: "ada", name: "Ada the reviewer" }] },
      },
      tasks: {
        version: 1,
        revisions: {},
        sections: { list: [task], archived: [] },
      },
      "tasks.t1": {
        version: 1,
        revisions: {},
        sections: { task, activity: [] },
      },
    },
  }));
  host.call = async <T,>() => undefined as T;
  return (
    <Host.Provider value={host}>
      <Properties />
    </Host.Provider>
  );
}

/** The desktop rail in a rail-wide window, the tablet page in a wider one. */
function Properties() {
  const state = createTaskDetailState({ id: "t1", layout: "tablet" });
  return (
    <View style={{ flex: 1 }}>
      <If
        when={windowSize().width < 350}
        else={<TabletOverview item={task} state={state} onTask={() => {}} />}
      >
        <TaskRail item={task} state={state} onTask={() => {}} />
      </If>
    </View>
  );
}

mount(Fixture);
