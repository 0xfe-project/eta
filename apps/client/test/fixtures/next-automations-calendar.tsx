import type {
  ConversationSummary,
  RoutineArgs,
  RoutineSummary,
  RunView,
} from "@eta/client-contracts";
import { mount } from "nsh";
import { AutomationsPage } from "../../src/next/pages/automations";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const hour = 3_600_000;
const day = 86_400_000;
const viewerZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;

// r1 daily, r2 floods the grid (cron twice an hour), r3 paused weekly, r4 trigger-only.
const initialRoutines: RoutineSummary[] = [
  {
    id: "r1",
    name: "每日 PR 与 CI 巡检",
    schedule: { kind: "daily", time: "09:00" },
    trigger: null,
    timezone: viewerZone,
    enabled: true,
    nextRunAt: now + hour,
    revising: false,
    unseenReports: 0,
    unseenFailures: 0,
    createdAt: now - 10 * day,
    updatedAt: now - hour,
    runs: [
      {
        id: "run-1",
        routineId: "r1",
        startedBy: "schedule",
        status: "sent",
        startedAt: now - 2 * hour,
        finishedAt: now - 2 * hour + 38_000,
        title: "全部 6 条 PR CI 绿，1 条待审",
        sessionId: "sess-1",
      },
    ],
  },
  {
    id: "r2",
    name: "每半小时轮询看板",
    schedule: { kind: "cron", cron: "*/30 * * * *" },
    trigger: null,
    timezone: viewerZone,
    enabled: true,
    nextRunAt: now + 30 * 60_000,
    revising: false,
    unseenReports: 0,
    unseenFailures: 0,
    createdAt: now - 2 * day,
    updatedAt: now - 2 * hour,
    runs: [],
  },
  {
    id: "r3",
    name: "周报汇总草稿",
    schedule: { kind: "weekly", days: [2], time: "18:00" },
    trigger: null,
    timezone: viewerZone,
    enabled: false,
    nextRunAt: null,
    revising: false,
    unseenReports: 0,
    unseenFailures: 0,
    createdAt: now - 20 * day,
    updatedAt: now - 5 * day,
    runs: [],
  },
  {
    id: "r4",
    name: "构建完成通知",
    schedule: null,
    trigger: {
      provider: "github",
      source: "github",
      trigger: "build_finished",
      accountId: null,
      config: {},
      instanceId: "ti-webhook-4",
      mode: "webhook",
      pollingIntervalMinutes: null,
      fallbackReason: null,
      status: "active",
      lastError: null,
      lastEventAt: null,
    },
    timezone: viewerZone,
    enabled: true,
    nextRunAt: null,
    revising: false,
    unseenReports: 0,
    unseenFailures: 0,
    createdAt: now - 3 * day,
    updatedAt: now - 2 * hour,
    runs: [],
  },
];

const detailedRuns: Record<string, RunView[]> = {
  r1: [
    {
      id: "run-1",
      routineId: "r1",
      startedBy: "schedule",
      status: "sent",
      startedAt: now - 2 * hour,
      finishedAt: now - 2 * hour + 38_000,
      title: "全部 6 条 PR CI 绿，1 条待审",
      sessionId: "sess-1",
      report: "## 巡检结论\n\n所有主干 PR 构建与单测全部通过。\n",
      error: null,
      seenAt: null,
      feedback: [],
    },
  ],
  r2: [],
  r3: [],
  r4: [],
};

function Fixture() {
  const host = createHost();
  let routinesList = [...initialRoutines];
  const runsMap: Record<string, RunView[]> = Object.fromEntries(
    Object.entries(detailedRuns).map(([k, list]) => [
      k,
      list.map((item) => ({ ...item, feedback: [...item.feedback] })),
    ]),
  );

  const syncTargets = () => {
    const routineTargets: Record<
      string,
      {
        sections: Record<string, unknown>;
        revisions: Record<string, number>;
        version: number;
      }
    > = {};
    for (const r of routinesList) {
      routineTargets[`routines.${r.id}`] = {
        sections: {
          info: r,
          briefs: [],
          runs: runsMap[r.id] ?? [],
        },
        revisions: {},
        version: 0,
      };
    }

    host.state.update((s) => ({
      ...s,
      status: "open",
      ops: [
        "routines.create",
        "routines.update",
        "routines.delete",
        "routines.run",
        "routines.seen",
        "routines.triggers",
        "routines.feedback",
        "routines.webhookInfo",
        "routines.webhookRotate",
        "routines.webhookSetSecret",
      ],
      targets: {
        ...s.targets,
        conversations: {
          sections: {
            list: [
              {
                id: "g1",
                projectId: "p1",
                kind: "group",
                name: "eta",
                archived: false,
                stewardId: "neon",
                participants: [],
                lastSeq: 1,
                readSeq: 1,
                unread: 0,
                preview: "",
                lastMessageAt: now,
                createdAt: now,
                updatedAt: now,
              } satisfies ConversationSummary,
            ],
          },
          revisions: {},
          version: 0,
        },
        routines: {
          sections: {
            list: routinesList,
            status: { captainOn: true, reason: null },
          },
          revisions: {},
          version: 0,
        },
        ...routineTargets,
      },
    }));
  };

  syncTargets();
  host.address.set({ origin: "http://example.invalid" });

  host.call = async <T,>(
    _target: string,
    action: string,
    args?: unknown,
  ): Promise<T> => {
    if (action === "seen") {
      const { routineId } = args as RoutineArgs["seen"];
      routinesList = routinesList.map((r) =>
        r.id === routineId ? { ...r, unseenReports: 0, unseenFailures: 0 } : r,
      );
      syncTargets();
      return {
        routine: routinesList.find((r) => r.id === routineId),
      } as T;
    }
    if (action === "update") {
      const patch = args as RoutineArgs["update"];
      routinesList = routinesList.map((r) =>
        r.id === patch.routineId
          ? {
              ...r,
              ...(patch.enabled !== undefined
                ? { enabled: patch.enabled }
                : {}),
            }
          : r,
      );
      syncTargets();
      return {
        routine: routinesList.find((r) => r.id === patch.routineId),
      } as T;
    }
    if (action === "run") {
      const { routineId } = args as RoutineArgs["run"];
      const newRun: RunView = {
        id: `run-manual-${Date.now()}`,
        routineId,
        startedBy: "user",
        status: "sent",
        startedAt: Date.now(),
        finishedAt: Date.now() + 8_000,
        title: "手动触发完成，无新增异常",
        sessionId: "sess-manual",
        report: "刚完成即时检查：全部状态正常。",
        error: null,
        seenAt: null,
        feedback: [],
      };
      runsMap[routineId] = [newRun, ...(runsMap[routineId] ?? [])];
      routinesList = routinesList.map((r) =>
        r.id === routineId ? { ...r, runs: [newRun, ...r.runs] } : r,
      );
      syncTargets();
      return {
        routine: routinesList.find((r) => r.id === routineId),
        run: newRun,
      } as T;
    }
    return undefined as T;
  };

  const c = () => palette("light");
  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <AutomationsPage />
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
