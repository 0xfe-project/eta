import type {
  AgentView,
  BackgroundTaskView,
  CaptainIdentitySection,
  CloneView,
  ContextReading,
  ConversationSummary,
  MachineView,
  MemberView,
  MessageView,
  ProjectView,
  StoredTask,
  TranscriptSection,
} from "@eta/client-contracts";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import { managedGroupSlug } from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

type TranscriptRow = TranscriptSection["messages"][number];

const now = Date.now();
const twoMinsAgo = now - 2 * 60 * 1000;
const yesterday = now - 26 * 60 * 60 * 1000;

function Fixture() {
  const host = createHost();
  const theme = signal<Theme>("light");
  const uiVersion = signal<UiVersion>("colorful");
  const rpcLog = signal<string[]>([]);

  const logRpc = (line: string) => {
    rpcLog.update((prev) => [...prev, line]);
  };

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const conv: ConversationSummary = {
    id: "conv-s3",
    projectId: "proj-eta",
    kind: "group",
    name: "Stack 3 Chat",
    archived: false,
    stewardId: "neon",
    participants: [
      {
        agentId: "neon",
        sessionId: "sess-neon",
        lastSeq: 9,
        status: "idle",
      },
      { agentId: "gold", sessionId: "sess-gold", lastSeq: 5, status: "idle" },
    ],
    lastSeq: 9,
    readSeq: 9,
    unread: 0,
    preview: "Release readiness summary is ready below.",
    lastMessageAt: twoMinsAgo,
    createdAt: yesterday,
    updatedAt: twoMinsAgo,
  };

  const recentMessages: MessageView[] = [
    {
      id: "m-6",
      conversationId: "conv-s3",
      seq: 6,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Check release readiness and render widget.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: ["neon"],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: twoMinsAgo - 90_000,
      updatedAt: twoMinsAgo - 90_000,
    },
    {
      id: "m-7",
      conversationId: "conv-s3",
      seq: 7,
      kind: "message",
      author: "agent",
      agentId: "neon",
      text: "HTTP 429 Too Many Requests: rate limit exceeded",
      thinking: "",
      status: "failed",
      revision: 1,
      mentions: [],
      rootMessageId: "m-6",
      replyToId: "m-6",
      data: { code: "run_failed" },
      createdAt: twoMinsAgo - 60_000,
      updatedAt: twoMinsAgo - 60_000,
    },
    {
      id: "m-8",
      conversationId: "conv-s3",
      seq: 8,
      kind: "message",
      author: "system",
      agentId: null,
      text: "> Telegram · Release Ops · Alex\n\nAll staging smoke checks passed!",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {
        channel: {
          channelId: "ch-tg",
          platform: "telegram",
          senderId: "tg-42",
          senderName: "Alex",
        },
      },
      createdAt: twoMinsAgo - 30_000,
      updatedAt: twoMinsAgo - 30_000,
    },
    {
      id: "m-9",
      conversationId: "conv-s3",
      seq: 9,
      kind: "message",
      author: "agent",
      agentId: "neon",
      text: "Release readiness summary is ready below.",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-6",
      replyToId: "m-6",
      data: {
        process: [{ type: "tool", id: "tool-w1" }],
        activity: [
          {
            id: "tool-w1",
            name: "show_widget",
            status: "completed",
            input: {
              title: "Release Readiness",
              widget_code: "<div><strong>Widget Card Body</strong></div>",
            },
            details: {
              title: "Release Readiness",
              widget_code: "<div><strong>Widget Card Body</strong></div>",
            },
            output: "ok",
          },
        ],
      },
      createdAt: twoMinsAgo,
      updatedAt: twoMinsAgo,
    },
  ];

  const olderMessages: MessageView[] = [
    {
      id: "m-1",
      conversationId: "conv-s3",
      seq: 1,
      kind: "message",
      author: "user",
      agentId: null,
      text: "Historical older message #1",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: null,
      replyToId: null,
      data: {},
      createdAt: yesterday,
      updatedAt: yesterday,
    },
    {
      id: "m-2",
      conversationId: "conv-s3",
      seq: 2,
      kind: "message",
      author: "agent",
      agentId: "gold",
      text: "Historical older reply #2",
      thinking: "",
      status: "done",
      revision: 1,
      mentions: [],
      rootMessageId: "m-1",
      replyToId: "m-1",
      data: {},
      createdAt: yesterday + 10_000,
      updatedAt: yesterday + 10_000,
    },
  ];

  const projects: ProjectView[] = [
    {
      id: "proj-eta",
      machineId: "m-studio",
      path: "/Users/demo/Developer/eta",
      display: "~/Developer/eta",
      name: "eta",
      kind: "project",
      ownerAgentId: null,
      archived: false,
      createdAt: yesterday,
      updatedAt: twoMinsAgo,
    },
    {
      id: "proj-gpu",
      machineId: "m-gpu",
      path: "/home/gpu/work/bench",
      display: "~/work/bench",
      name: "bench",
      kind: "project",
      ownerAgentId: null,
      archived: false,
      createdAt: yesterday,
      updatedAt: yesterday,
    },
  ];

  const machines: MachineView[] = [
    {
      id: "m-studio",
      name: "Mac Studio",
      kind: "primary",
      status: "online",
      os: "darwin",
    } as MachineView,
    {
      id: "m-gpu",
      name: "Linux GPU Box",
      kind: "daemon",
      status: "online",
      os: "linux",
    } as MachineView,
  ];

  const bgTasks: BackgroundTaskView[] = [
    {
      id: "bg-1",
      name: "Vite web watch",
      status: "running",
      startedAt: now - 30_000,
      detail: "port 13000",
    },
  ];

  const transcriptEntries: TranscriptRow[] = [
    {
      entryId: "e-1",
      seq: 1,
      at: twoMinsAgo - 20_000,
      message: {
        role: "user",
        content: [{ type: "text", text: "Check release readiness." }],
      },
    } as TranscriptRow,
    {
      entryId: "e-2",
      seq: 2,
      at: twoMinsAgo - 15_000,
      message: {
        role: "assistant",
        timestamp: twoMinsAgo - 15_000,
        content: [
          { type: "thinking", thinking: "Inspecting package manifest." },
          {
            type: "toolCall",
            id: "tc-1",
            name: "read_file",
            arguments: { Path: "apps/client/package.json" },
          },
        ],
      },
    } as TranscriptRow,
    {
      entryId: "e-3",
      seq: 3,
      at: twoMinsAgo - 10_000,
      message: {
        role: "toolResult",
        toolCallId: "tc-1",
        toolName: "read_file",
        isError: false,
        content: [{ type: "text", text: '{"name":"@eta/client"}' }],
      },
    } as TranscriptRow,
    {
      entryId: "e-4",
      seq: 4,
      at: twoMinsAgo - 5_000,
      message: {
        role: "assistant",
        timestamp: twoMinsAgo - 5_000,
        content: [{ type: "text", text: "Release checks completed." }],
      },
    } as TranscriptRow,
  ];

  const neonContext: ContextReading = {
    session: "sess-neon",
    runId: "run-9",
    model: "gpt-5.4",
    used: 48_000,
    window: 128_000,
    source: "oar",
    observation: "live",
    observedAt: twoMinsAgo,
    compactedAt: null,
    reason: null,
  };

  const captainIdentity: { sections: { identity: CaptainIdentitySection } } = {
    sections: {
      identity: {
        agentId: "captain",
        name: "Captain",
        home: "/home/captain",
        model: "gpt-5.4",
        conversationId: "captain-chat",
        createdAt: yesterday,
        conversation: {
          ...conv,
          id: "captain-chat",
          name: "Captain",
          kind: "captain",
        },
      },
    },
  };

  const members: MemberView[] = [
    {
      agentId: "neon",
      sessionId: "sess-neon",
      lastSeq: 9,
      status: "idle",
    } as MemberView,
    {
      agentId: "gold",
      sessionId: "sess-gold",
      lastSeq: 5,
      status: "idle",
    } as MemberView,
  ];

  const neonSteps: StoredTask[] = [
    { id: "st-1", content: "Inspect manifest", status: "completed" },
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv]),
      "conversations.conv-s3": {
        sections: {
          timeline: { messages: recentMessages, hasMore: true },
          members,
          info: {
            id: "conv-s3",
            kind: "group",
            name: "Stack 3 Chat",
            projectId: "proj-eta",
            stewardId: "neon",
            archived: false,
          },
        },
        revisions: {},
        version: 0,
      },
      "sessions.sess-neon": {
        sections: {
          context: neonContext,
          spend: {
            input: { value: 24_800, coverage: "complete" },
            output: { value: 3_420, coverage: "complete" },
            cache: { value: 18_500, coverage: "complete" },
          },
          model: { id: "gpt-5.4" },
          tasks: neonSteps,
          background: bgTasks,
          transcript: { messages: transcriptEntries },
          prompt: {
            stableChars: 1200,
            adaptiveChars: 300,
            sections: [
              {
                name: "identity",
                stable: true,
                text: "You are Neon in the eta repository.",
              },
            ],
          },
          tools: [
            {
              name: "read_file",
              description: "Read source files.\nSupports line ranges.",
            },
          ],
          branch: { tipId: "e-4", compactionEpoch: 1 },
        },
        revisions: {},
        version: 0,
      },
      agents: list([
        { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
        { id: "neon", name: "Neon", runtime: "eta" } as AgentView,
        { id: "gold", name: "Gold", runtime: "eta" } as AgentView,
        {
          id: "gpu-runner",
          name: "GPU Runner",
          runtime: "claude",
          machineId: "m-gpu",
        } as AgentView,
      ]),
      projects: list(projects),
      machines: list(machines),
      places: {
        sections: {
          recent: [
            {
              machineId: "m-gpu",
              path: "/home/gpu/work/bench",
              display: "~/work/bench",
              projectId: "proj-gpu",
              parent: { path: "/home/gpu/work", display: "~/work" },
              usedAt: yesterday,
            },
          ],
          clones: [],
        },
        revisions: {},
        version: 0,
      },
      tasks: list([]),
      artifacts: list([]),
      inbox: list([]),
      channels: list([
        {
          id: "ch-tg",
          platform: "telegram",
          name: "Release Ops",
          target: { kind: "group", id: conv.id, name: conv.name },
          allowedSenders: ["tg-42"],
          enabled: true,
          senderNames: { "tg-42": "Alex" },
        },
      ]),
      captain: { ...captainIdentity, revisions: {}, version: 0 },
    },
    ops: [
      "conversations.history",
      "conversations.send",
      "conversations.create",
      "projects.create",
      "projects.createManaged",
      "places.capabilities",
      "places.search",
      "places.list",
      "places.mkdir",
      "places.repos",
      "places.clone",
      "places.cancelClone",
      "places.remember",
      "sessions.stopTask",
    ],
  }));
  host.address.set({ origin: "http://example.invalid" });

  let nextProjectNum = 1;
  let nextConvNum = 1;

  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    if (target === "places" && action === "capabilities") {
      return {
        flavor: "posix",
        git: true,
        mkdir: true,
        gh: "ready",
        cloneParent: {
          path: "/Users/demo/Developer",
          display: "~/Developer",
        },
      } as T;
    }
    if (target === "places" && action === "search") {
      const { machineId, query } = args as { machineId: string; query: string };
      const matches =
        machineId === "m-studio" &&
        (!query || "local-repo".includes(query.toLowerCase()))
          ? [
              {
                path: "/Users/demo/Developer/local-repo",
                display: "~/Developer/local-repo",
                name: "local-repo",
                git: true,
                projectId: null,
              },
            ]
          : [];
      return { matches, truncated: false } as T;
    }
    if (target === "places" && action === "list") {
      const folder = (args as { path: string }).path;
      return {
        path: folder,
        display: folder === "~" ? "~/Developer" : folder,
        flavor: "posix",
        truncated: false,
        entries: [
          {
            path: "/Users/demo/Developer/eta",
            display: "~/Developer/eta",
            name: "eta",
            git: true,
            hidden: false,
          },
        ],
      } as T;
    }
    if (target === "places" && action === "mkdir") {
      const { parent, name } = args as { parent: string; name: string };
      logRpc(`places.mkdir:${name}`);
      const base = parent.replace(/\/+$/, "");
      const full = `${base}/${name}`;
      return {
        path: full,
        display: full,
        name,
      } as T;
    }
    if (target === "places" && action === "repos") {
      return {
        available: true,
        repos: [
          {
            id: "gh-1",
            nameWithOwner: "0xfe-project/agent-kit",
            cloneUrl: "https://github.com/0xfe-project/agent-kit.git",
            protocol: "https",
            description: "Agent starter kit",
          },
        ],
      } as T;
    }
    if (target === "places" && action === "clone") {
      const payload = args as {
        machineId: string;
        url: string;
        parent: string;
        name?: string;
      };
      if (payload.name) logRpc(`destination:${payload.parent}${payload.name}`);
      logRpc(`places.clone:${payload.url}`);
      const activeClone: CloneView = {
        id: "clone-1",
        machineId: payload.machineId,
        url: payload.url,
        repo: "eta",
        target: {
          path: `${payload.parent}/eta`,
          display: `${payload.parent}/eta`,
        },
        status: "running",
        progress: { phase: "counting", loaded: 1, total: 10 },
      } as unknown as CloneView;
      host.state.update((s) => ({
        ...s,
        targets: {
          ...s.targets,
          places: {
            sections: {
              ...s.targets.places?.sections,
              clones: [activeClone],
            },
            revisions: {},
            version: 1,
          },
        },
      }));
      return { clone: activeClone } as T;
    }
    if (target === "places" && action === "cancelClone") {
      const { cloneId } = args as { cloneId: string };
      logRpc(`places.cancelClone:${cloneId}`);
      host.state.update((s) => {
        const clones = s.targets.places?.sections.clones as
          | CloneView[]
          | undefined;
        const first = clones?.[0];
        return {
          ...s,
          targets: {
            ...s.targets,
            places: {
              sections: {
                ...s.targets.places?.sections,
                clones: first ? [{ ...first, status: "cancelled" }] : [],
              },
              revisions: {},
              version: 2,
            },
          },
        };
      });
      return {} as T;
    }
    if (target === "projects" && action === "create") {
      const { machineId, path } = args as { machineId: string; path: string };
      nextProjectNum += 1;
      const proj: ProjectView = {
        id: `proj-created-${nextProjectNum}`,
        machineId,
        path,
        display: path,
        name: path.split("/").at(-1) ?? path,
        kind: "project",
        ownerAgentId: null,
        archived: false,
        createdAt: now,
        updatedAt: now,
      };
      logRpc(`projects.create:${proj.name}@${machineId}`);
      host.state.update((s) => ({
        ...s,
        targets: {
          ...s.targets,
          projects: list([
            ...(s.targets.projects?.sections.list as ProjectView[]),
            proj,
          ]),
        },
      }));
      return { project: proj } as T;
    }
    if (target === "projects" && action === "createManaged") {
      const { machineId, name } = args as { machineId?: string; name?: string };
      const targetMachine = machineId ?? "m-studio";
      const slug = managedGroupSlug(name ?? "");
      const display = `~/.eta/group/${slug}`;
      nextProjectNum += 1;
      const proj: ProjectView = {
        id: `proj-managed-${nextProjectNum}`,
        machineId: targetMachine,
        path: display,
        display,
        name: name?.trim() ? name.trim() : slug,
        kind: "project",
        ownerAgentId: null,
        archived: false,
        createdAt: now,
        updatedAt: now,
      };
      logRpc(`projects.createManaged:${slug}@${targetMachine}`);
      host.state.update((s) => ({
        ...s,
        targets: {
          ...s.targets,
          projects: list([
            ...(s.targets.projects?.sections.list as ProjectView[]),
            proj,
          ]),
        },
      }));
      return { project: proj, existed: false } as T;
    }
    if (target === "conversations" && action === "create") {
      const payload = args as {
        projectId: string;
        agentIds: string[];
        stewardId?: string | null;
        name?: string;
      };
      nextConvNum += 1;
      const id = `conv-created-${nextConvNum}`;
      logRpc(
        `conversations.create:${payload.projectId}:${payload.agentIds.join(",")}:steward=${String(payload.stewardId)}`,
      );
      if (payload.name === "hold create")
        return new Promise<never>(() => undefined);
      const createdConv: ConversationSummary = {
        ...conv,
        id,
        projectId: payload.projectId,
        name: payload.name ?? "Created Group",
        stewardId: payload.stewardId ?? null,
        participants: payload.agentIds.map((agentId) => ({
          agentId,
          sessionId: null,
          lastSeq: 0,
          status: "idle",
        })),
        lastSeq: 0,
        readSeq: 0,
      };
      host.state.update((s) => ({
        ...s,
        targets: {
          ...s.targets,
          conversations: list([
            ...(s.targets.conversations?.sections
              .list as ConversationSummary[]),
            createdConv,
          ]),
          [`conversations.${id}`]: {
            sections: {
              timeline: { messages: [], hasMore: false },
              members: createdConv.participants,
              info: {
                id,
                kind: "group",
                name: createdConv.name,
                projectId: payload.projectId,
                stewardId: createdConv.stewardId,
                archived: false,
              },
            },
            revisions: {},
            version: 0,
          },
        },
      }));
      return { conversation: createdConv } as T;
    }
    if (target === "conversations" && action === "history") {
      const { beforeSeq } = args as { beforeSeq?: number };
      logRpc(`conversations.history:${beforeSeq ?? 0}`);
      return {
        messages: olderMessages,
        hasMore: false,
        hasNewer: false,
      } as T;
    }
    if (target === "conversations" && action === "send") {
      const payload = args as { text: string; mentions: string[] };
      logRpc(
        `conversations.send:${payload.mentions.join(",")}:${payload.text}`,
      );
      return {} as T;
    }
    if (target === "sessions" && action === "stopTask") {
      const { taskId } = args as { session: string; taskId: string };
      logRpc(`sessions.stopTask:${taskId}`);
      host.state.update((s) => ({
        ...s,
        targets: {
          ...s.targets,
          "sessions.sess-neon": {
            ...s.targets["sessions.sess-neon"]!,
            sections: {
              ...s.targets["sessions.sess-neon"]!.sections,
              background: [],
            },
          },
        },
      }));
      return { stopped: true } as T;
    }
    return {} as T;
  };

  const c = () => palette(theme() === "dark" ? "dark" : "light");

  return (
    <View style={{ flex: 1, position: "relative" }}>
      <Host.Provider value={host}>
        <Palette.Provider value={c}>
          <NextWorkspace
            layout="desktop"
            theme={theme()}
            onTheme={theme.set}
            paletteId="default"
            onPalette={() => {}}
            flavor="mocha"
            onFlavor={() => {}}
            chatWidth="standard"
            onChatWidth={() => {}}
            chatRail={false}
            onChatRail={() => {}}
            onFonts={() => {}}
            uiVersion={uiVersion()}
            onUiVersion={uiVersion.set}
            onConnect={() => {}}
          />
        </Palette.Provider>
      </Host.Provider>
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: 600,
          height: 240,
          opacity: 0.01,
          pointerEvents: "none",
        }}
      >
        <Each of={rpcLog()} key={(line) => line}>
          {(line) => <Text>{line()}</Text>}
        </Each>
      </View>
    </View>
  );
}

mount(() => <Fixture />);
