import type {
  AgentView,
  ArtifactView,
  ConversationSummary,
  MachineView,
  MemberView,
  ProjectDirectoryListing,
  ProjectView,
} from "@eta/client-contracts";
import { colorScheme, host as nshHost, mount, signal, View } from "nsh";
import { NextChatPage } from "../../src/next/pages/chat/chat-page";
import { ArtifactPreviewModal } from "../../src/next/ui/artifact-preview-modal";
import { NextText } from "../../src/next/ui/text";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const pngBase64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function makeArtifact(overrides?: Partial<ArtifactView>): ArtifactView {
  return {
    id: "art-1",
    title: "Q4 Launch Metrics",
    conversationId: "conv-1",
    taskId: null,
    publisherAgentId: "neon",
    createdAt: now - 10_000,
    updatedAt: now,
    versions: [
      {
        number: 2,
        kind: "html",
        viewer: "iframe",
        files: 1,
        bytes: 1200,
        size: 800,
        createdAt: now,
        archiveUrl: "/artifacts/art-1/2/archive.zip",
        shareUrl: null,
        sharedAt: null,
      },
      {
        number: 1,
        kind: "html",
        viewer: "iframe",
        files: 1,
        bytes: 900,
        size: 600,
        createdAt: now - 5000,
        archiveUrl: "/artifacts/art-1/1/archive.zip",
        shareUrl: null,
        sharedAt: null,
      },
    ],
    ...overrides,
  };
}

const downloadArtifact: ArtifactView = {
  id: "art-dl",
  title: "Release Bundle",
  conversationId: "conv-1",
  taskId: null,
  publisherAgentId: "neon",
  createdAt: now,
  updatedAt: now,
  versions: [
    {
      number: 1,
      kind: "archive",
      viewer: "download",
      files: 3,
      bytes: 4096,
      size: 2048,
      createdAt: now,
      archiveUrl: "/artifacts/art-dl/1/archive.zip",
      shareUrl: null,
      sharedAt: null,
    },
  ],
};

function Fixture() {
  const host = createHost();
  const extraModal = signal<
    { artifact: ArtifactView; version?: number } | undefined
  >(undefined);
  const previewCalls = signal<Array<{ artifactId: string; version: number }>>(
    [],
  );
  const failFirstPreview = signal(false);
  let failedOnce = false;

  const updateArtifactList = (
    updater: (list: ArtifactView[]) => ArtifactView[],
  ) => {
    host.state.update((s) => ({
      ...s,
      targets: {
        ...s.targets,
        artifacts: {
          ...s.targets.artifacts!,
          sections: {
            list: updater(
              (s.targets.artifacts?.sections.list as ArtifactView[]) ?? [],
            ),
          },
        },
      },
    }));
  };

  const conv: ConversationSummary = {
    id: "conv-1",
    projectId: "proj-1",
    kind: "group",
    name: "parity-test",
    archived: false,
    stewardId: "neon",
    participants: [
      { agentId: "neon", sessionId: "s-1", lastSeq: 1, status: "idle" },
    ],
    lastSeq: 1,
    readSeq: 1,
    unread: 0,
    preview: "",
    lastMessageAt: now,
    createdAt: now,
    updatedAt: now,
  };

  const project: ProjectView = {
    id: "proj-1",
    machineId: "m-1",
    path: "/tmp/demo",
    display: "/tmp/demo",
    name: "demo",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: now,
    updatedAt: now,
  };

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      conversations: { sections: { list: [conv] }, revisions: {}, version: 0 },
      "conversations.conv-1": {
        sections: {
          timeline: { messages: [], hasMore: false },
          members: [
            {
              agentId: "neon",
              sessionId: "s-1",
              status: "idle",
              lastSeq: 1,
            } as MemberView,
          ],
          info: {
            id: "conv-1",
            kind: "group",
            name: "parity-test",
            projectId: "proj-1",
            archived: false,
          },
        },
        revisions: {},
        version: 0,
      },
      agents: {
        sections: { list: [{ id: "neon", name: "Neon" } as AgentView] },
        revisions: {},
        version: 0,
      },
      projects: { sections: { list: [project] }, revisions: {}, version: 0 },
      machines: {
        sections: {
          list: [
            {
              id: "m-1",
              name: "local",
              kind: "primary",
              status: "online",
            } as MachineView,
          ],
        },
        revisions: {},
        version: 0,
      },
      tasks: { sections: { list: [] }, revisions: {}, version: 0 },
      artifacts: {
        sections: { list: [makeArtifact(), downloadArtifact] },
        revisions: {},
        version: 0,
      },
    },
  }));
  host.address.set({ origin: "https://eta.example.com", local: false });

  host.call = async <T,>(
    target: string,
    action: string,
    args?: unknown,
  ): Promise<T> => {
    if (target === "artifacts" && action === "preview") {
      const payload = args as { artifactId: string; version: number };
      previewCalls.update((prev) => [...prev, payload]);
      if (failFirstPreview() && !failedOnce) {
        failedOnce = true;
        throw new Error("Preview capability expired");
      }
      return { url: `/preview/${payload.artifactId}/v${payload.version}` } as T;
    }
    if (target === "artifacts" && action === "share") {
      const payload = args as { artifactId: string; version: number };
      let updated: ArtifactView | undefined;
      updateArtifactList((list) =>
        list.map((art) => {
          if (art.id !== payload.artifactId) return art;
          updated = {
            ...art,
            versions: art.versions.map((v) =>
              v.number === payload.version
                ? { ...v, shareUrl: `/share/tok-v${v.number}/`, sharedAt: now }
                : v,
            ),
          };
          return updated;
        }),
      );
      return updated as T;
    }
    if (target === "artifacts" && action === "unshare") {
      const payload = args as { artifactId: string; version: number };
      let updated: ArtifactView | undefined;
      updateArtifactList((list) =>
        list.map((art) => {
          if (art.id !== payload.artifactId) return art;
          updated = {
            ...art,
            versions: art.versions.map((v) =>
              v.number === payload.version
                ? { ...v, shareUrl: null, sharedAt: null }
                : v,
            ),
          };
          return updated;
        }),
      );
      return updated as T;
    }
    if (target === "projects" && action === "directory") {
      const listing: ProjectDirectoryListing = {
        path: "",
        entries: [
          { name: "README.md", path: "README.md", kind: "file" },
          { name: "demo.mp4", path: "demo.mp4", kind: "file" },
          { name: "diagram.png", path: "diagram.png", kind: "file" },
          { name: "index.ts", path: "index.ts", kind: "file" },
        ],
        truncated: false,
      };
      return listing as T;
    }
    if (target === "projects" && action === "files") {
      return {
        files: ["README.md", "demo.mp4", "diagram.png", "index.ts"],
      } as T;
    }
    if (target === "projects" && action === "readFile") {
      const p = (args as { path: string }).path;
      if (p === "demo.mp4") {
        return {
          kind: "video",
          path: "demo.mp4",
          mime: "video/mp4",
          size: 4096,
          url: "/media/demo-cap",
          expiresAt: now + 3_600_000,
        } as T;
      }
      if (p === "diagram.png") {
        return {
          kind: "image",
          mime: "image/png",
          data: pngBase64,
          size: 68,
        } as T;
      }
      if (p === "README.md") {
        return {
          kind: "text",
          text: "# Architecture\n\nRendered **markdown** preview.\n",
          size: 46,
          truncated: false,
        } as T;
      }
      return {
        kind: "text",
        text: "export const parity = true;\n",
        size: 28,
        truncated: false,
      } as T;
    }
    return {} as T;
  };

  const pushVersion3 = () => {
    updateArtifactList((list) =>
      list.map((art) =>
        art.id === "art-1"
          ? {
              ...art,
              versions: [
                {
                  number: 3,
                  kind: "html",
                  viewer: "iframe",
                  files: 1,
                  bytes: 1500,
                  size: 900,
                  createdAt: now + 1000,
                  archiveUrl: "/artifacts/art-1/3/archive.zip",
                  shareUrl: null,
                  sharedAt: null,
                },
                ...art.versions,
              ],
            }
          : art,
      ),
    );
  };
  nshHost.on("push-v3", pushVersion3);

  const c = () => palette(colorScheme());

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ width: 1280, height: 800 }}>
          <View style={{ flexDirection: "row", gap: 8, padding: 8 }}>
            <View
              testID="fixture-push-v3"
              role="button"
              accessibilityLabel="Push v3"
              onPress={pushVersion3}
              style={{ paddingHorizontal: 8, paddingVertical: 4 }}
            />
            <View
              testID="fixture-open-download-only"
              role="button"
              accessibilityLabel="Open download-only"
              onPress={() =>
                extraModal.set({ artifact: downloadArtifact, version: 1 })
              }
              style={{ paddingHorizontal: 8, paddingVertical: 4 }}
            />
            <View
              testID="fixture-enable-fail"
              role="button"
              accessibilityLabel="Enable preview error"
              onPress={() => {
                failedOnce = false;
                failFirstPreview.set(true);
              }}
              style={{ paddingHorizontal: 8, paddingVertical: 4 }}
            />
            <View testID="fixture-preview-calls">
              <NextText variant="caption">
                {`previewCalls:${previewCalls()
                  .map((p) => `${p.artifactId}@v${p.version}`)
                  .join(",")}`}
              </NextText>
            </View>
          </View>
          <View style={{ flex: 1, minHeight: 0 }}>
            <NextChatPage
              conversationId="conv-1"
              chatWidth="standard"
              onNavigateCaptain={() => {}}
              onPending={() => {}}
            />
          </View>
          <If when={extraModal()}>
            {(current) => (
              <ArtifactPreviewModal
                artifact={current().artifact}
                version={current().version}
                onClose={() => extraModal.set(undefined)}
              />
            )}
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
