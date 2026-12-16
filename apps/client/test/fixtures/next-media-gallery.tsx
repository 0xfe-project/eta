import type { AgentView, MemberView, MessageView } from "@eta/client-contracts";
import { mount, View } from "nsh";
import { NextMessageStream } from "../../src/next/pages/chat/message-stream";
import { createHost, Host } from "../../src/services/host";
import {
  createPictureMode,
  PictureModes,
} from "../../src/services/picture-mode";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.UTC(2026, 11, 16, 12, 0);

function msg(
  overrides: Partial<MessageView> & { id: string; seq: number },
): MessageView {
  return {
    conversationId: "conv-media",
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

function imageMsg(
  id: string,
  seq: number,
  rootMessageId: string,
  attId: string,
  name: string,
  size: number,
  caption = "",
): MessageView {
  return msg({
    id,
    seq,
    rootMessageId,
    text: caption,
    data: {
      attachments: [{ id: attId, name, contentType: "image/png", size }],
    },
  });
}

const messages: MessageView[] = [
  msg({
    id: "u1",
    seq: 1,
    author: "user",
    agentId: null,
    text: "Single check",
  }),
  msg({
    id: "a1",
    seq: 2,
    rootMessageId: "u1",
    text: "Single screenshot attached:",
  }),
  imageMsg("f1", 3, "u1", "img-single", "single.png", 2048, "Header alignment"),
  msg({ id: "u2", seq: 4, author: "user", agentId: null, text: "Four views" }),
  msg({
    id: "a2",
    seq: 5,
    rootMessageId: "u2",
    text: "All four captures and notes:",
  }),
  imageMsg("f2", 6, "u2", "img-1", "light.png", 2048, "Desktop Light"),
  imageMsg("f3", 7, "u2", "img-2", "dark.png", 3072, "Desktop Dark"),
  imageMsg("f4", 8, "u2", "img-3", "tablet.png", 4096, ""),
  imageMsg("f5", 9, "u2", "img-4", "phone.png", 5120, "Mobile layout"),
  msg({
    id: "f6",
    seq: 10,
    rootMessageId: "u2",
    text: "",
    data: {
      attachments: [
        {
          id: "doc-1",
          name: "notes.txt",
          contentType: "text/plain",
          size: 1024,
        },
      ],
    },
  }),
  msg({ id: "u3", seq: 11, author: "user", agentId: null, text: "Standalone" }),
  imageMsg("f7", 12, "u3", "img-s1", "s1.png", 2048, "Standalone 1"),
  imageMsg("f8", 13, "u3", "img-s2", "s2.png", 2048, "Standalone 2"),
  imageMsg("f9", 14, "u3", "img-s3", "s3.png", 2048, "Standalone 3"),
  imageMsg("f10", 15, "u3", "img-s4", "s4.png", 2048, "Standalone 4"),
];

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid", token: "secret" });
  const pictureModes = createPictureMode();

  const members: MemberView[] = [
    { agentId: "ada", sessionId: "sess-ada", status: "idle", lastSeq: 15 },
  ];
  const agents: AgentView[] = [{ id: "ada", name: "Ada" } as AgentView];

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      agents: { sections: { list: agents }, revisions: {}, version: 0 },
      artifacts: { sections: { list: [] }, revisions: {}, version: 0 },
      tasks: { sections: { list: [] }, revisions: {}, version: 0 },
    },
  }));

  const c = () => palette("light", "default");
  const noop = () => {};

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <PictureModes.Provider value={pictureModes}>
          <View style={{ flex: 1, backgroundColor: c().canvas }}>
            <View style={{ flexDirection: "row", gap: 4, padding: 4 }}>
              <View
                testID="test-pictures-compact"
                role="button"
                style={{ width: 8, height: 8 }}
                onPress={() => pictureModes.set("compact")}
              />
              <View
                testID="test-pictures-expanded"
                role="button"
                style={{ width: 8, height: 8 }}
                onPress={() => pictureModes.set("expanded")}
              />
            </View>
            <NextMessageStream
              conversationId="conv-media"
              messages={messages}
              members={members}
              onOpenArtifact={noop}
              onOpenTask={noop}
            />
          </View>
        </PictureModes.Provider>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
