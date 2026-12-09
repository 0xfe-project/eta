import type { ArtifactVersionView, ArtifactView } from "@eta/client-contracts";
import { mount, View, windowSize } from "nsh";
import { ArtifactPreview } from "../../src/pages/chat/artifacts/preview";
import { createHost, Host } from "../../src/services/host";

const entries = ["report.pdf", "prototype.html", "report.md"];
const artifact: ArtifactView = {
  id: "report",
  title: "Review",
  publisherAgentId: null,
  taskId: null,
  conversationId: null,
  createdAt: 0,
  updatedAt: 0,
  versions: entries
    .map(
      (_, i): ArtifactVersionView => ({
        number: i + 1,
        kind: "document",
        viewer: i === 1 ? "iframe" : "download",
        ...(i === 2 && { inline: true }),
        files: 1,
        bytes: 32,
        size: 128,
        createdAt: 0,
        archiveUrl: `/artifacts/report/${i + 1}/archive.zip`,
        shareUrl: null,
        sharedAt: null,
      }),
    )
    .reverse(),
};

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://host.test" });
  host.call = async <T,>(target: string, action: string, args: unknown) => {
    const { version } = args as { version: number };
    if (target !== "artifacts" || action !== "preview" || version === 1)
      throw new Error("No preview address");
    return {
      url: `/preview/cap/files/${entries[version - 1]}`,
      expiresAt: 3600000,
    } as T;
  };
  return (
    <Host.Provider value={host}>
      <View style={{ flex: 1 }}>
        <ArtifactPreview
          artifact={artifact}
          layout={windowSize().width < 600 ? "phone" : "desktop"}
          onClose={() => {}}
        />
      </View>
    </Host.Provider>
  );
}
mount(Fixture);
