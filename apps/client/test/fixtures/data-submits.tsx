import type {
  BackupView,
  DataSpace,
  DiagnosticsSettings as DiagnosticsSettingsView,
} from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { host as nshHost, mount, signal, Text, View } from "nsh";
import { palette, Palette } from "../../src/components/theme";
import { DiagnosticsSection } from "../../src/next/pages/settings/diagnostics-section";
import { DiagnosticsSettings } from "../../src/pages/settings/diagnostics";
import {
  createHost,
  Host,
  isConnectionWireError,
} from "../../src/services/host";
import { activeToasts } from "../../src/shared/toast-store";

// Settings › Logs & debugging in both skins on a Host that holds every submit until the test sends
// "ok" or "fail" for the oldest one. Lists and sizes answer at once and are not logged. "no-space"
// drops the last measure, "walking" has the checkouts being measured, "picks" lets the host take
// a choice of what a bundle holds, "fail-sources" refuses the list of log sources.

const now = Date.now();
const calls = signal<string[]>([]);
const sourceReads = signal(0);
const mode = signal("");
const waiting: {
  action: string;
  resolve: () => void;
  reject: (error: unknown) => void;
}[] = [];

const backup: BackupView = {
  name: "daily-a.sqlite",
  reason: "daily",
  at: now - 3_600_000,
  version: "1.0.0",
  migration: "0071",
  bytes: 40 * 1024 * 1024,
  check: "ok",
  sameKey: true,
};
const measure: DataSpace = {
  at: now,
  total: 100 * 1024 * 1024,
  entries: [
    { name: "eta.sqlite", bytes: 100 * 1024 * 1024 },
    { name: "worktrees", bytes: null },
  ],
};
const diagnostics: DiagnosticsSettingsView = {
  export: {
    enabled: false,
    endpoint: "http://collector.test:4318",
    logs: true,
    traces: true,
  },
  headers: ["x-old"],
};

let space: DataSpace | null = measure;
let walking: { files: number } | null = null;
let picks = false;
let failSources = false;

function answer(action: string): unknown {
  if (action === "check") return { ok: true, at: Date.now() };
  if (action === "space") return measure;
  if (action === "testExport") return { ok: false, error: "HTTP 401" };
  if (action === "report") return { text: "eta report" };
  if (action === "bundle")
    return { name: "bundle.json", text: "bundle body text" };
  return {};
}

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://127.0.0.1:1", local: true });
  const publish = () =>
    host.state.update((state) => ({
      ...state,
      status: "open",
      ops: [
        "diagnostics.logs",
        "diagnostics.sources",
        "diagnostics.problems",
        "diagnostics.runs",
        "diagnostics.report",
        "diagnostics.bundle",
        ...(picks
          ? ["diagnostics.bundleSessions", "diagnostics.bundleSize"]
          : []),
        "data.check",
        "data.backupNow",
        "data.space",
        "data.maintain",
      ],
      targets: {
        diagnostics: {
          version: (state.targets.diagnostics?.version ?? 0) + 1,
          revisions: {},
          sections: { settings: diagnostics },
        },
        data: {
          version: (state.targets.data?.version ?? 0) + 1,
          revisions: {},
          sections: {
            backups: {
              backups: [backup],
              resets: [],
              failed: null,
              copyFailed: null,
            },
            settings: {
              auto: true,
              keepDaily: 7,
              maxBytes: null,
              copyTo: null,
            },
            check: { at: null },
            space,
            worktrees: null,
            walking,
            places: [{ key: "data", path: "/srv/eta", kind: "folder" }],
            program: "eta-host",
            maintenance: null,
          },
        },
      },
    }));
  publish();

  host.call = (<T,>(
    target: string,
    action: string,
    args: Record<string, unknown>,
    options?: { timeoutMs?: number; silent?: boolean },
  ): Promise<T> => {
    if (action === "logs")
      return Promise.resolve({ entries: [], more: false } as T);
    if (action === "runs")
      return Promise.resolve({ runs: [], more: false } as T);
    if (action === "problems" || action === "bundleSessions")
      return Promise.resolve([] as T);
    if (action === "bundleSize") return Promise.resolve({ bytes: 10 } as T);
    if (action === "sources") {
      sourceReads.update((count) => count + 1);
      return failSources
        ? Promise.reject(new WireError("server", "no sources"))
        : Promise.resolve(["llm"] as T);
    }
    calls.update((all) => [
      ...all,
      `${target}.${action} ${JSON.stringify(args)}${options?.timeoutMs === undefined ? "" : ` timeoutMs=${options.timeoutMs}`}`,
    ]);
    return new Promise<T>((resolve, reject) => {
      waiting.push({
        action,
        resolve: () => resolve(answer(action) as T),
        reject: (error) => {
          if (!options?.silent && isConnectionWireError(error))
            host.noteBlocked();
          reject(error);
        },
      });
    });
  }) as typeof host.call;

  nshHost.on("ok", () => waiting.shift()?.resolve());
  const refuse = (message: string) =>
    waiting.shift()?.reject(new WireError("server", message));
  nshHost.on("fail", () => refuse("refused by host"));
  nshHost.on("fail-path", () => refuse("copy path is not writable"));
  nshHost.on("fail-header", () => refuse("invalid_header: not a header name"));
  nshHost.on("no-space", () => {
    space = null;
    publish();
  });
  nshHost.on("walking", () => {
    walking = { files: 12 };
    publish();
  });
  nshHost.on("picks", () => {
    picks = true;
    publish();
  });
  nshHost.on("fail-sources", () => {
    failSources = true;
  });
  for (const name of ["legacy", "next"])
    nshHost.on(`show-${name}`, () => mode.set(name));

  const Log = () => (
    <View>
      <Text testID="calls">{`calls:${calls().length}`}</Text>
      {calls().map((call, index) => (
        <Text>{`#${index + 1} ${call}`}</Text>
      ))}
      <Text>{`source-reads:${sourceReads()}`}</Text>
      <Text>{`banner:${host.error()}`}</Text>
      <Text>{`toasts:${activeToasts()
        .map((toast) => `${toast.title}/${toast.body ?? ""}`)
        .join(";")}`}</Text>
    </View>
  );

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light")}>
        <View style={{ flex: 1 }}>
          <Log />
          <If when={mode() === "legacy"}>
            <DiagnosticsSettings layout="desktop" onBack={() => {}} />
          </If>
          <If when={mode() === "next"}>
            <DiagnosticsSection />
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
