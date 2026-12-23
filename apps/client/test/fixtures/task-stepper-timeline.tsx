import type {
  ArtifactView,
  BoardTaskView,
  TaskActivityView,
  TaskRunView,
} from "@eta/client-contracts";
import { colorScheme, mount, signal, View } from "nsh";
import { NextTaskTimeline } from "../../src/next/pages/tasks/task-thread";
import { TaskActivity } from "../../src/pages/tasks/activity";
import { createHost, Host } from "../../src/services/host";
import { nextElevation, palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const minsAgo = (m: number) => now - m * 60_000;

const ada = { kind: "agent" as const, agentId: "ada" };
const user = { kind: "user" as const, agentId: null };
const system = { kind: "system" as const, agentId: null };

const runs: TaskRunView[] = [
  {
    id: "run-1",
    agentId: "ada",
    status: "completed",
    queueReason: null,
    machineId: null,
    sessionId: "sess-1",
    continuesRunId: null,
    workspace: null,
    nudged: false,
    error: null,
    createdAt: minsAgo(40),
    startedAt: minsAgo(40),
    finishedAt: minsAgo(20),
  },
];

const artifacts: ArtifactView[] = [
  {
    id: "art-1",
    title: "Stepper Spec",
    conversationId: null,
    taskId: "task-1",
    publisherAgentId: "ada",
    createdAt: minsAgo(37),
    updatedAt: minsAgo(37),
    versions: [
      {
        number: 1,
        kind: "html",
        viewer: "iframe",
        files: 1,
        bytes: 1024,
        size: 1024,
        createdAt: minsAgo(37),
        archiveUrl: "/artifacts/art-1/v1.zip",
        shareUrl: null,
        sharedAt: null,
      } as ArtifactView["versions"][number],
    ],
  },
];

const tasks = [
  {
    id: "task-dep",
    number: 99,
    title: "Card bubble variant",
    status: "done",
    createdBy: user,
    assigneeAgentId: "ada",
    conversationId: null,
    runStatus: null,
    comments: 0,
    createdAt: minsAgo(90),
    updatedAt: minsAgo(60),
  },
] as unknown as BoardTaskView[];

const entries: TaskActivityView[] = [
  // Segment 1: leading collapsed updates -> artifact -> watch parked -> watch woken (red) -> dependency
  {
    id: "e-status-1",
    kind: "status",
    runId: null,
    actor: user,
    body: null,
    data: { from: "todo", to: "in_progress" },
    createdAt: minsAgo(48),
  },
  {
    id: "e-title-1",
    kind: "title",
    runId: null,
    actor: user,
    body: null,
    data: { to: "Vertical stepper spine" },
    createdAt: minsAgo(45),
  },
  {
    id: "e-art-1",
    kind: "artifact",
    runId: null,
    actor: ada,
    body: null,
    data: { artifactId: "art-1", title: "Stepper Spec", version: 1 },
    createdAt: minsAgo(37),
  },
  {
    id: "e-watch-parked",
    kind: "watch",
    runId: "run-1",
    actor: system,
    body: null,
    data: {
      event: "parked",
      summary: "CI of PR #1696",
      state: "ci",
      mode: "declarative",
    },
    createdAt: minsAgo(35),
  },
  {
    id: "e-watch-red",
    kind: "watch",
    runId: "run-1",
    actor: system,
    body: null,
    data: {
      event: "woken",
      summary: "CI of PR #1696",
      state: "red",
      mode: "declarative",
      wokeExecutor: true,
    },
    createdAt: minsAgo(22),
  },
  {
    id: "e-dep-1",
    kind: "dependency",
    runId: null,
    actor: user,
    body: null,
    data: {
      action: "added",
      taskId: "task-dep",
      number: 99,
      title: "Card bubble variant",
    },
    createdAt: minsAgo(20),
  },
  // User comment breaks Segment 1 cleanly
  {
    id: "c-user",
    kind: "comment",
    runId: null,
    actor: user,
    body: "Please make sure the right-sidebar panel matches the task page.",
    data: {},
    createdAt: minsAgo(15),
  },
  // Segment 2: run_nudged (green) -> trailing collapsed updates
  {
    id: "e-nudge",
    kind: "run_nudged",
    runId: "run-1",
    actor: system,
    body: null,
    data: {},
    createdAt: minsAgo(10),
  },
  {
    id: "e-status-2",
    kind: "status",
    runId: null,
    actor: system,
    body: null,
    data: { from: "in_progress", to: "in_review" },
    createdAt: minsAgo(8),
  },
  {
    id: "e-done",
    kind: "run_completed",
    runId: "run-1",
    actor: system,
    body: null,
    data: {},
    createdAt: minsAgo(6),
  },
  // Agent comment breaks Segment 2 cleanly
  {
    id: "c-agent",
    kind: "comment",
    runId: null,
    actor: ada,
    body: "Updated both Colorful and Minimalist timelines.",
    data: {},
    createdAt: minsAgo(4),
  },
  // Segment 3: single run_failed node (both top and bottom rails transparent)
  {
    id: "e-failed",
    kind: "run_failed",
    runId: "run-1",
    actor: system,
    body: "Request timed out",
    data: {},
    createdAt: minsAgo(2),
  },
];

function Fixture() {
  const host = createHost();
  const mode = signal<"colorful" | "minimalist">("colorful");
  const bubbleVariant = signal<"surface" | "card">("surface");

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
      tasks: { version: 1, revisions: {}, sections: { list: tasks } },
      artifacts: { version: 1, revisions: {}, sections: { list: artifacts } },
    },
  }));

  const c = () => palette(colorScheme() === "dark" ? "dark" : "light");
  const el = () => nextElevation(c());

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View
          style={{
            width: 360,
            padding: 12,
            gap: 8,
            backgroundColor:
              mode() === "colorful" && bubbleVariant() === "card"
                ? el().recessed
                : el().canvas,
          }}
        >
          <View style={{ flexDirection: "row", gap: 4 }}>
            <View
              testID="test-ui-colorful"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => mode.set("colorful")}
            />
            <View
              testID="test-ui-minimalist"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => mode.set("minimalist")}
            />
            <View
              testID="test-bubble-surface"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => bubbleVariant.set("surface")}
            />
            <View
              testID="test-bubble-card"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => bubbleVariant.set("card")}
            />
          </View>
          <If
            when={mode() === "colorful"}
            else={
              <View testID="legacy-timeline">
                <TaskActivity
                  entries={entries}
                  runs={runs}
                  executorAgentId="ada"
                  onLog={() => {}}
                  onTask={() => {}}
                  onArtifact={() => {}}
                />
              </View>
            }
          >
            <NextTaskTimeline
              entries={entries}
              runs={runs}
              executorAgentId="ada"
              bubbleVariant={bubbleVariant()}
              compact
              onSelectTask={() => {}}
              onPreviewArtifact={() => {}}
              onInspectRun={() => {}}
            />
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
