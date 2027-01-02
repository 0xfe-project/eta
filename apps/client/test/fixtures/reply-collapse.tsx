import type {
  AgentMessage,
  AgentView,
  ArtifactView,
  MemberView,
  MessageView,
  ViewMessageRow,
} from "@eta/client-contracts";
import { colorScheme, mount, signal, UrlScheme, View, windowSize } from "nsh";
import { NotificationHost } from "../../src/components/notifications";
import { NextMessageStream } from "../../src/next/pages/chat/message-stream";
import { NextNotificationHost, NextText } from "../../src/next/ui";
import { ConversationTimeline } from "../../src/pages/chat/conversation-timeline";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.UTC(2026, 11, 20, 10, 0);

const SHORT_REPLY = "Short reply renders in full with no toggle.";

const LONG_REPLY = [
  "# Release Verification Report",
  "",
  "This long completed reply verifies default collapsing across both desktop and phone layouts.",
  "",
  "## Summary of Changes",
  "",
  "- Added deterministic visual-line thresholding for completed Agent final replies.",
  "- Kept streaming replies uncollapsed while the live process window is active.",
  "- Preserved process strips, widgets, artifacts, file attachments, and task draft cards.",
  "- Matched Colorful Swiss tonal styling and Minimalist sharp 1px architectural styling.",
  "- Added full EN and ZH localization strings for expand and collapse controls.",
  "",
  "## Verification Details",
  "",
  "1. Ran targeted headless `nsh test` suites across desktop and phone viewports.",
  "2. Checked light and dark themes for smooth bottom fade transitions.",
  "3. Confirmed keyboard focus rings and accessible expanded state attributes.",
  "4. Verified that short replies keep identical DOM structure without extra wrappers.",
  "5. Verified long replies with non-image file attachments keep attachments visible.",
  "6. Verified CJK line-width estimation prevents premature or missed collapses.",
  "",
  "```ts",
  "export function summary() {",
  '  return "expand-collapse-verified";',
  "}",
  "```",
  "",
  "### Closing Notes",
  "",
  "Paragraph alpha with additional rollout context so the reply height clearly exceeds both desktop and phone collapsed caps.",
  "",
  "Paragraph beta confirming there is no jitter when toggling between collapsed and expanded states.",
  "",
  "FINAL_SECTION_MARKER",
].join("\n");

const STREAM_REPLY = [
  "# Streaming Output",
  "",
  ...Array.from(
    { length: 22 },
    (_, i) => `Streaming line ${i + 1}: waiting for final settlement.`,
  ),
  "",
  "STREAM_END_MARKER",
].join("\n");

function msg(
  overrides: Partial<MessageView> & { id: string; seq: number },
): MessageView {
  return {
    conversationId: "conv-collapse",
    kind: "message",
    author: "agent",
    agentId: "ada",
    text: "",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: now + overrides.seq * 1000,
    updatedAt: now + overrides.seq * 1000,
    ...overrides,
  };
}

const sampleArtifact: ArtifactView = {
  id: "art-1",
  title: "Parity Spec",
  publisherAgentId: "ada",
  taskId: null,
  conversationId: "conv-collapse",
  versions: [
    {
      number: 1,
      kind: "site",
      viewer: "iframe",
      files: 1,
      bytes: 128,
      size: 128,
      createdAt: now,
      archiveUrl: "/artifacts/art-1/1/archive.zip",
      shareUrl: null,
      sharedAt: null,
    },
  ],
  createdAt: now,
  updatedAt: now,
};

function makeLongMessage(): MessageView {
  return msg({
    id: "a-long",
    seq: 4,
    rootMessageId: "u2",
    replyToId: "u2",
    text: LONG_REPLY,
    data: {
      activity: [
        {
          id: "t-art",
          name: "publish_artifact",
          input: { title: "Parity Spec" },
          output: "Published art-1",
          status: "completed",
          details: { artifactId: "art-1", title: "Parity Spec", version: 1 },
        },
        {
          id: "t-widget",
          name: "show_html",
          input: { title: "Status Widget" },
          output: "Rendered widget",
          status: "completed",
          details: {
            title: "Status Widget",
            widget_code: "<div id='w'>Widget Body</div>",
          },
        },
      ],
      process: [
        { type: "thinking", text: "Checking reply length behavior." },
        { type: "tool", id: "t-art" },
        { type: "tool", id: "t-widget" },
        { type: "text", text: LONG_REPLY },
      ],
      artifacts: [{ artifactId: "art-1", version: 1 }],
      attachments: [
        {
          id: "file-notes",
          name: "notes.txt",
          contentType: "text/plain",
          size: 1024,
        },
      ],
    },
  });
}

function makeTaskDraft(): MessageView {
  return msg({
    id: "d-1",
    seq: 5,
    kind: "task_draft",
    rootMessageId: "u2",
    text: "",
    data: {
      title: "Follow-up polish task",
      description: "Verify expanded collapse scroll behavior.",
      assignee: "ada",
    },
  });
}

function makeStreamingRows(): ViewMessageRow[] {
  return [
    {
      entryId: "e1",
      seq: 1,
      at: now + 6000,
      message: {
        role: "user",
        content: "Stream a long response",
        timestamp: now + 6000,
      } as unknown as AgentMessage,
    },
    {
      entryId: "e2",
      seq: 2,
      at: now + 7000,
      message: {
        role: "assistant",
        content: [{ type: "text", text: STREAM_REPLY }],
        timestamp: now + 7000,
      } as unknown as AgentMessage,
    },
  ];
}

function Fixture() {
  const skin =
    UrlScheme.url()?.includes("/legacy") === true ? "legacy" : "next";
  const host = createHost();
  host.address.set({ origin: "http://example.invalid", token: "secret" });
  const streamDone = signal(false);
  const moves = signal<string[]>([]);
  const originalCall = host.call.bind(host);
  host.call = (async (target: string, method: string, args?: unknown) => {
    if (target === "conversations" && method === "moveToTask") {
      const { conversationId, replyId } = args as {
        conversationId: string;
        replyId: string;
      };
      moves.update((calls) => [...calls, `${conversationId}/${replyId}`]);
      if (UrlScheme.url()?.includes("refused") && moves().length === 1)
        throw new Error("steer refused");
      return { replyId };
    }
    return originalCall(target as never, method as never, args as never);
  }) as typeof host.call;
  const mode = signal<"completed" | "streaming">("completed");

  const agents: AgentView[] = [{ id: "ada", name: "Ada" } as AgentView];
  const members: MemberView[] = [
    { agentId: "ada", sessionId: "sess-ada", status: "idle", lastSeq: 10 },
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: [
      "conversations.moveToTask",
      ...(UrlScheme.url()?.includes("no-tasks") ? [] : ["tasks.create"]),
    ],
    targets: {
      ...s.targets,
      conversations: {
        sections: {
          list: [
            {
              id: "conv-collapse",
              kind: UrlScheme.url()?.includes("captain") ? "captain" : "group",
              archived: false,
            },
          ],
        },
        revisions: {},
        version: 1,
      },
      agents: { sections: { list: agents }, revisions: {}, version: 0 },
      artifacts: {
        sections: { list: [sampleArtifact] },
        revisions: {},
        version: 0,
      },
      tasks: { sections: { list: [] }, revisions: {}, version: 0 },
      "sessions.sess-ada": {
        version: 1,
        revisions: {},
        sections: {
          core: { streaming: true },
          transcript: { messages: makeStreamingRows() },
        },
      },
    },
  }));

  const messages = (): MessageView[] => {
    if (UrlScheme.url()?.includes("deleted-card")) {
      const rolledBack = UrlScheme.url()?.includes("rollback");
      return [
        msg({
          id: "m-agent",
          seq: 1,
          text: rolledBack ? "" : "Here is the draft.",
          data: rolledBack ? { taskHandoff: "failed" } : {},
        }),
        msg({
          id: "m-draft-turn-1",
          seq: 2,
          kind: "task_card",
          data: {
            taskId: "deleted-task-902",
            number: 902,
            title: "Check orders",
            turnMessageId: "m-agent",
            deleted: true,
            ...(rolledBack ? { handoffRolledBack: true } : {}),
          },
        }),
      ];
    }
    if (mode() === "streaming") {
      return [
        msg({
          id: "u3",
          seq: 6,
          author: "user",
          agentId: null,
          text: "Stream a long response",
        }),
        msg({
          id: "a-stream",
          seq: 7,
          rootMessageId: "u3",
          replyToId: "u3",
          status: streamDone()
            ? "done"
            : UrlScheme.url()?.includes("queued")
              ? "queued"
              : UrlScheme.url()?.includes("stopping")
                ? "stopping"
                : "working",
          text: streamDone() ? STREAM_REPLY : "",
          data: streamDone()
            ? {
                process: [{ type: "text", text: STREAM_REPLY }],
                ...(moves().length ? { taskHandoff: "failed" } : {}),
              }
            : { taskHandoff: "available" },
        }),
      ];
    }
    return [
      msg({
        id: "u1",
        seq: 1,
        author: "user",
        agentId: null,
        text: "Short prompt",
      }),
      msg({
        id: "a-short",
        seq: 2,
        rootMessageId: "u1",
        replyToId: "u1",
        text: SHORT_REPLY,
      }),
      msg({
        id: "u2",
        seq: 3,
        author: "user",
        agentId: null,
        text: "Long prompt",
      }),
      makeLongMessage(),
      makeTaskDraft(),
    ];
  };

  const c = () => palette(colorScheme(), "default");
  const noop = () => {};

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ flex: 1, backgroundColor: c().canvas }}>
          <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
            <View
              testID="test-mode-streaming"
              role="button"
              accessibilityLabel="Streaming mode"
              onPress={() => {
                streamDone.set(false);
                mode.set("streaming");
              }}
            >
              <NextText variant="caption">Streaming</NextText>
            </View>
            <View
              testID="test-finish-stream"
              role="button"
              accessibilityLabel="Finish stream"
              onPress={() => {
                streamDone.set(true);
              }}
            >
              <NextText variant="caption">Finish</NextText>
            </View>
            <View
              testID="test-mode-completed"
              role="button"
              accessibilityLabel="Completed mode"
              onPress={() => mode.set("completed")}
            >
              <NextText variant="caption">Completed</NextText>
            </View>
          </View>
          <If when={moves().length > 0}>
            <NextText>{moves().join(",")}</NextText>
          </If>
          <If
            when={skin === "next"}
            else={
              <ConversationTimeline
                title="Collapse test"
                accessible
                rows={messages()}
                additions={new Map()}
                recipients={new Map()}
                members={members}
                target="conversations.fixture"
                loaded
                noCachedMessages={false}
                hasMessages
                paging={false}
                phone={windowSize().width < 600}
                onAccessLost={noop}
                onPageOlder={noop}
                onInsert={noop}
                onInsertClose={noop}
                insertPanel={() => <View />}
                onTask={noop}
                onArtifact={noop}
                onWidgetDraft={noop}
                onQuote={noop}
              />
            }
          >
            <NextMessageStream
              conversationId="conv-collapse"
              messages={messages()}
              members={members}
              onOpenArtifact={noop}
              onOpenTask={noop}
            />
          </If>
          <If when={skin === "next"} else={<NotificationHost />}>
            <NextNotificationHost />
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
