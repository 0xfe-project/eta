import { WireError } from "@eta/client-contracts/wire";
import type {
  AgentRuntimeInfo,
  AgentView,
  BoardTaskDetail,
  CaptainOperationView,
  ConversationSummary,
  MachineView,
  PlaceCapabilities,
  PlaceListing,
  ProjectView,
  ProvidersView,
  TaskRunView,
} from "@eta/client-contracts";
import { mount, signal, Text, UrlScheme, View } from "nsh";
import { Button } from "../../src/components";
import { Proposal } from "../../src/pages/chat/approvals";
import { InviteAgents } from "../../src/pages/chat/members";
import { NewConversation } from "../../src/pages/new-conversation";
import { ConversationMembers } from "../../src/pages/new-conversation/conversation-members";
import { AgentEditor } from "../../src/pages/settings/agents/editor";
import { AgentSetting } from "../../src/pages/settings/setting-row";
import { NewTask } from "../../src/pages/tasks/new-task";
import { TaskDetail } from "../../src/pages/tasks/task-detail";
import { createHost, Host } from "../../src/services/host";

const now = Date.now();

const machines: MachineView[] = [
  {
    id: "m-primary",
    name: "studio",
    kind: "primary",
    status: "online",
    fingerprint: null,
    home: null,
    os: "linux",
    maxActiveRuns: 2,
    createdAt: now,
    lastSeenAt: now,
    version: null,
    platform: "linux-x64",
    install: null,
    protocol: null,
    updateError: null,
    tailnetNode: null,
    build: null,
  },
  {
    id: "m-daemon",
    name: "gpu-box",
    kind: "daemon",
    status: "online",
    fingerprint: null,
    home: null,
    os: "win32",
    maxActiveRuns: 2,
    createdAt: now,
    lastSeenAt: now,
    version: null,
    platform: "windows-x64",
    install: null,
    protocol: null,
    updateError: null,
    tailnetNode: null,
    build: null,
  },
];

const providers: ProvidersView = {
  providers: [
    {
      id: "anthropic",
      name: "Anthropic",
      kind: "anthropic",
      baseUrl: "https://api.anthropic.com",
      hasApiKey: true,
      models: [{ id: "sonnet", name: "Sonnet", reasoning: true }],
    },
  ],
} as unknown as ProvidersView;

const runtimes: AgentRuntimeInfo[] = [
  {
    id: "claude",
    label: "Claude Code",
    status: "available",
    models: [
      { id: "sonnet", name: "Sonnet", default: true, efforts: [] },
      {
        id: "long",
        name: `Long ${"Northstar-Reasoning-Preview".repeat(4)} · OpenCode Zen`,
        default: false,
        efforts: [],
      },
    ],
  },
];

const agents: AgentView[] = [
  {
    id: "a-eta",
    name: "Ada",
    instructions: "Help everywhere",
    persona: "Executor",
    runtime: "eta",
    model: "anthropic:sonnet",
    thinkingLevel: null,
    machineId: null,
    plugins: [],
    skippedPlugins: [],
    systemRole: null,
    avatarSeed: null,
    avatarSeeds: [],
    home: "/agents/ada",
    homeProjectId: "p-home-eta",
    status: "idle",
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "a-ext-primary",
    name: "PrimaryClaude",
    instructions: "Work on studio",
    persona: "legacy-should-hide",
    runtime: "claude",
    model: "claude:sonnet",
    thinkingLevel: null,
    machineId: "m-primary",
    plugins: [],
    skippedPlugins: [],
    systemRole: null,
    avatarSeed: null,
    avatarSeeds: [],
    home: "/agents/primary-claude",
    homeProjectId: "p-home-cody",
    status: "idle",
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "a-ext-daemon",
    name: "DaemonAcp",
    instructions: "Work on gpu-box",
    persona: "",
    runtime: "acp.fake",
    model: null,
    thinkingLevel: null,
    machineId: "m-daemon",
    plugins: [],
    skippedPlugins: [],
    systemRole: null,
    avatarSeed: null,
    avatarSeeds: [],
    home: "/agents/daemon-acp",
    homeProjectId: "p-home-acp",
    status: "idle",
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "a-ext-null",
    name: "BrokenNullClaude",
    instructions: "Missing pin",
    persona: "",
    runtime: "claude",
    model: null,
    thinkingLevel: null,
    machineId: null,
    plugins: [],
    skippedPlugins: [],
    systemRole: null,
    avatarSeed: null,
    avatarSeeds: [],
    home: "/agents/broken",
    homeProjectId: "p-home-broken",
    status: "idle",
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "a-ext-missing-model",
    name: "ExtMissingModel",
    instructions: "Missing model",
    persona: "",
    runtime: "claude",
    model: "claude:removed",
    thinkingLevel: null,
    machineId: "m-primary",
    plugins: [],
    skippedPlugins: [],
    systemRole: null,
    avatarSeed: null,
    avatarSeeds: [],
    home: "/agents/ext-missing",
    homeProjectId: "p-home-ext-missing",
    status: "idle",
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "a-eta-missing-model",
    name: "EtaMissingModel",
    instructions: "Missing eta model",
    persona: "",
    runtime: "eta",
    model: "anthropic:removed",
    thinkingLevel: null,
    machineId: null,
    plugins: [],
    skippedPlugins: [],
    systemRole: null,
    avatarSeed: null,
    avatarSeeds: [],
    home: "/agents/eta-missing",
    homeProjectId: "p-home-eta-missing",
    status: "idle",
    createdAt: now,
    updatedAt: now,
  },
];

agents.push({ ...agents[2]!, id: "a-gpu-guest", name: "GpuGuest" });

const projects: ProjectView[] = [
  {
    id: "p-primary",
    machineId: "m-primary",
    path: "/work/studio-app",
    display: "/work/studio-app",
    name: "Studio App",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "p-daemon",
    machineId: "m-daemon",
    path: "/work/gpu-job",
    display: "/work/gpu-job",
    name: "GPU Job",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: now,
    updatedAt: now,
  },
];

// DaemonAcp runs on gpu-box; its home, like every agent's, is on primary.
projects.push({
  ...projects[0]!,
  id: "p-home-acp",
  kind: "agent_home",
  ownerAgentId: "a-ext-daemon",
});

const primaryGroup: ConversationSummary = {
  id: "c-primary",
  projectId: "p-primary",
  kind: "group",
  name: "Studio Team",
  stewardId: "a-eta",
  archived: false,
  unread: 0,
  readSeq: 0,
  lastSeq: 0,
  preview: "",
  lastMessageAt: null,
  participants: [
    { agentId: "a-eta", sessionId: null, lastSeq: 0, status: "idle" },
    { agentId: "a-ext-primary", sessionId: null, lastSeq: 0, status: "idle" },
    { agentId: "a-ext-daemon", sessionId: null, lastSeq: 0, status: "idle" },
  ],
  createdAt: now,
  updatedAt: now,
};

const homeGroup: ConversationSummary = {
  ...primaryGroup,
  id: "c-home",
  projectId: "p-home-acp",
};

const run: TaskRunView = {
  id: "r1",
  agentId: null,
  status: "completed",
  queueReason: null,
  machineId: "m-primary",
  sessionId: "s1",
  continuesRunId: null,
  workspace: null,
  nudged: false,
  error: null,
  createdAt: now,
  startedAt: now,
  finishedAt: now + 1_000,
};

const primaryTask: BoardTaskDetail = {
  id: "t-primary",
  number: 1,
  title: "Studio task",
  description: "Check mentions",
  status: "in_review",
  createdBy: { kind: "agent", agentId: "a-eta" },
  assigneeAgentId: "a-eta",
  conversationId: "c-primary",
  projectId: "p-primary",
  originConversationId: "c-primary",
  workspaceMode: "local",
  workspace: { mode: "local", base: null, path: null, branch: null },
  runStatus: "completed",
  runs: [run],
  dependsOn: [],
  waitingOn: [],
  dependents: [],
  children: [],
  ancestors: [],
  artifacts: [],
  comments: 0,
  createdAt: now,
  updatedAt: now,
};

const homeTask: BoardTaskDetail = {
  ...primaryTask,
  id: "t-home",
  conversationId: "c-home",
  projectId: "p-home-acp",
};

const etaProposal: CaptainOperationView = {
  id: "op-eta",
  kind: "create_agent",
  status: "pending",
  requiresApproval: true,
  actorAgentId: "captain",
  payload: {
    name: "EtaScout",
    purpose: "Review code",
    persona: "Executor",
    model: "anthropic:sonnet",
    runtime: "eta",
  },
  result: null,
  error: null,
  createdAt: now,
  updatedAt: now,
};

const extProposal: CaptainOperationView = {
  id: "op-ext",
  kind: "create_agent",
  status: "pending",
  requiresApproval: true,
  actorAgentId: "captain",
  payload: {
    name: "ExtCody",
    purpose: "Run claude",
    persona: "legacy-hidden",
    model: "claude:sonnet",
    runtime: "claude",
    machineId: "m-primary",
  },
  result: null,
  error: null,
  createdAt: now,
  updatedAt: now,
};

function Fixture() {
  const host = createHost();
  const calls = signal<string[]>([]);
  const log: string[] = [];
  const page = UrlScheme.url()?.split("/").at(-1) ?? "new-agent";
  host.state.update((prev) => ({
    ...prev,
    status: "open",
    ops: [
      "agents.create",
      "agents.update",
      "agents.runtimes",
      "conversations.create",
      "conversations.invite",
      "tasks.create",
      "tasks.comment",
      "places.resolve",
      "places.search",
      "places.list",
      "places.mkdir",
      "places.capabilities",
      "projects.createManaged",
    ],
    targets: {
      machines: { version: 1, revisions: {}, sections: { list: machines } },
      agents: { version: 1, revisions: {}, sections: { list: agents } },
      projects: { version: 1, revisions: {}, sections: { list: projects } },
      places: {
        version: 1,
        revisions: {},
        sections: {
          recent: [
            {
              machineId: "m-primary",
              path: "/work/studio-app",
              display: "/work/studio-app",
              name: "Studio App",
              projectId: "p-primary",
              parent: { path: "/work", display: "/work" },
            },
            {
              machineId: "m-daemon",
              path: "/work/gpu-job",
              display: "/work/gpu-job",
              name: "GPU Job",
              projectId: "p-daemon",
              parent: { path: "/work", display: "/work" },
            },
          ],
        },
      },
      conversations: {
        version: 1,
        revisions: {},
        sections: { list: [primaryGroup, homeGroup] },
      },
      tasks: {
        version: 1,
        revisions: {},
        sections: { list: [primaryTask, homeTask] },
      },
      "tasks.t-home": {
        version: 1,
        revisions: {},
        sections: { task: homeTask, activity: [] },
      },
      "tasks.t-primary": {
        version: 1,
        revisions: {},
        sections: { task: primaryTask, activity: [] },
      },
      providers: { version: 1, revisions: {}, sections: { config: providers } },
      personas: {
        version: 1,
        revisions: {},
        sections: {
          cards: [{ id: "Executor", name: "Executor", description: "Exec" }],
        },
      },
    },
  }));
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    if (target === "agents" && action === "runtimes") return { runtimes } as T;
    const windows =
      (args as { machineId?: string } | undefined)?.machineId === "m-daemon";
    if (target === "places" && action === "capabilities")
      return {
        flavor: windows ? "win32" : "posix",
        home: "/home/developer",
        git: true,
        gh: "missing",
        mkdir: true,
        cloneParent: { path: "/work", display: "/work" },
      } satisfies PlaceCapabilities as T;
    if (target === "places" && action === "resolve") {
      const raw = (args as { raw?: string } | undefined)?.raw ?? "";
      return { path: raw, display: raw, exists: true, directory: true } as T;
    }
    if (target === "places" && action === "search") {
      // A search whose answer never comes: only what the client knows is there to choose.
      if ((args as { query?: string } | undefined)?.query === "studio")
        return new Promise<T>(() => {});
      return { matches: [] } as T;
    }
    if (target === "places" && action === "list") {
      const asked = (args as { path?: string } | undefined)?.path ?? "";
      if (windows) {
        const drives = ["C:\\", "E:\\"];
        const path = asked.startsWith("E:")
          ? asked.replace(/([^:])\\$/, "$1")
          : "C:\\Users\\dev";
        const sample = {
          name: "sample",
          path: "E:\\sample",
          display: "E:\\sample",
        };
        return {
          path,
          display: path,
          drives,
          parent:
            path === sample.path
              ? { path: drives[1]!, display: drives[1]! }
              : null,
          crumbs: [{ name: path, path }],
          entries:
            path === drives[1]
              ? [{ ...sample, git: false, hidden: false, projectId: null }]
              : [],
          truncated: false,
        } satisfies PlaceListing as T;
      }
      // A folder whose list never comes: what a key does while the list is on its way.
      if (/hold[\\/]?$/.test(asked)) return new Promise<T>(() => {});
      // A folder that is not there, under the one whose list never comes.
      if (/gone[\\/]?$/.test(asked))
        throw new WireError("server", "not found", { code: "not_found" });
      const home = { path: "/home/developer", display: "~" };
      const code = { path: "/home/developer/code", display: "~/code" };
      const inCode = /code[\\/]?$/.test(asked);
      return (inCode
        ? {
            ...code,
            parent: home,
            crumbs: [
              { name: "~", path: home.path },
              { name: "code", path: code.path },
            ],
            entries: [],
            truncated: false,
            drives: [],
          }
        : {
            ...home,
            parent: { path: "/home", display: "/home" },
            crumbs: [{ name: "~", path: home.path }],
            entries: [
              {
                ...code,
                name: "code",
                hidden: false,
                git: false,
                projectId: null,
              },
            ],
            truncated: false,
            drives: [],
          }) satisfies PlaceListing as T;
    }
    log.push(`${target}.${action} ${JSON.stringify(args ?? {})}`);
    calls.set([...log]);
    if (target === "projects" && action === "createManaged") {
      const payload = args as { machineId?: string; name?: string };
      return {
        project: {
          ...projects[0]!,
          id: "p-managed",
          machineId: payload.machineId ?? "m-primary",
          path: "/home/ada/.eta/group/q2-plan",
          display: "~/.eta/group/q2-plan",
          name: payload.name || "group",
        },
        existed: false,
      } as T;
    }
    if (target === "conversations" && action === "create")
      return { conversation: primaryGroup } as T;
    if (target === "tasks" && action === "create")
      return { created: [primaryTask] } as T;
    return {} as T;
  };

  return (
    <Host.Provider value={host}>
      <Page page={page} calls={calls} />
    </Host.Provider>
  );
}

function MembersHarness() {
  const dir = signal({
    machineId: "m-primary",
    path: "/work/studio-app",
    display: "Studio App",
    name: "Studio App",
    projectId: "p-primary",
  });
  const agentIds = signal<string[]>(["a-eta", "a-ext-primary"]);
  const stewardId = signal<string | null | undefined>("a-eta");
  return (
    <View style={{ gap: 8 }}>
      <Button
        label="Pick studio"
        onPress={() =>
          dir.set({
            machineId: "m-primary",
            path: "/work/studio-app",
            display: "Studio App",
            name: "Studio App",
            projectId: "p-primary",
          })
        }
      />
      <Button
        label="Pick gpu-box"
        onPress={() =>
          dir.set({
            machineId: "m-daemon",
            path: "/work/gpu-job",
            display: "GPU Job",
            name: "GPU Job",
            projectId: "p-daemon",
          })
        }
      />
      <ConversationMembers
        directory={dir()}
        machineName={dir().machineId === "m-primary" ? "studio" : "gpu-box"}
        phone={false}
        agentIds={agentIds()}
        stewardId={stewardId()}
        onToggleAgent={(id) =>
          agentIds.update((list) =>
            list.includes(id) ? list.filter((x) => x !== id) : [...list, id],
          )
        }
        onSteward={stewardId.set}
      />
    </View>
  );
}

function Page(props: {
  page: string;
  calls: { (): string[]; set: (next: string[]) => void };
}) {
  const noop = () => {};
  const extAgent = agents[1]!;
  const conversationOpen = signal(true);
  // `<page>-home`: the same page in DaemonAcp's home group.
  const home = props.page.endsWith("-home");
  return (
    <View style={{ flex: 1 }}>
      <Text>{props.calls().join("\n")}</Text>
      {props.page === "new-agent" ? (
        <AgentEditor phone={false} onClose={noop} onModelServices={noop} />
      ) : props.page === "edit-eta" ? (
        <AgentEditor
          id="a-eta"
          phone={false}
          onClose={noop}
          onModelServices={noop}
        />
      ) : props.page === "edit-ext" ? (
        <AgentEditor
          id="a-ext-primary"
          phone={false}
          onClose={noop}
          onModelServices={noop}
        />
      ) : props.page === "edit-null-ext" ? (
        <AgentEditor
          id="a-ext-null"
          phone={false}
          onClose={noop}
          onModelServices={noop}
        />
      ) : props.page === "edit-ext-missing-model" ? (
        <AgentEditor
          id="a-ext-missing-model"
          phone={false}
          onClose={noop}
          onModelServices={() =>
            props.calls.set([...props.calls(), "open modelServices"])
          }
          onRuntimes={() =>
            props.calls.set([...props.calls(), "open Runtimes"])
          }
        />
      ) : props.page === "edit-eta-missing-model" ? (
        <AgentEditor
          id="a-eta-missing-model"
          phone={false}
          onClose={noop}
          onModelServices={() =>
            props.calls.set([...props.calls(), "open modelServices"])
          }
          onRuntimes={() =>
            props.calls.set([...props.calls(), "open Runtimes"])
          }
        />
      ) : props.page === "list-and-proposals" ? (
        <View style={{ gap: 16 }}>
          <AgentSetting agent={extAgent} phone onPress={noop} />
          <Proposal operation={etaProposal} />
          <Proposal operation={extProposal} />
        </View>
      ) : props.page === "conv-members" ? (
        <MembersHarness />
      ) : props.page === "new-conv" ? (
        <If when={conversationOpen()}>
          <NewConversation
            layout="desktop"
            onClose={() => conversationOpen.set(false)}
            onOpen={noop}
          />
        </If>
      ) : props.page === "new-conv-phone" ? (
        <If when={conversationOpen()}>
          <NewConversation
            layout="phone"
            onClose={() => conversationOpen.set(false)}
            onOpen={(id) => props.calls.set([...props.calls(), `opened:${id}`])}
          />
        </If>
      ) : props.page === "invite-home" ? (
        <InviteAgents
          conversationId="c-home"
          members={homeGroup.participants}
          layout="desktop"
          onClose={noop}
        />
      ) : props.page === "invite" ? (
        <InviteAgents
          conversationId="c-primary"
          members={[
            {
              agentId: "a-eta",
              sessionId: null,
              lastSeq: 0,
              status: "idle",
            },
          ]}
          layout="desktop"
          onClose={noop}
        />
      ) : props.page.startsWith("new-task") ? (
        <NewTask
          phone={false}
          conversation={home ? "c-home" : "c-primary"}
          onOpen={noop}
          onClose={noop}
        />
      ) : (
        <TaskDetail
          id={home ? "t-home" : "t-primary"}
          layout="desktop"
          onClose={noop}
          onTask={noop}
        />
      )}
    </View>
  );
}

mount(Fixture);
