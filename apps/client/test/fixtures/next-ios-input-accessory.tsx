import type {
  AgentView,
  BoardTaskDetail,
  BoardTaskView,
  MemberView,
} from "@eta/client-contracts";
import { colorScheme, mount, signal, Text, View } from "nsh";
import { EditorSurfaceSkin } from "../../src/app/editor-skin";
import { NextComposer } from "../../src/next/pages/chat/composer";
import { NextTaskCommentBox } from "../../src/next/pages/tasks/task-comment-box";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  host.state.update((state) => ({ ...state, status: "open" }));

  const blocked = signal(false);
  const canAttachTask = signal(true);
  const sentChat = signal("");
  const sentComment = signal("");
  const layoutMode = signal<"chat" | "task" | "dual">("dual");

  const agents: AgentView[] = [
    { id: "ada", name: "Ada" } as AgentView,
    { id: "neon", name: "Neon" } as AgentView,
  ];

  const members: MemberView[] = [
    { agentId: "ada", sessionId: "s-ada", lastSeq: 0, status: "idle" },
    { agentId: "neon", sessionId: "s-neon", lastSeq: 0, status: "idle" },
  ];

  const boardTasks: BoardTaskView[] = [
    {
      id: "task-42",
      number: 42,
      title: "Ship iOS toolbar",
      status: "in_progress",
      createdBy: { kind: "user", agentId: null },
      assigneeAgentId: "ada",
      conversationId: "conv-1",
      runStatus: null,
      comments: 0,
      createdAt: now - 60_000,
      updatedAt: now - 10_000,
    } as unknown as BoardTaskView,
  ];

  const taskDetail: BoardTaskDetail = {
    ...boardTasks[0]!,
    description: "Verify iOS InputAccessoryView quick actions.",
    projectId: "proj-1",
    runs: [],
    artifacts: [],
  } as unknown as BoardTaskDetail;

  const taskDetailDocked: BoardTaskDetail = {
    ...taskDetail,
    id: "task-43",
    number: 43,
    title: "Docked task composer",
  } as unknown as BoardTaskDetail;

  Object.assign(host, {
    agent: (id: string) => agents.find((a) => a.id === id),
    agents: () => agents,
    projects: () => [],
    tasks: () => boardTasks,
    conversation: () => undefined,
    can: (capability: string) =>
      capability === "tasks.attach" ? canAttachTask() : true,
    async call(target: string, action: string, args: Record<string, unknown>) {
      if (target === "projects" && action === "files") {
        return { files: ["README.md"] };
      }
      if (target === "conversations" && action === "skills") {
        return {
          skills: [
            {
              name: "deploy-check",
              description: "Verify release readiness",
              source: "project",
            },
          ],
        };
      }
      if (target === "conversations" && action === "send") {
        sentChat.set(`SENT_CHAT:${String(args.text)}`);
        return { message: {} };
      }
      if (target === "tasks" && action === "comment") {
        sentComment.set(`SENT_COMMENT:${String(args.body)}`);
        return { activity: {} };
      }
      return {};
    },
  });

  const c = () => palette(colorScheme() === "dark" ? "dark" : "light");

  return (
    <Palette.Provider value={c}>
      <Host.Provider value={host}>
        <EditorSurfaceSkin surface="next">
          <View
            style={{
              flex: 1,
              padding: 12,
              gap: 12,
              backgroundColor: c().canvas,
            }}
          >
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <View
                testID="mode-chat"
                role="button"
                onPress={() => layoutMode.set("chat")}
              >
                <Text>Chat</Text>
              </View>
              <View
                testID="mode-task"
                role="button"
                onPress={() => layoutMode.set("task")}
              >
                <Text>Task</Text>
              </View>
              <View
                testID="mode-dual"
                role="button"
                onPress={() => layoutMode.set("dual")}
              >
                <Text>Dual</Text>
              </View>
              <View
                testID="toggle-blocked"
                role="button"
                onPress={() => blocked.set(!blocked())}
              >
                <Text>{blocked() ? "Unblock" : "Block"}</Text>
              </View>
              <View
                testID="toggle-task-attach"
                role="button"
                onPress={() => canAttachTask.set(!canAttachTask())}
              >
                <Text>{canAttachTask() ? "AttachOn" : "AttachOff"}</Text>
              </View>
            </View>

            <Text testID="sent-chat">{sentChat()}</Text>
            <Text testID="sent-comment">{sentComment()}</Text>

            <View
              style={{
                flex: 1,
                flexDirection: layoutMode() === "dual" ? "row" : "column",
                alignItems: "flex-end",
                gap: 12,
              }}
            >
              <If when={layoutMode() === "chat" || layoutMode() === "dual"}>
                <View
                  style={{
                    flex: layoutMode() === "dual" ? 1 : undefined,
                    width: layoutMode() === "dual" ? undefined : "100%",
                  }}
                >
                  <NextComposer
                    conversationId="conv-1"
                    name="Group"
                    members={members}
                    steward="ada"
                    group
                    projectId="proj-1"
                    blocked={blocked() ? "archived" : undefined}
                    held={[]}
                  />
                </View>
              </If>

              <If when={layoutMode() === "task" || layoutMode() === "dual"}>
                <View
                  style={{
                    flex: layoutMode() === "dual" ? 1 : undefined,
                    width: layoutMode() === "dual" ? undefined : "100%",
                    flexDirection: layoutMode() === "dual" ? "row" : "column",
                    alignItems: "flex-end",
                    gap: 12,
                  }}
                >
                  <View
                    style={{
                      flex: layoutMode() === "dual" ? 1 : undefined,
                      width: layoutMode() === "dual" ? undefined : "100%",
                    }}
                  >
                    <NextTaskCommentBox
                      taskId="task-42"
                      task={taskDetail}
                      activity={[]}
                      assigneeName="Ada"
                    />
                  </View>
                  <View
                    style={{
                      flex: layoutMode() === "dual" ? 1 : undefined,
                      width: layoutMode() === "dual" ? undefined : "100%",
                    }}
                  >
                    <NextTaskCommentBox
                      taskId="task-43"
                      task={taskDetailDocked}
                      activity={[]}
                      assigneeName="Neon"
                      compact
                      inputTestID="next-docked-reply-input"
                      sendTestID="next-docked-reply-send"
                    />
                  </View>
                </View>
              </If>
            </View>
          </View>
        </EditorSurfaceSkin>
      </Host.Provider>
    </Palette.Provider>
  );
}

mount(Fixture);
