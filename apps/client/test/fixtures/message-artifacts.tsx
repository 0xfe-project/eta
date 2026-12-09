import type {
  ArtifactView,
  MemberView,
  MessageView,
} from "@eta/client-contracts";
import { colorScheme, mount, signal, View } from "nsh";
import { Button, Label, palette, Palette, row } from "../../src/components";
import { space } from "../../src/components/tokens";
import { Message } from "../../src/pages/chat/message";
import { TaskActivity } from "../../src/pages/tasks/activity";
import { createHost, Host } from "../../src/services/host";

const at = Date.UTC(2026, 10, 21, 9, 30);

function artifact(
  id: string,
  title: string,
  version: number,
  taskId: string | null = null,
): ArtifactView {
  return {
    id,
    title,
    publisherAgentId: "ada",
    taskId,
    conversationId: "group",
    versions: Array.from({ length: version }, (_, index) => {
      const number = version - index;
      return {
        number,
        kind: "site",
        viewer: "iframe" as const,
        files: 1,
        bytes: 16,
        size: 64,
        createdAt: at + number,
        archiveUrl: `/artifacts/${id}/${number}/archive.zip`,
        shareUrl: null,
        sharedAt: null,
      };
    }),
    createdAt: at,
    updatedAt: at + version,
  };
}

const initialArtifacts: ArtifactView[] = [
  artifact("a1", "Report", 2),
  artifact("a2", "Module Output", 2),
  artifact("a3", "Task Spec", 3, "t1"),
  artifact("a4", "Merged Report", 1),
];

const members: MemberView[] = [
  { agentId: "ada", sessionId: null, lastSeq: 1, status: "idle" },
];

const esmrunMessage: MessageView = {
  id: "m-esmrun",
  conversationId: "group",
  seq: 1,
  kind: "message",
  author: "agent",
  agentId: "ada",
  text: "Published report and widget.",
  thinking: "",
  status: "done",
  revision: 1,
  mentions: [],
  rootMessageId: null,
  replyToId: null,
  data: {
    activity: [
      {
        id: "c1",
        name: "esmrun",
        input: { script: "await eta.platform.publish_artifact(...)" },
        status: "completed",
        details: {
          calls: [
            {
              tool: "publish_artifact",
              isError: false,
              details: { artifactId: "a1", title: "Report", version: 1 },
            },
            {
              tool: "show_widget",
              isError: false,
              details: {
                title: "Sales chart",
                widget_code: "<svg><rect width='10' height='10'/></svg>",
              },
            },
          ],
        },
      },
    ],
    process: [
      { type: "tool", id: "c1" },
      { type: "text", text: "Published report and widget." },
    ],
  },
  createdAt: at,
  updatedAt: at + 1,
};

const esmrunandkeepMessage: MessageView = {
  id: "m-keep",
  conversationId: "group",
  seq: 2,
  kind: "message",
  author: "agent",
  agentId: "ada",
  text: "Kept module.",
  thinking: "",
  status: "done",
  revision: 1,
  mentions: [],
  rootMessageId: null,
  replyToId: null,
  data: {
    activity: [
      {
        id: "c2",
        name: "esmrunandkeep",
        input: { name: "make_report", script: "..." },
        status: "completed",
        details: {
          calls: [
            {
              tool: "publish_artifact",
              isError: false,
              details: {
                artifactId: "a2",
                title: "Module Output",
                version: 2,
              },
            },
          ],
        },
      },
    ],
    process: [
      { type: "tool", id: "c2" },
      { type: "text", text: "Kept module." },
    ],
  },
  createdAt: at + 2,
  updatedAt: at + 3,
};

const taskResultMessage: MessageView = {
  id: "m-task-result",
  conversationId: "group",
  seq: 3,
  kind: "message",
  author: "agent",
  agentId: "ada",
  text: "#12 Build spec\n\nAll tests passed.",
  thinking: "",
  status: "done",
  revision: 1,
  mentions: [],
  rootMessageId: null,
  replyToId: null,
  data: {
    event: "task_result",
    taskId: "t1",
    artifacts: [
      { id: "act-1", artifactId: "a3", title: "Task Spec", version: 2 },
    ],
  },
  createdAt: at + 4,
  updatedAt: at + 4,
};

const dedupMessage: MessageView = {
  id: "m-dedup",
  conversationId: "group",
  seq: 4,
  kind: "message",
  author: "agent",
  agentId: "ada",
  text: "Merged.",
  thinking: "",
  status: "done",
  revision: 1,
  mentions: [],
  rootMessageId: null,
  replyToId: null,
  data: {
    activity: [
      {
        id: "c4",
        name: "esmrun",
        input: { script: "..." },
        status: "completed",
        details: {
          calls: [
            {
              tool: "publish_artifact",
              isError: false,
              details: {
                artifactId: "a4",
                title: "Merged Report",
                version: 1,
              },
            },
          ],
        },
      },
    ],
    process: [
      { type: "tool", id: "c4" },
      { type: "text", text: "Merged." },
    ],
    artifacts: [
      { id: "saved-a4", artifactId: "a4", title: "Merged Report", version: 1 },
    ],
  },
  createdAt: at + 5,
  updatedAt: at + 6,
};

const messages = [
  esmrunMessage,
  esmrunandkeepMessage,
  taskResultMessage,
  dedupMessage,
];

function Fixture() {
  const host = createHost();
  const opened = signal("opened:none");
  const setArtifacts = (list: ArtifactView[]) => {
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
        artifacts: {
          version: 1,
          revisions: {},
          sections: { list },
        },
      },
    }));
  };
  setArtifacts(initialArtifacts);

  const removeArtifact = (id: string) => {
    setArtifacts(host.artifacts().filter((entry) => entry.id !== id));
  };

  const noop = () => {};
  return (
    <Palette.Provider value={() => palette(colorScheme())}>
      <Host.Provider value={host}>
        <View style={{ flex: 1 }}>
          <View style={{ ...row, gap: space[8], padding: space[8] }}>
            <Label>{opened()}</Label>
            <Button label="Delete a1" onPress={() => removeArtifact("a1")} />
            <Button label="Delete a3" onPress={() => removeArtifact("a3")} />
            <Button
              label="Move a2"
              onPress={() =>
                setArtifacts(
                  host
                    .artifacts()
                    .map((entry) =>
                      entry.id === "a2"
                        ? { ...entry, conversationId: "other" }
                        : entry,
                    ),
                )
              }
            />
          </View>
          <TaskActivity
            entries={[
              {
                id: "submitted",
                kind: "comment",
                actor: { kind: "agent", agentId: "ada" },
                body: "Review this version",
                createdAt: at,
                runId: null,
                data: {
                  artifacts: [
                    {
                      id: "receipt",
                      artifactId: "a3",
                      title: "Task Spec",
                      version: 1,
                    },
                  ],
                },
              },
            ]}
            runs={[]}
            artifacts={[{ artifactId: "a3", title: "Task Spec", version: 3 }]}
            createdBy={{ kind: "agent", agentId: "ada" }}
            onArtifact={(entry, number) =>
              opened.set(`opened:${entry.id}@${number}`)
            }
          />
          <Each of={messages} key={(item) => item.id}>
            {(item) => (
              <Message
                item={item()}
                additions={[]}
                canInsert={false}
                onInsert={noop}
                phone={false}
                members={members}
                onArtifact={(entry, version) =>
                  opened.set(`opened:${entry.id}@${version}`)
                }
                onWidgetDraft={noop}
                onTask={noop}
                onReadDraft={noop}
                registerAction={() => noop}
              />
            )}
          </Each>
        </View>
      </Host.Provider>
    </Palette.Provider>
  );
}

mount(Fixture);
