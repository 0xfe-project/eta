import type {
  AgentView,
  BoardTaskDetail,
  CaptainIdentitySection,
  ConversationSummary,
  InteractionView,
  MessageView,
} from "@eta/client-contracts";
import type { Theme, UiVersion } from "../../src/shared/appearance-types";
import type { PaletteId } from "../../src/shared/palettes";
import {
  colorScheme,
  host as nshHost,
  mount,
  signal,
  Storage,
  Text,
  View,
} from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { SafeArea } from "../../src/components/safe-area";
import { NextWorkspace } from "../../src/next/workspace";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const at = new Date(2026, 0, 2, 9, 0).getTime();

const conv = (
  id: string,
  name: string,
  preview: string,
  unread: number,
  participants: string[],
): ConversationSummary => ({
  id,
  projectId: "proj-1",
  kind: "group",
  name,
  archived: false,
  stewardId: participants[0] ?? "neon",
  participants: participants.map((agentId) => ({
    agentId,
    sessionId: null,
    lastSeq: 1,
    status: "idle",
  })),
  lastSeq: 5,
  readSeq: 5 - unread,
  unread,
  preview,
  lastMessageAt: at,
  createdAt: at,
  updatedAt: at,
});

const sourceTask: BoardTaskDetail = {
  id: "source-task",
  number: 42,
  title: "Relinked task",
  status: "in_review",
  createdBy: { kind: "agent", agentId: "neon" },
  assigneeAgentId: null,
  conversationId: "design",
  originConversationId: "eta",
  projectId: "proj-1",
  description: "This task was moved to Swiss Redesign after creation.",
  workspace: { mode: "local", base: null, path: null, branch: null },
  artifacts: [],
  runs: [],
  runStatus: null,
  comments: 0,
  createdAt: at,
  updatedAt: at,
};

function oldCard(
  id: string,
  seq: number,
  taskId: string,
  title: string,
): MessageView {
  return {
    id,
    conversationId: "eta",
    seq,
    kind: "task_card",
    author: "agent",
    agentId: "neon",
    revision: 1,
    text: "",
    thinking: "",
    status: "done",
    mentions: [],
    replyToId: null,
    rootMessageId: null,
    data: { taskId, title, status: "done", turnMessageId: "earlier-reply" },
    createdAt: at,
    updatedAt: at,
  };
}

const neighbor = oldCard("neighbor-card", 41, "neighbor-task", "Neighbor task");
const sourceCard = oldCard("source-card", 42, sourceTask.id, sourceTask.title);
const latest: MessageView = {
  ...sourceCard,
  id: "latest-reply",
  seq: 3_000,
  kind: "message",
  text: "Latest chat message",
  data: {},
};

function Fixture(props: { mode?: string; paletteId: PaletteId }) {
  const host = createHost();
  const savedHosts = createSavedHosts({ syncLegacy: false });
  const theme = signal<Theme>(colorScheme());
  const uiVersion = signal<UiVersion>("colorful");
  const taskSourceScenario =
    props.mode === "task-source" || props.mode === "task-source-conversation";
  /** Scrollable Tiling on, with an archived group (Old site) to pick from the quick switcher. */
  const tilingArchivedScenario = props.mode === "tiling-archived";
  const tilingScenario = props.mode === "tiling";
  /** Scrollable Tiling on, with a second column (Release notes, 1 unread) the strip cuts off. */
  const tilingReadScenario = props.mode === "tiling-read";
  /** The read marks the tiling scenario's columns send, kept where a test can read them. */
  const reads: string[] = [];
  const tilingTimeline = (id: string, name: string, unread: number) => ({
    [`conversations.${id}`]: {
      version: 1,
      revisions: {},
      sections: {
        timeline: {
          messages: [
            {
              ...latest,
              id: `${id}-latest`,
              conversationId: id,
              seq: 5,
              text: `Latest in ${name}`,
            },
          ],
          hasMore: false,
          held: [],
        },
        info: conv(id, name, `Latest in ${name}`, unread, ["neon"]),
      },
    },
  });
  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const captainIdentity: { sections: { identity: CaptainIdentitySection } } = {
    sections: {
      identity: {
        agentId: "captain",
        name: "Captain",
        home: "/home/captain",
        model: "fake:model",
        conversationId: "captain-chat",
        createdAt: at,
        conversation: {
          ...conv("captain-chat", "Captain", "", 0, ["captain"]),
          kind: "captain",
        },
      },
    },
  };

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: taskSourceScenario ? ["tasks.source", "conversations.history"] : s.ops,
    targets: {
      ...s.targets,
      conversations: list([
        conv("eta", "eta", "Phase 0 primitives ready", 2, [
          "neon",
          "gold",
          "hydrogen",
        ]),
        conv("design", "Swiss Redesign", "Tokens synced", 0, ["neon"]),
        ...(tilingArchivedScenario
          ? [
              {
                ...conv("attic", "Old site", "Moved", 0, ["neon"]),
                archived: true,
              },
            ]
          : tilingReadScenario
            ? [
                {
                  ...conv("notes", "Release notes", "Draft ready", 1, ["gold"]),
                  lastMessageAt: at + 60_000,
                  updatedAt: at + 60_000,
                },
              ]
            : tilingScenario
              ? [
                  conv("notes", "Release notes", "Draft ready", 1, ["gold"]),
                  conv("ops", "Ops rota", "Swapped Friday", 0, ["hydrogen"]),
                  {
                    ...conv("attic", "Old site", "Moved", 0, ["neon"]),
                    archived: true,
                  },
                ]
              : []),
      ]),
      agents: list([
        { id: "captain", name: "Captain", systemRole: "captain" } as AgentView,
        { id: "neon", name: "Neon" } as AgentView,
        { id: "gold", name: "Gold" } as AgentView,
        { id: "hydrogen", name: "Hydrogen" } as AgentView,
      ]),
      inbox: list(
        props.mode === "settled"
          ? Array.from(
              { length: 9 },
              (_, i) =>
                ({
                  id: `settled-${i}`,
                  status: "answered",
                }) as InteractionView,
            )
          : [
              { id: "i1", status: "pending" } as InteractionView,
              { id: "i2", status: "pending" } as InteractionView,
            ],
      ),
      tasks: list(taskSourceScenario ? [sourceTask] : []),
      ...(tilingReadScenario
        ? {
            ...tilingTimeline("eta", "eta", 2),
            ...tilingTimeline("notes", "Release notes", 1),
          }
        : {}),
      ...(taskSourceScenario
        ? {
            "tasks.source-task": {
              version: 1,
              revisions: {},
              sections: { task: sourceTask, activity: [] },
            },
            "conversations.eta": {
              version: 1,
              revisions: {},
              sections: {
                timeline: { messages: [latest], hasMore: true, held: [] },
                info: {
                  ...conv("eta", "eta", "Latest chat message", 0, ["neon"]),
                  lastSeq: 3_000,
                },
              },
            },
            "conversations.design": {
              version: 1,
              revisions: {},
              sections: {
                timeline: {
                  messages: [
                    {
                      ...latest,
                      id: "design-message",
                      conversationId: "design",
                      seq: 5,
                      text: "Current linked conversation",
                    },
                  ],
                  hasMore: false,
                  held: [],
                },
                info: conv("design", "Swiss Redesign", "Tokens synced", 0, [
                  "neon",
                ]),
              },
            },
          }
        : {}),
      captain: { ...captainIdentity, revisions: {}, version: 0 },
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  // A reply the host pushes into one of the tiling scenario's columns (`app.host.send("tiling-reply", id)`).
  let replies = 0;
  if (tilingReadScenario) {
    nshHost.on("tiling-reply", (data) => {
      const id = String(data);
      replies += 1;
      const text = `Reply ${replies} in ${id}`;
      const bump = (item: ConversationSummary): ConversationSummary => ({
        ...item,
        lastSeq: item.lastSeq + 1,
        unread: item.unread + 1,
        preview: text,
        lastMessageAt: at + replies * 120_000,
        updatedAt: at + replies * 120_000,
      });
      host.state.update((s) => {
        const key = `conversations.${id}`;
        const target = s.targets[key]!;
        const timeline = target.sections.timeline as {
          messages: MessageView[];
        };
        const info = target.sections.info as ConversationSummary;
        const reply: MessageView = {
          ...latest,
          id: `${id}-reply-${replies}`,
          conversationId: id,
          seq: info.lastSeq + 1,
          text,
        };
        const conversations = s.targets.conversations!;
        const items = conversations.sections.list as ConversationSummary[];
        return {
          ...s,
          targets: {
            ...s.targets,
            [key]: {
              ...target,
              version: target.version + 1,
              sections: {
                ...target.sections,
                timeline: {
                  ...timeline,
                  messages: [...timeline.messages, reply],
                },
                info: bump(info),
              },
            },
            conversations: {
              ...conversations,
              version: conversations.version + 1,
              sections: {
                list: items.map((item) => (item.id === id ? bump(item) : item)),
              },
            },
          },
        };
      });
    });
  }
  host.call = async <T,>(domain: string, op: string, args?: unknown) => {
    const input = args as Record<string, unknown> | undefined;
    if (tilingReadScenario && domain === "conversations" && op === "read") {
      reads.push(String(input?.conversationId));
      await Storage.setItem("fixtureReads", JSON.stringify(reads));
      return undefined as T;
    }
    if (
      taskSourceScenario &&
      domain === "tasks" &&
      op === "source" &&
      input?.taskId === sourceTask.id
    ) {
      if (props.mode === "task-source-conversation") {
        return { source: { kind: "conversation", conversationId: "eta" } } as T;
      }
      return {
        source: {
          kind: "card",
          conversationId: "eta",
          messageId: sourceCard.id,
          seq: sourceCard.seq,
        },
      } as T;
    }
    if (
      taskSourceScenario &&
      domain === "conversations" &&
      op === "history" &&
      input?.conversationId === "eta" &&
      input.aroundSeq === sourceCard.seq
    ) {
      return {
        conversationId: "eta",
        messages: [neighbor, sourceCard],
        hasMore: false,
        hasNewer: true,
        held: [],
      } as T;
    }
    return undefined as T;
  };

  const c = () =>
    palette(theme() === "dark" ? "dark" : "light", props.paletteId);

  /** Archives or unarchives a group the way a host update does (another client, or the chat page). */
  const setArchived = (id: string, archived: boolean) =>
    host.state.update((s) => {
      const conversations = s.targets.conversations!;
      const rows = conversations.sections.list as ConversationSummary[];
      return {
        ...s,
        targets: {
          ...s.targets,
          conversations: {
            ...conversations,
            sections: {
              list: rows.map((row) =>
                row.id === id ? { ...row, archived } : row,
              ),
            },
          },
        },
      };
    });
  const archiveDesign = () => setArchived("design", true);
  // The same from a test: `app.host.send("tiling-archived", { id, archived })`.
  if (tilingArchivedScenario) {
    nshHost.on("tiling-archived", (data) => {
      const { id, archived } = data as { id: string; archived: boolean };
      setArchived(id, archived);
    });
  }

  return (
    <Host.Provider value={host}>
      <SavedHosts.Provider value={savedHosts}>
        <Palette.Provider value={c}>
          <NextWorkspace
            layout="desktop"
            theme={theme()}
            onTheme={theme.set}
            paletteId={props.paletteId}
            onPalette={() => {}}
            flavor="mocha"
            onFlavor={() => {}}
            chatWidth="standard"
            onChatWidth={() => {}}
            chatRail={false}
            onChatRail={() => {}}
            onFonts={() => {}}
            scrollableTiling={
              tilingScenario || tilingReadScenario || tilingArchivedScenario
            }
            uiVersion={uiVersion()}
            onUiVersion={uiVersion.set}
            onConnect={() => {}}
          />
          <If when={tilingArchivedScenario}>
            <View
              testID="test-archive-design"
              role="button"
              onPress={archiveDesign}
              style={{ position: "absolute", left: 0, bottom: 0 }}
            >
              <Text>archive-design</Text>
            </View>
          </If>
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

void Promise.all([
  Storage.getItem("nextWorkspaceMode"),
  Storage.getItem("fixturePalette"),
]).then(([mode, id]) =>
  mount(() => (
    <SafeArea testID="app-safe-area">
      <Fixture
        mode={mode ?? undefined}
        paletteId={(id ?? "default") as PaletteId}
      />
    </SafeArea>
  )),
);
