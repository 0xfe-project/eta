import type {
  AgentView,
  ArtifactView,
  BoardTaskView,
  ConversationSummary,
  MachineView,
  MessageView,
  ProjectView,
  TimelineSection,
} from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import {
  colorScheme,
  mount,
  signal,
  Text,
  UrlScheme,
  View,
  windowSize,
} from "nsh";
import { Button, palette, Palette } from "../../src/components";
import { Conversation } from "../../src/pages/chat/conversation";
import { createHost, Host } from "../../src/services/host";
import { ProcessDetails } from "../../src/services/process-detail";

const summary: ConversationSummary = {
  id: "group",
  projectId: "project",
  kind: "group",
  name: "Website redesign",
  archived: false,
  stewardId: "Ada",
  participants: [
    { agentId: "Ada", sessionId: null, lastSeq: 0, status: "idle" },
  ],
  lastSeq: 2,
  readSeq: 2,
  unread: 0,
  preview: "",
  lastMessageAt: null,
  createdAt: 0,
  updatedAt: 0,
};

const message = (
  seq: number,
  author: MessageView["author"],
  text: string,
): MessageView => ({
  id: `m${seq}`,
  conversationId: "group",
  seq,
  kind: "message",
  author,
  status: "done",
  revision: 1,
  agentId: author === "agent" ? "Ada" : null,
  text,
  thinking: "",
  rootMessageId: null,
  replyToId: null,
  mentions: [],
  createdAt: 0,
  updatedAt: 0,
  data: {},
});

/** What each of three agents is on, answering at once. */
const crowd = [
  {
    id: "Ada",
    calls: [
      ["read", { path: "src/config.ts" }],
      ["read", { path: "src/provider.ts" }],
      [
        "edit",
        {
          path: "src/provider.ts",
          old_string: "const base = url;",
          // eslint-disable-next-line no-template-curly-in-string
          new_string: "const base = `${url}/v1`;",
        },
      ],
    ],
  },
  { id: "Bob", calls: [["bash", { command: "bun test provider" }]] },
  {
    id: "Cleo",
    calls: [
      ["grep", { pattern: "baseUrl" }],
      ["read", { path: "docs/models.md" }],
      ["bash", { command: "git log --oneline -20 -- docs/models.md" }],
    ],
  },
] as const;

function crowdedTimeline(): TimelineSection {
  return {
    messages: [
      message(1, "user", "Why does the model return 401?"),
      ...crowd.map(
        ({ id }, index): MessageView => ({
          ...message(index + 2, "agent", ""),
          agentId: id,
          status: "working",
          rootMessageId: "m1",
          replyToId: "m1",
          data: { runFrom: 0 },
        }),
      ),
    ],
    hasMore: false,
    held: [],
  };
}

/** Each one's session: every call but its last is over. */
const crowdSessions = () =>
  Object.fromEntries(
    crowd.map(({ id, calls }) => [
      `sessions.s-${id}`,
      {
        sections: {
          core: { session: `s-${id}`, running: true },
          transcript: {
            messages: calls.flatMap(([name, args], index) => {
              const call = `${id}-${index}`;
              const row = (seq: number, content: Record<string, unknown>) => ({
                entryId: `${call}-${seq}`,
                seq,
                at: seq,
                message: { timestamp: seq, ...content },
              });
              return [
                row(index * 2 + 1, {
                  role: "assistant",
                  content: [
                    { type: "toolCall", id: call, name, arguments: args },
                  ],
                }),
                ...(index < calls.length - 1
                  ? [
                      row(index * 2 + 2, {
                        role: "toolResult",
                        toolCallId: call,
                        content: [{ type: "text", text: "ok" }],
                        isError: false,
                      }),
                    ]
                  : []),
              ];
            }),
          },
        },
        revisions: {},
        version: 0,
      },
    ]),
  );

/** Ada answering "ping", "Queued words" waiting for her, and its reply row. */
function heldTimeline(delivered: boolean): TimelineSection {
  const waiting: MessageView = {
    ...message(3, "user", "Queued words"),
    data: delivered ? { woke: ["Ada"] } : { held: true, woke: ["Ada"] },
  };
  const reply: MessageView = {
    ...message(4, "agent", ""),
    status: "queued",
    rootMessageId: waiting.id,
    replyToId: waiting.id,
  };
  const working: MessageView = {
    ...message(2, "agent", ""),
    status: delivered ? "done" : "working",
    text: delivered ? "Pong." : "",
    rootMessageId: "m1",
    replyToId: "m1",
  };
  return delivered
    ? {
        messages: [message(1, "user", "ping"), working, waiting, reply],
        hasMore: false,
        held: [],
      }
    : {
        messages: [message(1, "user", "ping"), working, reply],
        hasMore: false,
        held: [waiting],
      };
}

/**
 * Ada answering "ping" while a message Captain sent her and one the user wrote wait for her, each
 * with the reply the host queued under it; delivered, Ada's lane took Captain's message.
 */
function assignedTimeline(delivered: boolean): TimelineSection {
  const assigned: MessageView = {
    ...message(3, "captain", "Please also check the changelog"),
    agentId: "Captain",
    mentions: ["Ada"],
    data: delivered ? { woke: ["Ada"] } : { held: true, woke: ["Ada"] },
  };
  const typed: MessageView = {
    ...message(5, "user", "And the readme"),
    data: { held: true, woke: ["Ada"] },
  };
  const queuedReply = (seq: number, root: MessageView): MessageView => ({
    ...message(seq, "agent", ""),
    status: "queued",
    rootMessageId: root.id,
    replyToId: root.id,
  });
  const working: MessageView = {
    ...message(2, "agent", ""),
    status: delivered ? "done" : "working",
    text: delivered ? "Pong." : "",
    rootMessageId: "m1",
    replyToId: "m1",
  };
  return {
    messages: [
      message(1, "user", "ping"),
      working,
      ...(delivered ? [assigned] : []),
      queuedReply(4, assigned),
      queuedReply(6, typed),
    ],
    hasMore: false,
    held: delivered ? [typed] : [assigned, typed],
  };
}

const captainSummary: ConversationSummary = {
  ...summary,
  id: "captain",
  kind: "captain",
  name: "Captain",
  stewardId: null,
  participants: [
    {
      agentId: "Captain",
      sessionId: null,
      lastSeq: 0,
      status: "working",
      activeReplyId: "r2",
    },
  ],
};

function captainReviewTimeline(): TimelineSection {
  const review: MessageView = {
    ...message(
      1,
      "system",
      '<captain-review>\n1. [task_stalled] Task #7 stalled\n{"taskNumber":7}\n</captain-review>',
    ),
    id: "r1",
    conversationId: "captain",
    data: { captainReview: { reviewIds: ["rev-1"] } },
  };
  const reply: MessageView = {
    ...message(2, "agent", ""),
    id: "r2",
    conversationId: "captain",
    agentId: "Captain",
    status: "working",
    replyToId: "r1",
    rootMessageId: "r1",
  };
  return { messages: [review, reply], hasMore: false, held: [] };
}

/**
 * Captain replying to the user while four messages wait for it, each with the reply the host
 * queued under it: how a proposal it made ended, a review prompt (both notices for Captain), a
 * Telegram message brought in by a channel and one the user wrote.
 */
function captainHeldTimeline(): TimelineSection {
  const row = (
    seq: number,
    author: MessageView["author"],
    text: string,
    data: MessageView["data"],
  ): MessageView => ({
    ...message(seq, author, text),
    id: `h${seq}`,
    conversationId: "captain",
    data: { held: true, woke: ["Captain"], ...data },
  });
  const queuedReply = (seq: number, root: MessageView): MessageView => ({
    ...message(seq, "agent", ""),
    id: `h${seq}`,
    conversationId: "captain",
    agentId: "Captain",
    status: "queued",
    rootMessageId: root.id,
    replyToId: root.id,
  });
  const outcome = row(
    3,
    "system",
    'Your proposed group "docs-site" (operation 6f1c2a3b-0d4e-4f5a-8b6c-7d8e9f0a1b2c) was confirmed by the user and created.',
    {
      captainOutcome: {
        operationId: "6f1c2a3b-0d4e-4f5a-8b6c-7d8e9f0a1b2c",
        kind: "create_group",
        status: "applied",
      },
    },
  );
  const review = row(
    5,
    "system",
    '<captain-review>\n1. [task_stalled] Task #9 stalled\n{"taskNumber":9}\n</captain-review>',
    { captainReview: { reviewIds: ["rev-9"] } },
  );
  const channel = row(7, "system", "[Telegram] Lin: is the site up?", {
    channel: {
      channelId: "ch1",
      platform: "telegram",
      senderId: "42",
      senderName: "Lin",
    },
  });
  const typed = row(9, "user", "Also rename it", {});
  const asked = {
    ...message(1, "user", "Make a docs group"),
    id: "h1",
    conversationId: "captain",
  };
  const working: MessageView = {
    ...message(2, "agent", ""),
    id: "r2",
    conversationId: "captain",
    agentId: "Captain",
    status: "working",
    rootMessageId: asked.id,
    replyToId: asked.id,
  };
  return {
    messages: [
      asked,
      working,
      queuedReply(4, outcome),
      queuedReply(6, review),
      queuedReply(8, channel),
      queuedReply(10, typed),
    ],
    hasMore: false,
    held: [outcome, review, channel, typed],
  };
}

/**
 * The conversation page in one of its states, picked by the opening URL:
 * eta://fixture/loading (no timeline yet), /empty, /short, /long (40 messages, for the rail), /offline (a phone
 * that lost the host before any message arrived), /held (Ada busy, one message
 * waiting for her, with the reply the host queued for it; "Deliver" hands it
 * to her lane as the host does), /pair (the same with Bob in the group too), /crowded (three agents at work at once), /captain-review (Captain replying to a
 * Supervisor review card, ready for inline Insert), /captain-held (Captain busy, its two
 * notices, a channel's message and the user's waiting for it), /captain-assigned (Ada busy, a
 * message Captain sent her and the user's waiting for her; "Deliver" hands Captain's to her lane).
 */
function Fixture() {
  const host = createHost();
  const lastSend = signal("");
  const openedTask = signal("");
  const scenario = UrlScheme.url()?.replace("eta://fixture/", "") ?? "";
  const followsReply = scenario === "follow-reply";
  const captain = scenario === "captain-review" || scenario === "captain-held";
  const phonePanel = scenario === "phone-panel";
  const conversationId = captain ? "captain" : "group";
  const timeline: TimelineSection | undefined =
    scenario === "empty"
      ? { messages: [], hasMore: false, held: [] }
      : scenario === "short" || phonePanel
        ? {
            messages: [
              message(1, "user", "ping"),
              message(2, "agent", "Pong."),
            ],
            hasMore: false,
            held: [],
          }
        : scenario === "long" || followsReply
          ? {
              messages: Array.from({ length: 40 }, (_, i) =>
                i % 2 === 0
                  ? message(i + 1, "user", `Question ${i / 2 + 1}`)
                  : message(i + 1, "agent", `Answer ${(i + 1) / 2}`),
              ),
              hasMore: false,
              held: [],
            }
          : scenario === "held" || scenario === "pair" || scenario === "crowded"
            ? scenario === "crowded"
              ? crowdedTimeline()
              : heldTimeline(false)
            : scenario === "captain-review"
              ? captainReviewTimeline()
              : scenario === "captain-held"
                ? captainHeldTimeline()
                : scenario === "captain-assigned"
                  ? assignedTimeline(false)
                  : undefined;
  host.state.update((s) => ({
    ...s,
    status: scenario === "offline" ? "reconnecting" : "open",
    ops: phonePanel ? ["projects.directory", "projects.terminalOpen"] : s.ops,
    targets: {
      ...s.targets,
      inbox: {
        sections: {
          list:
            scenario === "pending" || phonePanel
              ? [
                  {
                    id: "q1",
                    sessionId: "s1",
                    questionId: "q1",
                    agentId: "Ada",
                    conversationId: "group",
                    replyId: null,
                    prompt: "Continue?",
                    options: [],
                    multi: false,
                    status: "pending",
                    answer: null,
                    revision: 1,
                    createdAt: 0,
                    updatedAt: 0,
                  },
                ]
              : [],
        },
        revisions: {},
        version: 0,
      },
      ...(phonePanel
        ? {
            agents: {
              sections: { list: [{ id: "Ada", name: "Ada" } as AgentView] },
              revisions: {},
              version: 0,
            },
            machines: {
              sections: {
                list: [
                  {
                    id: "m-local",
                    kind: "primary",
                    name: "local",
                    status: "online",
                  } as MachineView,
                ],
              },
              revisions: {},
              version: 0,
            },
            projects: {
              sections: {
                list: [
                  {
                    id: "project",
                    machineId: "m-local",
                    path: "/tmp/website",
                    display: "~/website",
                    name: "website",
                    kind: "project",
                    ownerAgentId: null,
                    archived: false,
                    createdAt: 0,
                    updatedAt: 0,
                  } as ProjectView,
                ],
              },
              revisions: {},
              version: 0,
            },
            tasks: {
              sections: {
                list: [
                  {
                    id: "t1",
                    number: 1,
                    title: "Ship drawer",
                    status: "in_progress",
                    createdBy: { kind: "user" },
                    assigneeAgentId: "Ada",
                    conversationId: "group",
                    runStatus: null,
                    comments: 0,
                    createdAt: 0,
                    updatedAt: 0,
                  } as BoardTaskView,
                ],
              },
              revisions: {},
              version: 0,
            },
            artifacts: {
              sections: {
                list: [
                  {
                    id: "a1",
                    title: "Drawer audit",
                    publisherAgentId: "Ada",
                    taskId: "t1",
                    conversationId: "group",
                    versions: [{ number: 1 }],
                    createdAt: 0,
                    updatedAt: 0,
                  } as ArtifactView,
                ],
              },
              revisions: {},
              version: 0,
            },
          }
        : {}),
      ...(scenario === "crowded"
        ? {
            ...crowdSessions(),
            agents: {
              sections: {
                list: crowd.map(({ id }) => ({ id, name: id })),
              },
              revisions: {},
              version: 0,
            },
          }
        : {}),
      conversations: {
        sections: {
          list: [
            scenario === "pair"
              ? {
                  ...summary,
                  participants: [
                    ...summary.participants,
                    { ...summary.participants[0]!, agentId: "Bob" },
                  ],
                }
              : scenario === "crowded"
                ? {
                    ...summary,
                    participants: crowd.map(({ id }) => ({
                      ...summary.participants[0]!,
                      agentId: id,
                      sessionId: `s-${id}`,
                      status: "working" as const,
                    })),
                  }
                : summary,
            captainSummary,
          ],
        },
        revisions: {},
        version: 0,
      },
      ...(timeline
        ? {
            [`conversations.${conversationId}`]: {
              sections: { timeline },
              revisions: {},
              version: 0,
            },
          }
        : {}),
    },
  }));
  host.address.set({ origin: "http://example.invalid" });
  const deliver = () =>
    host.state.update((s) => ({
      ...s,
      targets: {
        ...s.targets,
        "conversations.group": {
          sections: {
            timeline:
              scenario === "captain-assigned"
                ? assignedTimeline(true)
                : heldTimeline(true),
          },
          revisions: {},
          version: 0,
        },
      },
    }));
  let replyText = "";
  function updateReply(text: string) {
    replyText += text;
    const reply: MessageView = {
      ...message(41, "agent", ""),
      status: "working",
    };
    host.state.update((s) => ({
      ...s,
      targets: {
        ...s.targets,
        "conversations.group": {
          sections: {
            timeline: {
              hasMore: false,
              held: [],
              messages: [...(timeline?.messages ?? []), reply],
            },
            members: [{ ...summary.participants[0]!, sessionId: "ada" }],
          },
          revisions: {},
          version: 0,
        },
        "sessions.ada": {
          sections: {
            core: {
              streaming: {
                role: "assistant",
                timestamp: 1,
                content: [{ type: "text", text: replyText }],
              },
            },
          },
          revisions: {},
          version: 0,
        },
      },
    }));
  }
  // Inline insert (`conversations.send` with `into`), answered as the host does:
  // writes the user row with `data.into` into the timeline so it renders under the anchor.
  host.call = async <T,>(target: string, action: string, args?: unknown) => {
    if (target === "projects" && action === "directory")
      return {
        path: "",
        truncated: false,
        entries: [{ name: "README.md", path: "README.md", kind: "file" }],
      } as T;
    if (target === "projects" && action === "terminalList")
      return { terminals: [] } as T;
    if (target === "projects" && action === "terminalOpen")
      return { terminalId: "term-1" } as T;
    if (target === "projects" && action === "terminalAttach")
      return { text: "$ ", end: 2, open: true, code: null } as T;
    if (action !== "send") return undefined as T;
    const payload = (args ?? {}) as {
      conversationId?: string;
      text?: string;
      into?: string;
      mode?: "queue" | "steer";
      mentions?: string[];
      clientId?: string;
    };
    const id = payload.conversationId ?? conversationId;
    const mentions = payload.mentions ?? [];
    lastSend.set(JSON.stringify({ into: payload.into, mode: payload.mode }));
    const steered: MessageView = {
      ...message(99, "user", payload.text ?? ""),
      id: payload.clientId ?? "sent-insert",
      conversationId: id,
      createdAt: Date.UTC(2026, 10, 24, 9, 5),
      updatedAt: Date.UTC(2026, 10, 24, 9, 5),
      data: {
        woke: [],
        joined: mentions,
        ...(payload.into === undefined ? {} : { into: payload.into }),
      },
    };
    host.state.update((s) => {
      const current = s.targets[`conversations.${id}`]?.sections?.timeline as
        | TimelineSection
        | undefined;
      if (!current) return s;
      return {
        ...s,
        targets: {
          ...s.targets,
          [`conversations.${id}`]: {
            sections: {
              timeline: {
                ...current,
                messages: [...current.messages, steered],
              },
            },
            revisions: {},
            version: 0,
          },
        },
      };
    });
    return {
      message: steered,
      replies: [],
      joined: mentions,
      nobody: false,
    } as T;
  };
  /** All but Ada end their replies. */
  const othersFinish = () =>
    host.state.update((s) => {
      const target = s.targets[`conversations.${conversationId}`]!;
      const current = target.sections!.timeline as TimelineSection;
      return {
        ...s,
        targets: {
          ...s.targets,
          [`conversations.${conversationId}`]: {
            ...target,
            sections: {
              ...target.sections,
              timeline: {
                ...current,
                messages: current.messages.map((item) =>
                  item.status === "working" && item.agentId !== "Ada"
                    ? { ...item, status: "done" as const, text: "Done." }
                    : item,
                ),
              },
            },
          },
        },
      };
    });
  const layout = (): Layout =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1200
        ? "tablet"
        : "desktop";
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette(colorScheme())}>
        <View
          style={{ flex: 1, backgroundColor: palette(colorScheme()).canvas }}
        >
          <If when={scenario === "held" || scenario === "captain-assigned"}>
            <Button label="Deliver" onPress={deliver} />
          </If>
          <If when={scenario === "crowded"}>
            <Button label="Others finish" onPress={othersFinish} />
          </If>
          <If when={followsReply}>
            <Button
              label="Start reply"
              onPress={() => updateReply("Reply begins.")}
            />
            <Button
              label="Stream more"
              onPress={() =>
                updateReply("\n\nThe reply keeps growing.".repeat(4))
              }
            />
          </If>
          <ProcessDetails.Provider
            value={{
              detail: () => (followsReply ? "brief" : "standard"),
              set: noop,
            }}
          >
            <Conversation
              id={conversationId}
              captain={captain}
              rail={scenario === "short" || scenario === "long"}
              layout={layout()}
              taskId={phonePanel ? openedTask() || undefined : undefined}
              onTask={phonePanel ? (id) => openedTask.set(id) : noop}
              onRelatedTask={noop}
              onAccessLost={noop}
              onRoutines={noop}
              onCloseTask={phonePanel ? () => openedTask.set("") : noop}
            />
          </ProcessDetails.Provider>
          <If when={lastSend()}>
            <Text>{lastSend()}</Text>
          </If>
          <If when={openedTask()}>
            <Text>{`opened-task:${openedTask()}`}</Text>
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}
mount(Fixture);
