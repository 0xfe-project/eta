import type {
  ArtifactView,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import { colorScheme, mount, signal, View } from "nsh";
import { NextMessageStream } from "../../src/next/pages/chat/message-stream";
import { NextText } from "../../src/next/ui";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette, row } from "../../src/shared/theme";
import { space } from "../../src/shared/tokens";

const at = Date.UTC(2026, 10, 21, 9, 30);

function artifact(
  id: string,
  title: string,
  version: number,
  taskId: string | null = null,
): ArtifactView {
  return {
    id,
    title,
    publisherAgentId: "ada",
    taskId,
    conversationId: "group",
    versions: Array.from({ length: version }, (_, index) => {
      const number = version - index;
      return {
        number,
        kind: "site",
        viewer: "iframe" as const,
        files: 1,
        bytes: 16,
        size: 64,
        createdAt: at + number,
        archiveUrl: `/artifacts/${id}/${number}/archive.zip`,
        shareUrl: null,
        sharedAt: null,
      };
    }),
    createdAt: at,
    updatedAt: at + version,
  };
}

const initialArtifacts: ArtifactView[] = [
  artifact("a1", "Report", 1),
  artifact("a2", "Module Output", 2),
  artifact("a3", "Task Spec", 2, "t1"),
  artifact("a4", "Merged Report", 1),
  artifact("a5", "Direct Site", 1),
  artifact("a6", "Legacy Gateway Site", 1),
  artifact("a7", "Hidden Active", 1),
];

const members: MemberView[] = [
  { agentId: "ada", sessionId: null, lastSeq: 1, status: "idle" },
  { agentId: "bea", sessionId: null, lastSeq: 1, status: "queued" },
  { agentId: "cy", sessionId: null, lastSeq: 1, status: "stopping" },
];

const messages: MessageView[] = [
  {
    id: "m-esmrun",
    conversationId: "group",
    seq: 1,
    kind: "message",
    author: "agent",
    agentId: "ada",
    text: "Published report via esmrun.",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      activity: [
        {
          id: "c1",
          name: "esmrun",
          input: { script: "await eta.platform.publish_artifact(...)" },
          status: "completed",
          details: {
            calls: [
              {
                tool: "publish_artifact",
                isError: false,
                details: { artifactId: "a1", title: "Report", version: 1 },
              },
              {
                tool: "show_widget",
                isError: false,
                details: {
                  title: "Sales chart",
                  widget_code: "<svg><rect width='10' height='10'/></svg>",
                },
              },
            ],
          },
        },
      ],
      process: [
        { type: "tool", id: "c1" },
        { type: "text", text: "Published report via esmrun." },
      ],
    },
    createdAt: at,
    updatedAt: at + 1,
  },
  {
    id: "m-keep",
    conversationId: "group",
    seq: 2,
    kind: "message",
    author: "agent",
    agentId: "ada",
    text: "Kept module.",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      activity: [
        {
          id: "c2",
          name: "esmrunandkeep",
          input: { name: "make_report", script: "..." },
          status: "completed",
          details: {
            calls: [
              {
                tool: "publish_artifact",
                isError: false,
                details: {
                  artifactId: "a2",
                  title: "Module Output",
                  version: 2,
                },
              },
            ],
          },
        },
      ],
      process: [
        { type: "tool", id: "c2" },
        { type: "text", text: "Kept module." },
      ],
    },
    createdAt: at + 2,
    updatedAt: at + 3,
  },
  {
    id: "m-task-result",
    conversationId: "group",
    seq: 3,
    kind: "message",
    author: "agent",
    agentId: "ada",
    text: "#12 Build spec\n\nAll tests passed.",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      event: "task_result",
      taskId: "t1",
      artifacts: [
        { id: "act-1", artifactId: "a3", title: "Task Spec", version: 2 },
      ],
    },
    createdAt: at + 4,
    updatedAt: at + 4,
  },
  {
    id: "m-dedup",
    conversationId: "group",
    seq: 4,
    kind: "message",
    author: "agent",
    agentId: "ada",
    text: "Merged.",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      activity: [
        {
          id: "c4",
          name: "esmrun",
          input: { script: "..." },
          status: "completed",
          details: {
            calls: [
              {
                tool: "publish_artifact",
                isError: false,
                details: {
                  artifactId: "a4",
                  title: "Merged Report",
                  version: 1,
                },
              },
            ],
          },
        },
      ],
      process: [
        { type: "tool", id: "c4" },
        { type: "text", text: "Merged." },
      ],
      artifacts: [
        {
          id: "saved-a4",
          artifactId: "a4",
          title: "Merged Report",
          version: 1,
        },
      ],
    },
    createdAt: at + 5,
    updatedAt: at + 6,
  },
  {
    id: "m-direct",
    conversationId: "group",
    seq: 5,
    kind: "message",
    author: "agent",
    agentId: "ada",
    text: "Direct publish.",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      activity: [
        {
          id: "c5",
          name: "publish_artifact",
          input: { path: "dist", title: "Direct Site" },
          status: "completed",
          details: { artifactId: "a5", title: "Direct Site", version: 1 },
        },
      ],
      process: [
        { type: "tool", id: "c5" },
        { type: "text", text: "Direct publish." },
      ],
    },
    createdAt: at + 7,
    updatedAt: at + 8,
  },
  {
    id: "m-hist-gateway",
    conversationId: "group",
    seq: 6,
    kind: "message",
    author: "agent",
    agentId: "ada",
    text: "Historical call_mcp_tool publish.",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      activity: [
        {
          id: "c6",
          name: "call_mcp_tool",
          input: {
            ServerName: "eta",
            ToolName: "publish_artifact",
            Arguments: { path: "legacy", title: "Legacy Gateway Site" },
          },
          output:
            'Published "Legacy Gateway Site" as artifact a6, version 1 (2 files). The user can preview, share and download it. To revise it, publish again with artifactId "a6".',
          status: "completed",
        },
      ],
      process: [
        { type: "tool", id: "c6" },
        { type: "text", text: "Historical call_mcp_tool publish." },
      ],
    },
    createdAt: at + 9,
    updatedAt: at + 10,
  },
  {
    id: "m-active-working",
    conversationId: "group",
    seq: 7,
    kind: "message",
    author: "agent",
    agentId: "ada",
    text: "",
    thinking: "",
    status: "working",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      activity: [
        {
          id: "c7",
          name: "publish_artifact",
          input: { path: "wip", title: "Hidden Active" },
          status: "completed",
          details: { artifactId: "a7", title: "Hidden Active", version: 1 },
        },
      ],
      process: [{ type: "tool", id: "c7" }],
      artifacts: [
        {
          id: "saved-a7",
          artifactId: "a7",
          title: "Hidden Active",
          version: 1,
        },
      ],
    },
    createdAt: at + 11,
    updatedAt: at + 12,
  },
  {
    id: "m-active-queued",
    conversationId: "group",
    seq: 8,
    kind: "message",
    author: "agent",
    agentId: "bea",
    text: "",
    thinking: "",
    status: "queued",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      artifacts: [
        {
          id: "saved-a7-q",
          artifactId: "a7",
          title: "Hidden Active",
          version: 1,
        },
      ],
    },
    createdAt: at + 13,
    updatedAt: at + 13,
  },
  {
    id: "m-active-stopping",
    conversationId: "group",
    seq: 9,
    kind: "message",
    author: "agent",
    agentId: "cy",
    text: "",
    thinking: "",
    status: "stopping",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      artifacts: [
        {
          id: "saved-a7-s",
          artifactId: "a7",
          title: "Hidden Active",
          version: 1,
        },
      ],
    },
    createdAt: at + 14,
    updatedAt: at + 14,
  },
];

function Fixture() {
  const host = createHost();
  const opened = signal("opened:none");
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: {
        version: 1,
        revisions: {},
        sections: {
          list: [
            { id: "ada", name: "Ada" },
            { id: "bea", name: "Bea" },
            { id: "cy", name: "Cy" },
          ],
        },
      },
      artifacts: {
        version: 1,
        revisions: {},
        sections: { list: initialArtifacts },
      },
    },
  }));

  return (
    <Palette.Provider value={() => palette(colorScheme())}>
      <Host.Provider value={host}>
        <View style={{ flex: 1, height: "100%" }}>
          <View style={{ ...row, padding: space[8] }}>
            <NextText variant="caption" tone="muted">
              {opened()}
            </NextText>
          </View>
          <NextMessageStream
            conversationId="group"
            messages={messages}
            members={members}
            onOpenArtifact={(entry, version) =>
              opened.set(`opened:${entry.id}@${version}`)
            }
            onOpenTask={() => {}}
          />
        </View>
      </Host.Provider>
    </Palette.Provider>
  );
}

mount(Fixture);
