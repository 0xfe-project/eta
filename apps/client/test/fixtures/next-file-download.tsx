import type { AgentView, MemberView, MessageView } from "@eta/client-contracts";
import type { useHost } from "../../src/services/host";
import { mount, View } from "nsh";
import { NotificationHost } from "../../src/components/notifications";
import { NextMessageStream } from "../../src/next/pages/chat/message-stream";
import {
  AttachmentFiles,
  createAttachmentFiles,
} from "../../src/services/attachment-files";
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
    conversationId: "conv-files",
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

const messages: MessageView[] = [
  msg({
    id: "u1",
    seq: 1,
    author: "user",
    agentId: null,
    text: "请看附件",
    data: {
      attachments: [
        {
          id: "u-file-1",
          name: "用户需求.txt",
          contentType: "text/plain",
          size: 1024,
        },
      ],
    },
  }),
  msg({
    id: "r1",
    seq: 2,
    rootMessageId: "u1",
    replyToId: "u1",
    text: "已整理方案文档如下：",
  }),
  msg({
    id: "f1",
    seq: 3,
    rootMessageId: "u1",
    replyToId: "u1",
    text: "可信计算白皮书",
    data: {
      attachments: [
        {
          id: "a-file-1",
          name: "Boss-AgentOS-端侧可信计算白皮书.pptx",
          contentType: "application/octet-stream",
          size: 49152,
        },
      ],
    },
  }),
];

const agents: AgentView[] = [{ id: "ada", name: "Ada" } as AgentView];

const members: MemberView[] = [
  { agentId: "ada", sessionId: "sess-ada", status: "idle", lastSeq: 3 },
];

function Fixture() {
  const host = createHost();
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
  const files = createAttachmentFiles({
    address: () => ({ origin: "http://host.test" }),
  } as unknown as ReturnType<typeof useHost>);
  const pictureModes = createPictureMode();
  const c = () => palette("light", "default");
  const noop = () => {};

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <PictureModes.Provider value={pictureModes}>
          <AttachmentFiles.Provider value={files}>
            <View style={{ flex: 1 }}>
              <NextMessageStream
                conversationId="conv-files"
                messages={messages}
                members={members}
                onOpenArtifact={noop}
                onOpenTask={noop}
              />
              {files.writer()}
              <NotificationHost />
            </View>
          </AttachmentFiles.Provider>
        </PictureModes.Provider>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
