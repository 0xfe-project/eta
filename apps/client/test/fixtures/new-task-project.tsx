import type { BoardTaskView, ConversationSummary } from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { mount, signal, Storage, Text, View } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { NextTasksPage } from "../../src/next/pages/tasks/tasks-page";
import { NewTask } from "../../src/pages/tasks/new-task";
import { createHost, Host } from "../../src/services/host";

// The new task form of each UI on a host that refuses a task no project can be read from, as the
// real one does. Storage `ui` picks the form, `groups` is "none" for a host without groups.
const now = Date.now();
const group = (id: string, name: string) =>
  ({
    id,
    projectId: `project-${id}`,
    kind: "group",
    name,
    archived: false,
    stewardId: null,
    participants: [
      { agentId: "ada", sessionId: null, lastSeq: 0, status: "idle" },
    ],
    lastSeq: 0,
    readSeq: 0,
    unread: 0,
    preview: "",
    lastMessageAt: null,
    createdAt: now,
    updatedAt: now,
  }) as unknown as ConversationSummary;

const parent = {
  id: "parent",
  number: 7,
  title: "Design pass",
  status: "todo",
  createdBy: { kind: "user", agentId: null },
  assigneeAgentId: "ada",
  conversationId: "design",
  runStatus: null,
  comments: 0,
  createdAt: now,
  updatedAt: now,
} as unknown as BoardTaskView;

const sixHoursAgo = now - 6 * 60 * 60 * 1000;
const older = {
  ...parent,
  id: "older",
  number: 6,
  title: "Copy pass",
  createdAt: sixHoursAgo,
  updatedAt: sixHoursAgo,
};

const list = (entries: unknown[]) => ({
  version: 1,
  revisions: {},
  sections: { list: entries },
});

interface Sent {
  parent?: string;
  conversationId?: string;
}

function Fixture(props: { ui: string; withGroups: boolean }) {
  const host = createHost();
  const sent = signal<string[]>([]);
  host.address.set({ origin: "http://example.invalid" });
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: list([{ id: "ada", name: "Ada" }]),
      conversations: list(
        props.withGroups
          ? [group("design", "Design"), group("launch", "Launch")]
          : [],
      ),
      tasks: list([parent, older]),
    },
  }));
  host.call = (async (target: string, action: string, args?: unknown) => {
    if (`${target}.${action}` !== "tasks.create") return {};
    const { parent: under, conversationId } = args as Sent;
    sent.update((all) => [...all, `${under ?? "-"}/${conversationId ?? "-"}`]);
    if (!under && !conversationId)
      throw new WireError("server", "a task needs a project to work in");
    return { tasks: [{ id: "made" }] };
  }) as typeof host.call;
  return (
    <Host.Provider value={host}>
      <EtaQueryProvider host={host}>
        <View style={{ flex: 1 }}>
          <Text>{`sent: ${sent().join(" ")}`}</Text>
          <Text>{`refused: ${host.error()}`}</Text>
          <If
            when={props.ui === "colorful"}
            else={
              <NewTask phone={false} onOpen={() => {}} onClose={() => {}} />
            }
          >
            <NextTasksPage
              conversationId="launch"
              onOpenTaskInChat={() => {}}
            />
          </If>
        </View>
      </EtaQueryProvider>
    </Host.Provider>
  );
}

void Promise.all([Storage.getItem("ui"), Storage.getItem("groups")]).then(
  ([ui, groups]) =>
    mount(() => (
      <Fixture ui={ui ?? "colorful"} withGroups={groups !== "none"} />
    )),
);
