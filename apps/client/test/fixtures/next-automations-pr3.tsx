import type {
  BriefView,
  ConversationSummary,
  RoutineArgs,
  RoutineSummary,
  RunView,
  ScriptVerificationReport,
  TriggerCatalogItem,
} from "@eta/client-contracts";
import { mount, signal, Text } from "nsh";
import { AutomationsPage } from "../../src/next/pages/automations";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const hour = 3_600_000;
const day = 86_400_000;

const hybridScript = `import { routine } from "eta:routine";
import { ai } from "eta:ai";
export async function run() {
  const list = await routine.step("Scan board", () => routine.tasks.list({ status: "in_review" }));
  await routine.tasks.update(list[0].id, { status: "done" });
  return routine.report("Done", "Updated 1 task");
}`;

const initialRoutines: RoutineSummary[] = [
  {
    id: "r-hybrid",
    name: "Hybrid PR Close",
    conversationId: "g-eta",
    schedule: { kind: "hourly", every: 1 },
    trigger: null,
    execution: {
      mode: "script",
      script: hybridScript,
      writes: ["tasks.update"],
      budgets: { maxAiCalls: 3, maxWrites: 10, maxDurationMs: 120_000 },
    },
    timezone: "UTC",
    enabled: true,
    nextRunAt: now + hour,
    revising: false,
    unseenReports: 1,
    unseenFailures: 0,
    createdAt: now - 5 * day,
    updatedAt: now - hour,
    runs: [
      {
        id: "run-hy-1",
        routineId: "r-hybrid",
        startedBy: "schedule",
        status: "sent",
        startedAt: now - 2 * hour,
        finishedAt: now - 2 * hour + 146_000,
        title: "Closed 4 merged PR tasks",
        sessionId: "sess-hybrid-2",
        stepCount: 3,
      },
      {
        id: "run-hy-2",
        routineId: "r-hybrid",
        startedBy: "schedule",
        status: "no_news",
        startedAt: now - day - hour,
        finishedAt: now - day - hour + 64,
        title: "All checks green",
        sessionId: null,
        stepCount: 2,
      },
    ],
  },
  {
    id: "r-running",
    name: "Live CI Triage",
    conversationId: null,
    schedule: { kind: "cron", cron: "*/15 * * * *" },
    trigger: null,
    execution: {
      mode: "script",
      script: `import { routine } from "eta:routine";
import { ai } from "eta:ai";
export async function run() { return routine.noNews(); }`,
      writes: [],
    },
    timezone: "UTC",
    enabled: true,
    nextRunAt: now + 15 * 60_000,
    revising: false,
    unseenReports: 0,
    unseenFailures: 0,
    createdAt: now - 2 * day,
    updatedAt: now - 10_000,
    runs: [
      {
        id: "run-live-1",
        routineId: "r-running",
        startedBy: "user",
        status: "running",
        startedAt: now - 10_000,
        finishedAt: null,
        title: null,
        sessionId: "sess-live-1",
        stepCount: 1,
        activeStepTitle: "Captain · Inspect red check",
      },
    ],
  },
];

const initialRuns: Record<string, RunView[]> = {
  "r-hybrid": [
    {
      id: "run-hy-1",
      routineId: "r-hybrid",
      startedBy: "schedule",
      status: "sent",
      startedAt: now - 2 * hour,
      finishedAt: now - 2 * hour + 146_000,
      title: "Closed 4 merged PR tasks",
      sessionId: "sess-hybrid-2",
      report: "Closed **4** tasks after verifying default-branch merges.",
      error: null,
      gateReason: null,
      seenAt: null,
      feedback: [],
      steps: [
        {
          id: "s1",
          index: 0,
          kind: "code",
          title: "Scan board in_review tasks (16)",
          status: "completed",
          startedAt: now - 2 * hour,
          finishedAt: now - 2 * hour + 62,
          durationMs: 62,
          preview: '{ "inReview": 16 }',
          commands: ["$ tasks.list status=in_review"],
          error: null,
          skipReason: null,
          agentId: null,
          sessionId: null,
          tokenCount: 0,
        },
        {
          id: "s2",
          index: 1,
          kind: "agent",
          title: "Captain · Verify merged PRs",
          status: "completed",
          startedAt: now - 2 * hour + 62,
          finishedAt: now - 2 * hour + 108_062,
          durationMs: 108_000,
          preview: null,
          commands: ["$ github_pr 0xfe-project/eta#1600"],
          error: null,
          skipReason: null,
          agentId: "captain",
          sessionId: "sess-hybrid-2",
          tokenCount: 1200,
        },
        {
          id: "s3",
          index: 2,
          kind: "code",
          title: "Notify eta group",
          status: "completed",
          startedAt: now - 2 * hour + 108_062,
          finishedAt: now - 2 * hour + 108_100,
          durationMs: 38,
          preview: '{ "notified": ["eta"] }',
          commands: [],
          error: null,
          skipReason: null,
          agentId: null,
          sessionId: null,
          tokenCount: 0,
        },
      ],
    },
    {
      id: "run-hy-2",
      routineId: "r-hybrid",
      startedBy: "schedule",
      status: "no_news",
      startedAt: now - day - hour,
      finishedAt: now - day - hour + 64,
      title: "All checks green",
      sessionId: null,
      report: null,
      error: null,
      gateReason: "Upstream condition not met · skipped agent wake",
      seenAt: now - day,
      feedback: [],
      steps: [
        {
          id: "g1",
          index: 0,
          kind: "code",
          title: "Probe open PR checks",
          status: "completed",
          startedAt: now - day - hour,
          finishedAt: now - day - hour + 64,
          durationMs: 64,
          preview: '{ "checked": 8, "failed": [] }',
          commands: [],
          error: null,
          skipReason: null,
          agentId: null,
          sessionId: null,
          tokenCount: 0,
        },
        {
          id: "g2",
          index: 1,
          kind: "agent",
          title: "Captain · Diagnose failures",
          status: "skipped",
          startedAt: now - day - hour + 64,
          finishedAt: now - day - hour + 64,
          durationMs: 0,
          preview: null,
          commands: [],
          error: null,
          skipReason: "Upstream condition not met · skipped agent wake",
          agentId: "captain",
          sessionId: null,
          tokenCount: 0,
        },
      ],
    },
  ],
  "r-running": [
    {
      id: "run-live-1",
      routineId: "r-running",
      startedBy: "user",
      status: "running",
      startedAt: now - 10_000,
      finishedAt: null,
      title: null,
      sessionId: "sess-live-1",
      report: null,
      error: null,
      gateReason: null,
      seenAt: null,
      feedback: [],
      steps: [
        {
          id: "ls1",
          index: 0,
          kind: "agent",
          title: "Captain · Inspect red check",
          status: "running",
          startedAt: now - 10_000,
          finishedAt: null,
          durationMs: null,
          preview: null,
          commands: ["$ gh run view 42 --log-failed"],
          error: null,
          skipReason: null,
          agentId: "captain",
          sessionId: "sess-live-1",
          tokenCount: 180,
        },
      ],
    },
  ],
};

const catalogTriggers: TriggerCatalogItem[] = [
  {
    provider: "rss",
    source: "feed",
    sourceName: "RSS",
    trigger: "RSS_NEW_ITEM",
    name: "New RSS item",
    description: "Polls an RSS feed",
    modes: ["poll"],
    configSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: { type: "string", title: "Feed URL" },
        body: {
          type: "string",
          title: "Body",
          enum: ["full", "summary"],
          enumNames: ["Full text", "Summary"],
        },
        images: { type: "boolean", title: "With images" },
      },
    },
    payloadSchema: {},
    accounts: [],
  },
];

function Fixture() {
  const host = createHost();
  const lastLog = signal("");
  const lastTrigger = signal("");

  let routinesList: RoutineSummary[] = [...initialRoutines];
  const runsMap: Record<string, RunView[]> = { ...initialRuns };
  const briefsMap: Record<string, BriefView[]> = {
    "r-hybrid": [
      {
        version: 1,
        text: "Scan in_review tasks and close merged PRs.",
        createdAt: now - 5 * day,
        feedback: null,
      },
    ],
    "r-running": [
      {
        version: 1,
        text: "Triage red CI runs.",
        createdAt: now - 2 * day,
        feedback: null,
      },
    ],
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
          briefs: briefsMap[r.id] ?? [],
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
        "routines.cancelRun",
        "routines.seen",
        "routines.triggers",
        "routines.verifyScript",
      ],
      targets: {
        ...s.targets,
        conversations: {
          sections: {
            list: [
              {
                id: "g-eta",
                projectId: "p1",
                kind: "group",
                name: "eta",
                archived: false,
                stewardId: "captain",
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
        "sessions.sess-hybrid-2": {
          sections: {
            core: { running: false, streaming: null },
            transcript: {
              messages: [
                {
                  at: now - 2 * hour + 100,
                  message: {
                    role: "assistant",
                    content: [
                      {
                        type: "text",
                        text: "Verified PR #1600 merged to main.",
                      },
                    ],
                  },
                },
              ],
            },
          },
          revisions: {},
          version: 0,
        },
        ...routineTargets,
      },
    }));
  };

  syncTargets();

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
      return { routine: routinesList.find((r) => r.id === routineId) } as T;
    }
    if (action === "cancelRun") {
      const { routineId, runId } = args as RoutineArgs["cancelRun"];
      lastLog.set(`cancel:${routineId}:${runId ?? ""}`);
      runsMap[routineId] = (runsMap[routineId] ?? []).map((run) =>
        run.status === "running"
          ? {
              ...run,
              status: "failed",
              finishedAt: Date.now(),
              error: "Cancelled by user",
              steps: run.steps.map((s) =>
                s.status === "running"
                  ? { ...s, status: "failed", error: "Cancelled by user" }
                  : s,
              ),
            }
          : run,
      );
      routinesList = routinesList.map((r) =>
        r.id === routineId
          ? {
              ...r,
              runs: r.runs.map((run) =>
                run.status === "running"
                  ? { ...run, status: "failed", finishedAt: Date.now() }
                  : run,
              ),
            }
          : r,
      );
      syncTargets();
      return {
        routine: routinesList.find((r) => r.id === routineId),
        cancelled: true,
      } as T;
    }
    if (action === "triggers") {
      return {
        triggers: catalogTriggers,
        providers: [{ provider: "rss", status: "ready" }],
      } as T;
    }
    if (action === "verifyScript") {
      const req = args as RoutineArgs["verifyScript"];
      if (
        req.trigger?.provider === "rss" &&
        typeof req.trigger.config?.url === "string" &&
        !req.trigger.config.url.startsWith("https://")
      ) {
        throw new Error("rss trigger URL must use http or https");
      }
      const script =
        req.execution.mode === "script" ? req.execution.script : "";
      const declaredWrites =
        req.execution.mode === "script" ? (req.execution.writes ?? []) : [];
      const detectedWrites: ScriptVerificationReport["ast"]["detectedWrites"] =
        [];
      if (script.includes("tasks.comment")) {
        detectedWrites.push({
          permission: "tasks.comment",
          line: 4,
          column: 10,
        });
      }
      const missing = detectedWrites.filter(
        (item) => !declaredWrites.includes(item.permission),
      );
      if (missing.length > 0) {
        return {
          ok: false,
          ast: {
            ok: false,
            imports: ["eta:routine"],
            declaredWrites: [...declaredWrites],
            detectedWrites,
            detectedAiCalls: 0,
            detectedLoops: 0,
            hasCheck: false,
            hasRun: true,
            requiresTla: false,
            budgets: { maxAiCalls: 10, maxWrites: 20, maxDurationMs: 300_000 },
            issues: missing.map((item) => ({
              code: "undeclared_write",
              message: `undeclared write: ${item.permission}`,
              line: item.line,
              column: item.column,
            })),
          },
          tla: {
            ok: false,
            skipped: true,
            engine: "skipped",
            statesExplored: 0,
            distinctStates: 0,
          },
          errors: missing.map((item) => `undeclared write: ${item.permission}`),
        } as T;
      }
      return {
        ok: true,
        ast: {
          ok: true,
          imports: ["eta:routine"],
          declaredWrites: [...declaredWrites],
          detectedWrites,
          detectedAiCalls: 0,
          detectedLoops: 0,
          hasCheck: false,
          hasRun: true,
          requiresTla: false,
          budgets: { maxAiCalls: 10, maxWrites: 20, maxDurationMs: 300_000 },
          issues: [],
        },
        tla: {
          ok: true,
          skipped: true,
          engine: "skipped",
          statesExplored: 0,
          distinctStates: 0,
        },
        dryRun: {
          ok: true,
          durationMs: 42,
          summary: {
            triggered: true,
            matchedCount: 1,
            matchedPreview: [],
            plannedAiCalls: [],
            proposedWrites: declaredWrites.map((perm) => ({
              permission: perm,
              target: "#1",
              args: {},
            })),
            gateReason: null,
            steps: [
              {
                id: "dry-0",
                index: 0,
                kind: "code",
                title: "Dry-run scan",
                status: "completed",
                startedAt: now,
                finishedAt: now + 42,
                durationMs: 42,
                preview: '{ "ok": true }',
                commands: ["$ tasks.list"],
                error: null,
                skipReason: null,
                agentId: null,
                sessionId: null,
                tokenCount: 0,
              },
            ],
            proposedOutcome: {
              status: "sent",
              title: "Dry-run OK",
              report: "Preview body",
            },
          },
        },
        errors: [],
      } as T;
    }
    if (action === "update") {
      const patch = args as RoutineArgs["update"];
      lastLog.set(
        `update:${patch.routineId}:${patch.execution?.mode ?? "none"}:${patch.conversationId ?? "null"}`,
      );
      routinesList = routinesList.map((r) =>
        r.id === patch.routineId
          ? {
              ...r,
              ...(patch.name !== undefined ? { name: patch.name } : {}),
              ...(patch.conversationId !== undefined
                ? { conversationId: patch.conversationId }
                : {}),
              ...(patch.execution !== undefined
                ? { execution: patch.execution }
                : {}),
            }
          : r,
      );
      syncTargets();
      return {
        routine: routinesList.find((r) => r.id === patch.routineId),
      } as T;
    }
    if (action === "create") {
      const fields = args as RoutineArgs["create"];
      lastTrigger.set(JSON.stringify(fields.trigger?.config ?? null));
      lastLog.set(
        `create:${fields.execution?.mode ?? "none"}:${fields.conversationId ?? "null"}`,
      );
      const created: RoutineSummary = {
        id: `r-new-${routinesList.length + 1}`,
        name: fields.name,
        conversationId: fields.conversationId ?? null,
        schedule: fields.schedule,
        trigger: null,
        execution: fields.execution ?? null,
        timezone: fields.timezone,
        enabled: true,
        nextRunAt: now + hour,
        revising: false,
        unseenReports: 0,
        unseenFailures: 0,
        createdAt: now,
        updatedAt: now,
        runs: [],
      };
      routinesList = [created, ...routinesList];
      briefsMap[created.id] = [
        { version: 1, text: fields.brief, createdAt: now, feedback: null },
      ];
      runsMap[created.id] = [];
      syncTargets();
      return { routine: created } as T;
    }
    return undefined as T;
  };

  const c = () => palette("light");
  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <AutomationsPage />
        <Text testID="next-auto-pr3-log">{lastLog()}</Text>
        <Text>{`trigger:${lastTrigger()}`}</Text>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
