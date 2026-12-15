import type {
  AgentMessage,
  AgentView,
  MemberView,
  MessageView,
  TranscriptSection,
  ViewCore,
  ViewMessageRow,
} from "@eta/client-contracts";
import { colorScheme, mount, Text, View } from "nsh";
import { NextMessageStream } from "../../src/next/pages/chat/message-stream";
import { createHost, Host } from "../../src/services/host";
import {
  createProcessDetail,
  processDetails,
  ProcessDetails,
} from "../../src/services/process-detail";
import { grow, palette, Palette } from "../../src/shared/theme";

const at = Date.UTC(2026, 10, 21, 9, 30);

function row(seq: number, message: Record<string, unknown>): ViewMessageRow {
  return {
    entryId: `e${seq}`,
    seq,
    at: at + seq * 1500,
    message: {
      timestamp: at + seq * 1500,
      ...message,
    } as unknown as AgentMessage,
  };
}

const transcriptRows: ViewMessageRow[] = [
  row(1, { role: "user", content: "Inspect the process box." }),
  row(2, {
    role: "assistant",
    api: "anthropic-messages",
    content: [
      { type: "thinking", thinking: "Checking config.json for keys." },
      { type: "text", text: "Reading the config first." },
      {
        type: "toolCall",
        id: "t-read",
        name: "read",
        arguments: { path: "config.json" },
      },
      {
        type: "toolCall",
        id: "t-bash",
        name: "bash",
        arguments: { command: "ls -la" },
      },
    ],
  }),
  row(3, {
    role: "toolResult",
    toolCallId: "t-read",
    content: [{ type: "text", text: '{"ok":true}' }],
    isError: false,
  }),
  row(4, {
    role: "toolResult",
    toolCallId: "t-bash",
    content: [{ type: "text", text: "Permission denied" }],
    isError: true,
  }),
  row(5, {
    role: "assistant",
    api: "anthropic-messages",
    content: [
      {
        type: "toolCall",
        id: "t-run",
        name: "grep",
        arguments: { pattern: "ProcessWindow" },
      },
    ],
  }),
];

const members: MemberView[] = [
  {
    agentId: "ada",
    sessionId: "sess-ada",
    status: "working",
    lastSeq: 5,
  },
];

const messages: MessageView[] = [
  {
    id: "m-user-1",
    conversationId: "conv-1",
    seq: 1,
    kind: "message",
    author: "user",
    agentId: null,
    text: "Inspect the process box.",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: at,
    updatedAt: at,
  },
  {
    id: "m-done-1",
    conversationId: "conv-1",
    seq: 2,
    kind: "message",
    author: "agent",
    agentId: "ada",
    text: "Finished inspecting.",
    thinking: "Looked at config.json.",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      activity: [
        {
          type: "tool",
          id: "done-tool-1",
          name: "read_file",
          input: { path: "apps/client/src/next/pages/chat/message-stream.tsx" },
          output: "export function NextMessageStream() {}",
          status: "completed",
        },
        {
          type: "tool",
          id: "done-tool-2",
          name: "bash",
          input: { command: "bun test" },
          output: "1 passed",
          status: "failed",
        },
      ],
    },
    createdAt: at + 1000,
    updatedAt: at + 2000,
  },
  {
    id: "m-short-1",
    conversationId: "conv-1",
    seq: 3,
    kind: "message",
    author: "agent",
    agentId: "ada",
    text: "Checked single file.",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      activity: [
        {
          type: "tool",
          id: "short-tool-1",
          name: "read_file",
          input: { path: "README.md" },
          output: "# eta",
          status: "completed",
        },
      ],
    },
    createdAt: at + 2200,
    updatedAt: at + 2500,
  },
  {
    id: "m-long-1",
    conversationId: "conv-1",
    seq: 4,
    kind: "message",
    author: "agent",
    agentId: "ada",
    text: "Completed 20 steps.",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {
      activity: Array.from({ length: 20 }, (_, i) => ({
        type: "tool" as const,
        id: `long-tool-${i + 1}`,
        name: "read_file",
        input: { path: `src/file-${i + 1}.ts` },
        output: `export const step${i + 1} = ${i + 1};`,
        status: "completed" as const,
      })),
    },
    createdAt: at + 2600,
    updatedAt: at + 2900,
  },
  {
    id: "m-live-1",
    conversationId: "conv-1",
    seq: 5,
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
    data: { runFrom: 0 },
    createdAt: at + 3000,
    updatedAt: at + 3000,
  },
];

function Fixture() {
  const host = createHost();
  const processDetail = createProcessDetail();

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      agents: {
        sections: { list: [{ id: "ada", name: "Ada" } as AgentView] },
        revisions: {},
        version: 0,
      },
      tasks: { sections: { list: [] }, revisions: {}, version: 0 },
      artifacts: { sections: { list: [] }, revisions: {}, version: 0 },
      "sessions.sess-ada": {
        sections: {
          transcript: { messages: transcriptRows } satisfies TranscriptSection,
          core: {
            running: true,
            status: "working",
            streaming: undefined,
          } as unknown as ViewCore,
          model: {
            provider: "anthropic",
            model: "claude",
            thinkingLevel: "high",
            thinkingAsked: "high",
          },
        },
        revisions: {},
        version: 0,
      },
    },
  }));

  host.call = async <T,>() => ({}) as T;

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette(colorScheme())}>
        <ProcessDetails.Provider value={processDetail}>
          <View style={grow}>
            <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
              <Each of={processDetails} key={(m) => m}>
                {(mode) => (
                  <View
                    testID={`mode-${mode()}`}
                    role="button"
                    onPress={() => processDetail.set(mode())}
                  >
                    <Text>{mode()}</Text>
                  </View>
                )}
              </Each>
            </View>
            <NextMessageStream
              messages={messages}
              members={members}
              onOpenArtifact={() => {}}
              onOpenTask={() => {}}
            />
          </View>
        </ProcessDetails.Provider>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
