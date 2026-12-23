import type {
  RoutineSummary,
  RunView,
  WebhookTriggerInfo,
} from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { host as nshHost, mount, signal, Text, View } from "nsh";
import { palette, Palette } from "../../src/components/theme";
import { AutomationsPage } from "../../src/next/pages/automations";
import { NextChatHeader } from "../../src/next/pages/chat/chat-header";
import { GroupRoutinesPill } from "../../src/pages/chat/group-routines-pill";
import { Routines } from "../../src/pages/routines/routines";
import { createHost, Host } from "../../src/services/host";
import { activeToasts } from "../../src/shared/toast-store";

// Both skins on a Host that holds every submit until the test sends "ok" or "fail" for the
// oldest one. Reads answer at once, unless "hold reads" was sent.

const now = Date.now();
const calls = signal<string[]>([]);
const mode = signal("legacy");
const waiting: {
  action: string;
  args: Record<string, unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}[] = [];
let holdReads = false;
let failReads = false;

const finished = (id: string): RunView => ({
  id: `${id}-done`,
  routineId: id,
  startedBy: "schedule",
  status: "sent",
  startedAt: now - 60_000,
  finishedAt: now - 30_000,
  title: "All good",
  sessionId: null,
  report: "All good",
  error: null,
  gateReason: null,
  seenAt: now,
  feedback: [],
  steps: [],
});

const routine = (
  id: string,
  name: string,
  extra: Partial<RoutineSummary> = {},
): RoutineSummary => ({
  id,
  name,
  conversationId: null,
  schedule: { kind: "daily", time: "09:00" },
  trigger: null,
  execution: { mode: "prompt" },
  timezone: "UTC",
  enabled: true,
  nextRunAt: null,
  revising: false,
  unseenReports: 0,
  unseenFailures: 0,
  createdAt: now - 86_400_000,
  updatedAt: now,
  runs: [finished(id)],
  ...extra,
});

const items: RoutineSummary[] = [
  routine("alpha", "Alpha"),
  routine("hook", "Hook", {
    schedule: null,
    trigger: {
      provider: "webhook",
      source: "webhook",
      trigger: "webhook",
      accountId: null,
      config: {},
      mode: "webhook",
      pollingIntervalMinutes: null,
      instanceId: "ti-1",
      status: "active",
    } as RoutineSummary["trigger"],
  }),
  routine("live", "Live", {
    runs: [
      {
        ...finished("live"),
        id: "live-run",
        status: "running",
        finishedAt: null,
      },
    ],
  }),
  routine("code", "Code", {
    execution: {
      mode: "script",
      script:
        'import { routine } from "eta:routine";\nexport async function run() { return routine.noNews(); }',
      writes: [],
    },
  }),
];

const info: WebhookTriggerInfo = {
  routineId: "hook",
  path: "/hooks/first",
  publicUrl: null,
  authMode: "header",
  headerName: "Authorization",
  secret: "first-secret",
  hasSecret: true,
};

const verification = {
  ok: false,
  ast: {
    ok: false,
    imports: [],
    declaredWrites: [],
    detectedWrites: [],
    detectedAiCalls: 0,
    detectedLoops: 0,
    hasCheck: false,
    hasRun: true,
    requiresTla: false,
    budgets: { maxAiCalls: 1, maxWrites: 1, maxDurationMs: 1 },
    issues: [],
  },
  tla: {
    ok: false,
    skipped: true,
    engine: "skipped",
    statesExplored: 0,
    distinctStates: 0,
  },
  errors: ["script refused"],
};

function answer(action: string, args: Record<string, unknown>): unknown {
  const current = items.find((item) => item.id === args.routineId) ?? items[0]!;
  if (action === "delete") return { routineId: current.id };
  if (action === "run")
    return { routine: current, run: { id: `${current.id}-new` } };
  if (action === "webhookInfo") return info;
  if (action === "webhookSetSecret")
    return { ...info, secret: args.secret as string };
  if (action === "webhookRotate") return { ...info, path: "/hooks/rotated" };
  if (action === "verifyScript") return verification;
  return { routine: current, message: {} };
}

function Fixture() {
  const host = createHost();
  const target = <T,>(sections: T) => ({ sections, revisions: {}, version: 0 });
  const captainOn = signal(true);
  const publish = (list: RoutineSummary[]) =>
    host.state.update((state) => ({
      ...state,
      targets: {
        ...state.targets,
        agents: target({ list: [] }),
        conversations: target({ list: [] }),
        routines: target({
          list,
          drafts: [],
          status: {
            captainOn: captainOn(),
            reason: captainOn() ? null : "supervisor_off",
          },
        }),
        ...Object.fromEntries(
          list.map((item) => [
            `routines.${item.id}`,
            target({
              info: item,
              briefs: [
                {
                  version: 1,
                  text: "Do it.",
                  createdAt: now,
                  feedback: null,
                },
              ],
              runs: item.runs.map((run) => ({
                ...finished(item.id),
                ...run,
              })),
            }),
          ]),
        ),
      },
    }));
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: [
      "routines.create",
      "routines.update",
      "routines.delete",
      "routines.run",
      "routines.cancelRun",
      "routines.webhookInfo",
      "routines.webhookRotate",
      "routines.webhookSetSecret",
      "captain.setSetting",
    ],
  }));
  publish(items);
  host.call = (<T,>(
    name: string,
    action: string,
    args: Record<string, unknown>,
  ): Promise<T> => {
    if (action === "seen") return Promise.resolve({} as T);
    calls.update((all) => [
      ...all,
      `${name}.${action} ${JSON.stringify(args)}`,
    ]);
    if (action === "triggers")
      return Promise.resolve({ triggers: [], providers: [] } as T);
    if (action === "webhookInfo" && !holdReads) {
      if (failReads)
        return Promise.reject(new WireError("server", "no webhook today"));
      return Promise.resolve(info as T);
    }
    return new Promise<T>((resolve, reject) => {
      waiting.push({
        action,
        args,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
    });
  }) as typeof host.call;

  const addRun = (id: string) =>
    publish(
      items.map((item) =>
        item.id === id
          ? {
              ...item,
              runs: [
                ...item.runs,
                {
                  ...finished(id),
                  id: `${id}-new`,
                  startedAt: now - 2 * 86_400_000,
                  title: "Earlier",
                  report: "Body of the new run",
                } as RunView,
              ],
            }
          : item,
      ),
    );
  nshHost.on("ok", () => {
    const call = waiting.shift();
    if (call?.action === "run") addRun(call.args.routineId as string);
    if (call) call.resolve(answer(call.action, call.args));
  });
  nshHost.on("fail", () => {
    waiting.shift()?.reject(new WireError("server", "refused by host"));
  });
  nshHost.on("hold-reads", () => {
    holdReads = true;
  });
  nshHost.on("fail-reads", () => {
    failReads = true;
  });
  nshHost.on("heal-reads", () => {
    failReads = false;
  });
  nshHost.on("captain-off", () => {
    captainOn.set(false);
    publish(items);
  });
  let touched = 0;
  nshHost.on("touch-hook", () => {
    touched += 1;
    publish(
      items.map((item) =>
        item.id === "hook" ? { ...item, updatedAt: now + touched } : item,
      ),
    );
  });
  for (const name of ["legacy", "next", "pill", "header"])
    nshHost.on(`show-${name}`, () => mode.set(name));

  const Log = () => (
    <View>
      <Text testID="calls">{`calls:${calls().length}`}</Text>
      {calls().map((call, index) => (
        <Text>{`#${index + 1} ${call}`}</Text>
      ))}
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
            <Routines layout="desktop" onCaptain={() => {}} />
          </If>
          <If when={mode() === "next"}>
            <AutomationsPage />
          </If>
          <If when={mode() === "pill"}>
            <GroupRoutinesPill
              routines={host.list<RoutineSummary>("routines")}
              captainOn={captainOn()}
              onOpenRoutine={() => {}}
            />
          </If>
          <If when={mode() === "header"}>
            <NextChatHeader
              title="Group"
              groupRoutines={host.list<RoutineSummary>("routines")}
              captainOn={captainOn()}
            />
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
