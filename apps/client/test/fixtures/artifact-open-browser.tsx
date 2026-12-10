import type { AgentView, ArtifactView } from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { ArtifactRow } from "../../src/pages/chat/artifacts/row";
import { createHost, Host } from "../../src/services/host";

const now = Date.now();

const inlineArtifact: ArtifactView = {
  id: "art-inline",
  title: "Inline Report",
  publisherAgentId: "ada",
  taskId: null,
  conversationId: "group",
  versions: [
    {
      number: 2,
      kind: "site",
      viewer: "iframe",
      files: 1,
      bytes: 100,
      size: 100,
      createdAt: now,
      archiveUrl: "/artifacts/art-inline/2/archive.zip",
      shareUrl: null,
      sharedAt: null,
    },
  ],
  createdAt: now,
  updatedAt: now,
};

const listArtifact: ArtifactView = {
  id: "art-list",
  title: "List Spec",
  publisherAgentId: "ada",
  taskId: null,
  conversationId: "group",
  versions: [
    {
      number: 1,
      kind: "site",
      viewer: "iframe",
      files: 1,
      bytes: 100,
      size: 100,
      createdAt: now,
      archiveUrl: "/artifacts/art-list/1/archive.zip",
      shareUrl: null,
      sharedAt: null,
    },
  ],
  createdAt: now,
  updatedAt: now,
};

const downloadArtifact: ArtifactView = {
  id: "art-download",
  title: "Archive Only",
  publisherAgentId: "ada",
  taskId: null,
  conversationId: "group",
  versions: [
    {
      number: 1,
      kind: "archive",
      viewer: "download",
      files: 1,
      bytes: 100,
      size: 100,
      createdAt: now,
      archiveUrl: "/artifacts/art-download/1/archive.zip",
      shareUrl: null,
      sharedAt: null,
    },
  ],
  createdAt: now,
  updatedAt: now,
};

function Fixture() {
  const base = createHost();
  const host = {
    ...base,
    address: () => ({ origin: "https://eta.example" }),
    call: async <T,>(
      target: string,
      action: string,
      args?: Record<string, unknown>,
    ): Promise<T> => {
      if (target === "artifacts" && action === "preview") {
        const artifactId = String(args?.artifactId ?? "");
        const version = Number(args?.version ?? 1);
        return {
          url: `/preview/${artifactId}/v${version}/index.html`,
          expiresAt: now + 60_000,
        } as T;
      }
      throw new Error(`Unexpected call: ${target}.${action}`);
    },
  } as unknown as ReturnType<typeof createHost>;

  base.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      agents: {
        sections: { list: [{ id: "ada", name: "Ada" } as AgentView] },
        revisions: {},
        version: 0,
      },
    },
  }));

  const previewOpened = signal<string | null>(null);

  return (
    <Host.Provider value={host}>
      <View style={{ padding: 16, gap: 12 }}>
        <Text testID="preview-state">
          {previewOpened() ? `Preview: ${previewOpened()}` : "Preview: closed"}
        </Text>
        <ArtifactRow
          artifact={inlineArtifact}
          version={2}
          onPress={() => previewOpened.set("Inline Report")}
        />
        <ArtifactRow
          artifact={listArtifact}
          placement="list"
          onPress={() => previewOpened.set("List Spec")}
        />
        <ArtifactRow
          artifact={downloadArtifact}
          placement="list"
          onPress={() => previewOpened.set("Archive Only")}
        />
      </View>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
