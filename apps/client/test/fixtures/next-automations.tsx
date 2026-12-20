import type {
  BriefView,
  ConversationSummary,
  FeedbackView,
  RoutineArgs,
  RoutineSummary,
  RunView,
  TriggerCatalogItem,
  WebhookTriggerInfo,
} from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { AutomationsPage } from "../../src/next/pages/automations";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const hour = 3_600_000;
const day = 86_400_000;

const initialRoutines: RoutineSummary[] = [
  {
    id: "r1",
    name: "每日 PR 与 CI 巡检",
    schedule: { kind: "daily", time: "09:00" },
    trigger: null,
    timezone: "Europe/Berlin",
    enabled: true,
    nextRunAt: now + 6 * hour + 30 * 60_000,
    revising: false,
    unseenReports: 1,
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
      {
        id: "run-2",
        routineId: "r1",
        startedBy: "schedule",
        status: "sent",
        startedAt: now - day,
        finishedAt: now - day + 42_000,
        title: "昨日全部通过",
        sessionId: "sess-2",
      },
    ],
  },
  {
    id: "r2",
    name: "每夜依赖安全审计",
    schedule: { kind: "daily", time: "03:00" },
    trigger: null,
    timezone: "Europe/Berlin",
    enabled: true,
    nextRunAt: now + 12 * hour,
    revising: false,
    unseenReports: 0,
    unseenFailures: 1,
    createdAt: now - 14 * day,
    updatedAt: now - 3 * hour,
    runs: [
      {
        id: "run-3",
        routineId: "r2",
        startedBy: "schedule",
        status: "failed",
        startedAt: now - 4 * hour,
        finishedAt: now - 4 * hour + 180_000,
        title: "拉取漏洞库超时 (ETIMEDOUT)",
        sessionId: "sess-3",
      },
    ],
  },
  {
    id: "r3",
    name: "周报汇总草稿",
    schedule: { kind: "weekly", days: [5], time: "18:00" },
    trigger: null,
    timezone: "Europe/Berlin",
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
    name: "Webhook 构建通知",
    schedule: null,
    trigger: {
      provider: "webhook",
      source: "github",
      trigger: "build_finished",
      accountId: null,
      config: { authMode: "header", headerName: "X-Eta-Signature" },
      instanceId: "ti-webhook-4",
      mode: "webhook",
      pollingIntervalMinutes: null,
      fallbackReason: null,
      status: "active",
      lastError: null,
      lastEventAt: null,
    },
    timezone: "Europe/Berlin",
    enabled: false,
    nextRunAt: null,
    revising: false,
    unseenReports: 0,
    unseenFailures: 0,
    createdAt: now - 3 * day,
    updatedAt: now - 2 * hour,
    runs: [],
  },
  {
    id: "r5",
    name: "发布目录监听",
    schedule: null,
    trigger: {
      provider: "file-watch",
      source: "folder",
      trigger: "changed",
      accountId: null,
      config: { paths: ["/srv/release"] },
      instanceId: "ti-fw-5",
      mode: "poll",
      pollingIntervalMinutes: 5,
      fallbackReason: "webhook 不可用，已回退轮询",
      status: "error",
      lastError: "权限被拒绝，无法监听该目录",
      lastEventAt: now - 2 * hour,
      lastCheckedAt: now - 30 * 60_000,
      watchedCount: 3,
    },
    timezone: "Asia/Shanghai",
    enabled: true,
    nextRunAt: null,
    revising: false,
    unseenReports: 0,
    unseenFailures: 0,
    createdAt: now - 2 * day,
    updatedAt: now - 30 * 60_000,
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
      report:
        "## 巡检结论\n\n所有主干 PR 构建与单测全部通过。\n\n- #1284 已通过 review\n- #1290 等待最终合并\n",
      error: null,
      gateReason: null,
      steps: [],
      seenAt: null,
      feedback: [],
    },
    {
      id: "run-2",
      routineId: "r1",
      startedBy: "schedule",
      status: "sent",
      startedAt: now - day,
      finishedAt: now - day + 42_000,
      title: "昨日全部通过",
      sessionId: "sess-2",
      report: "Linux / macOS / Windows 全部通过，无阻塞项。",
      error: null,
      gateReason: null,
      steps: [],
      seenAt: now - day + 60_000,
      feedback: [],
    },
  ],
  r2: [
    {
      id: "run-3",
      routineId: "r2",
      startedBy: "schedule",
      status: "failed",
      startedAt: now - 4 * hour,
      finishedAt: now - 4 * hour + 180_000,
      title: "拉取漏洞库超时 (ETIMEDOUT)",
      sessionId: "sess-3",
      report: null,
      error: "ETIMEDOUT: registry.npmjs.org security advisories",
      gateReason: null,
      steps: [],
      seenAt: null,
      feedback: [],
    },
  ],
  r3: [],
  r4: [],
};

const briefsById: Record<string, BriefView[]> = {
  r1: [
    {
      version: 1,
      text: "每天早上 9 点检查所有打开的 PR 和 CI 状态，异常时汇报。",
      createdAt: now - 10 * day,
      feedback: null,
    },
  ],
  r2: [
    {
      version: 1,
      text: "运行 bun audit 检查依赖高危漏洞。",
      createdAt: now - 14 * day,
      feedback: null,
    },
  ],
  r3: [
    {
      version: 1,
      text: "每周五汇总本周合并 PR。",
      createdAt: now - 20 * day,
      feedback: null,
    },
  ],
  r4: [
    {
      version: 1,
      text: "接收构建完成 webhook 后汇总状态。",
      createdAt: now - 3 * day,
      feedback: null,
    },
  ],
};

const catalogTriggers: TriggerCatalogItem[] = [
  {
    provider: "github",
    source: "github",
    sourceName: "GitHub",
    trigger: "pr_opened",
    name: "PR 状态变更",
    description: "PR opened or updated",
    modes: ["webhook", "poll"],
    configSchema: {},
    payloadSchema: {},
    accounts: [],
  },
];

function Fixture() {
  const host = createHost();
  const jumped = signal("");
  let routinesList = [...initialRoutines];
  const runsMap: Record<string, RunView[]> = Object.fromEntries(
    Object.entries(detailedRuns).map(([k, list]) => [
      k,
      list.map((item) => ({ ...item, feedback: [...item.feedback] })),
    ]),
  );
  const webhookByRoutine: Record<string, WebhookTriggerInfo> = {
    r4: {
      routineId: "r4",
      path: "/hooks/wh_tok_initial_4",
      publicUrl: null,
      authMode: "header",
      headerName: "X-Eta-Signature",
      hasSecret: true,
      secret: "whsec_initial_4444",
    },
  };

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
          briefs: briefsById[r.id] ?? [],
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
              ...(patch.name !== undefined ? { name: patch.name } : {}),
              ...(patch.enabled !== undefined
                ? { enabled: patch.enabled }
                : {}),
              ...(patch.schedule !== undefined
                ? { schedule: patch.schedule }
                : {}),
            }
          : r,
      );
      if (patch.brief !== undefined) {
        briefsById[patch.routineId] = [
          {
            version: 2,
            text: patch.brief,
            createdAt: Date.now(),
            feedback: null,
          },
        ];
      }
      syncTargets();
      return {
        routine: routinesList.find((r) => r.id === patch.routineId),
      } as T;
    }
    if (action === "create") {
      const fields = args as RoutineArgs["create"];
      const created: RoutineSummary = {
        id: `r-${routinesList.length + 1}`,
        name: fields.name,
        schedule: fields.schedule,
        trigger: null,
        timezone: fields.timezone,
        enabled: true,
        nextRunAt: now + hour,
        revising: false,
        unseenReports: 0,
        unseenFailures: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        runs: [],
      };
      routinesList = [created, ...routinesList];
      briefsById[created.id] = [
        {
          version: 1,
          text: fields.brief,
          createdAt: Date.now(),
          feedback: null,
        },
      ];
      runsMap[created.id] = [];
      syncTargets();
      return { routine: created } as T;
    }
    if (action === "delete") {
      const { routineId } = args as RoutineArgs["delete"];
      routinesList = routinesList.filter((r) => r.id !== routineId);
      syncTargets();
      return { routineId } as T;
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
        gateReason: null,
        steps: [],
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
    if (action === "triggers") {
      return {
        triggers: catalogTriggers,
        providers: [{ provider: "github", status: "needs_key" }],
      } as T;
    }
    if (action === "feedback") {
      const { routineId, runId, text } = args as RoutineArgs["feedback"];
      const entry: FeedbackView = {
        id: `fb-${Date.now()}`,
        runId,
        text,
        createdAt: Date.now(),
        briefVersion: 2,
        revisionFailed: false,
      };
      runsMap[routineId] = (runsMap[routineId] ?? []).map((run) =>
        run.id === runId ? { ...run, feedback: [...run.feedback, entry] } : run,
      );
      syncTargets();
      return { feedback: entry } as T;
    }
    if (action === "webhookInfo") {
      const { routineId } = args as RoutineArgs["webhookInfo"];
      const found = webhookByRoutine[routineId];
      if (!found) throw new Error(`No webhook info for ${routineId}`);
      return { ...found } as T;
    }
    if (action === "webhookSetSecret") {
      const { routineId, secret } = args as RoutineArgs["webhookSetSecret"];
      const prev = webhookByRoutine[routineId];
      if (!prev) throw new Error(`No webhook info for ${routineId}`);
      const next: WebhookTriggerInfo = {
        ...prev,
        hasSecret: secret.trim().length > 0,
        secret: secret.trim() || null,
      };
      webhookByRoutine[routineId] = next;
      return { ...next } as T;
    }
    if (action === "webhookRotate") {
      const { routineId, rotateToken, rotateSecret } =
        args as RoutineArgs["webhookRotate"];
      const prev = webhookByRoutine[routineId];
      if (!prev) throw new Error(`No webhook info for ${routineId}`);
      const next: WebhookTriggerInfo = {
        ...prev,
        ...(rotateToken !== false ? { path: "/hooks/wh_tok_rotated_4" } : {}),
        ...(rotateSecret !== false
          ? { hasSecret: true, secret: "whsec_rotated_9999" }
          : {}),
      };
      webhookByRoutine[routineId] = next;
      return { ...next } as T;
    }
    return undefined as T;
  };

  const c = () => palette("light");
  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <AutomationsPage
          onOpenPlugins={() => jumped.set("plugins")}
          onOpenPluginSettings={() => jumped.set("settings")}
        />
        <Text testID="next-auto-fixture-jump">{jumped()}</Text>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
