import type {
  ArtifactView,
  BoardTaskDetail,
  BoardTaskView,
  MessageView,
  TaskActivityView,
} from "@eta/client-contracts";
import { colorScheme, mount, signal, Text, View } from "nsh";
import { NextMessageStream } from "../../src/next/pages/chat/message-stream";
import { NextTasksTab } from "../../src/next/pages/chat/tasks-tab";
import { NextInboxPreview } from "../../src/next/pages/inbox/inbox-preview";
import { NextTaskDetailModal } from "../../src/next/pages/tasks/task-detail-modal";
import { NextTaskDetailPane } from "../../src/next/pages/tasks/task-detail-pane";
import { ArtifactPreviewModal } from "../../src/next/ui/artifact-preview-modal";
import { NextMarkdown } from "../../src/next/ui/markdown";
import { Message } from "../../src/pages/chat/message";
import { TaskDetail } from "../../src/pages/tasks/task-detail";
import { createHost, Host } from "../../src/services/host";
import { shareAvailable } from "../../src/shared/system-share";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();

const userMessage: MessageView = {
  id: "m-user",
  conversationId: "conv-1",
  seq: 1,
  author: "user",
  agentId: null,
  kind: "message",
  text: "Please check the release notes.",
  thinking: "",
  status: "done",
  replyToId: null,
  mentions: [],
  data: {},
  revision: 0,
  rootMessageId: null,
  createdAt: now - 10_000,
  updatedAt: now - 10_000,
};

const agentMessage: MessageView = {
  id: "m-agent",
  conversationId: "conv-1",
  seq: 2,
  author: "agent",
  agentId: "ada",
  kind: "message",
  text: "Here is the summary:\n\n```ts\nexport const answer = 42;\n```",
  thinking: "",
  status: "done",
  replyToId: "m-user",
  mentions: [],
  data: {},
  revision: 0,
  rootMessageId: "m-user",
  createdAt: now - 5_000,
  updatedAt: now - 5_000,
};

const prUrl = "https://github.com/0xfe-project/eta/pull/1180";

const taskSummary: BoardTaskView = {
  id: "task-1",
  number: 1180,
  title: "Expand native Share sheet",
  status: "in_review",
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: "ada",
  conversationId: "conv-1",
  runStatus: null,
  comments: 1,
  createdAt: now - 60_000,
  updatedAt: now - 5_000,
} as unknown as BoardTaskView;

const taskDetail: BoardTaskDetail = {
  ...taskSummary,
  description: "Add native Share support across messages, code, and tasks.",
  projectId: "proj-1",
  workspace: { mode: "local", path: null, branch: null },
  runs: [],
  artifacts: [],
  pullRequests: [
    {
      url: prUrl,
      repo: "0xfe-project/eta",
      number: 1180,
      title: "Expand native Share sheet",
      state: "open",
      source: "workspace",
    },
  ],
} as unknown as BoardTaskDetail;

const taskActivity: TaskActivityView[] = [
  {
    id: "act-1",
    kind: "comment",
    actor: { kind: "agent", agentId: "ada" },
    body: `Implemented native share sheet support.\nPR: ${prUrl}`,
    runId: null,
    data: {},
    createdAt: now - 10_000,
  },
];

const sharedArtifact: ArtifactView = {
  id: "art-1",
  title: "Release Report",
  conversationId: "conv-1",
  taskId: "task-1",
  publisherAgentId: "ada",
  createdAt: now - 10_000,
  updatedAt: now,
  versions: [
    {
      number: 2,
      kind: "html",
      viewer: "iframe",
      files: 1,
      bytes: 512,
      size: 512,
      createdAt: now,
      archiveUrl: "/artifacts/art-1/2/archive.zip",
      shareUrl: "/share/tok-123/",
      sharedAt: now,
    },
  ],
};

function ModeButton(props: { id: string; label: string; onPress: () => void }) {
  return (
    <View
      testID={props.id}
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={{ paddingHorizontal: 4, paddingVertical: 2 }}
    >
      <Text style={{ fontSize: 10 }}>{props.label}</Text>
    </View>
  );
}

type Mode =
  | "chat-next"
  | "chat-legacy"
  | "code"
  | "task-docked"
  | "task-pane"
  | "task-modal"
  | "task-legacy"
  | "inbox"
  | "artifact";

function Fixture() {
  const host = createHost();
  const mode = signal<Mode>("chat-next");
  const probeState = signal("unprobed");

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      agents: {
        version: 1,
        revisions: {},
        sections: { list: [{ id: "ada", name: "Ada" }] },
      },
      conversations: {
        version: 1,
        revisions: {},
        sections: {
          list: [
            {
              id: "conv-1",
              projectId: "proj-1",
              kind: "group",
              name: "eta",
              archived: false,
              stewardId: "ada",
              participants: [
                {
                  agentId: "ada",
                  sessionId: "s-1",
                  lastSeq: 2,
                  status: "idle",
                },
              ],
              lastSeq: 2,
              readSeq: 2,
              unread: 0,
              preview: "",
              lastMessageAt: now,
              createdAt: now,
              updatedAt: now,
            },
          ],
        },
      },
      tasks: { version: 1, revisions: {}, sections: { list: [taskSummary] } },
      "tasks.task-1": {
        version: 1,
        revisions: {},
        sections: { task: taskDetail, activity: taskActivity },
      },
      artifacts: {
        version: 1,
        revisions: {},
        sections: { list: [sharedArtifact] },
      },
    },
  }));
  host.address.set({ origin: "http://host.test", local: true });
  host.call = async <T,>(target: string, method: string): Promise<T> => {
    if (target === "artifacts" && method === "preview") {
      return { url: "/preview/cap-1/files/index.html" } as T;
    }
    return {} as T;
  };

  const c = () => palette(colorScheme() === "dark" ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ width: 960, height: 760, backgroundColor: c().canvas }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
            <ModeButton
              id="probe-share-available"
              label="Probe share"
              onPress={() => {
                void shareAvailable().then((ok) =>
                  probeState.set(ok ? "available" : "unavailable"),
                );
              }}
            />
            <Text testID="probe-share-state">{probeState()}</Text>
            <ModeButton
              id="mode-chat-next"
              label="chat-next"
              onPress={() => mode.set("chat-next")}
            />
            <ModeButton
              id="mode-chat-legacy"
              label="chat-legacy"
              onPress={() => mode.set("chat-legacy")}
            />
            <ModeButton
              id="mode-code"
              label="code"
              onPress={() => mode.set("code")}
            />
            <ModeButton
              id="mode-task-docked"
              label="task-docked"
              onPress={() => mode.set("task-docked")}
            />
            <ModeButton
              id="mode-task-pane"
              label="task-pane"
              onPress={() => mode.set("task-pane")}
            />
            <ModeButton
              id="mode-task-modal"
              label="task-modal"
              onPress={() => mode.set("task-modal")}
            />
            <ModeButton
              id="mode-task-legacy"
              label="task-legacy"
              onPress={() => mode.set("task-legacy")}
            />
            <ModeButton
              id="mode-inbox"
              label="inbox"
              onPress={() => mode.set("inbox")}
            />
            <ModeButton
              id="mode-artifact"
              label="artifact"
              onPress={() => mode.set("artifact")}
            />
          </View>
          <View style={{ flex: 1, minHeight: 0 }}>
            <If when={mode() === "chat-next"}>
              <NextMessageStream
                conversationId="conv-1"
                messages={[userMessage, agentMessage]}
                members={[
                  {
                    agentId: "ada",
                    sessionId: "s-1",
                    status: "idle",
                    lastSeq: 2,
                  },
                ]}
                onOpenArtifact={() => {}}
                onOpenTask={() => {}}
              />
            </If>
            <If when={mode() === "chat-legacy"}>
              <View>
                <Message
                  item={userMessage}
                  additions={[]}
                  canInsert={false}
                  onInsert={() => {}}
                  phone={false}
                  members={[]}
                  onArtifact={() => {}}
                  onWidgetDraft={() => {}}
                  onTask={() => {}}
                  onReadDraft={() => {}}
                  registerAction={() => () => {}}
                />
                <Message
                  item={agentMessage}
                  additions={[]}
                  canInsert={false}
                  onInsert={() => {}}
                  phone={false}
                  members={[
                    {
                      agentId: "ada",
                      sessionId: "s-1",
                      status: "idle",
                      lastSeq: 2,
                    },
                  ]}
                  onArtifact={() => {}}
                  onWidgetDraft={() => {}}
                  onTask={() => {}}
                  onReadDraft={() => {}}
                  registerAction={() => () => {}}
                />
              </View>
            </If>
            <If when={mode() === "code"}>
              <NextMarkdown
                text={{
                  text: "```ts\nexport const answer = 42;\n```",
                }}
              />
            </If>
            <If when={mode() === "task-docked"}>
              <View style={{ width: 320, flex: 1 }}>
                <NextTasksTab
                  tasks={[taskSummary]}
                  dockedTaskId="task-1"
                  onSelectTask={() => {}}
                  onCreateTask={() => {}}
                />
              </View>
            </If>
            <If when={mode() === "task-pane"}>
              <View style={{ flex: 1, flexDirection: "row" }}>
                <NextTaskDetailPane
                  taskId="task-1"
                  isBoard={false}
                  onClose={() => {}}
                  onOpenInChat={() => {}}
                  onOpenModal={() => {}}
                />
              </View>
            </If>
            <If when={mode() === "task-modal"}>
              <NextTaskDetailModal
                taskId="task-1"
                onClose={() => mode.set("chat-next")}
                onOpenInChat={() => {}}
              />
            </If>
            <If when={mode() === "task-legacy"}>
              <TaskDetail
                id="task-1"
                layout="desktop"
                onClose={() => {}}
                onTask={() => {}}
              />
            </If>
            <If when={mode() === "inbox"}>
              <NextInboxPreview
                item={{
                  id: "t:task-1",
                  group: "task",
                  variant: "review",
                  timestamp: now,
                  agentId: "ada",
                  conversationId: "conv-1",
                  taskId: "task-1",
                  routineId: null,
                  task: taskSummary,
                }}
                onOpenTarget={() => {}}
                onOpenTaskPage={() => {}}
                onOpenRoutines={() => {}}
              />
            </If>
            <If when={mode() === "artifact"}>
              <ArtifactPreviewModal
                artifact={sharedArtifact}
                version={2}
                onClose={() => {}}
              />
            </If>
          </View>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
