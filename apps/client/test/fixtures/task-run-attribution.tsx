import type { TaskActivityView, TaskRunView } from "@eta/client-contracts";
import { colorScheme, mount, signal, Text, View } from "nsh";
import { NextTaskTimeline } from "../../src/next/pages/tasks/task-thread";
import { TaskActivity } from "../../src/pages/tasks/activity";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const minsAgo = (m: number) => now - m * 60_000;

const system = { kind: "system" as const, agentId: null };
/** Made the task, and commented on it last. */
const ada = { kind: "agent" as const, agentId: "ada" };
/** Was assigned the task, and ran it. */
const bo = { kind: "agent" as const, agentId: "bo" };

const run: TaskRunView = {
  id: "run-1",
  agentId: null,
  status: "failed",
  queueReason: null,
  machineId: null,
  sessionId: "sess-1",
  continuesRunId: null,
  workspace: null,
  nudged: false,
  error: "Individual quota reached",
  createdAt: minsAgo(30),
  startedAt: minsAgo(30),
  finishedAt: minsAgo(2),
};

const entry = (
  id: string,
  kind: TaskActivityView["kind"],
  actor: TaskActivityView["actor"],
  createdAt: number,
  extra: Partial<TaskActivityView> = {},
): TaskActivityView => ({
  id,
  kind,
  runId: null,
  actor,
  body: null,
  data: {},
  createdAt,
  ...extra,
});

/**
 * The timeline of a task Ada made for Bo, whose run failed and blocked it. Ids carry the
 * scenario, so a timeline keyed by them is drawn afresh when the scenario changes.
 */
const timeline = (
  tag: string,
  runActor: TaskActivityView["actor"],
): TaskActivityView[] => [
  entry(`${tag}-created`, "created", ada, minsAgo(40), {
    data: { status: "todo" },
  }),
  entry(`${tag}-queued`, "run_queued", runActor, minsAgo(31), {
    runId: "run-1",
  }),
  entry(`${tag}-started`, "run_started", runActor, minsAgo(30), {
    runId: "run-1",
  }),
  entry(`${tag}-progress`, "status", system, minsAgo(30), {
    data: { from: "todo", to: "in_progress" },
  }),
  entry(`${tag}-comment`, "comment", ada, minsAgo(10), {
    body: "Any news on this?",
  }),
  entry(`${tag}-failed`, "run_failed", runActor, minsAgo(2), {
    runId: "run-1",
    body: "Individual quota reached",
  }),
  entry(`${tag}-blocked`, "status", runActor, minsAgo(2), {
    data: {
      from: "in_progress",
      to: "blocked",
      reason: "run_failed",
      runId: "run-1",
      error: "Individual quota reached",
    },
  }),
];

const scenarios = {
  /** A host of today: the run's events are written by the agent that works in the run. */
  today: {
    entries: timeline("today", bo),
    runs: [{ ...run, workingAgentId: "bo" }],
  },
  /** A host from before that: the system wrote the run's events and said nothing of who ran. */
  legacy: { entries: timeline("legacy", system), runs: [run] },
} as const;

const host = createHost({});
host.state.update((state) => ({
  ...state,
  status: "open",
  targets: {
    ...state.targets,
    agents: {
      version: 1,
      revisions: {},
      sections: {
        list: [
          { id: "ada", name: "Ada" },
          { id: "bo", name: "Bo" },
        ],
      },
    },
  },
}));

function App() {
  const mode = signal<"next" | "legacy">("next");
  const scenario = signal<"today" | "legacy">("today");
  const c = () => palette(colorScheme());
  const current = () => scenarios[scenario()];

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View
          style={{ flex: 1, backgroundColor: c().canvas, padding: 16, gap: 12 }}
        >
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View
              testID="switch-next"
              role="button"
              onPress={() => mode.set("next")}
            >
              <Text>Next UI</Text>
            </View>
            <View
              testID="switch-legacy"
              role="button"
              onPress={() => mode.set("legacy")}
            >
              <Text>Legacy UI</Text>
            </View>
            <View
              testID="scenario-today"
              role="button"
              onPress={() => scenario.set("today")}
            >
              <Text>Host of today</Text>
            </View>
            <View
              testID="scenario-legacy"
              role="button"
              onPress={() => scenario.set("legacy")}
            >
              <Text>Older host</Text>
            </View>
          </View>
          <If
            when={mode() === "next"}
            else={
              <View testID="legacy-timeline">
                <TaskActivity
                  entries={current().entries}
                  runs={[...current().runs]}
                  executorAgentId="bo"
                />
              </View>
            }
          >
            <View testID="next-timeline">
              <NextTaskTimeline
                entries={current().entries}
                runs={[...current().runs]}
                executorAgentId="bo"
              />
            </View>
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <App />);
