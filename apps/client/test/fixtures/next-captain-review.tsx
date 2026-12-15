import type {
  AgentView,
  BoardTaskView,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { NextMessageStream } from "../../src/next/pages/chat/message-stream";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();

function Fixture() {
  const host = createHost();
  const openedTask = signal("");
  const openedPending = signal("");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const agents: AgentView[] = [{ id: "neon", name: "Neon" } as AgentView];

  const tasks: BoardTaskView[] = [
    {
      id: "task-7",
      number: 7,
      title: "Release notes",
      status: "in_review",
    } as BoardTaskView,
    {
      id: "task-11",
      number: 11,
      title: "Choose sample",
      status: "blocked",
    } as BoardTaskView,
  ];

  const members: MemberView[] = [
    { agentId: "neon", sessionId: "s-neon", status: "idle", lastSeq: 1 },
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      agents: list(agents),
      tasks: list(tasks),
      artifacts: list([]),
    },
  }));

  const messages: MessageView[] = [
    {
      id: "rev-structured",
      conversationId: "conv-1",
      seq: 1,
      author: "system",
      agentId: null,
      kind: "system",
      text: "",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {
        captainReview: {
          reviews: [
            {
              id: "r1",
              kind: "assignment_settled",
              body: "Structured settled observation.",
              data: { agentId: "neon", taskNumber: 7 },
              detail: "Installer complete.",
            },
            {
              id: "r2",
              kind: "task_run_offline",
              body: "Structured offline observation.",
              data: { taskNumber: 11 },
              detail: "Worker disconnected.",
            },
          ],
        },
      },
      createdAt: now - 10_000,
      updatedAt: now - 10_000,
    },
    {
      id: "rev-legacy",
      conversationId: "conv-1",
      seq: 2,
      author: "system",
      agentId: null,
      kind: "system",
      text: '<captain-review>\n1. [inbox_relay_waiting] Legacy waiting observation.\n{"taskNumber":11,"interactionId":"int-11"}\n</captain-review>',
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: now - 5_000,
      updatedAt: now - 5_000,
    },
    {
      id: "sys-notice",
      conversationId: "conv-1",
      seq: 3,
      author: "system",
      agentId: null,
      kind: "system",
      text: "Neon is now the steward.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: { event: "steward", to: "neon" },
      createdAt: now - 1_000,
      updatedAt: now - 1_000,
    },
  ];

  const c = () => palette("light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ flex: 1 }}>
          <NextMessageStream
            messages={messages}
            members={members}
            onOpenArtifact={() => {}}
            onOpenTask={(id) => openedTask.set(id)}
            onPending={(focus) => openedPending.set(focus ?? "")}
          />
          <If when={openedTask()}>
            <Text>{`OPENED_TASK:${openedTask()}`}</Text>
          </If>
          <If when={openedPending()}>
            <Text>{`OPENED_PENDING:${openedPending()}`}</Text>
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
