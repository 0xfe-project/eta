import type {
  BoardTaskDetail,
  BoardTaskView,
  TaskActivityView,
} from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { NextRightSidebar } from "../../src/next/pages/chat/right-sidebar";
import { NextTaskDetailPane } from "../../src/next/pages/tasks/task-detail-pane";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const minsAgo = (m: number) => now - m * 60_000;

const summary1: BoardTaskView = {
  id: "task-1",
  number: 101,
  title: "Pinned docked task",
  status: "in_progress",
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: "ada",
  conversationId: "conv-1",
  runStatus: null,
  comments: 1,
  createdAt: minsAgo(20),
  updatedAt: minsAgo(1),
} as unknown as BoardTaskView;

const summary2: BoardTaskView = {
  id: "task-2",
  number: 102,
  title: "Dependency task",
  status: "done",
  createdBy: { kind: "agent", agentId: "ada" },
  assigneeAgentId: "ada",
  conversationId: "conv-1",
  runStatus: null,
  comments: 0,
  createdAt: minsAgo(30),
  updatedAt: minsAgo(10),
} as unknown as BoardTaskView;

const longGoal = "A".repeat(620) + " end-of-goal";

const detail1: BoardTaskDetail = {
  ...summary1,
  description: longGoal,
  projectId: "proj-1",
  runs: [],
  artifacts: [],
  dependsOn: [
    {
      taskId: "task-2",
      number: 102,
      title: "Dependency task",
      status: "done",
    },
  ],
  dependents: [],
  children: [],
  ancestors: [],
  watchDetail: {
    id: "w-1",
    summary: "Waiting for CI checks",
    currentState: "polling",
    phaseLabel: "Watching PR",
    nextCheckAt: now + 120_000,
    expiresAt: now + 600_000,
  },
} as unknown as BoardTaskDetail;

const activity1: TaskActivityView[] = [
  {
    id: "ev-comment-1",
    kind: "comment",
    runId: null,
    actor: { kind: "agent", agentId: "ada" },
    body: "Initial analysis complete.",
    data: {},
    createdAt: minsAgo(5),
  },
];

function Fixture() {
  const mode = signal<"pane" | "docked">("pane");
  const selectedId = signal("task-1");
  const wakeCalls = signal(0);
  const retryCalls = signal(0);
  const calls = signal<string[]>([]);

  const host = createHost();
  host.state.update((prev) => ({
    ...prev,
    status: "open",
    targets: {
      tasks: {
        version: 1,
        revisions: {},
        sections: { list: [summary1, summary2] },
      },
      agents: {
        version: 1,
        revisions: {},
        sections: { list: [{ id: "ada", name: "Ada", status: "idle" }] },
      },
      "conversations.conv-1": {
        version: 1,
        revisions: {},
        sections: {
          info: { id: "conv-1", name: "Core", kind: "group" },
        },
      },
    },
  }));

  host.call = (async (plugin: string, op: string, args: unknown) => {
    calls.set([...calls(), `${plugin}.${op}`]);
    return { ok: true, args };
  }) as typeof host.call;

  host.wake = () => {
    wakeCalls.update((n) => n + 1);
  };
  host.retry = () => {
    retryCalls.update((n) => n + 1);
  };

  const setDetailReady = () => {
    host.disconnected.set(false);
    host.state.update((prev) => {
      const { "tasks.task-1": _drop, ...restMissing } = prev.missing;
      return {
        ...prev,
        status: "open",
        missing: restMissing,
        targets: {
          ...prev.targets,
          "tasks.task-1": {
            version: 1,
            revisions: {},
            sections: { task: detail1, activity: activity1 },
          },
        },
      };
    });
  };

  const setMissing = () => {
    host.disconnected.set(false);
    host.state.update((prev) => ({
      ...prev,
      status: "open",
      missing: { ...prev.missing, "tasks.task-1": true },
    }));
  };

  const setOffline = () => {
    host.disconnected.set(true);
    host.state.update((prev) => {
      const { "tasks.task-1": _drop, ...restMissing } = prev.missing;
      return {
        ...prev,
        status: "reconnecting",
        missing: restMissing,
      };
    });
  };

  const resetLoading = () => {
    host.disconnected.set(false);
    host.state.update((prev) => {
      const nextTargets = { ...prev.targets };
      delete nextTargets["tasks.task-1"];
      const { "tasks.task-1": _drop, ...restMissing } = prev.missing;
      return {
        ...prev,
        status: "open",
        targets: nextTargets,
        missing: restMissing,
      };
    });
  };

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light")}>
        <View style={{ flex: 1, minHeight: 0 }}>
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 8,
              padding: 8,
            }}
          >
            <Text
              testID="test-mode-docked"
              role="button"
              onPress={() => mode.set("docked")}
            >
              Mode Docked
            </Text>
            <Text
              testID="test-mode-pane"
              role="button"
              onPress={() => mode.set("pane")}
            >
              Mode Pane
            </Text>
            <Text
              testID="test-detail-ready"
              role="button"
              onPress={setDetailReady}
            >
              Detail Ready
            </Text>
            <Text
              testID="test-detail-missing"
              role="button"
              onPress={setMissing}
            >
              Detail Missing
            </Text>
            <Text
              testID="test-detail-offline"
              role="button"
              onPress={setOffline}
            >
              Detail Offline
            </Text>
            <Text
              testID="test-detail-reset"
              role="button"
              onPress={resetLoading}
            >
              Reset Loading
            </Text>
            <Text>{`wakes:${wakeCalls()} retries:${retryCalls()}`}</Text>
            <Text>{`calls:${calls().join(",")}`}</Text>
          </View>

          <If
            when={mode() === "pane"}
            else={
              <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
                <NextRightSidebar
                  tab="tasks"
                  onTabChange={() => {}}
                  conversationId="conv-1"
                  conversationName="Core"
                  isGroup
                  archived={false}
                  members={[]}
                  tasks={[summary1, summary2]}
                  artifacts={[]}
                  dockedTaskId={selectedId()}
                  onSelectTask={(id) => selectedId.set(id)}
                  onCreateTask={() => {}}
                  onOpenArtifact={() => {}}
                  onOpenCaptain={() => {}}
                />
              </View>
            }
          >
            <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
              <NextTaskDetailPane
                taskId={selectedId()}
                isBoard={false}
                onClose={() => {}}
                onOpenInChat={() => {}}
                onOpenModal={() => {}}
                onSelectTask={(id) => selectedId.set(id)}
              />
            </View>
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
