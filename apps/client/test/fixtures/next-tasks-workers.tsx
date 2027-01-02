import type { AgentView, BoardTaskView } from "@eta/client-contracts";
import type { WorkerSummaryView } from "../../src/shared/supervised-workers";
import { mount, signal, Text, View } from "nsh";
import { NextTasksPage } from "../../src/next/pages/tasks/tasks-page";
import { createHost, Host } from "../../src/services/host";
import { grow, palette, Palette } from "../../src/shared/theme";

const baseNow = Date.now();

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  const listWorkersCalls = signal(0);
  const lastStop = signal("");

  const boardTasks: BoardTaskView[] = [
    {
      id: "task-1",
      number: 1,
      title: "Ship M1 client",
      status: "in_progress",
      createdBy: { kind: "user", agentId: null },
      assigneeAgentId: "neon",
      conversationId: null,
      runStatus: "running",
      comments: 0,
      createdAt: baseNow - 60_000,
      updatedAt: baseNow - 10_000,
    },
    {
      id: "task-2",
      number: 2,
      title: "Review contracts",
      status: "todo",
      createdBy: { kind: "user", agentId: null },
      assigneeAgentId: "neon",
      conversationId: null,
      runStatus: null,
      comments: 0,
      createdAt: baseNow - 50_000,
      updatedAt: baseNow - 20_000,
    },
  ];

  const ephemeralWorkers = signal<WorkerSummaryView[]>([
    {
      workerId: "w-101",
      number: 101,
      title: "Audit shortcut router",
      visibility: "ephemeral",
      mode: "read",
      role: "investigator",
      depth: 1,
      originAgentId: "neon",
      originConversationId: "conv-1",
      originMessageId: "reply-1",
      originTaskId: null,
      executorAgentId: "neon",
      generation: 1,
      phase: "running",
      status: "in_progress",
      runId: "run-101",
      runStatus: "running",
      deadlineAt: baseNow + 900_000,
      stopReason: null,
      summary: null,
      errorCode: null,
      createdAt: baseNow - 15_000,
      updatedAt: baseNow - 5_000,
      settledAt: null,
    },
    {
      workerId: "w-102",
      number: 102,
      title: "Inspect selection clear path",
      visibility: "ephemeral",
      mode: "read",
      role: "reviewer",
      depth: 1,
      originAgentId: "neon",
      originConversationId: "conv-1",
      originMessageId: "reply-1",
      originTaskId: null,
      executorAgentId: "neon",
      generation: 1,
      phase: "done",
      status: "done",
      runId: "run-102",
      runStatus: "completed",
      deadlineAt: null,
      stopReason: null,
      summary: "Confirmed root cause",
      errorCode: null,
      createdAt: baseNow - 40_000,
      updatedAt: baseNow - 10_000,
      settledAt: baseNow - 10_000,
    },
  ]);

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      tasks: list(boardTasks),
      agents: list([{ id: "neon", name: "Neon" } as AgentView]),
      projects: list([]),
      conversations: list([]),
      artifacts: list([]),
      inbox: list([]),
      pending: list([]),
    },
  }));

  const originalCall = host.call.bind(host);
  host.call = (async (plugin: string, method: string, args?: unknown) => {
    if (plugin === "tasks" && method === "listWorkers") {
      listWorkersCalls.update((n) => n + 1);
      const workers = ephemeralWorkers();
      return {
        workers,
        activeCount: workers.filter((w) => w.phase === "running").length,
        totalCount: workers.length,
        nextCursor: null,
      };
    }
    if (plugin === "tasks" && method === "stopWorker") {
      const { workerId, generation } = args as {
        workerId: string;
        generation?: number;
      };
      lastStop.set(`${workerId}:g${generation ?? 0}`);
      ephemeralWorkers.update((prev) =>
        prev.map((w) =>
          w.workerId === workerId
            ? {
                ...w,
                phase: "stopped",
                status: "cancelled",
                settledAt: Date.now(),
              }
            : w,
        ),
      );
      host.state.update((s) => ({
        ...s,
        targets: {
          ...s.targets,
          "tasks.workers": list(ephemeralWorkers()),
        },
      }));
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
    return originalCall(plugin as never, method as never, args as never);
  }) as typeof host.call;

  const c = () => palette("light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ ...grow, backgroundColor: c().canvas }}>
          <View style={{ flexDirection: "row", gap: 8, padding: 4 }}>
            <Text testID="list-workers-calls">{`calls:${listWorkersCalls()}`}</Text>
            <Text testID="last-stop">{lastStop()}</Text>
          </View>
          <View style={grow}>
            <NextTasksPage onOpenTaskInChat={() => {}} />
          </View>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(Fixture);
