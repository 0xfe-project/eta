import type {
  AgentView,
  BackupSettings,
  BackupView,
  DataSpace,
  DataWorktrees,
  DiagnosticsSettings as DiagnosticsSettingsView,
  DiagnosticsStatus,
  LogEntry,
  LogQuery,
  MaintenanceAction,
  MaintenanceStatus,
  ProblemGroup,
  RunTrace,
  SpanView,
} from "@eta/client-contracts";
import { LOG_LEVELS } from "@eta/client-contracts";
import {
  colorScheme,
  mount,
  signal,
  Text,
  UrlScheme,
  View,
  windowSize,
} from "nsh";
import { palette, Palette } from "../../src/components";
import {
  createElementPicker,
  ElementPickerOverlay,
  ElementPicking,
} from "../../src/components/element-picker";
import { DiagnosticsSettings } from "../../src/pages/settings/diagnostics";
import { NotificationHost } from "../../src/components/notifications";
import { createLanguagePreference } from "../../src/i18n";
import { createHost, Host } from "../../src/services/host";

// Settings › Logs & debugging over a host that answers as the real one does: it filters by level,
// text and fingerprint, pages with `before`, keeps header names only, and refuses what it cannot
// use. The address picks the host: `.../old` has no diagnostics, `.../many` more than one page of
// entries, `.../clean` no problems, `.../held` answers a search for "slow" only when told to,
// `.../ahead` a database another build wrote, `.../failing` a daily backup that failed and a
// copy that went bad, `.../off` no problems, the daily backups off and the newest three days old,
// `.../picks` lets the user pick what a bundle holds, and makes it of the choice it was sent,
// `.../crashed` a host whose run before this one did not stop normally.
// "Log one more" writes an entry.

const page = UrlScheme.url()?.split("/").at(-1);
const clean = page === "clean" || page === "off";
const now = Date.now();

const entry = (id: number, change: Partial<LogEntry>): LogEntry => ({
  id,
  at: now - 1000 * (1000 - id),
  level: "info",
  source: "web",
  message: `entry ${id}`,
  detail: null,
  fingerprint: `f${id}`,
  traceId: null,
  attributes: {},
  ...change,
});

let logs: LogEntry[] = [
  entry(4, {
    level: "error",
    source: "llm",
    message: "model refused",
    detail: "Error: model refused\n    at call (llm.ts:1)",
    fingerprint: "refused",
    traceId: "trace-1",
    attributes: { status: 401 },
  }),
  entry(3, { level: "warn", message: "slow page", fingerprint: "slow" }),
  entry(2, {
    level: "error",
    source: "llm",
    message: "model refused",
    fingerprint: "refused",
  }),
  entry(1, { message: "host started" }),
];
if (page === "many")
  logs = Array.from({ length: 103 }, (_, index) => entry(103 - index, {}));

const runs: RunTrace[] = [
  {
    id: 2,
    traceId: "trace-2",
    agentId: null,
    title: null,
    sessionId: "0123456789abcdef",
    startedAt: now,
    endedAt: now,
    status: "aborted",
    modelCalls: 0,
    toolCalls: 0,
    toolErrors: 0,
  },
  {
    id: 1,
    traceId: "trace-1",
    agentId: "a-bo",
    title: "Plan the trip",
    sessionId: "s-1",
    startedAt: now - 4000,
    endedAt: now,
    status: "failed",
    modelCalls: 1,
    toolCalls: 2,
    toolErrors: 1,
  },
];

const span = (id: string, change: Partial<SpanView>): SpanView => ({
  spanId: id,
  parentId: "root",
  kind: "run",
  name: "invoke_agent",
  startedAt: now - 4000,
  endedAt: now,
  ok: true,
  attributes: {},
  ...change,
});
const traces: Record<string, SpanView[]> = {
  "trace-1": [
    span("root", {
      parentId: null,
      ok: false,
      attributes: {
        "gen_ai.agent.id": "a-bo",
        "gen_ai.conversation.id": "s-1",
        "eta.run.status": "failed",
      },
    }),
    span("m", {
      kind: "model",
      name: "chat sonnet",
      endedAt: now - 2000,
      attributes: {
        "gen_ai.usage.input_tokens": 1200,
        "gen_ai.usage.output_tokens": 34,
      },
    }),
    span("t", {
      kind: "tool",
      name: "execute_tool bash",
      startedAt: now,
      endedAt: now,
      ok: false,
      attributes: { "error.type": "exit", "process.exit.code": 2 },
    }),
  ],
  "trace-2": [
    span("root", {
      parentId: null,
      startedAt: now,
      endedAt: now,
      attributes: {
        "gen_ai.conversation.id": "0123456789abcdef",
        "eta.run.status": "aborted",
      },
    }),
  ],
};

let backups: BackupView[] = [
  {
    name: "daily-20261201T090000Z-1.0.0.sqlite",
    reason: "daily",
    at: now - (page === "off" ? 72 : 1) * 3_600_000,
    version: "1.0.0",
    migration: "0071-drop-conversation-goal",
    bytes: 40 * 1024 * 1024,
    check:
      page === "failing" ? "the file changed after the backup was made" : "ok",
    sameKey: true,
  },
];
let measured: DataSpace | null = null;
let worktrees: DataWorktrees | null = null;
let backupSettings: BackupSettings = {
  auto: page !== "off",
  keepDaily: 7,
  maxBytes: 1024 * 1024 * 1024,
  copyTo: null,
};

const settings: DiagnosticsSettingsView = {
  export: { enabled: false, endpoint: "", logs: true, traces: true },
  headers: [],
};

const problems = (): ProblemGroup[] =>
  clean || !logs.some((item) => item.fingerprint === "refused")
    ? []
    : [
        {
          fingerprint: "refused",
          level: "error",
          source: "llm",
          message: "model refused",
          count: 2,
          firstAt: now - 998_000,
          lastAt: now - 996_000,
        },
      ];

let maintenance: MaintenanceStatus | null = null;

let release = () => {};
const held = new Promise<void>((resolve) => {
  release = resolve;
});

function Fixture() {
  // As the app does: the language saved in storage, else the system's.
  createLanguagePreference();
  const host = createHost();
  const asked = signal("");
  const reads = signal(0);
  const status = (): DiagnosticsStatus => ({
    host: {
      version: "0.9.3",
      startedAt: now - 3 * 3_600_000,
      previous: {
        kind: page === "crashed" ? "unclean" : "stopped",
        at: now - 4 * 3_600_000,
      },
    },
    lastLogId: Math.max(0, ...logs.map((item) => item.id)),
    lastSpanId: 2,
    errors: 1,
    bytes: 2048,
    keepDays: 14,
    export: { sentAt: null, error: "HTTP 503", pending: 7 },
  });
  const push = () =>
    host.state.update((state) => ({
      ...state,
      targets: {
        ...state.targets,
        diagnostics: {
          version: 1,
          revisions: {},
          sections: {
            status: status(),
            settings: {
              export: { ...settings.export },
              headers: [...settings.headers],
            },
          },
        },
        data: {
          version: 1,
          revisions: {},
          sections: {
            backups: {
              backups: [...backups],
              resets: [],
              failed:
                page === "failing"
                  ? {
                      at: now - 2 * 3_600_000,
                      message:
                        "EACCES: permission denied, open '/Users/jo/.eta/backups/daily-20261204T070000Z-1.0.0.sqlite'",
                    }
                  : null,
              copyFailed:
                page === "failing"
                  ? {
                      at: now - 3_600_000,
                      message:
                        "ENOENT: no such file or directory, stat '/Volumes/Backup/eta'",
                    }
                  : null,
            },
            settings: { ...backupSettings },
            check: {
              at: clean ? Date.now() : null,
              ...(page === "ahead" ? { ahead: ["0072-run-labels"] } : {}),
            },
            space: measured,
            worktrees,
            walking: null,
            places: [
              { key: "data", path: "/Users/jo/.eta", kind: "folder" },
              {
                key: "database",
                path: "/Users/jo/.eta/eta.sqlite",
                kind: "file",
              },
              { key: "logs", path: "/Users/jo/.eta/logs.sqlite", kind: "file" },
              {
                key: "backups",
                path: "/Users/jo/.eta/backups",
                kind: "folder",
              },
              {
                key: "worktrees",
                path: "/Users/jo/.eta/worktrees",
                kind: "folder",
              },
            ],
            program: "/Applications/Eta.app/Contents/eta-host",
            maintenance,
          },
        },
      },
    }));
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops:
      page === "old"
        ? ["agents.list"]
        : [
            "diagnostics.logs",
            "diagnostics.bundle",
            "data.backupNow",
            ...(page === "picks"
              ? ["diagnostics.bundleSessions", "diagnostics.bundleSize"]
              : []),
          ],
    targets: {
      agents: {
        version: 1,
        revisions: {},
        sections: {
          list: [{ id: "a-bo", name: "Bo" } as unknown as AgentView],
        },
      },
    },
  }));
  push();

  const methods: Record<string, (args: Record<string, unknown>) => unknown> = {
    logs(args) {
      const query = args as LogQuery;
      const found = logs.filter(
        (item) =>
          LOG_LEVELS.indexOf(item.level) >=
            LOG_LEVELS.indexOf(query.level ?? "debug") &&
          item.message.includes(query.search ?? "") &&
          item.fingerprint === (query.fingerprint ?? item.fingerprint) &&
          item.source === (query.source ?? item.source) &&
          item.traceId === (query.traceId ?? item.traceId) &&
          item.at >= (query.since ?? 0) &&
          item.id < (query.before ?? Number.MAX_SAFE_INTEGER),
      );
      const limit = query.limit ?? 100;
      return { entries: found.slice(0, limit), more: found.length > limit };
    },
    problems,
    runs: () => ({ runs: logs.length ? runs : [], more: false }),
    trace: ({ traceId }) => ({
      spans: traces[String(traceId)] ?? [],
      logs: logs.filter((item) => item.traceId === traceId),
    }),
    report: () => ({ text: "eta report" }),
    bundle: (args) => ({
      name: "eta-diagnostics-20261203T010000Z.json",
      text: page === "picks" ? JSON.stringify(args) : "{}",
    }),
    bundleSize: (args) => ({ bytes: JSON.stringify(args).length }),
    bundleSessions: (args) =>
      [
        {
          sessionId: "eta-s1",
          title: "Fix the login redirect",
          lastRunAt: Date.now(),
          bytes: 2048,
        },
        {
          sessionId: "eta-s2",
          title: "Rename the settings page",
          lastRunAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
          bytes: 4096,
        },
      ].filter((session) => session.lastRunAt >= Number(args.since)),
    backupNow() {
      const name = `manual-${backups.length}-1.0.0.sqlite`;
      backups = [
        { ...backups[0]!, name, reason: "manual", at: Date.now() },
        ...backups,
      ];
      return { name };
    },
    space() {
      measured = {
        at: Date.now(),
        total: 100 * 1024 * 1024,
        entries: [
          { name: "eta.sqlite", bytes: 100 * 1024 * 1024 },
          { name: "worktrees", bytes: null },
        ],
      };
      return measured;
    },
    measureWorktrees() {
      worktrees = {
        at: Date.now(),
        total: 200 * 1024 * 1024,
        entries: [{ name: "task-1", bytes: 200 * 1024 * 1024 }],
      };
      return {};
    },
    stopWorktrees: () => ({}),
    reveal: () => ({}),
    maintain(args) {
      maintenance = {
        id: "m1",
        action: args as unknown as MaintenanceAction,
        state: "running",
        phase: "stopping",
        error: null,
        startedAt: Date.now(),
        endedAt: null,
        output: [],
      };
      return { id: "m1" };
    },
    sources: () => ["llm", "web"],
    delete({ name }) {
      backups = backups.filter((one) => one.name !== name);
      return {};
    },
    setSettings(args) {
      if (typeof args.copyTo === "string" && !args.copyTo.startsWith("/"))
        throw new Error("invalid_setting: copyTo: it is not a full path");
      backupSettings = { ...backupSettings, ...args };
      return backupSettings;
    },
    clear() {
      logs = [];
      return {};
    },
    setExport(args) {
      const next = { ...settings.export, ...args };
      if (next.endpoint !== "" && !URL.canParse(next.endpoint))
        throw new Error("invalid_endpoint: not an address");
      if (
        next.endpoint === "" ||
        (settings.export.endpoint !== "" &&
          new URL(next.endpoint).origin !==
            new URL(settings.export.endpoint).origin)
      )
        settings.headers = [];
      settings.export = next;
      return next;
    },
    setHeader({ name, value }) {
      if (settings.export.endpoint === "")
        throw new Error("invalid_endpoint: not an address");
      const key = String(name).toLowerCase();
      settings.headers = settings.headers.filter((item) => item !== key);
      if (value !== null) settings.headers.push(key);
      return { headers: settings.headers };
    },
    testExport: () => ({ ok: false, error: "HTTP 401" }),
  };
  const stub = Object.assign(host, {
    call: async (
      _target: string,
      method: string,
      args: Record<string, unknown>,
    ) => {
      const result = methods[method]!(args);
      if (page === "held" && args.search === "slow") {
        asked.set("search held");
        await held;
        asked.set("search answered");
      }
      if (method === "logs") reads.update((count) => count + 1);
      push();
      return result;
    },
  });
  const c = () => palette(colorScheme());
  return (
    <Palette.Provider value={c}>
      <ElementPicking.Provider value={createElementPicker()}>
        <Host.Provider value={stub}>
          <View style={{ flex: 1, backgroundColor: c().canvas }}>
            <View
              role="button"
              accessibilityLabel="Log one more"
              onPress={() => {
                const id = logs[0]!.id + 1;
                logs = [entry(id, { message: "just now" }), ...logs];
                push();
              }}
            >
              <Text>{`${reads()} reads`}</Text>
            </View>
            <View
              role="button"
              accessibilityLabel="Answer the held search"
              onPress={() => release()}
            >
              <Text>{asked()}</Text>
            </View>
            <DiagnosticsSettings
              layout={windowSize().width < 600 ? "phone" : "desktop"}
              onBack={() => {}}
            />
          </View>
        </Host.Provider>
        <ElementPickerOverlay />
        <NotificationHost />
      </ElementPicking.Provider>
    </Palette.Provider>
  );
}
mount(() => <Fixture />);
