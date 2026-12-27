import type { MessageView } from "@eta/client-contracts";
import { homedir } from "os";
import { mount, View, windowSize, UrlScheme } from "nsh";
import { AttachmentVideo } from "../../src/app/attachment-video";
import { NextMessageStream } from "../../src/next/pages/chat/message-stream";
import {
  AttachmentFiles,
  createAttachmentFiles,
} from "../../src/services/attachment-files";
import { ConversationTimeline } from "../../src/pages/chat/conversation-timeline";
import { createHost, Host } from "../../src/services/host";

const SHOT = "6a0d3f0e-0000-4000-8000-000000000021";
const NOTES = "6a0d3f0e-0000-4000-8000-000000000022";

let seq = 0;
function row(fields: Partial<MessageView>): MessageView {
  seq += 1;
  return {
    id: `row-${seq}`,
    conversationId: "group",
    seq,
    kind: "message",
    author: "agent",
    status: "done",
    revision: 1,
    agentId: "ada",
    text: "",
    thinking: "",
    rootMessageId: null,
    replyToId: null,
    mentions: [],
    createdAt: seq,
    updatedAt: seq,
    data: {},
    ...fields,
  };
}

// What `send_file` writes: a finished message of the agent's whose files are in
// `data.attachments`, with the caption as its text or, with none, an empty text.
const rows: MessageView[] = [
  row({
    text: "the chart you asked for",
    data: {
      attachments: [
        { id: SHOT, name: "chart.png", contentType: "image/png", size: 2048 },
      ],
    },
  }),
  row({
    data: {
      attachments: [
        {
          id: NOTES,
          name: "notes.txt",
          contentType: "text/plain",
          size: 1024,
        },
      ],
    },
  }),
];

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid", token: "secret" });
  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      agents: {
        version: 1,
        revisions: {},
        sections: { list: [{ id: "ada", name: "Ada" }] },
      },
    },
  }));
  // Headless NSH has no dataDir. Video still checks the runner's file
  // grants before playback, even when the file writes are in memory.
  if (UrlScheme.url()?.includes("native")) {
    Object.defineProperty(globalThis, "process", {
      value: { ...globalThis.process, dataDir: homedir() },
    });
  }
  const files = createAttachmentFiles(host);
  const next = UrlScheme.url()?.includes("next");
  const messages = UrlScheme.url()?.includes("videos")
    ? [
        row({
          author: "user",
          agentId: null,
          data: {
            attachments: [
              {
                id: "user",
                name: "recording.MP4",
                contentType: "application/octet-stream",
                size: 2048,
              },
            ],
          },
        }),
        row({
          text: "Review",
          data: {
            attachments: [
              {
                id: "reply",
                name: "cut.webm",
                contentType: "video/webm",
                size: 1024,
              },
            ],
          },
        }),
      ]
    : rows;
  const noop = () => {};
  return (
    <Host.Provider value={host}>
      <AttachmentFiles.Provider value={files}>
        <View style={{ flex: 1 }}>
          <If
            when={!next}
            else={
              <NextMessageStream
                conversationId="group"
                messages={messages}
                members={[]}
                onOpenArtifact={noop}
                onOpenTask={noop}
              />
            }
          >
            <ConversationTimeline
              title="Group"
              accessible
              rows={messages}
              additions={new Map()}
              recipients={new Map()}
              members={[]}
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
          </If>
          <AttachmentVideo next={!!next} />
        </View>
      </AttachmentFiles.Provider>
    </Host.Provider>
  );
}
mount(Fixture);
