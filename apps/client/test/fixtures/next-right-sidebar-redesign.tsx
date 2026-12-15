import type {
  AgentView,
  ArtifactView,
  BoardTaskView,
  ProjectDirectoryListing,
  ProjectView,
} from "@eta/client-contracts";
import { mount, signal, View } from "nsh";
import { createLanguagePreference, LanguageSettings } from "../../src/i18n";
import {
  NextRightSidebar,
  type NextRightTab,
} from "../../src/next/pages/chat/right-sidebar";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const hour = 3600 * 1000;
const day = 24 * hour;

const agents = [
  {
    id: "ag-neon",
    name: "Neon",
    persona: "neon",
    machineId: "local",
    status: "idle",
    avatarSeed: "neon-seed",
    createdAt: now - 7 * day,
    updatedAt: now - 7 * day,
  },
  {
    id: "ag-hy",
    name: "Hydrogen",
    persona: "hydrogen",
    machineId: "local",
    status: "idle",
    avatarSeed: "hydrogen-seed",
    createdAt: now - 7 * day,
    updatedAt: now - 7 * day,
  },
] as unknown as AgentView[];

const tasks = [
  {
    id: "task-1009",
    number: 1009,
    title: "Next UI Colorful Chat Right Sidebar",
    status: "in_progress",
    conversationId: "conv-1",
    assigneeAgentId: "ag-neon",
    creatorAgentId: "ag-hy",
    parentTaskId: null,
    createdAt: now - 2 * day,
    updatedAt: now - hour,
  },
  {
    id: "task-1003",
    number: 1003,
    title: "etavatar cache benchmark",
    status: "in_review",
    conversationId: "conv-1",
    assigneeAgentId: "ag-hy",
    creatorAgentId: "ag-neon",
    parentTaskId: null,
    createdAt: now - 2 * day,
    updatedAt: now - 3 * hour,
  },
] as unknown as BoardTaskView[];

const artifacts = [
  {
    id: "art-1",
    title: "Next UI 多彩模式：聊天右侧边栏重构提案",
    conversationId: "conv-1",
    taskId: "task-1009",
    publisherAgentId: "ag-neon",
    createdAt: now - 2 * hour,
    updatedAt: now - 12 * 60 * 1000,
    versions: [
      {
        number: 2,
        size: 52600,
        createdAt: now - 12 * 60 * 1000,
      },
    ],
  },
  {
    id: "art-2",
    title: "PR #1490 etavatar 渲染与缓存压测报告",
    conversationId: "conv-1",
    taskId: "task-1003",
    publisherAgentId: "ag-hy",
    createdAt: now - 4 * hour,
    updatedAt: now - 2 * hour,
    versions: [
      {
        number: 1,
        size: 18400,
        createdAt: now - 2 * hour,
      },
    ],
  },
  {
    id: "art-3",
    title: "Eta Client 网络层与 @tanstack/query-core 架构设计",
    conversationId: "conv-1",
    taskId: null,
    publisherAgentId: "ag-neon",
    createdAt: now - day - 4 * hour,
    updatedAt: now - day - 2 * hour,
    versions: [
      {
        number: 3,
        size: 31200,
        createdAt: now - day - 2 * hour,
      },
    ],
  },
] as unknown as ArtifactView[];

const dirs: Record<string, ProjectDirectoryListing["entries"]> = {
  "": [
    { name: "src", path: "src", kind: "directory" },
    { name: "package.json", path: "package.json", kind: "file" },
    { name: "README.md", path: "README.md", kind: "file" },
  ],
  src: [
    { name: "next", path: "src/next", kind: "directory" },
    { name: "shared", path: "src/shared", kind: "directory" },
  ],
  "src/next": [{ name: "pages", path: "src/next/pages", kind: "directory" }],
  "src/next/pages": [
    { name: "chat", path: "src/next/pages/chat", kind: "directory" },
  ],
  "src/next/pages/chat": [
    {
      name: "right-sidebar.tsx",
      path: "src/next/pages/chat/right-sidebar.tsx",
      kind: "file",
    },
    {
      name: "artifacts-tab.tsx",
      path: "src/next/pages/chat/artifacts-tab.tsx",
      kind: "file",
    },
    {
      name: "files-tab.tsx",
      path: "src/next/pages/chat/files-tab.tsx",
      kind: "file",
    },
  ],
  "src/shared": [
    { name: "theme.ts", path: "src/shared/theme.ts", kind: "file" },
    { name: "tokens.ts", path: "src/shared/tokens.ts", kind: "file" },
  ],
};

function Fixture() {
  const langPref = createLanguagePreference();
  langPref.set("zh");

  const host = createHost();
  const tab = signal<NextRightTab>("artifacts");
  const theme = signal<"light" | "dark">("light");

  const project: ProjectView = {
    id: "proj-1",
    machineId: "local",
    path: "/tmp/eta",
    display: "/tmp/eta",
    name: "eta",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: now - 7 * day,
    updatedAt: now,
  };

  host.state.update((s) => ({
    ...s,
    status: "open",
    targets: {
      ...s.targets,
      projects: { sections: { list: [project] }, revisions: {}, version: 0 },
      agents: { sections: { list: agents }, revisions: {}, version: 0 },
    },
  }));
  host.address.set({ origin: "http://127.0.0.1:8787", local: true });
  host.call = async <T,>(
    plugin: string,
    method: string,
    payload?: unknown,
  ): Promise<T> => {
    if (plugin === "projects" && method === "directory") {
      const p = (payload as { path?: string } | undefined)?.path ?? "";
      const listing: ProjectDirectoryListing = {
        path: p,
        entries: dirs[p] ?? [],
        truncated: false,
      };
      return listing as T;
    }
    if (plugin === "projects" && method === "readFile") {
      const p = (payload as { path?: string } | undefined)?.path ?? "";
      return {
        kind: "text",
        path: p,
        size: 1234,
        text: `// ${p}\nexport const example = true;\n`,
      } as T;
    }
    return undefined as T;
  };

  const c = () => palette(theme());

  return (
    <LanguageSettings.Provider value={langPref}>
      <Host.Provider value={host}>
        <Palette.Provider value={c}>
          <View
            style={{
              width: 1280,
              height: 800,
              flexDirection: "row",
              backgroundColor: c().canvas,
            }}
          >
            <View
              style={{
                flex: 1,
                padding: 24,
                gap: 12,
                alignItems: "flex-start",
              }}
            >
              <View
                testID="fixture-theme-light"
                role="button"
                onPress={() => theme.set("light")}
                style={{
                  width: 40,
                  height: 24,
                  backgroundColor: c().surface,
                  borderRadius: 4,
                }}
              />
              <View
                testID="fixture-theme-dark"
                role="button"
                onPress={() => theme.set("dark")}
                style={{
                  width: 40,
                  height: 24,
                  backgroundColor: c().surface,
                  borderRadius: 4,
                }}
              />
              <View
                testID="fixture-lang-zh"
                role="button"
                onPress={() => langPref.set("zh")}
                style={{
                  width: 40,
                  height: 24,
                  backgroundColor: c().surface,
                  borderRadius: 4,
                }}
              />
              <View
                testID="fixture-lang-en"
                role="button"
                onPress={() => langPref.set("en")}
                style={{
                  width: 40,
                  height: 24,
                  backgroundColor: c().surface,
                  borderRadius: 4,
                }}
              />
            </View>
            <NextRightSidebar
              tab={tab()}
              onTabChange={tab.set}
              conversationId="conv-1"
              conversationName="eta"
              isGroup
              archived={false}
              members={[]}
              tasks={tasks}
              artifacts={artifacts}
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
    </LanguageSettings.Provider>
  );
}

mount(() => <Fixture />);
