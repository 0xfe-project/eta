import type {
  ArtifactView,
  BoardTaskView,
  ProjectDirectoryListing,
  ProjectView,
} from "@eta/client-contracts";
import { mount, signal, View } from "nsh";
import {
  NextRightSidebar,
  type NextRightTab,
} from "../../src/next/pages/chat/right-sidebar";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const at = new Date(2026, 0, 2, 9, 0).getTime();

function Fixture() {
  const host = createHost();
  const tab = signal<NextRightTab>("files");

  const project: ProjectView = {
    id: "proj-1",
    machineId: "local",
    path: "/tmp/short-proj",
    display: "/tmp/short-proj",
    name: "short-proj",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: at,
    updatedAt: at,
  };

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      projects: { sections: { list: [project] }, revisions: {}, version: 0 },
      agents: { sections: { list: [] }, revisions: {}, version: 0 },
    },
  }));
  host.address.set({ origin: "http://127.0.0.1:8787", local: true });
  host.call = async <T,>(plugin: string, method: string): Promise<T> => {
    if (plugin === "projects" && method === "directory") {
      const listing: ProjectDirectoryListing = {
        path: "",
        entries: [
          { name: "a.ts", path: "a.ts", kind: "file" },
          { name: "README.md", path: "README.md", kind: "file" },
        ],
        truncated: false,
      };
      return listing as T;
    }
    return undefined as T;
  };

  const c = () => palette("light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View style={{ width: 1280, height: 800, flexDirection: "row" }}>
          <View style={{ flex: 1 }} />
          <NextRightSidebar
            tab={tab()}
            onTabChange={tab.set}
            conversationId="conv-1"
            conversationName="short-proj"
            isGroup
            archived={false}
            members={[]}
            tasks={[] as BoardTaskView[]}
            artifacts={[] as ArtifactView[]}
            project={project}
            dockedTaskId=""
            onSelectTask={() => {}}
            onCreateTask={() => {}}
            onOpenArtifact={() => {}}
            onOpenCaptain={() => {}}
          />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
