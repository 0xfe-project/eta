import type {
  AgentMessage,
  AgentView,
  ArtifactView,
  TranscriptSection,
  ViewCore,
  ViewMessageRow,
} from "@eta/client-contracts";
import type { Layout } from "../../src/components";
import { colorScheme, mount, signal, Text, View, windowSize } from "nsh";
import { titleBar, Window, windowState } from "nsh/desktop";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { Modal as LegacyModal, SafeArea, Screen } from "../../src/components";
import { Lightbox } from "../../src/components/picture-viewer";
import { desktopWindow } from "../../src/desktop/material";
import { DesktopWindow } from "../../src/desktop/window";
import { NextSearchPalette } from "../../src/next/navigation/search-palette";
import { NextProcessModal } from "../../src/next/pages/chat/process-modal";
import {
  ArtifactPreviewModal,
  Modal as NextModal,
  NextFilePreviewModal,
  NextLightbox,
  NextText,
} from "../../src/next/ui";
import { ArtifactPreview } from "../../src/pages/chat/artifacts/preview";
import { RunPanel } from "../../src/pages/chat/run/run-panel";
import { createHost, Host } from "../../src/services/host";
import { createLocalFiles, LocalFiles } from "../../src/services/local-files";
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
    at: at + seq * 1000,
    message: {
      timestamp: at + seq * 1000,
      ...message,
    } as unknown as AgentMessage,
  };
}

const sampleArtifact: ArtifactView = {
  id: "art-mac-1",
  title: "macOS Overlay Check",
  publisherAgentId: "ada",
  taskId: null,
  conversationId: null,
  createdAt: at,
  updatedAt: at + 1000,
  versions: [
    {
      number: 1,
      kind: "html",
      files: 1,
      bytes: 256,
      size: 256,
      createdAt: at,
      viewer: "iframe",
      archiveUrl: "/artifacts/art-mac-1/1/archive.zip",
      shareUrl: null,
      sharedAt: null,
    },
  ],
};

const samplePicture = {
  key: "pic-mac-1",
  caption: "diagram.png",
  src: () => undefined,
  failed: () => false,
};

function Trigger(props: { id: string; label: string; onPress: () => void }) {
  return (
    <View
      testID={props.id}
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={{ height: 24, paddingHorizontal: 8, justifyContent: "center" }}
    >
      <Text>{props.label}</Text>
    </View>
  );
}

type ActiveOverlay =
  | "none"
  | "next-artifact"
  | "next-process"
  | "next-oversized"
  | "next-file"
  | "next-lightbox"
  | "next-search"
  | "legacy-artifact"
  | "legacy-run"
  | "legacy-full"
  | "legacy-lightbox";

function Body() {
  const host = createHost();
  const detail = createProcessDetail();
  const localFiles = createLocalFiles();
  const c = () => palette(colorScheme());
  const active = signal<ActiveOverlay>("none");
  const layout = (): Layout =>
    windowSize().width < 600
      ? "phone"
      : windowSize().width < 1200
        ? "tablet"
        : "desktop";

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
      "sessions.sess-mac-1": {
        sections: {
          core: { running: false } as unknown as ViewCore,
          model: { id: "claude-sonnet-4-6", thinkingLevel: "medium" },
          transcript: {
            messages: [
              makeRow(1, { role: "user", content: "Verify insets." }),
              makeRow(2, {
                role: "assistant",
                api: "anthropic-messages",
                content: [{ type: "text", text: "Checking traffic lights." }],
              }),
            ],
          } satisfies TranscriptSection,
        },
        revisions: {},
        version: 0,
      },
    },
  }));
  host.address.set({ origin: "http://127.0.0.1:8787" });
  host.call = async <T,>(domain: string, method: string) => {
    if (domain === "artifacts" && method === "preview") {
      return { url: "/preview/art-mac-1/v1/index.html" } as T;
    }
    if (
      domain === "projects" &&
      (method === "readPath" || method === "readFile")
    ) {
      return {
        kind: "text",
        text: "const ok = true;\n",
        size: 17,
        truncated: false,
      } as T;
    }
    return {} as T;
  };

  const close = () => active.set("none");
  const noop = () => {};

  return (
    <Host.Provider value={host}>
      <EtaQueryProvider host={host}>
        <LocalFiles.Provider value={localFiles}>
          <ProcessDetails.Provider value={detail}>
            <Palette.Provider value={c}>
              <Screen.Provider value={layout}>
                <SafeArea testID="app-safe-area">
                  <View style={{ ...grow, padding: 8, gap: 4 }}>
                    <Text testID="window-state">
                      {`tb=${titleBar().height},mode=${windowState()?.mode ?? "none"}`}
                    </Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                      <Trigger
                        id="open-next-artifact"
                        label="Next Artifact"
                        onPress={() => active.set("next-artifact")}
                      />
                      <Trigger
                        id="open-next-process"
                        label="Next Process"
                        onPress={() => active.set("next-process")}
                      />
                      <Trigger
                        id="open-next-oversized"
                        label="Next Oversized"
                        onPress={() => active.set("next-oversized")}
                      />
                      <Trigger
                        id="open-next-file"
                        label="Next File"
                        onPress={() => active.set("next-file")}
                      />
                      <Trigger
                        id="open-next-lightbox"
                        label="Next Lightbox"
                        onPress={() => active.set("next-lightbox")}
                      />
                      <Trigger
                        id="open-next-search"
                        label="Next Search"
                        onPress={() => active.set("next-search")}
                      />
                      <Trigger
                        id="open-legacy-artifact"
                        label="Legacy Artifact"
                        onPress={() => active.set("legacy-artifact")}
                      />
                      <Trigger
                        id="open-legacy-run"
                        label="Legacy Run"
                        onPress={() => active.set("legacy-run")}
                      />
                      <Trigger
                        id="open-legacy-full"
                        label="Legacy Full"
                        onPress={() => active.set("legacy-full")}
                      />
                      <Trigger
                        id="open-legacy-lightbox"
                        label="Legacy Lightbox"
                        onPress={() => active.set("legacy-lightbox")}
                      />
                      <Trigger
                        id="close-overlay"
                        label="Close Overlay"
                        onPress={close}
                      />
                      <Trigger
                        id="window-fullscreen"
                        label="Fullscreen"
                        onPress={() =>
                          Window.get("main")?.setMode("fullScreen")
                        }
                      />
                      <Trigger
                        id="window-normal"
                        label="Normal"
                        onPress={() => Window.get("main")?.setMode("normal")}
                      />
                    </View>

                    <If when={active() === "next-artifact"}>
                      <ArtifactPreviewModal
                        artifact={sampleArtifact}
                        onClose={close}
                      />
                    </If>

                    <If when={active() === "next-process"}>
                      <NextProcessModal
                        session="sess-mac-1"
                        senderName="Ada"
                        avatarSeed="ada"
                        onClose={close}
                      />
                    </If>

                    <If when={active() === "next-oversized"}>
                      <NextModal
                        testID="next-oversized-modal"
                        title="Oversized Modal"
                        width={2000}
                        panelStyle={{ height: 2000, maxHeight: 2000 }}
                        onClose={close}
                      >
                        <NextText>Oversized body</NextText>
                      </NextModal>
                    </If>

                    <If when={active() === "next-file"}>
                      <NextFilePreviewModal
                        path="src/index.ts"
                        projectId="proj-1"
                        machine={false}
                        onClose={close}
                      />
                    </If>

                    <NextLightbox
                      pictures={() => [samplePicture]}
                      index={() =>
                        active() === "next-lightbox" ? 0 : undefined
                      }
                      onIndex={(idx) => {
                        if (idx === undefined) close();
                      }}
                    />

                    <If when={active() === "next-search"}>
                      <NextSearchPalette
                        onClose={close}
                        onGroup={noop}
                        onTask={noop}
                        onMessage={noop}
                        onAgent={noop}
                        onArtifact={noop}
                        onAction={noop}
                        onCreateTask={noop}
                      />
                    </If>

                    <If when={active() === "legacy-artifact"}>
                      <ArtifactPreview
                        artifact={sampleArtifact}
                        layout={layout()}
                        onClose={close}
                      />
                    </If>

                    <If when={active() === "legacy-run"}>
                      <RunPanel
                        testID="legacy-run-panel"
                        title="Run"
                        phone={layout() === "phone"}
                        onClose={close}
                      >
                        <Text>Run log</Text>
                      </RunPanel>
                    </If>

                    <If when={active() === "legacy-full"}>
                      <LegacyModal
                        testID="legacy-full-modal"
                        title="Full Modal"
                        height="100%"
                        width={960}
                        onClose={close}
                      >
                        <Text>Full modal body</Text>
                      </LegacyModal>
                    </If>

                    <Lightbox
                      pictures={() => [samplePicture]}
                      index={() =>
                        active() === "legacy-lightbox" ? 0 : undefined
                      }
                      onIndex={(idx) => {
                        if (idx === undefined) close();
                      }}
                    />
                  </View>
                </SafeArea>
              </Screen.Provider>
            </Palette.Provider>
          </ProcessDetails.Provider>
        </LocalFiles.Provider>
      </EtaQueryProvider>
    </Host.Provider>
  );
}

mount(() => (
  <If when={desktopWindow} else={<Body />}>
    <DesktopWindow>
      <Body />
    </DesktopWindow>
  </If>
));
