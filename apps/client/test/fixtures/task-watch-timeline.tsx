import type { TaskActivityView, TaskRunView } from "@eta/client-contracts";
import { colorScheme, mount, signal, Text, View } from "nsh";
import { NextTaskTimeline } from "../../src/next/pages/tasks/task-thread";
import { TaskActivity } from "../../src/pages/tasks/activity";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const minsAgo = (m: number) => now - m * 60_000;
const minsAhead = (m: number) => now + m * 60_000;

const system = { kind: "system" as const, agentId: null };
const ada = { kind: "agent" as const, agentId: "ada" };

const entries: TaskActivityView[] = [
  {
    id: "w-parked",
    kind: "watch",
    runId: "run-1",
    actor: system,
    body: null,
    data: {
      event: "parked",
      summary: "CI checks",
      state: "pending",
      mode: "declarative",
      phaseLabel: "running tests",
      expiresAt: minsAhead(15),
      wokeExecutor: false,
    },
    createdAt: minsAgo(10),
  },
  {
    id: "w-parked-event",
    kind: "watch",
    runId: "run-1",
    actor: system,
    body: null,
    data: {
      event: "parked",
      summary: "review feedback",
      state: "waiting",
      mode: "event",
      eventSummary: "a reply from Bea",
      expiresAt: minsAhead(30),
      wokeExecutor: false,
    },
    createdAt: minsAgo(9),
  },
  {
    id: "w-woken",
    kind: "watch",
    runId: "run-1",
    actor: system,
    body: null,
    data: {
      event: "woken",
      summary: "CI checks",
      state: "passed",
      mode: "declarative",
      wokeExecutor: true,
    },
    createdAt: minsAgo(8),
  },
  {
    id: "w-timed-out",
    kind: "watch",
    runId: "run-1",
    actor: system,
    body: null,
    data: {
      event: "timed_out",
      summary: "staging deploy",
      state: "building",
      mode: "esm",
      wokeExecutor: true,
    },
    createdAt: minsAgo(6),
  },
  {
    id: "w-blocked",
    kind: "watch",
    runId: "run-1",
    actor: system,
    body: null,
    data: {
      event: "blocked",
      summary: "approval gate",
      state: "pending",
      mode: "declarative",
      wokeExecutor: false,
    },
    createdAt: minsAgo(5),
  },
  {
    id: "w-failed",
    kind: "watch",
    runId: "run-1",
    actor: system,
    body: null,
    data: {
      event: "failed",
      summary: "health probe",
      state: "unknown",
      mode: "esm",
      failures: 3,
      error: "502 Bad Gateway",
      wokeExecutor: true,
    },
    createdAt: minsAgo(3),
  },
  {
    id: "w-cancelled",
    kind: "watch",
    runId: "run-1",
    actor: system,
    body: null,
    data: {
      event: "cancelled",
      summary: "PR merge",
      state: "open",
      mode: "declarative",
      wokeExecutor: true,
    },
    createdAt: minsAgo(1),
  },
];

const runs: TaskRunView[] = [];

const host = createHost({});

function App() {
  const mode = signal<"next" | "legacy">("next");
  const c = () => palette(colorScheme());

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View
          style={{
            flex: 1,
            backgroundColor: c().canvas,
            padding: 16,
            gap: 12,
          }}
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
          </View>
          <If
            when={mode() === "next"}
            else={
              <View testID="legacy-timeline">
                <TaskActivity
                  entries={entries}
                  runs={runs}
                  executorAgentId="ada"
                />
              </View>
            }
          >
            <View testID="next-timeline">
              <NextTaskTimeline
                entries={entries}
                runs={runs}
                executorAgentId="ada"
              />
            </View>
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <App />);
