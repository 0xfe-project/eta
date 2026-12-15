import type {
  AgentView,
  ConversationSummary,
  MemberView,
  MessageView,
  ProjectView,
  TimelineSection,
} from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { createHost, Host } from "../../src/services/host";
import { grow, palette, Palette } from "../../src/shared/theme";

const now = Date.now();

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  const currentConv = signal("conv-1");
  const failNextSend = signal(false);
  const lastSendPayload = signal("");
  const lastUnarchive = signal("");

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const conv1: ConversationSummary = {
    id: "conv-1",
    projectId: "proj-1",
    kind: "group",
    name: "Alpha",
    archived: false,
    stewardId: "neon",
    participants: [
      { agentId: "neon", sessionId: "s-1", lastSeq: 0, status: "idle" },
      { agentId: "fable", sessionId: "s-2", lastSeq: 0, status: "working" },
    ],
    lastSeq: 0,
    readSeq: 0,
    unread: 0,
    preview: "",
    lastMessageAt: now,
    createdAt: now - 60_000,
    updatedAt: now,
  };

  const conv2: ConversationSummary = {
    ...conv1,
    id: "conv-2",
    name: "Beta",
  };

  const convArchived: ConversationSummary = {
    ...conv1,
    id: "conv-archived",
    name: "Archived Chat",
    archived: true,
  };

  const convEmpty: ConversationSummary = {
    ...conv1,
    id: "conv-empty",
    name: "Empty Chat",
    stewardId: null,
    participants: [],
  };

  const members1: MemberView[] = [
    { agentId: "neon", sessionId: "s-1", lastSeq: 0, status: "idle" },
    { agentId: "fable", sessionId: "s-2", lastSeq: 0, status: "working" },
  ];

  const heldMessage: MessageView = {
    id: "held-1",
    conversationId: "conv-1",
    seq: 99,
    kind: "message",
    author: "user",
    agentId: null,
    text: "Waiting for Fable",
    thinking: "",
    status: "done",
    revision: 0,
    mentions: ["fable"],
    rootMessageId: "held-1",
    replyToId: null,
    data: {
      held: true,
      woke: ["fable"],
      attachments: [
        {
          id: "att-held",
          name: "notes.md",
          contentType: "text/markdown",
          size: 512,
        },
      ],
    },
    createdAt: now - 5_000,
    updatedAt: now - 5_000,
  };

  const makeExtraHeld = (index: number): MessageView => ({
    id: `held-${index}`,
    conversationId: "conv-1",
    seq: 98 + index,
    kind: "message",
    author: "user",
    agentId: null,
    text: `Queued message ${index}`,
    thinking: "",
    status: "done",
    revision: 0,
    mentions: ["fable"],
    rootMessageId: `held-${index}`,
    replyToId: null,
    data: { held: true, woke: ["fable"] },
    createdAt: now - (6 - index) * 1_000,
    updatedAt: now - (6 - index) * 1_000,
  });

  const extraHeld = [
    makeExtraHeld(2),
    makeExtraHeld(3),
    makeExtraHeld(4),
    makeExtraHeld(5),
  ];

  function setHeldCount(count: number) {
    const next = [heldMessage, ...extraHeld].slice(0, count);
    host.state.update((s) => {
      const targetKey = "conversations.conv-1";
      const prev = s.targets[targetKey];
      const tl = prev?.sections.timeline as TimelineSection | undefined;
      if (!prev || !tl) return s;
      return {
        ...s,
        targets: {
          ...s.targets,
          [targetKey]: {
            ...prev,
            sections: {
              ...prev.sections,
              timeline: {
                ...tl,
                held: next,
              },
            },
          },
        },
      };
    });
  }

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv1, conv2, convArchived, convEmpty]),
      "conversations.conv-1": {
        sections: {
          timeline: {
            messages: [],
            held: [heldMessage],
            hasMore: false,
          } satisfies TimelineSection,
          members: members1,
          info: {
            id: "conv-1",
            kind: "group",
            name: "Alpha",
            projectId: "proj-1",
            archived: false,
            stewardId: "neon",
          },
        },
        revisions: {},
        version: 0,
      },
      "conversations.conv-2": {
        sections: {
          timeline: {
            messages: [],
            held: [],
            hasMore: false,
          } satisfies TimelineSection,
          members: members1,
          info: {
            id: "conv-2",
            kind: "group",
            name: "Beta",
            projectId: "proj-1",
            archived: false,
            stewardId: "neon",
          },
        },
        revisions: {},
        version: 0,
      },
      "conversations.conv-archived": {
        sections: {
          timeline: {
            messages: [],
            held: [],
            hasMore: false,
          } satisfies TimelineSection,
          members: members1,
          info: {
            id: "conv-archived",
            kind: "group",
            name: "Archived Chat",
            projectId: "proj-1",
            archived: true,
            stewardId: "neon",
          },
        },
        revisions: {},
        version: 0,
      },
      "conversations.conv-empty": {
        sections: {
          timeline: {
            messages: [],
            held: [],
            hasMore: false,
          } satisfies TimelineSection,
          members: [],
          info: {
            id: "conv-empty",
            kind: "group",
            name: "Empty Chat",
            projectId: "proj-1",
            archived: false,
            stewardId: null,
          },
        },
        revisions: {},
        version: 0,
      },
      agents: list([
        { id: "neon", name: "Neon" } as AgentView,
        { id: "fable", name: "Fable" } as AgentView,
        { id: "echo", name: "Echo" } as AgentView,
      ]),
      projects: list([
        {
          id: "proj-1",
          name: "eta",
          path: "~/Developer/eta",
          machineId: "m-local",
          createdAt: now - 60_000,
          updatedAt: now,
        } as ProjectView,
      ]),
      machines: list([
        {
          id: "m-local",
          name: "mac-studio",
          kind: "primary",
          status: "online",
        },
      ]),
      tasks: list([]),
      artifacts: list([]),
    },
  }));

  let seq = 1;
  host.call = (async (
    scope: string,
    method: string,
    params: Record<string, unknown>,
  ) => {
    if (scope === "projects" && method === "files") {
      return {
        files: [
          "apps/client/src/next/pages/chat/composer.tsx",
          "apps/client/src/shared/outbox.ts",
          "README.md",
        ],
      };
    }
    if (scope === "conversations" && method === "recall") {
      const convId = String(params.conversationId);
      const messageId = String(params.messageId);
      host.state.update((s) => {
        const targetKey = `conversations.${convId}`;
        const prev = s.targets[targetKey];
        const tl = prev?.sections.timeline as TimelineSection | undefined;
        if (!prev || !tl) return s;
        return {
          ...s,
          targets: {
            ...s.targets,
            [targetKey]: {
              ...prev,
              sections: {
                ...prev.sections,
                timeline: {
                  ...tl,
                  held: (tl.held ?? []).filter((m) => m.id !== messageId),
                },
              },
            },
          },
        };
      });
      return { recalled: true };
    }
    if (scope === "conversations" && method === "update") {
      const convId = String(params.conversationId);
      lastUnarchive.set(`${convId}:${String(params.archived)}`);
      host.state.update((s) => {
        const targetKey = `conversations.${convId}`;
        const prev = s.targets[targetKey];
        if (!prev) return s;
        return {
          ...s,
          targets: {
            ...s.targets,
            [targetKey]: {
              ...prev,
              sections: {
                ...prev.sections,
                info: {
                  ...(prev.sections.info as Record<string, unknown>),
                  archived: Boolean(params.archived),
                },
              },
            },
          },
        };
      });
      return { ok: true };
    }
    if (scope === "conversations" && method === "send") {
      if (failNextSend()) {
        throw new Error("Simulated send failure");
      }
      lastSendPayload.set(JSON.stringify(params));
      const convId = String(params.conversationId);
      const clientId = String(params.clientId ?? `msg-${seq}`);
      const msg: MessageView = {
        id: clientId,
        conversationId: convId,
        seq: seq++,
        kind: "message",
        author: "user",
        agentId: null,
        text: String(params.text ?? ""),
        thinking: "",
        status: "done",
        revision: 0,
        mentions: (params.mentions as string[]) ?? [],
        rootMessageId: clientId,
        replyToId: null,
        data: {
          ...(Array.isArray(params.blocks) ? { blocks: params.blocks } : {}),
        },
        createdAt: now + seq,
        updatedAt: now + seq,
      };
      host.state.update((s) => {
        const targetKey = `conversations.${convId}`;
        const prev = s.targets[targetKey];
        const tl = prev?.sections.timeline as TimelineSection | undefined;
        if (!prev || !tl) return s;
        return {
          ...s,
          targets: {
            ...s.targets,
            [targetKey]: {
              ...prev,
              sections: {
                ...prev.sections,
                timeline: {
                  ...tl,
                  messages: [...tl.messages, msg],
                },
              },
            },
          },
        };
      });
      return { message: msg };
    }
    return {};
  }) as typeof host.call;

  const theme = signal<"light" | "dark">("light");

  return (
    <Palette.Provider value={() => palette(theme())}>
      <Host.Provider value={host}>
        <View style={{ ...grow }}>
          <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
            <View
              testID="toggle-theme"
              role="button"
              accessibilityLabel="Toggle theme"
              onPress={() =>
                theme.update((prev) => (prev === "light" ? "dark" : "light"))
              }
            >
              <Text>Theme</Text>
            </View>
            <View
              testID="switch-conv-1"
              role="button"
              accessibilityLabel="Switch conv 1"
              onPress={() => currentConv.set("conv-1")}
            >
              <Text>Conv 1</Text>
            </View>
            <View
              testID="switch-conv-2"
              role="button"
              accessibilityLabel="Switch conv 2"
              onPress={() => currentConv.set("conv-2")}
            >
              <Text>Conv 2</Text>
            </View>
            <View
              testID="switch-conv-archived"
              role="button"
              accessibilityLabel="Switch archived"
              onPress={() => currentConv.set("conv-archived")}
            >
              <Text>Archived</Text>
            </View>
            <View
              testID="switch-conv-empty"
              role="button"
              accessibilityLabel="Switch empty"
              onPress={() => currentConv.set("conv-empty")}
            >
              <Text>Empty</Text>
            </View>
            <View
              testID="toggle-fail-send"
              role="button"
              accessibilityLabel="Toggle fail send"
              onPress={() => failNextSend.update((v) => !v)}
            >
              <Text>Fail send</Text>
            </View>
            <View
              testID="set-held-0"
              role="button"
              accessibilityLabel="Set held 0"
              onPress={() => setHeldCount(0)}
            >
              <Text>H0</Text>
            </View>
            <View
              testID="set-held-1"
              role="button"
              accessibilityLabel="Set held 1"
              onPress={() => setHeldCount(1)}
            >
              <Text>H1</Text>
            </View>
            <View
              testID="set-held-2"
              role="button"
              accessibilityLabel="Set held 2"
              onPress={() => setHeldCount(2)}
            >
              <Text>H2</Text>
            </View>
            <View
              testID="set-held-3"
              role="button"
              accessibilityLabel="Set held 3"
              onPress={() => setHeldCount(3)}
            >
              <Text>H3</Text>
            </View>
            <View
              testID="set-held-5"
              role="button"
              accessibilityLabel="Set held 5"
              onPress={() => setHeldCount(5)}
            >
              <Text>H5</Text>
            </View>
            <Text testID="last-send-payload">{lastSendPayload()}</Text>
            <Text testID="last-unarchive">{lastUnarchive()}</Text>
          </View>
          <NextChatPage
            conversationId={currentConv()}
            onNavigateCaptain={() => {}}
          />
        </View>
      </Host.Provider>
    </Palette.Provider>
  );
}

mount(() => <Fixture />);
