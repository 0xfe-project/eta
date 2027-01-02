import type {
  AgentView,
  ConversationSummary,
  MemberView,
  MessageView,
  ProjectView,
  TimelineSection,
} from "@eta/client-contracts";
import type { WorkerSummaryView } from "../../src/shared/supervised-workers";
import { mount, signal, Text, View } from "nsh";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { createHost, Host } from "../../src/services/host";
import { grow, palette, Palette } from "../../src/shared/theme";

const baseNow = Date.now();

function makeWorker(
  index: number,
  originMessageId: string | null,
  overrides?: Partial<WorkerSummaryView>,
): WorkerSummaryView {
  return {
    workerId: `w-${index}`,
    number: 200 + index,
    title: `Supervised worker ${index}`,
    visibility: "ephemeral",
    mode: "read",
    role: index === 1 ? "investigator" : "reviewer",
    depth: 1,
    originAgentId: "neon",
    originConversationId: "conv-1",
    originMessageId,
    originTaskId: null,
    executorAgentId: "neon",
    generation: 1,
    phase: "running",
    status: "in_progress",
    runId: `run-${index}`,
    runStatus: "running",
    deadlineAt: baseNow + 900_000,
    stopReason: null,
    summary: `Summary for worker ${index}`,
    errorCode: null,
    createdAt: baseNow - (10 - index) * 1000,
    updatedAt: baseNow - (10 - index) * 1000,
    settledAt: null,
    ...overrides,
  };
}

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  const theme = signal<"light" | "dark">("light");
  const lastStop = signal("");
  const lastOpenedTask = signal("");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const members: MemberView[] = [
    { agentId: "neon", sessionId: "s-1", lastSeq: 3, status: "idle" },
  ];

  const conv1: ConversationSummary = {
    id: "conv-1",
    projectId: "proj-1",
    kind: "group",
    name: "Alpha",
    archived: false,
    stewardId: "neon",
    participants: members,
    lastSeq: 3,
    readSeq: 3,
    unread: 0,
    preview: "Second reply",
    lastMessageAt: baseNow,
    createdAt: baseNow - 60_000,
    updatedAt: baseNow,
  };

  const messages: MessageView[] = [
    {
      id: "user-1",
      conversationId: "conv-1",
      seq: 1,
      kind: "message",
      author: "user",
      status: "done",
      revision: 1,
      agentId: null,
      text: "Investigate editor regression",
      thinking: "",
      rootMessageId: "user-1",
      replyToId: null,
      mentions: ["neon"],
      createdAt: baseNow - 30_000,
      updatedAt: baseNow - 30_000,
      data: {},
    },
    {
      id: "reply-1",
      conversationId: "conv-1",
      seq: 2,
      kind: "message",
      author: "agent",
      status: "done",
      revision: 1,
      agentId: "neon",
      text: "Dispatched two read-only workers to inspect shortcut routing and selection state.",
      thinking: "",
      rootMessageId: "user-1",
      replyToId: "user-1",
      mentions: [],
      createdAt: baseNow - 20_000,
      updatedAt: baseNow - 20_000,
      data: {},
    },
    {
      id: "reply-2",
      conversationId: "conv-1",
      seq: 3,
      kind: "message",
      author: "agent",
      status: "done",
      revision: 1,
      agentId: "neon",
      text: "A regular follow-up reply with no workers attached.",
      thinking: "",
      rootMessageId: "user-1",
      replyToId: "user-1",
      mentions: [],
      createdAt: baseNow - 10_000,
      updatedAt: baseNow - 10_000,
      data: {},
    },
  ];

  function setWorkers(items: WorkerSummaryView[]) {
    host.state.update((s) => ({
      ...s,
      targets: {
        ...s.targets,
        "tasks.workers.conv.conv-1": list(items),
      },
    }));
  }

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv1]),
      "conversations.conv-1": {
        sections: {
          info: {
            id: "conv-1",
            projectId: "proj-1",
            kind: "group",
            name: "Alpha",
            archived: false,
            stewardId: "neon",
            readSeq: 3,
            lastSeq: 3,
            createdAt: baseNow - 60_000,
            updatedAt: baseNow,
          },
          members,
          timeline: {
            messages,
            held: [],
            hasMore: false,
          } satisfies TimelineSection,
        },
        revisions: {},
        version: 0,
      },
      "tasks.workers.conv.conv-1": list<WorkerSummaryView>([]),
      agents: list([{ id: "neon", name: "Neon" } as AgentView]),
      projects: list([
        {
          id: "proj-1",
          name: "Eta",
          path: "/tmp/eta",
          machineId: "m-1",
        } as ProjectView,
      ]),
      tasks: list([]),
      artifacts: list([]),
      inbox: list([]),
      pending: list([]),
      channels: list([]),
      routines: list([]),
      captain: { sections: { operations: [] }, revisions: {}, version: 0 },
    },
  }));

  const originalCall = host.call.bind(host);
  host.call = (async (plugin: string, method: string, args?: unknown) => {
    if (plugin === "tasks" && method === "stopWorker") {
      const { workerId, generation } = args as {
        workerId: string;
        generation?: number;
      };
      lastStop.set(`${workerId}:g${generation ?? 0}`);
      const current = host.list<WorkerSummaryView>(
        "tasks.workers.conv.conv-1",
        "list",
      );
      setWorkers(
        current.map((w) =>
          w.workerId === workerId
            ? {
                ...w,
                phase: "stopped",
                status: "cancelled",
                stopReason: "user_stopped",
                settledAt: Date.now(),
              }
            : w,
        ),
      );
      return {
        receipt: {
          workerId,
          accepted: true,
          phase: "stopped",
          affectedIds: [workerId],
          items: [],
        },
      };
    }
    if (plugin === "conversations" && method === "read") return { ok: true };
    if (plugin === "conversations" && method === "skills")
      return { skills: [] };
    return originalCall(plugin as never, method as never, args as never);
  }) as typeof host.call;

  const c = () => palette(theme());

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ ...grow, backgroundColor: c().canvas }}>
          <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
            <View
              testID="set-workers-0"
              role="button"
              onPress={() => setWorkers([])}
            >
              <Text>0</Text>
            </View>
            <View
              testID="set-workers-2"
              role="button"
              onPress={() =>
                setWorkers([
                  makeWorker(1, "reply-1", { phase: "running" }),
                  makeWorker(2, "reply-1", {
                    phase: "failed",
                    status: "blocked",
                    errorCode: "read_only_violation",
                    cleanupState: "retained",
                    settledAt: baseNow - 2_000,
                  }),
                ])
              }
            >
              <Text>2</Text>
            </View>
            <View
              testID="toggle-theme"
              role="button"
              onPress={() =>
                theme.update((t) => (t === "light" ? "dark" : "light"))
              }
            >
              <Text>theme</Text>
            </View>
            <Text testID="last-stop">{lastStop()}</Text>
            <Text testID="last-opened-task">{lastOpenedTask()}</Text>
          </View>
          <View style={grow}>
            <NextChatPage
              conversationId="conv-1"
              onDockedTaskChange={(tid) => lastOpenedTask.set(tid ?? "")}
              onNavigateCaptain={() => {}}
            />
          </View>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(Fixture);
