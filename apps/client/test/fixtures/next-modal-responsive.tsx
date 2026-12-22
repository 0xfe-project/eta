import type {
  AgentMessage,
  AgentView,
  ArtifactView,
  MemberView,
  TranscriptSection,
  ViewCore,
  ViewMessageRow,
} from "@eta/client-contracts";
import { colorScheme, mount, signal, View } from "nsh";
import { MemberInspectModal } from "../../src/next/pages/chat/member-inspect-modal";
import { NextProcessModal } from "../../src/next/pages/chat/process-modal";
import { ArtifactPreviewModal, Modal, NextText } from "../../src/next/ui";
import { createHost, Host } from "../../src/services/host";
import {
  createProcessDetail,
  ProcessDetails,
} from "../../src/services/process-detail";
import { grow, palette, Palette } from "../../src/shared/theme";

const at = Date.UTC(2026, 11, 1, 10, 0);

function makeRow(
  seq: number,
  message: Record<string, unknown>,
): ViewMessageRow {
  return {
    entryId: `r-${seq}`,
    seq,
    at: at + seq * 1500,
    message: {
      timestamp: at + seq * 1500,
      ...message,
    } as unknown as AgentMessage,
  };
}

const sampleArtifact: ArtifactView = {
  id: "art-resp-1",
  title: "Q4 Architecture Brief",
  publisherAgentId: "ada",
  taskId: null,
  conversationId: null,
  createdAt: at,
  updatedAt: at + 2000,
  versions: [
    {
      number: 2,
      kind: "html",
      files: 1,
      bytes: 1024,
      size: 1024,
      createdAt: at + 2000,
      viewer: "iframe",
      archiveUrl: "/artifacts/art-resp-1/2/archive.zip",
      shareUrl: null,
      sharedAt: null,
    },
    {
      number: 1,
      kind: "html",
      files: 1,
      bytes: 512,
      size: 512,
      createdAt: at,
      viewer: "iframe",
      archiveUrl: "/artifacts/art-resp-1/1/archive.zip",
      shareUrl: "/share/existing/",
      sharedAt: at,
    },
  ],
};

const sampleMember: MemberView = {
  agentId: "ada",
  sessionId: "sess-resp-1",
  status: "idle",
  lastSeq: 3,
};

function Fixture() {
  const host = createHost();
  const detail = createProcessDetail();
  const c = () => palette(colorScheme());

  const showOversized = signal(false);
  const showDefault = signal(false);
  const showArtifact = signal(false);
  const showProcess = signal(false);
  const showInspect = signal(false);

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      agents: {
        sections: {
          list: [
            {
              id: "ada",
              name: "Ada",
              model: "claude-sonnet-4-6",
              runtime: "eta",
            } as AgentView,
          ],
        },
        revisions: {},
        version: 0,
      },
      artifacts: {
        sections: { list: [sampleArtifact] },
        revisions: {},
        version: 0,
      },
      "sessions.sess-resp-1": {
        sections: {
          core: { running: false } as unknown as ViewCore,
          model: { id: "claude-sonnet-4-6", thinkingLevel: "medium" },
          transcript: {
            messages: [
              makeRow(1, { role: "user", content: "Summarize build metrics." }),
              makeRow(2, {
                role: "assistant",
                api: "anthropic-messages",
                content: [
                  { type: "thinking", thinking: "Inspecting build logs." },
                  {
                    type: "toolCall",
                    id: "tc-1",
                    name: "read",
                    arguments: { path: "package.json" },
                  },
                ],
              }),
              makeRow(3, {
                role: "toolResult",
                toolCallId: "tc-1",
                content: [{ type: "text", text: '{"name":"eta"}' }],
                isError: false,
              }),
            ],
          } satisfies TranscriptSection,
        },
        revisions: {},
        version: 0,
      },
    },
  }));

  host.address.set({ origin: "http://192.168.1.23:8787" });
  host.call = async <T,>(domain: string, method: string, args?: unknown) => {
    if (domain === "artifacts" && method === "preview") {
      const version = (args as { version?: number } | undefined)?.version ?? 2;
      return { url: `/preview/art-resp-1/v${version}/index.html` } as T;
    }
    return {} as T;
  };

  return (
    <Host.Provider value={host}>
      <ProcessDetails.Provider value={detail}>
        <Palette.Provider value={c}>
          <View style={{ ...grow, padding: 16, gap: 8 }}>
            <View
              testID="open-oversized-modal"
              role="button"
              accessibilityLabel="Open oversized modal"
              onPress={() => showOversized.set(true)}
              style={{ height: 36 }}
            >
              <NextText>Open oversized modal</NextText>
            </View>
            <View
              testID="open-default-modal"
              role="button"
              accessibilityLabel="Open default modal"
              onPress={() => showDefault.set(true)}
              style={{ height: 36 }}
            >
              <NextText>Open default modal</NextText>
            </View>
            <View
              testID="open-artifact-modal"
              role="button"
              accessibilityLabel="Open artifact modal"
              onPress={() => showArtifact.set(true)}
              style={{ height: 36 }}
            >
              <NextText>Open artifact modal</NextText>
            </View>
            <View
              testID="open-process-modal"
              role="button"
              accessibilityLabel="Open process modal"
              onPress={() => showProcess.set(true)}
              style={{ height: 36 }}
            >
              <NextText>Open process modal</NextText>
            </View>
            <View
              testID="open-inspect-modal"
              role="button"
              accessibilityLabel="Open inspect modal"
              onPress={() => showInspect.set(true)}
              style={{ height: 36 }}
            >
              <NextText>Open inspect modal</NextText>
            </View>

            <If when={showOversized()}>
              <Modal
                testID="next-oversized-modal"
                title="Oversized Modal"
                width={2000}
                panelStyle={{ height: 2000, maxHeight: 2000 }}
                onClose={() => showOversized.set(false)}
              >
                <NextText>Clamped body</NextText>
              </Modal>
            </If>

            <If when={showDefault()}>
              <Modal
                testID="next-default-modal"
                title="Default Modal"
                onClose={() => showDefault.set(false)}
              >
                <NextText>Default body</NextText>
              </Modal>
            </If>

            <If when={showArtifact()}>
              <ArtifactPreviewModal
                artifact={sampleArtifact}
                onClose={() => showArtifact.set(false)}
              />
            </If>

            <If when={showProcess()}>
              <NextProcessModal
                session="sess-resp-1"
                senderName="Ada"
                avatarSeed="ada"
                onClose={() => showProcess.set(false)}
              />
            </If>

            <If when={showInspect()}>
              <MemberInspectModal
                member={sampleMember}
                onClose={() => showInspect.set(false)}
              />
            </If>
          </View>
        </Palette.Provider>
      </ProcessDetails.Provider>
    </Host.Provider>
  );
}

mount(Fixture);
