import type { AgentView, MemberView, MessageView } from "@eta/client-contracts";
import type { useHost } from "../../src/services/host";
import { mount, UrlScheme, View } from "nsh";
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

const longFileName =
  "client_secret_242223239683-fjjks6s1788hic3dq34f7h67re71buoa.apps.googleusercontent.com.json";
const longAgentName = "ExtremelyLongCustomExternalAgentDisplayName2026";
const longPrUrl =
  "https://github.com/0xfe-project/extremely-long-enterprise-monorepo-service-frontend-application-2026/pull/12345";
const longPictureName =
  "screenshot_client_secret_242223239683_extremely_long_capture_name_2026.png";
const longPaste = Array.from(
  { length: 30 },
  (_, i) => `log line ${i + 1}: verifying inline chip clamping inside bubble`,
).join("\n");
const mixedText = `@${longAgentName} Check ${longPrUrl} and ${longPaste}`;
const mixedPasteStart = mixedText.indexOf(longPaste);

const overflowMessages: MessageView[] = [
  msg({
    id: "u-only",
    seq: 1,
    author: "user",
    agentId: null,
    text: "",
    data: {
      attachments: [
        {
          id: "u-long-1",
          name: longFileName,
          contentType: "application/json",
          size: 2458,
        },
      ],
    },
  }),
  msg({
    id: "u-mixed",
    seq: 2,
    author: "user",
    agentId: null,
    text: mixedText,
    mentions: ["long-agent"],
    data: {
      blocks: [[mixedPasteStart, mixedPasteStart + longPaste.length]],
      attachments: [
        {
          id: "u-long-2",
          name: longFileName,
          contentType: "application/json",
          size: 2458,
        },
        {
          id: "u-img-1",
          name: longPictureName,
          contentType: "image/png",
          size: 8192,
        },
      ],
    },
  }),
  msg({
    id: "a-mixed",
    seq: 3,
    author: "agent",
    agentId: "long-agent",
    rootMessageId: "u-mixed",
    replyToId: "u-mixed",
    text: `${mixedText}\n\n![${longPictureName}](http://host.test/long.png)`,
    mentions: ["long-agent"],
    data: {
      blocks: [[mixedPasteStart, mixedPasteStart + longPaste.length]],
    },
  }),
];

const agents: AgentView[] = [
  { id: "ada", name: "Ada" } as AgentView,
  { id: "long-agent", name: longAgentName } as AgentView,
];

const members: MemberView[] = [
  { agentId: "ada", sessionId: "sess-ada", status: "idle", lastSeq: 3 },
  { agentId: "long-agent", sessionId: "sess-long", status: "idle", lastSeq: 3 },
];

function Fixture() {
  const url = UrlScheme.url() ?? "";
  const isOverflow = url.includes("overflow");
  const isDark = url.includes("dark");
  const isCompact = url.includes("compact");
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
  if (isCompact) pictureModes.set("compact");
  const c = () => palette(isDark ? "dark" : "light", "default");
  const noop = () => {};

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <PictureModes.Provider value={pictureModes}>
          <AttachmentFiles.Provider value={files}>
            <View style={{ flex: 1 }}>
              <NextMessageStream
                conversationId="conv-files"
                messages={isOverflow ? overflowMessages : messages}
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
