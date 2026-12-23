import type {
  ArtifactView,
  BoardTaskView,
  TaskActivityView,
} from "@eta/client-contracts";
import { colorScheme, mount, signal, Text, View } from "nsh";
import { NextTaskTimeline } from "../../src/next/pages/tasks/task-thread";
import { ArtifactPreviewModal } from "../../src/next/ui/artifact-preview-modal";
import { createHost, Host } from "../../src/services/host";
import { nextElevation, palette, Palette } from "../../src/shared/theme";

const now = Date.now();
const minsAgo = (m: number) => now - m * 60_000;

function version(artifactId: string, number: number) {
  return {
    number,
    kind: "html",
    viewer: "iframe",
    files: 1,
    bytes: 1024,
    size: 1024,
    createdAt: minsAgo(10 - number),
    archiveUrl: `/artifacts/${artifactId}/v${number}.zip`,
    shareUrl: null,
    sharedAt: null,
  } as ArtifactView["versions"][number];
}

function artifact(id: string, title: string, versions: number[]): ArtifactView {
  return {
    id,
    title,
    conversationId: null,
    taskId: "task-1",
    publisherAgentId: "ada",
    createdAt: minsAgo(20),
    updatedAt: minsAgo(2),
    versions: versions.map((n) => version(id, n)),
  };
}

const artifacts = [
  artifact("art-spec", "Design spec", [1, 2]),
  artifact("art-notes", "Release notes", [1, 2, 3]),
];

const tasks = [
  {
    id: "task-dep",
    number: 7,
    title: "Set up CI",
    status: "done",
    createdBy: { kind: "user", agentId: null },
    assigneeAgentId: "bo",
    conversationId: null,
    runStatus: null,
    comments: 0,
    createdAt: minsAgo(60),
    updatedAt: minsAgo(30),
  },
] as unknown as BoardTaskView[];

const ada = { kind: "agent", agentId: "ada" } as const;
const user = { kind: "user", agentId: null } as const;

const entries: TaskActivityView[] = [
  {
    id: "ev-created",
    kind: "created",
    runId: null,
    actor: user,
    body: null,
    data: {},
    createdAt: minsAgo(30),
  },
  {
    id: "ev-comment-user",
    kind: "comment",
    runId: null,
    actor: user,
    body: "Please publish the spec and the release notes here.",
    data: {},
    createdAt: minsAgo(29),
  },
  {
    id: "ev-status",
    kind: "status",
    runId: null,
    actor: ada,
    body: null,
    data: { from: "todo", to: "in_progress" },
    createdAt: minsAgo(28),
  },
  {
    id: "ev-dep",
    kind: "dependency",
    runId: null,
    actor: user,
    body: null,
    data: {
      action: "added",
      taskId: "task-dep",
      number: 7,
      title: "Set up CI",
    },
    createdAt: minsAgo(27),
  },
  {
    id: "ev-art-spec",
    kind: "artifact",
    runId: null,
    actor: ada,
    body: null,
    data: { artifactId: "art-spec", title: "Design spec", version: 2 },
    createdAt: minsAgo(20),
  },
  {
    id: "ev-comment-agent",
    kind: "comment",
    runId: null,
    actor: ada,
    body: "Both documents are up.",
    data: {},
    createdAt: minsAgo(15),
  },
  {
    id: "ev-art-notes",
    kind: "artifact",
    runId: null,
    actor: ada,
    body: null,
    data: { artifactId: "art-notes", title: "Release notes", version: 3 },
    createdAt: minsAgo(12),
  },
  {
    id: "ev-art-gone",
    kind: "artifact",
    runId: null,
    actor: ada,
    body: null,
    data: { artifactId: "art-gone", title: "Old draft", version: 1 },
    createdAt: minsAgo(10),
  },
];

function Fixture() {
  const host = createHost();
  const compact = signal(true);
  const previews = signal<string[]>([]);
  const previewing = signal<
    { artifact: ArtifactView; version?: number } | undefined
  >(undefined);

  host.address.set({ origin: "http://127.0.0.1:8787", local: true });
  host.call = (async (plugin: string, method: string, args: unknown) => {
    if (plugin === "artifacts" && method === "preview") {
      const { artifactId, version: v } = args as {
        artifactId: string;
        version?: number;
      };
      return { url: `/preview/${artifactId}/${v ? `v${v}` : "latest"}` };
    }
    return undefined;
  }) as typeof host.call;
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: {
        version: 1,
        revisions: {},
        sections: { list: [{ id: "ada", name: "Ada" }] },
      },
      tasks: { version: 1, revisions: {}, sections: { list: tasks } },
      artifacts: { version: 1, revisions: {}, sections: { list: artifacts } },
    },
  }));

  const c = () => palette(colorScheme() === "dark" ? "dark" : "light");
  const el = () => nextElevation(c());

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View
          style={{
            width: compact() ? 292 : 560,
            padding: 12,
            gap: 8,
            backgroundColor: compact() ? el().recessed : el().canvas,
          }}
        >
          <View style={{ flexDirection: "row", gap: 2 }}>
            <View
              testID="test-mode-compact"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => compact.set(true)}
            />
            <View
              testID="test-mode-pane"
              role="button"
              style={{ width: 8, height: 8 }}
              onPress={() => compact.set(false)}
            />
          </View>
          <NextTaskTimeline
            entries={entries}
            runs={[]}
            executorAgentId={null}
            compact={compact()}
            bubbleVariant={compact() ? "card" : undefined}
            onSelectTask={() => {}}
            onPreviewArtifact={(art) => {
              previews.update((prev) => [
                ...prev,
                `${art.id}:${art.title}:${art.version ?? "latest"}`,
              ]);
              const found = artifacts.find((item) => item.id === art.id);
              if (found)
                previewing.set({ artifact: found, version: art.version });
            }}
          />
          <Text testID="test-previews">{`previews:${previews().join("|")}`}</Text>
        </View>
        <If when={previewing()}>
          {(current) => (
            <ArtifactPreviewModal
              artifact={current().artifact}
              version={current().version}
              onClose={() => previewing.set(undefined)}
            />
          )}
        </If>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
