import type {
  ConversationInfo,
  ConversationSummary,
  MachineView,
  ProjectView,
} from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import { host as nshHost, mount, signal, Text, View, windowSize } from "nsh";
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

const machine: MachineView = {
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
  platform: null,
  install: null,
  protocol: null,
  updateError: null,
  tailnetNode: null,
  build: null,
};

/** What the Files tab asked the host, one `call:<action>` per call. */
const calls = signal<string[]>([]);

/**
 * A local project's Files tab, plus a button that pushes a host snapshot the
 * tab does not read (a `noise` target). The list, the preview and the shell
 * must stay as they are.
 */
function mountSteady() {
  function Fixture() {
    const host = createHost();
    const list = <T,>(items: T[]) => ({
      sections: { list: items },
      revisions: {},
      version: 1,
    });
    let pushed = 0;
    function push() {
      pushed += 1;
      calls.update((prev) => [...prev, "call:pushed"]);
      host.state.update((state) => ({
        ...state,
        targets: {
          ...state.targets,
          noise: {
            sections: { tick: pushed },
            revisions: { tick: String(pushed) },
            version: 1,
          },
        },
      }));
    }
    nshHost.on("push-state", push);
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
    host.call = (async (_target: string, action: string, args?: unknown) => {
      calls.update((prev) => [...prev, `call:${action}`]);
      if (action === "directory") {
        return {
          path: "",
          truncated: false,
          entries: [
            { name: "app.ts", path: "app.ts", kind: "file" },
            { name: "README.md", path: "README.md", kind: "file" },
          ],
        };
      }
      if (action === "readFile") {
        const path = (args as { path?: string } | undefined)?.path ?? "";
        return {
          kind: "text",
          path,
          text:
            path === "README.md"
              ? "# Notes\nA short plan.\n"
              : "steady-preview-body\n",
          size: 20,
          truncated: false,
        };
      }
      if (action === "terminalList") return { terminals: [] };
      if (action === "terminalOpen") return { terminalId: "term-1" };
      if (action === "terminalAttach")
        return { text: "", end: 0, open: true, code: null };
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
          <View
            role="button"
            accessibilityLabel="Push state"
            onPress={push}
            style={{ height: 32, flexShrink: 0 }}
          >
            <Text>Push state</Text>
          </View>
          <Conversation
            id="group"
            layout={layout()}
            onTask={noop}
            onRelatedTask={noop}
            onAccessLost={noop}
            onRoutines={noop}
            onCloseTask={noop}
          />
          <Text>{calls().join("\n")}</Text>
        </View>
      </Host.Provider>
    );
  }
  mount(Fixture);
}

mountSteady();
