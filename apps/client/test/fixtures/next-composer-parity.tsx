import type {
  AgentView,
  AttachmentView,
  BoardTaskDetail,
  BoardTaskView,
  ConversationSummary,
  MemberView,
  MessageView,
  ProjectView,
  TaskActivityView,
  TimelineSection,
} from "@eta/client-contracts";
import type { TextViewSelectionEvent } from "nsh/base";
import { mount, signal, Text, View } from "nsh";
import { NotificationHost } from "../../src/components/notifications";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { NextTasksTab } from "../../src/next/pages/chat/tasks-tab";
import { NextTaskDetailPane } from "../../src/next/pages/tasks/task-detail-pane";
import { MarkdownSelectionTestHook } from "../../src/next/ui";
import { createHost, Host } from "../../src/services/host";
import { grow, palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const minsAgo = (m: number) => now - m * 60_000;

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });

  const mode = signal<"chat" | "pane" | "docked">("pane");
  const selectedTaskId = signal("task-1");
  const deferUpload = signal(false);
  const failNextUpload = signal(false);
  const failNextComment = signal(false);
  const lastChatSend = signal("");
  const lastTaskComment = signal("");

  const uploaded = new Map<string, AttachmentView>();
  const pendingUploads: (() => void)[] = [];
  let fireReplySelection: ((event: TextViewSelectionEvent) => void) | undefined;

  const tasks: BoardTaskView[] = [
    {
      id: "task-1",
      number: 201,
      title: "Unify composers",
      status: "in_progress",
      createdBy: { kind: "user", agentId: null },
      assigneeAgentId: "ada",
      conversationId: "conv-1",
      runStatus: null,
      comments: 0,
      createdAt: minsAgo(20),
      updatedAt: minsAgo(1),
    } as unknown as BoardTaskView,
    {
      id: "task-2",
      number: 202,
      title: "Second task",
      status: "todo",
      createdBy: { kind: "user", agentId: null },
      assigneeAgentId: "bo",
      conversationId: "conv-1",
      runStatus: null,
      comments: 0,
      createdAt: minsAgo(15),
      updatedAt: minsAgo(5),
    } as unknown as BoardTaskView,
  ];

  const detail1: BoardTaskDetail = {
    ...tasks[0]!,
    description: "Verify EtaEditor parity.",
    projectId: "proj-1",
    runs: [],
    artifacts: [],
  } as unknown as BoardTaskDetail;

  const detail2: BoardTaskDetail = {
    ...tasks[1]!,
    description: "Draft switch target.",
    projectId: "proj-1",
    runs: [],
    artifacts: [],
  } as unknown as BoardTaskDetail;

  const agents: AgentView[] = [
    { id: "ada", name: "Ada" } as AgentView,
    { id: "bo", name: "Bo" } as AgentView,
    { id: "fable", name: "Fable" } as AgentView,
  ];

  const members: MemberView[] = [
    { agentId: "ada", sessionId: "s-ada", lastSeq: 1, status: "idle" },
    { agentId: "fable", sessionId: "s-fable", lastSeq: 2, status: "idle" },
    { agentId: "bo", sessionId: null, lastSeq: 2, status: "idle" },
  ];

  const fillerMessages: MessageView[] = Array.from({ length: 10 }, (_, i) => ({
    id: `m-fill-${i}`,
    conversationId: "conv-1",
    seq: i + 1,
    kind: "message",
    author: i % 2 === 0 ? "user" : "agent",
    agentId: i % 2 === 0 ? null : "ada",
    text: `History line ${i + 1}`,
    thinking: "",
    status: "done",
    revision: 0,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: minsAgo(30 - i),
    updatedAt: minsAgo(30 - i),
  }));

  const replyToQuote: MessageView = {
    id: "r-quote",
    conversationId: "conv-1",
    seq: 20,
    kind: "message",
    author: "agent",
    agentId: "fable",
    text: "Check **this** with @Fable now.",
    thinking: "",
    status: "done",
    revision: 0,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: minsAgo(1),
    updatedAt: minsAgo(1),
  };

  const conv1: ConversationSummary = {
    id: "conv-1",
    projectId: "proj-1",
    kind: "group",
    name: "Alpha",
    archived: false,
    stewardId: "ada",
    participants: members,
    lastSeq: 20,
    readSeq: 20,
    unread: 0,
    preview: "",
    lastMessageAt: now,
    createdAt: minsAgo(60),
    updatedAt: now,
  };

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: ["tasks", "tasks.attach", "tasks.commentRoute", "tasks.interrupt"],
    targets: {
      ...s.targets,
      agents: list(agents),
      projects: list([
        {
          id: "proj-1",
          name: "eta",
          path: "~/Developer/eta",
          machineId: "m-1",
          createdAt: minsAgo(60),
          updatedAt: now,
        } as ProjectView,
      ]),
      machines: list([
        { id: "m-1", name: "local", kind: "primary", status: "online" },
      ]),
      conversations: list([conv1]),
      "conversations.conv-1": {
        version: 1,
        revisions: {},
        sections: {
          info: {
            id: "conv-1",
            kind: "group",
            name: "Alpha",
            projectId: "proj-1",
            archived: false,
            stewardId: "ada",
          },
          members,
          timeline: {
            messages: [...fillerMessages, replyToQuote],
            held: [],
            hasMore: false,
          } satisfies TimelineSection,
        },
      },
      tasks: list(tasks),
      artifacts: list([]),
      "tasks.task-1": {
        version: 1,
        revisions: {},
        sections: { task: detail1, activity: [] as TaskActivityView[] },
      },
      "tasks.task-2": {
        version: 1,
        revisions: {},
        sections: { task: detail2, activity: [] as TaskActivityView[] },
      },
    },
  }));

  let seq = 21;
  host.call = (async (
    scope: string,
    method: string,
    params: Record<string, unknown>,
  ) => {
    if (method === "attach") {
      if (deferUpload()) {
        await new Promise<void>((resolve) => {
          pendingUploads.push(resolve);
        });
      }
      if (failNextUpload()) {
        failNextUpload.set(false);
        throw new Error("Upload interrupted");
      }
      const chunk = params as {
        uploadId: string;
        name: string;
        contentType?: string;
        data: string;
        last?: boolean;
      };
      const file: AttachmentView = {
        id: chunk.uploadId,
        name: chunk.name,
        contentType: chunk.contentType ?? "application/octet-stream",
        size: Buffer.from(chunk.data, "base64").byteLength,
      };
      uploaded.set(file.id, file);
      return { attachment: chunk.last ? file : null };
    }
    if (scope === "tasks" && method === "commentRoute") {
      const a = params as { mentions?: string[]; wake?: boolean };
      if (a.wake === false) {
        return {
          route: { reason: "quiet", quiet: "wake_off", recipients: [] },
        };
      }
      if (a.mentions?.length) {
        return {
          route: {
            reason: "mention",
            recipients: a.mentions.map((id) => ({
              agentId: id,
              kind: "mention",
            })),
          },
        };
      }
      return {
        route: {
          reason: "executor",
          recipients: [{ agentId: "ada", kind: "executor" }],
        },
      };
    }
    if (scope === "tasks" && method === "comment") {
      if (failNextComment()) {
        failNextComment.set(false);
        throw new Error("Simulated comment error");
      }
      lastTaskComment.set(JSON.stringify(params));
      return { ok: true };
    }
    if (scope === "conversations" && method === "send") {
      lastChatSend.set(JSON.stringify(params));
      const convId = String(params.conversationId);
      const clientId = String(params.clientId ?? `msg-${seq}`);
      const attachmentIds = Array.isArray(params.attachments)
        ? (params.attachments as string[])
        : [];
      const files = attachmentIds
        .map((id) => uploaded.get(id))
        .filter((f): f is AttachmentView => Boolean(f));
      const msg: MessageView = {
        id: clientId,
        conversationId: convId,
        seq: seq++,
        kind: "message",
        author: "user",
        agentId: null,
        text: String(params.text ?? ""),
        thinking: "",
        status: "done",
        revision: 0,
        mentions: (params.mentions as string[]) ?? [],
        rootMessageId: clientId,
        replyToId: null,
        data: {
          ...(Array.isArray(params.blocks) ? { blocks: params.blocks } : {}),
          ...(files.length ? { attachments: files } : {}),
        },
        createdAt: now + seq,
        updatedAt: now + seq,
      };
      host.state.update((s) => {
        const targetKey = `conversations.${convId}`;
        const prev = s.targets[targetKey];
        const tl = prev?.sections.timeline as TimelineSection | undefined;
        if (!prev || !tl) return s;
        return {
          ...s,
          targets: {
            ...s.targets,
            [targetKey]: {
              ...prev,
              sections: {
                ...prev.sections,
                timeline: { ...tl, messages: [...tl.messages, msg] },
              },
            },
          },
        };
      });
      return { message: msg };
    }
    if (scope === "projects" && method === "files") {
      return { files: ["README.md"] };
    }
    return {};
  }) as typeof host.call;

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light")}>
        <MarkdownSelectionTestHook.Provider
          value={(fire, text) => {
            if (text.includes("Check **this**")) fireReplySelection = fire;
          }}
        >
          <View style={{ ...grow }}>
            <View style={{ flexDirection: "row", gap: 4, padding: 4 }}>
              <View
                testID="test-mode-chat"
                role="button"
                style={{ width: 8, height: 8 }}
                onPress={() => mode.set("chat")}
              />
              <View
                testID="test-mode-pane"
                role="button"
                style={{ width: 8, height: 8 }}
                onPress={() => mode.set("pane")}
              />
              <View
                testID="test-mode-docked"
                role="button"
                style={{ width: 8, height: 8 }}
                onPress={() => mode.set("docked")}
              />
              <View
                testID="test-select-task-1"
                role="button"
                style={{ width: 8, height: 8 }}
                onPress={() => selectedTaskId.set("task-1")}
              />
              <View
                testID="test-select-task-2"
                role="button"
                style={{ width: 8, height: 8 }}
                onPress={() => selectedTaskId.set("task-2")}
              />
              <View
                testID="test-defer-upload"
                role="button"
                style={{ width: 8, height: 8 }}
                onPress={() => deferUpload.set(true)}
              />
              <View
                testID="test-finish-upload"
                role="button"
                style={{ width: 8, height: 8 }}
                onPress={() => {
                  deferUpload.set(false);
                  while (pendingUploads.length) pendingUploads.shift()!();
                }}
              />
              <View
                testID="test-fail-upload"
                role="button"
                style={{ width: 8, height: 8 }}
                onPress={() => failNextUpload.set(true)}
              />
              <View
                testID="test-fail-comment"
                role="button"
                style={{ width: 8, height: 8 }}
                onPress={() => failNextComment.set(true)}
              />
              <View
                testID="test-select-reply"
                role="button"
                style={{ width: 8, height: 8 }}
                onPress={() =>
                  fireReplySelection?.({
                    text: "this with now.",
                    start: 6,
                    dragging: false,
                    pageBounds: {
                      origin: { x: 100, y: 200 },
                      size: { width: 160, height: 24 },
                    },
                  })
                }
              />
              <Text>{`LAST_CHAT_SEND:${lastChatSend()}`}</Text>
              <Text>{`LAST_TASK_COMMENT:${lastTaskComment()}`}</Text>
            </View>
            <View style={{ flex: 1, minHeight: 0, flexDirection: "row" }}>
              <If
                when={mode() === "chat"}
                else={
                  <If
                    when={mode() === "pane"}
                    else={
                      <NextTasksTab
                        tasks={tasks}
                        dockedTaskId={selectedTaskId()}
                        onSelectTask={(id) => selectedTaskId.set(id)}
                        onCreateTask={() => {}}
                      />
                    }
                  >
                    <NextTaskDetailPane
                      taskId={selectedTaskId()}
                      isBoard={false}
                      onClose={() => {}}
                      onOpenInChat={() => {}}
                      onOpenModal={() => {}}
                      onSelectTask={(id) => selectedTaskId.set(id)}
                    />
                  </If>
                }
              >
                <NextChatPage
                  conversationId="conv-1"
                  onNavigateCaptain={() => {}}
                />
              </If>
            </View>
            <NotificationHost />
          </View>
        </MarkdownSelectionTestHook.Provider>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
