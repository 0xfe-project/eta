import type {
  AgentView,
  BoardTaskDetail,
  ConversationSummary,
  MemberView,
  MessageView,
  ProjectView,
  TimelineSection,
} from "@eta/client-contracts";
import type { DocNode } from "@eta/client-contracts/composer-doc";
import {
  computed,
  effect,
  mount,
  signal,
  Storage,
  Text,
  untracked,
  View,
} from "nsh";
import { TextView } from "nsh/base";
import { createChatInput } from "../../src/app/chat-input";
import {
  createTaskCommentInput,
  openCommentFiles,
  openTaskCommentDraft,
} from "../../src/app/task-comment-input";
import {
  attachment,
  chatText,
  draft,
  limit,
  mention,
  openDocDraft,
  quote,
  serialize,
  submitKeys,
} from "../../src/components/eta-editor";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { NextMarkdown } from "../../src/next/ui";
import { createHost, Host, useHost } from "../../src/services/host";
import {
  foldConsecutiveAgentCards,
  type FoldedTimelineMessage,
} from "../../src/shared/chat-timeline";
import { openComposerDraft } from "../../src/shared/composer-draft";
import { grow, palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const ORIGIN = "http://example.invalid";

function makeMessage(
  index: number,
  overrides: Partial<MessageView> = {},
): MessageView {
  const isUser = index % 3 === 0;
  return {
    id: `m-${index}`,
    conversationId: "conv-1",
    seq: index + 1,
    kind: "message",
    author: isUser ? "user" : "agent",
    agentId: isUser ? null : "fable",
    text: isUser
      ? `User prompt #${index + 1}`
      : `Reply #${index + 1}\nWith \`inline code\` and @Fable mention.`,
    thinking: "",
    status: "done",
    revision: 0,
    mentions: isUser ? [] : ["fable"],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: now - (30 - index) * 1000,
    updatedAt: now - (30 - index) * 1000,
    ...overrides,
  };
}

interface PerfCounters {
  messageStringify: number;
  textViewParse: number;
  outboxEffects: number;
  paletteReads: number;
  storageSetCalls: number;
  composerStorageWrites: number;
  lastComposerStorageValue: string;
  docDraftStorageWrites: number;
  editorGetJson: number;
  targetRuns: number;
  chipActiveRuns: number;
  placeholderRuns: number;
  commentMentionsRuns: number;
  lastCommentMentions: readonly string[];
  foldIdentityPreserved: boolean;
  docDraftCoalescedWrites: number;
  docDraftFinalText: string;
}

function EditorHarness(props: {
  members: MemberView[];
  taskDetail: BoardTaskDetail;
  counters: PerfCounters;
  onRegister: (api: {
    readDocText: () => string;
    readSelectedIds: () => string[];
    insertCommentMention: () => void;
  }) => void;
}) {
  const host = useHost();
  const conv1Draft = openComposerDraft(ORIGIN, "conv-1");

  // 1. Full-plugin editor instance to count exact session.getJSON() calls per keystroke.
  const perfUploads = {
    state: () => undefined,
    start: () => {},
    retry: () => false,
    thumbnail: () => undefined,
  };
  const perfOut = serialize(perfUploads);
  const perfLimits = limit();
  const perfDraft = draft({
    save: (doc) => {
      void conv1Draft.edit({ doc });
    },
  });
  const perfQuotes = quote();
  const perfEditor = chatText.createEditor({
    plugins: [
      submitKeys({ onSubmit: () => {} }),
      mention({
        members: () => [
          { id: "neon", name: "Neon", busy: false },
          { id: "fable", name: "Fable", busy: false },
        ],
        files: () => ["README.md"],
        tasks: () => [],
      }),
      attachment({ uploads: perfUploads }),
      perfDraft,
      perfLimits,
      perfQuotes,
      perfOut,
    ],
  });
  const perfText = computed(() => {
    perfEditor.revision();
    return perfOut.text();
  });
  effect(() => {
    perfText();
  });
  const origGetJSON = perfEditor.session.getJSON.bind(perfEditor.session);
  perfEditor.session.getJSON = () => {
    props.counters.editorGetJson += 1;
    return origGetJSON();
  };

  // 2. Real createChatInput controller to observe target, chip active, and placeholder reactivity.
  const chatInputStore = openComposerDraft(ORIGIN, "conv-perf-target");
  const chatController = createChatInput({
    conversationId: "conv-perf-target",
    origin: ORIGIN,
    store: chatInputStore,
    members: () => props.members,
    steward: () => "neon",
    group: () => true,
    kind: () => "group",
    projectId: () => "proj-1",
    wide: () => false,
    writing: () => false,
    blocked: () => false,
    offline: () => false,
    held: () => [],
  });
  effect(() => {
    chatController.target();
    props.counters.targetRuns += 1;
  });
  for (const m of props.members) {
    const active = computed(() =>
      chatController.target().ids.includes(m.agentId),
    );
    effect(() => {
      active();
      props.counters.chipActiveRuns += 1;
    });
  }
  const placeholderNames = computed(() =>
    chatController
      .target()
      .ids.map((id) => host.agent(id)?.name ?? id)
      .join("、"),
  );
  effect(() => {
    placeholderNames();
    props.counters.placeholderRuns += 1;
  });

  // 3. Real createTaskCommentInput controller to observe mentions stability.
  const commentStore = openTaskCommentDraft(ORIGIN, "task-perf-1");
  const commentFiles = openCommentFiles("eta.task-comment-files.v1.perf");
  const commentController = createTaskCommentInput({
    taskId: "task-perf-1",
    store: commentStore,
    files: commentFiles,
    task: () => props.taskDetail,
    activity: () => [],
    note: () => false,
  });
  effect(() => {
    props.counters.lastCommentMentions = commentController.mentions();
    props.counters.commentMentionsRuns += 1;
  });

  props.onRegister({
    readDocText: () =>
      perfEditor
        .doc()
        .content?.map((p) =>
          (p.content ?? []).map((n) => n.text ?? "").join(""),
        )
        .join("\n") ?? "",
    readSelectedIds: () => untracked(chatController.target).ids,
    insertCommentMention: () => {
      commentController.editor.setDoc({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Ping " },
              {
                type: "mention",
                attrs: { id: "bo", label: "Bo" },
              },
            ],
          },
        ],
      });
    },
  });

  return (
    <View style={{ padding: 12, gap: 12 }}>
      <chatText.Editor
        editor={perfEditor}
        testID="perf-full-editor"
        label="Perf Full Editor"
      />
      <chatText.Editor
        editor={chatController.editor}
        testID="perf-chat-controller-input"
        label="Perf Chat Controller"
      />
      <chatText.Editor
        editor={commentController.editor}
        testID="perf-comment-controller-input"
        label="Perf Comment Controller"
      />
    </View>
  );
}

function Fixture() {
  const host = createHost();
  host.address.set({ origin: ORIGIN });
  const mode = signal<"chat" | "editor" | "markdown">("chat");
  const currentConv = signal("conv-1");
  const snapshotText = signal("");

  const counters: PerfCounters = {
    messageStringify: 0,
    textViewParse: 0,
    outboxEffects: 0,
    paletteReads: 0,
    storageSetCalls: 0,
    composerStorageWrites: 0,
    lastComposerStorageValue: "",
    docDraftStorageWrites: 0,
    editorGetJson: 0,
    targetRuns: 0,
    chipActiveRuns: 0,
    placeholderRuns: 0,
    commentMentionsRuns: 0,
    lastCommentMentions: [],
    foldIdentityPreserved: false,
    docDraftCoalescedWrites: 0,
    docDraftFinalText: "",
  };

  // Instrument JSON.stringify for MessageView objects (keptMessages).
  const origStringify = JSON.stringify;
  JSON.stringify = ((
    value: unknown,
    replacer?: ((this: unknown, key: string, value: unknown) => unknown) | null,
    space?: string | number,
  ) => {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      "conversationId" in value &&
      (value as { conversationId?: unknown }).conversationId === "conv-1" &&
      "seq" in value &&
      "author" in value
    ) {
      counters.messageStringify += 1;
    }
    return origStringify(
      value,
      replacer as Parameters<typeof JSON.stringify>[1],
      space,
    );
  }) as typeof JSON.stringify;

  // Instrument TextView.parse if writable.
  const parseDesc = Object.getOwnPropertyDescriptor(TextView, "parse");
  if (!parseDesc || parseDesc.writable || parseDesc.configurable) {
    const origParse = TextView.parse.bind(TextView);
    try {
      Object.defineProperty(TextView, "parse", {
        configurable: true,
        writable: true,
        value: (...args: Parameters<typeof TextView.parse>) => {
          counters.textViewParse += 1;
          return origParse(...args);
        },
      });
    } catch {
      // Ignore if host runtime locks native exports.
    }
  }

  // Instrument Storage.setItem if writable.
  let storageSetSpyActive = false;
  const storageSetDesc = Object.getOwnPropertyDescriptor(Storage, "setItem");
  if (
    !storageSetDesc ||
    storageSetDesc.writable ||
    storageSetDesc.configurable
  ) {
    const origSetItem = Storage.setItem.bind(Storage);
    try {
      Object.defineProperty(Storage, "setItem", {
        configurable: true,
        writable: true,
        value: async (key: string, value: string) => {
          counters.storageSetCalls += 1;
          if (key.startsWith("eta.composer.v2.")) {
            counters.composerStorageWrites += 1;
            counters.lastComposerStorageValue = value;
          }
          if (key.startsWith("eta.perf-doc-draft.")) {
            counters.docDraftStorageWrites += 1;
          }
          return origSetItem(key, value);
        },
      });
      storageSetSpyActive = true;
    } catch {
      storageSetSpyActive = false;
    }
  }

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const members: MemberView[] = [
    { agentId: "neon", sessionId: "s-1", lastSeq: 0, status: "idle" },
    { agentId: "fable", sessionId: "s-2", lastSeq: 0, status: "idle" },
    { agentId: "bo", sessionId: "s-3", lastSeq: 0, status: "idle" },
  ];

  const initialMessages: MessageView[] = Array.from({ length: 20 }, (_, i) =>
    makeMessage(i),
  );

  const conv1: ConversationSummary = {
    id: "conv-1",
    projectId: "proj-1",
    kind: "group",
    name: "Alpha",
    archived: false,
    stewardId: "neon",
    participants: members,
    lastSeq: 20,
    readSeq: 20,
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
    lastSeq: 0,
    readSeq: 0,
  };

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: list([conv1, conv2]),
      "conversations.conv-1": {
        sections: {
          timeline: {
            messages: initialMessages,
            held: [],
            hasMore: false,
          } satisfies TimelineSection,
          members,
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
          members,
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
      agents: list([
        { id: "neon", name: "Neon" } as AgentView,
        { id: "fable", name: "Fable" } as AgentView,
        { id: "bo", name: "Bo" } as AgentView,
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

  let sendSeq = 100;
  host.call = (async (
    scope: string,
    method: string,
    params: Record<string, unknown>,
  ) => {
    if (scope === "projects" && method === "files") {
      return { files: ["README.md"] };
    }
    if (scope === "tasks" && method === "commentRoute") {
      return {
        route: {
          reason: "quiet",
          quiet: "not_worked",
          recipients: [],
        },
      };
    }
    if (scope === "conversations" && method === "send") {
      const convId = String(params.conversationId);
      const clientId = String(params.clientId ?? `msg-${sendSeq}`);
      const msg: MessageView = {
        id: clientId,
        conversationId: convId,
        seq: sendSeq++,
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
        data: {},
        createdAt: now + sendSeq,
        updatedAt: now + sendSeq,
      };
      host.state.update((s) => {
        const key = `conversations.${convId}`;
        const prev = s.targets[key];
        const tl = prev?.sections.timeline as TimelineSection | undefined;
        if (!prev || !tl) return s;
        return {
          ...s,
          targets: {
            ...s.targets,
            [key]: {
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

  // Observe composer-draft outbox reactivity isolation.
  const conv1Draft = openComposerDraft(ORIGIN, "conv-1");
  effect(() => {
    conv1Draft.outgoing();
    conv1Draft.sticky();
    conv1Draft.value();
    counters.outboxEffects += 1;
  });

  const taskDetail: BoardTaskDetail = {
    id: "task-perf-1",
    number: 997,
    title: "Perf check",
    status: "in_progress",
    createdBy: { kind: "user", agentId: null },
    assigneeAgentId: "neon",
    conversationId: "conv-1",
    runStatus: null,
    comments: 0,
    createdAt: now,
    updatedAt: now,
    description: "",
    projectId: "proj-1",
    runs: [],
    artifacts: [],
  } as unknown as BoardTaskDetail;

  let editorApi:
    | {
        readDocText: () => string;
        readSelectedIds: () => string[];
        insertCommentMention: () => void;
      }
    | undefined;

  // 4. Standalone NextMarkdown equality test state.
  const mdTrigger = signal(0);
  const mdText = () => {
    mdTrigger();
    return {
      text: "Check **line one**\nAnd `inline_code` with @Fable",
      mentions: [{ id: "fable", label: "Fable" }],
      files: [],
    };
  };

  function resetAll() {
    counters.messageStringify = 0;
    counters.textViewParse = 0;
    counters.outboxEffects = 0;
    counters.paletteReads = 0;
    counters.storageSetCalls = 0;
    counters.composerStorageWrites = 0;
    counters.lastComposerStorageValue = "";
    counters.docDraftStorageWrites = 0;
    counters.editorGetJson = 0;
    counters.targetRuns = 0;
    counters.chipActiveRuns = 0;
    counters.placeholderRuns = 0;
    counters.commentMentionsRuns = 0;
    publishSnapshot();
  }

  function publishSnapshot() {
    snapshotText.set(
      JSON.stringify({
        ...counters,
        storageSetSpyActive,
        perfDocText: editorApi?.readDocText() ?? "",
        chatSelectedIds: editorApi?.readSelectedIds() ?? [],
      }),
    );
  }

  const lightPalette = palette("light");
  const trackedPalette = () => {
    counters.paletteReads += 1;
    return lightPalette;
  };

  async function runDocDraftBurst() {
    const docDraft = openDocDraft("eta.perf-doc-draft.key");
    counters.docDraftStorageWrites = 0;
    for (let i = 1; i <= 10; i++) {
      docDraft.save({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: `v${i}` }] },
        ],
      } satisfies DocNode);
    }
    await docDraft.flushed();
    counters.docDraftCoalescedWrites = counters.docDraftStorageWrites;
    const saved = docDraft.doc();
    counters.docDraftFinalText = saved?.content?.[0]?.content?.[0]?.text ?? "";
    publishSnapshot();
  }

  function runFoldIdentityCheck() {
    const m1 = makeMessage(0);
    const m2 = makeMessage(1);
    const m3 = makeMessage(2);
    const first = foldConsecutiveAgentCards([m1, m2]);
    let prevById = new Map<string, FoldedTimelineMessage>(
      first.map((e) => [e.primary.id, e]),
    );
    const rawSecond = foldConsecutiveAgentCards([m1, m2, m3]);
    const second = rawSecond.map((entry) => {
      const prev = prevById.get(entry.primary.id);
      const same =
        prev !== undefined &&
        prev.primary === entry.primary &&
        prev.cardOnly === entry.cardOnly &&
        prev.cardMessages.length === entry.cardMessages.length &&
        prev.cardMessages.every((msg, i) => msg === entry.cardMessages[i]);
      return same ? prev : entry;
    });
    prevById = new Map(second.map((e) => [e.primary.id, e]));
    counters.foldIdentityPreserved =
      second[0] === first[0] &&
      second[1] === first[1] &&
      second[2]?.primary === m3 &&
      prevById.size === 3;
    publishSnapshot();
  }

  return (
    <Palette.Provider value={trackedPalette}>
      <Host.Provider value={host}>
        <View style={{ ...grow }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
            <View
              testID="perf-reset"
              role="button"
              accessibilityLabel="Perf reset"
              onPress={resetAll}
            >
              <Text>Reset</Text>
            </View>
            <View
              testID="perf-reset-palette"
              role="button"
              accessibilityLabel="Perf reset palette"
              onPress={() => {
                counters.paletteReads = 0;
                publishSnapshot();
              }}
            >
              <Text>ResetPalette</Text>
            </View>
            <View
              testID="perf-snapshot"
              role="button"
              accessibilityLabel="Perf snapshot"
              onPress={publishSnapshot}
            >
              <Text>Snapshot</Text>
            </View>
            <View
              testID="perf-mode-chat"
              role="button"
              accessibilityLabel="Perf mode chat"
              onPress={() => mode.set("chat")}
            >
              <Text>ModeChat</Text>
            </View>
            <View
              testID="perf-mode-editor"
              role="button"
              accessibilityLabel="Perf mode editor"
              onPress={() => mode.set("editor")}
            >
              <Text>ModeEditor</Text>
            </View>
            <View
              testID="perf-mode-markdown"
              role="button"
              accessibilityLabel="Perf mode markdown"
              onPress={() => mode.set("markdown")}
            >
              <Text>ModeMarkdown</Text>
            </View>
            <View
              testID="perf-switch-conv-1"
              role="button"
              accessibilityLabel="Perf conv 1"
              onPress={() => currentConv.set("conv-1")}
            >
              <Text>Conv1</Text>
            </View>
            <View
              testID="perf-switch-conv-2"
              role="button"
              accessibilityLabel="Perf conv 2"
              onPress={() => currentConv.set("conv-2")}
            >
              <Text>Conv2</Text>
            </View>
            <View
              testID="perf-append-msg"
              role="button"
              accessibilityLabel="Perf append msg"
              onPress={() => {
                host.state.update((s) => {
                  const prev = s.targets["conversations.conv-1"];
                  const tl = prev?.sections.timeline as
                    | TimelineSection
                    | undefined;
                  if (!prev || !tl) return s;
                  return {
                    ...s,
                    targets: {
                      ...s.targets,
                      "conversations.conv-1": {
                        ...prev,
                        sections: {
                          ...prev.sections,
                          timeline: {
                            ...tl,
                            messages: [
                              ...tl.messages,
                              makeMessage(tl.messages.length),
                            ],
                          },
                        },
                      },
                    },
                  };
                });
              }}
            >
              <Text>AppendMsg</Text>
            </View>
            <View
              testID="perf-doc-draft-burst"
              role="button"
              accessibilityLabel="Perf doc draft burst"
              onPress={() => void runDocDraftBurst()}
            >
              <Text>DocDraftBurst</Text>
            </View>
            <View
              testID="perf-fold-identity"
              role="button"
              accessibilityLabel="Perf fold identity"
              onPress={runFoldIdentityCheck}
            >
              <Text>FoldIdentity</Text>
            </View>
            <View
              testID="perf-md-rerender"
              role="button"
              accessibilityLabel="Perf md rerender"
              onPress={() => mdTrigger.update((n) => n + 1)}
            >
              <Text>MdRerender</Text>
            </View>
            <View
              testID="perf-comment-insert-mention"
              role="button"
              accessibilityLabel="Perf comment insert mention"
              onPress={() => editorApi?.insertCommentMention()}
            >
              <Text>InsertCommentMention</Text>
            </View>
          </View>
          <Text testID="perf-snapshot-text">{`SNAP:${snapshotText()}`}</Text>

          <If when={mode() === "chat"}>
            <NextChatPage
              conversationId={currentConv()}
              onNavigateCaptain={() => {}}
            />
          </If>

          <If when={mode() === "editor"}>
            <EditorHarness
              members={members}
              taskDetail={taskDetail}
              counters={counters}
              onRegister={(api) => {
                editorApi = api;
              }}
            />
          </If>

          <If when={mode() === "markdown"}>
            <View style={{ padding: 12 }}>
              <NextMarkdown text={mdText()} />
            </View>
          </If>
        </View>
      </Host.Provider>
    </Palette.Provider>
  );
}

mount(() => <Fixture />);
