import type { ArtifactView, BoardTaskView } from "@eta/client-contracts";
import type { ArtifactPreviewTarget } from "../../src/shared/artifact-preview";
import { mount, signal, View } from "nsh";
import { NextArtifactsTab } from "../../src/next/pages/chat/artifacts-tab";
import { ArtifactPreviewModal } from "../../src/next/ui/artifact-preview-modal";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();

const sampleArtifact: ArtifactView = {
  id: "art-1",
  title: "Design Spec",
  conversationId: null,
  taskId: null,
  publisherAgentId: null,
  createdAt: now,
  updatedAt: now,
  versions: [
    {
      number: 2,
      kind: "html",
      viewer: "iframe",
      files: 1,
      bytes: 16,
      size: 64,
      createdAt: now,
      archiveUrl: "/artifacts/art-1/v2.zip",
      shareUrl: null,
      sharedAt: null,
    },
  ],
};

function Fixture() {
  const host = createHost();
  const preview = signal<{
    artifact: ArtifactPreviewTarget;
    version?: number;
  } | null>(null);

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      artifacts: {
        sections: { list: [sampleArtifact] },
        revisions: {},
        version: 0,
      },
      agents: { sections: { list: [] }, revisions: {}, version: 0 },
    },
  }));
  host.address.set({ origin: "http://127.0.0.1:8787", local: true });
  host.call = async <T,>(plugin: string, method: string): Promise<T> => {
    if (plugin === "artifacts" && method === "preview") {
      return { url: "/preview/art-1/v2" } as T;
    }
    return undefined as T;
  };

  const c = () => palette("light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ width: 960, height: 720, padding: 16 }}>
          <NextArtifactsTab
            artifacts={[sampleArtifact]}
            tasks={[] as BoardTaskView[]}
            onOpenArtifact={(artifact, version) =>
              preview.set({ artifact, version })
            }
            onOpenTask={() => {}}
          />
          <If when={preview()}>
            {(current) => (
              <ArtifactPreviewModal
                artifact={current().artifact}
                version={current().version}
                onClose={() => preview.set(null)}
              />
            )}
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
