import type {
  ConversationInfo,
  ConversationSummary,
  MachineView,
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

function machine(
  kind: MachineView["kind"],
  status: MachineView["status"],
): MachineView {
  return {
    id: "machine",
    kind,
    name: kind === "primary" ? "This Mac" : "gpu-box",
    status,
    fingerprint: null,
    home: "/Users/ada",
    os: kind === "primary" ? "darwin" : "linux",
    maxActiveRuns: 4,
    createdAt: 0,
    lastSeenAt: 0,
    version: null,
    platform: null,
    install: null,
    protocol: null,
    updateError: null,
    tailnetNode: null,
    build: null,
  };
}

/** What the panel asked the host, so the test can see there is no Run. */
const calls = signal<string[]>([]);

/**
 * A conversation whose project is on a `primary`, `daemon` or `ssh` machine, with a Terminal tab.
 * `running` is a terminal the project already has on its machine (another window opened it, or
 * this app before it was closed): the tab attaches to it instead of opening another.
 */
export function mountTerminal(
  kind: MachineView["kind"],
  options: {
    status?: MachineView["status"];
    running?: boolean;
    /** What the terminal kept, as `terminalAttach` gives it back. */
    replay?: string;
  } = {},
) {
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
      ops: [
        "projects.terminalOpen",
        "projects.terminalList",
        "projects.terminalAttach",
        "projects.directory",
        "projects.readFile",
      ],
      targets: {
        ...state.targets,
        conversations: list([summary]),
        projects: list([project]),
        machines: list([machine(kind, options.status ?? "online")]),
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
    host.call = (async (_target: string, action: string, args?: unknown) => {
      calls.update((prev) => [...prev, `${action} ${JSON.stringify(args)}`]);
      if (action === "directory")
        return { path: "", entries: [], truncated: false };
      if (action === "terminalList")
        return {
          terminals: options.running
            ? [{ terminalId: "term-0", open: true, code: null, startedAt: 0 }]
            : [],
        };
      if (action === "terminalOpen") return { terminalId: "term-1" };
      if (action === "terminalAttach")
        return {
          text: options.replay ?? "$ ",
          end: (options.replay ?? "$ ").length,
          open: true,
          code: null,
        };
      return undefined;
    }) as typeof host.call;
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
        <Text>{`Calls: ${calls().join("\n")}`}</Text>
      </Host.Provider>
    );
  }
  mount(Fixture);
}
