import type {
  BoardTaskView,
  ConversationSummary,
  MachineView,
  ProjectView,
} from "@eta/client-contracts";
import type { AnimatedValue } from "nsh";
import { mount, signal, Text, View } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { NextNewConversation } from "../../src/next/pages/chat/new-conversation";
import { NextTasksTab } from "../../src/next/pages/chat/tasks-tab";
import { CreateTaskModal } from "../../src/next/pages/tasks/create-task-modal";
import { NextTasksPage } from "../../src/next/pages/tasks/tasks-page";
import { createHost, Host } from "../../src/services/host";
import { dialogPresence, passing } from "../../src/shared/motion";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();

const machine: MachineView = {
  id: "m-local",
  name: "Local Mac",
  kind: "primary",
  os: "darwin",
  home: "/Users/demo",
  status: "online",
  lastSeenAt: now,
  createdAt: now,
} as unknown as MachineView;

const project: ProjectView = {
  id: "proj-eta",
  machineId: "m-local",
  name: "eta",
  path: "/Users/demo/Developer/eta",
  display: "~/Developer/eta",
  kind: "project",
  archived: false,
  createdAt: now,
  updatedAt: now,
} as unknown as ProjectView;

const group: ConversationSummary = {
  id: "grp-1",
  projectId: "proj-eta",
  kind: "group",
  name: "Core",
  archived: false,
  stewardId: "ada",
  participants: [
    { agentId: "ada", sessionId: null, lastSeq: 0, status: "idle" },
  ],
  lastSeq: 0,
  readSeq: 0,
  unread: 0,
  preview: "",
  lastMessageAt: null,
  createdAt: now,
  updatedAt: now,
} as unknown as ConversationSummary;

const task: BoardTaskView = {
  id: "task-1",
  number: 42,
  title: "Fix backdrop flash",
  status: "todo",
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: "ada",
  conversationId: "grp-1",
  runStatus: null,
  comments: 0,
  createdAt: now,
  updatedAt: now,
} as unknown as BoardTaskView;

const list = (entries: unknown[]) => ({
  version: 1,
  revisions: {},
  sections: { list: entries },
});

function MotionProbe() {
  const presence = dialogPresence("below", "window", true);
  const fade = passing();
  const scrimInit = signal("pending");
  const panelInit = signal("pending");
  const passingInit = signal("pending");

  const scrimOp = presence.scrim().opacity as AnimatedValue | undefined;
  const panelOp = presence.panel().opacity as AnimatedValue | undefined;
  if (scrimOp && typeof scrimOp.getValue === "function") {
    void scrimOp.getValue().then((v) => scrimInit.set(String(v)));
  } else {
    scrimInit.set(String(scrimOp ?? "none"));
  }
  if (panelOp && typeof panelOp.getValue === "function") {
    void panelOp.getValue().then((v) => panelInit.set(String(v)));
  } else {
    panelInit.set(String(panelOp ?? "none"));
  }

  void fade.play({
    keyframes: { opacity: [0, 1] },
    duration: 150,
    easing: [0.32, 0.72, 0, 1],
  });
  const fadeOp = fade.style().opacity as AnimatedValue | undefined;
  if (fadeOp && typeof fadeOp.getValue === "function") {
    void fadeOp.getValue().then((v) => passingInit.set(String(v)));
  } else {
    passingInit.set(String(fadeOp ?? "none"));
  }

  return (
    <View style={{ padding: 12, gap: 4 }}>
      <Text testID="probe-scrim-init">{`scrimInit:${scrimInit()}`}</Text>
      <Text testID="probe-panel-init">{`panelInit:${panelInit()}`}</Text>
      <Text testID="probe-passing-init">{`passingInit:${passingInit()}`}</Text>
    </View>
  );
}

function Fixture() {
  const host = createHost();
  const dark = signal(false);
  const showGroup = signal(false);
  const showTask = signal(false);
  const showDocked = signal(false);
  const createdCount = signal(0);
  const showMotionProbe = signal(false);

  host.address.set({ origin: "http://example.invalid" });
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: [
      "places.capabilities",
      "places.search",
      "places.list",
      "conversations.create",
      "tasks.create",
    ],
    targets: {
      ...state.targets,
      agents: list([{ id: "ada", name: "Ada" }]),
      machines: list([machine]),
      projects: list([project]),
      conversations: list([group]),
      tasks: list([task]),
      places: {
        version: 1,
        revisions: {},
        sections: {
          recent: [
            {
              machineId: "m-local",
              path: "/Users/demo/Developer/eta",
              display: "~/Developer/eta",
              projectId: "proj-eta",
              name: "eta",
              lastUsedAt: now,
            },
          ],
          clones: [],
        },
      },
    },
  }));
  host.call = (async (target: string, action: string) => {
    if (target === "places" && action === "capabilities") {
      return {
        flavor: "posix",
        mkdir: true,
        gh: "none",
        cloneParent: {
          path: "/Users/demo/Developer",
          display: "~/Developer",
        },
      };
    }
    if (target === "places" && action === "search") {
      return {
        matches: [
          {
            id: "eta",
            name: "eta",
            path: "/Users/demo/Developer/eta",
            display: "~/Developer/eta",
            projectId: "proj-eta",
            git: true,
          },
        ],
        truncated: false,
      };
    }
    if (target === "tasks" && action === "create") {
      createdCount.update((n) => n + 1);
      return { tasks: [{ id: "made" }] };
    }
    if (target === "tasks" && action === "workspaceFor") {
      return { mode: "worktree" };
    }
    return {};
  }) as typeof host.call;

  return (
    <Host.Provider value={host}>
      <EtaQueryProvider host={host}>
        <Palette.Provider value={() => palette(dark() ? "dark" : "light")}>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
              <View
                testID="fixture-toggle-theme"
                role="button"
                onPress={() => dark.set(!dark())}
              >
                <Text>{dark() ? "theme:dark" : "theme:light"}</Text>
              </View>
              <View
                testID="fixture-open-group"
                role="button"
                onPress={() => showGroup.set(true)}
              >
                <Text>Open Group</Text>
              </View>
              <View
                testID="fixture-open-task"
                role="button"
                onPress={() => showTask.set(true)}
              >
                <Text>Open Task</Text>
              </View>
              <View
                testID="fixture-open-docked"
                role="button"
                onPress={() => showDocked.set(!showDocked())}
              >
                <Text>Toggle Docked</Text>
              </View>
              <View
                testID="fixture-run-motion-probe"
                role="button"
                onPress={() => showMotionProbe.set(true)}
              >
                <Text>Run Motion Probe</Text>
              </View>
              <Text testID="fixture-created">{`created:${createdCount()}`}</Text>
            </View>

            <If when={showMotionProbe()}>
              <MotionProbe />
            </If>

            <If when={showDocked()}>
              <View style={{ width: 292, flex: 1 }}>
                <NextTasksTab
                  tasks={[task]}
                  dockedTaskId="task-1"
                  onSelectTask={() => {}}
                  onCreateTask={() => showTask.set(true)}
                />
              </View>
            </If>

            <If when={!showDocked()}>
              <NextTasksPage
                conversationId="grp-1"
                onOpenTaskInChat={() => {}}
              />
            </If>

            <If when={showGroup()}>
              <NextNewConversation
                onOpen={() => showGroup.set(false)}
                onClose={() => showGroup.set(false)}
              />
            </If>

            <If when={showTask()}>
              <CreateTaskModal
                initialConversationId="grp-1"
                onClose={() => showTask.set(false)}
                onCreated={() => showTask.set(false)}
              />
            </If>
          </View>
        </Palette.Provider>
      </EtaQueryProvider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
