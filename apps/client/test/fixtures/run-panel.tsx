import type {
  ConversationInfo,
  ConversationSummary,
  MachineView,
  ProjectRunOutput,
  ProjectRunStatus,
  ProjectView,
} from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import { mount, signal, Text, View, windowSize } from "nsh";
import { Conversation } from "../../src/pages/chat/conversation";
import { createHost, Host } from "../../src/services/host";

const summary: ConversationSummary = {
  id: "group",
  projectId: "project",
  kind: "group",
  name: "Website redesign",
  archived: false,
  stewardId: null,
  participants: [],
  lastSeq: 0,
  readSeq: 0,
  unread: 0,
  preview: "",
  lastMessageAt: null,
  createdAt: 0,
  updatedAt: 0,
};

const info: ConversationInfo = {
  id: "group",
  projectId: "project",
  kind: "group",
  name: "Website redesign",
  goal: "",
  decided: "",
  archived: false,
  stewardId: null,
  readSeq: 0,
  lastSeq: 0,
  createdAt: 0,
  updatedAt: 0,
};

const project: ProjectView = {
  id: "project",
  machineId: "machine",
  path: "/Users/ada/Developer/eta",
  display: "~/Developer/eta",
  name: "eta",
  kind: "project",
  ownerAgentId: null,
  archived: false,
  createdAt: 0,
  updatedAt: 0,
};

const machine = {
  id: "machine",
  kind: "primary",
  name: "This Mac",
  status: "online",
  fingerprint: null,
  home: "/Users/ada",
  os: "darwin",
  maxActiveRuns: 4,
  createdAt: 0,
  lastSeenAt: 0,
  version: null,
  platform: "darwin-arm64",
  install: null,
  protocol: null,
  updateError: null,
  tailnetNode: null,
  build: null,
} as MachineView;

const running: ProjectRunStatus = {
  running: true,
  code: null,
  timedOut: false,
  aborted: false,
};

function lines(from: number, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    stream: "stdout" as const,
    text: `line ${from + index}`,
  }));
}

/** What the panel's host does with a run, so the test can see the calls. */
const calls = signal<string[]>([]);
let stream: ProjectRunOutput = { chunks: lines(0, 80), truncated: false };

function publish(
  host: ReturnType<typeof createHost>,
  runId: string,
  status: ProjectRunStatus,
  output: ProjectRunOutput,
) {
  host.state.update((state) => ({
    ...state,
    targets: {
      ...state.targets,
      [`projects.runs.${runId}`]: {
        sections: { status, output },
        revisions: {},
        version: 1,
      },
    },
  }));
}

function Fixture() {
  const host = createHost();
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });
  host.state.update((state) => ({
    ...state,
    status: "open",
    // The Files tab is offered only when the host can list a directory.
    ops: ["projects.directory", "projects.run", "projects.runStop"],
    targets: {
      ...state.targets,
      conversations: list([summary]),
      projects: list([project]),
      machines: list([machine]),
      agents: list([]),
      tasks: list([]),
      artifacts: list([]),
      "conversations.group": {
        sections: {
          info,
          members: [],
          timeline: { messages: [], hasMore: false, held: [] },
        },
        revisions: {},
        version: 1,
      },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  host.call = async <T,>(_target: string, action: string, args?: unknown) => {
    if (action === "run" || action === "runStop")
      calls.update((prev) => [...prev, `${action} ${JSON.stringify(args)}`]);
    if (action !== "run") {
      if (action === "runStop") {
        const runId = (args as { runId?: string } | undefined)?.runId ?? "";
        publish(
          host,
          runId,
          {
            running: false,
            code: 143,
            timedOut: false,
            aborted: true,
          },
          stream,
        );
        return { stopped: true } as T;
      }
      return undefined as T;
    }
    const command = (args as { command?: string } | undefined)?.command ?? "";
    if (command === "stream") {
      stream = { chunks: lines(0, 80), truncated: false };
      publish(host, "run-stream", running, stream);
      return { runId: "run-stream" } as T;
    }
    if (command === "truncate") {
      publish(
        host,
        "run-truncate",
        {
          running: false,
          code: 0,
          timedOut: false,
          aborted: false,
        },
        {
          chunks: [{ stream: "stdout", text: "xxxx" }],
          truncated: true,
        },
      );
      return { runId: "run-truncate" } as T;
    }
    publish(
      host,
      "run-ok",
      {
        running: false,
        code: 0,
        timedOut: false,
        aborted: false,
      },
      {
        chunks: [{ stream: "stdout", text: "OUTPUT-OK" }],
        truncated: false,
      },
    );
    return { runId: "run-ok" } as T;
  };
  const layout = (): Layout =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1200
        ? "tablet"
        : "desktop";
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <Conversation
          id="group"
          layout={layout()}
          onTask={noop}
          onRelatedTask={noop}
          onAccessLost={noop}
          onRoutines={noop}
          onCloseTask={noop}
        />
      </View>
      <View
        role="button"
        accessibilityLabel="Append output"
        onPress={() => {
          stream = {
            chunks: [...stream.chunks, ...lines(stream.chunks.length, 10)],
            truncated: false,
          };
          publish(host, "run-stream", running, stream);
        }}
      >
        <Text>Append output</Text>
      </View>
      <Text>{`Calls: ${calls().join("\n")}`}</Text>
    </Host.Provider>
  );
}

mount(Fixture);
