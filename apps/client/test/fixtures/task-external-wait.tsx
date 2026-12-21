import type {
  BoardTaskDetail,
  TaskRunView,
  TaskWatchDetailView,
  TaskWatchSummaryView,
} from "@eta/client-contracts";
import { mount, signal, View, windowSize } from "nsh";
import { PanelTask } from "../../src/pages/chat/panel-task";
import { Tasks } from "../../src/pages/tasks/tasks";
import { TaskDetail } from "../../src/pages/tasks/task-detail";
import { createHost, Host } from "../../src/services/host";

const now = Date.now();
const start = now - 5 * 60_000;

const ada = { kind: "agent" as const, agentId: "ada" };

const summary: TaskWatchSummaryView = {
  id: "w1",
  summary: "PR #1339 CI checks",
  currentState: "ci_running",
  phaseLabel: "Waiting for CI",
  nextCheckAt: now + 3 * 60_000,
  expiresAt: now + 55 * 60_000,
  consecutiveFailures: 0,
  lastError: null,
  link: {
    label: "PR #1339 CI",
    url: "https://github.com/0xfe-project/eta/pull/1339/checks",
  },
};

const detail = (
  status: TaskWatchDetailView["status"],
): TaskWatchDetailView => ({
  ...summary,
  mode: "declarative",
  status,
  handoff: "HANDOFF: merge or fix failing check once CI finishes.",
  history: [
    {
      from: "queued",
      to: "ci_running",
      label: "CI started",
      at: start + 60_000,
    },
  ],
  lastEffects: [
    {
      name: "probe.github_pr",
      status: "ok",
      ms: 142,
      detail: "0xfe-project/eta#1339",
    },
  ],
  lastProbeSummary: "PR #1339 (open) · 2 pass, 1 pending",
  createdAt: start,
  updatedAt: now - 30_000,
  finishedAt: status === "active" ? null : now,
});

const completedRun: TaskRunView = {
  id: "r1",
  agentId: null,
  status: "completed",
  queueReason: null,
  machineId: null,
  sessionId: "s1",
  continuesRunId: null,
  workspace: null,
  nudged: false,
  error: null,
  createdAt: start,
  startedAt: start,
  finishedAt: start + 30_000,
};

const runningRun: TaskRunView = {
  ...completedRun,
  id: "r2",
  status: "running",
  finishedAt: null,
};

const makeTask = (cancelled: boolean): BoardTaskDetail => ({
  id: "t1",
  number: 798,
  title: "Ship external wait UI",
  status: "in_progress",
  createdBy: ada,
  assigneeAgentId: "ada",
  conversationId: "group",
  runStatus: cancelled ? "running" : "completed",
  runStartedAt: start,
  ...(cancelled ? {} : { activeWatch: summary }),
  watchDetail: detail(cancelled ? "cancelled" : "active"),
  comments: 1,
  createdAt: start,
  updatedAt: start,
  description: "Show external waits on board cards and task detail.",
  artifacts: [],
  projectId: null,
  workspace: {
    mode: "local",
    base: null,
    path: null,
    branch: null,
  },
  originConversationId: "group",
  runs: cancelled ? [completedRun, runningRun] : [completedRun],
});

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  const cancelled = signal(false);
  const openId = signal<string | undefined>(undefined);
  const panelMode = signal(false);

  const seed = () => {
    const task = makeTask(cancelled());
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
          sections: { list: [task], archived: [] },
        },
        "tasks.t1": {
          version: 1,
          revisions: {},
          sections: { task, activity: [] },
        },
      },
    }));
  };
  seed();

  host.call = async <T,>(_target: string, action: string) => {
    if (action === "cancelWatch") {
      cancelled.set(true);
      seed();
      return { task: makeTask(true) } as T;
    }
    return undefined as T;
  };

  const layout = () =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1200
        ? "tablet"
        : "desktop";

  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <If
          when={panelMode()}
          else={
            <If
              when={openId()}
              else={
                <>
                  <View
                    testID="test-open-panel-task"
                    role="button"
                    onPress={() => panelMode.set(true)}
                    style={{ width: 1, height: 1 }}
                  />
                  <Tasks
                    layout={layout()}
                    onOpen={(id) => openId.set(id)}
                    onCreate={() => {}}
                  />
                </>
              }
            >
              {(id) => (
                <TaskDetail
                  id={id()}
                  layout={layout()}
                  onClose={() => openId.set(undefined)}
                  onTask={(next) => openId.set(next)}
                />
              )}
            </If>
          }
        >
          <View style={{ width: 360, height: 760 }}>
            <PanelTask
              id="t1"
              layout={layout()}
              onClose={() => panelMode.set(false)}
              onTask={() => {}}
              onArtifact={() => {}}
            />
          </View>
        </If>
      </View>
    </Host.Provider>
  );
}

mount(Fixture);
