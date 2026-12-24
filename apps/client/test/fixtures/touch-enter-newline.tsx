import type {
  AgentView,
  BoardTaskDetail,
  MemberView,
  MessageView,
  TaskActivityView,
} from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import { mount, signal, Storage, Text, View, windowSize } from "nsh";
import { NotificationHost } from "../../src/components/notifications";
import { NextComposer } from "../../src/next/pages/chat/composer";
import { NextInsertTrigger } from "../../src/next/pages/chat/insert-message";
import { NextTaskCommentBox } from "../../src/next/pages/tasks/task-comment-box";
import { Composer } from "../../src/pages/chat/composer";
import { resumeComposerOutbox } from "../../src/pages/chat/composer-draft";
import { InsertMessage } from "../../src/pages/chat/insert-message";
import { TaskDetail } from "../../src/pages/tasks/task-detail";
import { createHost, Host } from "../../src/services/host";
import { grow, palette, Palette } from "../../src/shared/theme";

const now = Date.UTC(2026, 11, 24, 9, 0);

function layoutOf(width: number): Layout {
  return width >= 1200 ? "desktop" : width >= 700 ? "tablet" : "phone";
}

function applyPointerMock(pointer: string | null) {
  if (pointer !== "coarse" && pointer !== "fine") return;
  (
    globalThis as {
      matchMedia?: (query: string) => { matches: boolean };
    }
  ).matchMedia = (query: string) => ({
    matches:
      query === "(pointer: coarse)"
        ? pointer === "coarse"
        : query === "(hover: hover)"
          ? pointer === "fine"
          : false,
  });
}

function Fixture(props: { ui: "next" | "legacy"; mode: string }) {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });

  const mode = signal<"chat" | "comment" | "insert">(
    props.mode === "comment" || props.mode === "insert" ? props.mode : "chat",
  );
  const insertOpen = signal(false);
  const sentChat = signal<string[]>([]);
  const sentComments = signal<string[]>([]);
  const sentInserts = signal<string[]>([]);

  const agents: AgentView[] = [{ id: "ada", name: "Ada" } as AgentView];
  const members: MemberView[] = [
    { agentId: "ada", sessionId: "s-ada", lastSeq: 1, status: "working" },
  ];
  const task: BoardTaskDetail = {
    id: "t2",
    number: 2,
    title: "Touch keyboard task",
    status: "in_review",
    createdBy: { kind: "agent", agentId: "ada" },
    assigneeAgentId: "ada",
    conversationId: "conv-1",
    runStatus: null,
    comments: 0,
    createdAt: now,
    updatedAt: now,
    description: "Check Enter key behavior.",
    artifacts: [],
    projectId: "proj-1",
    workspace: {
      mode: "local",
      base: { kind: "head" },
      path: null,
      branch: null,
    },
    originConversationId: "conv-1",
    runs: [],
  } as unknown as BoardTaskDetail;

  const activeMessage: MessageView = {
    id: "m-active",
    conversationId: "conv-1",
    seq: 1,
    kind: "message",
    author: "user",
    agentId: null,
    text: "Working on this",
    thinking: "",
    status: "done",
    revision: 0,
    mentions: ["ada"],
    rootMessageId: null,
    replyToId: null,
    data: { woke: ["ada"] },
    createdAt: now,
    updatedAt: now,
  };

  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: ["tasks", "tasks.attach", "tasks.commentRoute"],
    targets: {
      ...state.targets,
      agents: { version: 1, revisions: {}, sections: { list: agents } },
      projects: {
        version: 1,
        revisions: {},
        sections: {
          list: [
            {
              id: "proj-1",
              name: "eta",
              path: "~/eta",
              machineId: "m-1",
              createdAt: now,
              updatedAt: now,
            },
          ],
        },
      },
      tasks: { version: 1, revisions: {}, sections: { list: [task] } },
      "tasks.t2": {
        version: 1,
        revisions: {},
        sections: { task, activity: [] as TaskActivityView[] },
      },
      "conversations.conv-1": {
        version: 1,
        revisions: {},
        sections: {
          members,
          timeline: { messages: [activeMessage], held: [], hasMore: false },
        },
      },
    },
  }));

  host.call = (async (
    scope: string,
    method: string,
    args: Record<string, unknown>,
  ) => {
    if (scope === "conversations" && method === "skills") {
      return { skills: [] };
    }
    if (scope === "projects" && method === "files") {
      return { files: ["README.md"] };
    }
    if (scope === "conversations" && method === "send") {
      if (args.mode === "steer") {
        sentInserts.set([
          ...sentInserts(),
          JSON.stringify({ text: args.text, into: args.into }),
        ]);
      } else {
        sentChat.set([
          ...sentChat(),
          JSON.stringify({ text: args.text, mentions: args.mentions ?? [] }),
        ]);
      }
      return {
        message: {
          ...activeMessage,
          id: String(args.clientId ?? `m-${Date.now()}`),
          text: String(args.text ?? ""),
          data: { into: args.into },
        },
      };
    }
    if (scope === "tasks" && method === "commentRoute") {
      return {
        route: {
          reason: "executor",
          recipients: [{ agentId: "ada", kind: "executor" }],
        },
      };
    }
    if (scope === "tasks" && method === "comment") {
      sentComments.set([
        ...sentComments(),
        JSON.stringify({ text: args.body }),
      ]);
      return { task, activity: { id: "c1", body: args.body } };
    }
    return {};
  }) as typeof host.call;

  resumeComposerOutbox(host);
  const phone = () => windowSize().width < 600;
  const noop = () => {};

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light")}>
        <View style={{ ...grow, padding: 8, gap: 8 }}>
          <View style={{ flexDirection: "row", gap: 4 }}>
            <View
              testID="mode-chat"
              role="button"
              accessibilityLabel="Mode chat"
              style={{ padding: 4 }}
              onPress={() => {
                insertOpen.set(false);
                mode.set("chat");
              }}
            >
              <Text>chat</Text>
            </View>
            <View
              testID="mode-comment"
              role="button"
              accessibilityLabel="Mode comment"
              style={{ padding: 4 }}
              onPress={() => {
                insertOpen.set(false);
                mode.set("comment");
              }}
            >
              <Text>comment</Text>
            </View>
            <View
              testID="mode-insert"
              role="button"
              accessibilityLabel="Mode insert"
              style={{ padding: 4 }}
              onPress={() => mode.set("insert")}
            >
              <Text>insert</Text>
            </View>
          </View>
          <Text>{`SENT_CHAT:${sentChat().join("|")}`}</Text>
          <Text>{`SENT_COMMENT:${sentComments().join("|")}`}</Text>
          <Text>{`SENT_INSERT:${sentInserts().join("|")}`}</Text>
          <View style={{ flex: 1, minHeight: 0, justifyContent: "flex-end" }}>
            <If when={mode() === "chat"}>
              <If
                when={props.ui === "next"}
                else={
                  <Composer
                    id="conv-1"
                    name="Alpha"
                    members={members}
                    group
                    phone={phone()}
                    tablet={windowSize().width >= 600 && !phone()}
                    writing
                    projectId="proj-1"
                    held={[]}
                  />
                }
              >
                <NextComposer
                  conversationId="conv-1"
                  name="Alpha"
                  members={members}
                  group
                  projectId="proj-1"
                  writing
                  held={[]}
                />
              </If>
            </If>
            <If when={mode() === "comment"}>
              <If
                when={props.ui === "next"}
                else={
                  <TaskDetail
                    id="t2"
                    layout={layoutOf(windowSize().width)}
                    onClose={noop}
                    onTask={noop}
                  />
                }
              >
                <NextTaskCommentBox
                  taskId="t2"
                  task={task}
                  activity={[]}
                  assigneeName="Ada"
                />
              </If>
            </If>
            <If when={mode() === "insert"}>
              <If
                when={props.ui === "next"}
                else={
                  <InsertMessage
                    message={activeMessage}
                    recipients={() => ["ada"]}
                    initialRecipients={["ada"]}
                    phone={phone()}
                    onClose={noop}
                    onLate={noop}
                  />
                }
              >
                <View style={{ alignSelf: "flex-start" }}>
                  <NextInsertTrigger
                    message={activeMessage}
                    recipients={["ada"]}
                    open={insertOpen()}
                    align="start"
                    onOpen={() => insertOpen.set(true)}
                    onClose={() => insertOpen.set(false)}
                  />
                </View>
              </If>
            </If>
          </View>
          <NotificationHost />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

void Promise.all([
  Storage.getItem("ui"),
  Storage.getItem("pointer"),
  Storage.getItem("mode"),
]).then(([ui, pointer, mode]) => {
  applyPointerMock(pointer);
  mount(() => (
    <Fixture ui={ui === "next" ? "next" : "legacy"} mode={mode ?? "chat"} />
  ));
});
