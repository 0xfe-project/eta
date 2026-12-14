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
} from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { setActiveIconVariant } from "../../src/app/appearance-preferences";
import { NotificationHost } from "../../src/components/notifications";
import { NextComposer } from "../../src/next/pages/chat/composer";
import { NextInsertTrigger } from "../../src/next/pages/chat/insert-message";
import { NextTaskCommentBox } from "../../src/next/pages/tasks/task-comment-box";
import { Composer } from "../../src/pages/chat/composer";
import { createHost, Host } from "../../src/services/host";
import { grow, palette, Palette } from "../../src/shared/theme";

const now = Date.now();

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });

  const mode = signal<
    "next-chat" | "legacy-chat" | "next-task" | "next-insert"
  >("next-chat");
  const scheme = signal<"light" | "dark">("light");
  const insertOpen = signal(false);
  const deferUpload = signal(false);
  const failNextUpload = signal(false);
  const pendingUploads: (() => void)[] = [];

  const agents: AgentView[] = [
    { id: "ada", name: "Ada" } as AgentView,
    { id: "bo", name: "Bo" } as AgentView,
    { id: "fable", name: "Fable" } as AgentView,
  ];
  const members: MemberView[] = [
    { agentId: "ada", sessionId: "s-ada", lastSeq: 1, status: "idle" },
    { agentId: "bo", sessionId: "s-bo", lastSeq: 2, status: "idle" },
    { agentId: "fable", sessionId: "s-fable", lastSeq: 3, status: "idle" },
  ];
  const tasks: BoardTaskView[] = [
    {
      id: "task-1",
      number: 101,
      title: "Skin editor",
      status: "in_progress",
      createdBy: { kind: "user", agentId: null },
      assigneeAgentId: "ada",
      conversationId: "conv-next",
      runStatus: null,
      comments: 0,
      createdAt: now - 60_000,
      updatedAt: now,
    } as unknown as BoardTaskView,
  ];
  const taskDetail: BoardTaskDetail = {
    ...tasks[0]!,
    description: "Check skin",
    projectId: "proj-1",
    runs: [],
    artifacts: [],
  } as unknown as BoardTaskDetail;

  const anchorMessage: MessageView = {
    id: "m-anchor",
    conversationId: "conv-next",
    seq: 1,
    kind: "message",
    author: "user",
    agentId: null,
    text: "Working on it",
    thinking: "",
    status: "done",
    revision: 0,
    mentions: ["ada"],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: now - 5_000,
    updatedAt: now - 5_000,
  };

  const conv = (id: string, name: string): ConversationSummary => ({
    id,
    projectId: "proj-1",
    kind: "group",
    name,
    archived: false,
    stewardId: "ada",
    participants: members,
    lastSeq: 1,
    readSeq: 1,
    unread: 0,
    preview: "",
    lastMessageAt: now,
    createdAt: now - 60_000,
    updatedAt: now,
  });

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
          createdAt: now - 60_000,
          updatedAt: now,
        } as ProjectView,
      ]),
      conversations: list([
        conv("conv-next", "Next"),
        conv("conv-legacy", "Legacy"),
      ]),
      tasks: list(tasks),
      "tasks.task-1": {
        version: 1,
        revisions: {},
        sections: { task: taskDetail, activity: [] as TaskActivityView[] },
      },
    },
  }));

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
      return { attachment: chunk.last ? file : null };
    }
    if (scope === "projects" && method === "files") {
      return { files: ["README.md"] };
    }
    if (scope === "tasks" && method === "commentRoute") {
      return {
        route: {
          reason: "executor",
          recipients: [{ agentId: "ada", kind: "executor" }],
        },
      };
    }
    return {};
  }) as typeof host.call;

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette(scheme())}>
        <View style={{ ...grow, backgroundColor: palette(scheme()).canvas }}>
          <View style={{ flexDirection: "row", gap: 4, padding: 8 }}>
            <View
              testID="test-mode-next-chat"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => mode.set("next-chat")}
            />
            <View
              testID="test-mode-legacy-chat"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => mode.set("legacy-chat")}
            />
            <View
              testID="test-mode-next-task"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => mode.set("next-task")}
            />
            <View
              testID="test-mode-next-insert"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => mode.set("next-insert")}
            />
            <View
              testID="test-theme-light"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => scheme.set("light")}
            />
            <View
              testID="test-theme-dark"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => scheme.set("dark")}
            />
            <View
              testID="test-icon-colorful"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => setActiveIconVariant("colorful")}
            />
            <View
              testID="test-icon-duotone"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => setActiveIconVariant("duotone")}
            />
            <View
              testID="test-icon-mono"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => setActiveIconVariant("mono")}
            />
            <View
              testID="test-defer-upload"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => deferUpload.set(true)}
            />
            <View
              testID="test-fail-upload"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => failNextUpload.set(true)}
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
            <Text>{`MODE:${mode()} SCHEME:${scheme()}`}</Text>
          </View>

          <View
            style={{
              flex: 1,
              minHeight: 0,
              justifyContent: "flex-end",
              padding: 16,
            }}
          >
            <If when={mode() === "next-chat"}>
              <NextComposer
                conversationId="conv-next"
                name="Next"
                members={members}
                steward="ada"
                group
                projectId="proj-1"
              />
            </If>
            <If when={mode() === "legacy-chat"}>
              <Composer
                id="conv-legacy"
                name="Legacy"
                members={members}
                steward="ada"
                group
                phone={false}
                tablet={false}
                writing={false}
                projectId="proj-1"
                held={[]}
              />
            </If>
            <If when={mode() === "next-task"}>
              <NextTaskCommentBox
                taskId="task-1"
                task={taskDetail}
                activity={[]}
                assigneeName="Ada"
              />
            </If>
            <If when={mode() === "next-insert"}>
              <View style={{ paddingBottom: 260, alignItems: "flex-end" }}>
                <NextInsertTrigger
                  message={anchorMessage}
                  recipients={["ada"]}
                  open={insertOpen()}
                  onOpen={() => insertOpen.set(true)}
                  onClose={() => insertOpen.set(false)}
                />
              </View>
            </If>
          </View>
          <NotificationHost />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
