import type {
  AgentView,
  BoardTaskDetail,
  MemberView,
} from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { EditorSurfaceSkin } from "../../src/app/editor-skin";
import { NextComposer } from "../../src/next/pages/chat/composer";
import { NextTaskCommentBox } from "../../src/next/pages/tasks/task-comment-box";
import { Composer } from "../../src/pages/chat/composer";
import { createHost, Host } from "../../src/services/host";

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  host.state.update((state) => ({ ...state, status: "open" }));
  const mode = signal<"next" | "legacy" | "task">("next");
  const taskLinked = signal(true);
  const projectId = signal<string | undefined>("proj-1");
  const sent = signal("");
  const skillsCallCount = signal(0);
  const filesCallCount = signal(0);
  let projectFiles = ["README.md"];
  let holdFiles = false;
  let failFiles = false;
  const pendingFiles: Array<(files: string[]) => void> = [];
  const agents: AgentView[] = [{ id: "ada", name: "Ada" } as AgentView];
  let hostSkills = [
    {
      name: "deploy-check",
      description: "Verify production release readiness",
      source: "project",
    },
    {
      name: "review-pr",
      description: "Inspect pull request diffs for regressions",
      source: "plugin",
    },
  ];
  Object.assign(host, {
    agent: (id: string) => agents.find((a) => a.id === id) ?? { id, name: id },
    agents: () => agents,
    projects: () => [],
    conversation: () => undefined,
    tasks: () => [],
    can: () => true,
    async call(target: string, action: string, args: Record<string, unknown>) {
      if (target === "projects" && action === "files") {
        filesCallCount.set(filesCallCount() + 1);
        if (failFiles) {
          failFiles = false;
          throw new Error("files unavailable");
        }
        if (holdFiles) {
          return new Promise<{ files: string[] }>((resolve) => {
            pendingFiles.push((files) => resolve({ files }));
          });
        }
        return { files: projectFiles.slice() };
      }
      if (target === "conversations" && action === "skills") {
        skillsCallCount.set(skillsCallCount() + 1);
        return { skills: hostSkills };
      }
      if (target === "conversations" && action === "send") {
        sent.set(`SENT:${String(args.text)}`);
        return { message: {} };
      }
      if (target === "tasks" && action === "comment") {
        sent.set(`COMMENT:${String(args.body)}`);
        return { activity: {} };
      }
      return {};
    },
  });

  const members: MemberView[] = [
    {
      agentId: "ada",
      status: "idle",
      sessionId: "s1",
      lastSeq: 0,
    },
  ];

  const taskDetail = (): BoardTaskDetail =>
    ({
      id: taskLinked() ? "task-linked" : "task-unlinked",
      number: taskLinked() ? 12 : 13,
      title: taskLinked() ? "Linked task" : "Unlinked task",
      description: "Task comment skill completion fixture",
      status: "in_progress",
      createdBy: { kind: "user", agentId: null },
      assigneeAgentId: "ada",
      conversationId: taskLinked() ? "conv-next" : null,
      projectId: "proj-1",
      runStatus: null,
      comments: 0,
      runs: [],
      artifacts: [],
      createdAt: 1,
      updatedAt: 1,
    }) as unknown as BoardTaskDetail;

  return (
    <Host.Provider value={host}>
      <View style={{ padding: 20, gap: 12, flex: 1 }}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View
            testID="mode-next"
            role="button"
            onPress={() => mode.set("next")}
          >
            <Text>Next</Text>
          </View>
          <View
            testID="mode-legacy"
            role="button"
            onPress={() => mode.set("legacy")}
          >
            <Text>Legacy</Text>
          </View>
          <View
            testID="mode-task"
            role="button"
            onPress={() => mode.set("task")}
          >
            <Text>Task</Text>
          </View>
          <View
            testID="toggle-task-conv"
            role="button"
            onPress={() => taskLinked.set(!taskLinked())}
          >
            <Text>{taskLinked() ? "Linked" : "Unlinked"}</Text>
          </View>
          <View
            testID="add-skill"
            role="button"
            onPress={() => {
              hostSkills = [
                ...hostSkills,
                {
                  name: "hotfix-release",
                  description: "Ship an urgent hotfix",
                  source: "project",
                },
              ];
            }}
          >
            <Text>AddSkill</Text>
          </View>
          <View
            testID="add-file"
            role="button"
            onPress={() => {
              projectFiles = [...projectFiles, "src/new-file.ts"];
            }}
          >
            <Text>AddFile</Text>
          </View>
          <View
            testID="hold-files"
            role="button"
            onPress={() => {
              holdFiles = true;
            }}
          >
            <Text>HoldFiles</Text>
          </View>
          <View
            testID="fail-files"
            role="button"
            onPress={() => {
              failFiles = true;
            }}
          >
            <Text>FailFiles</Text>
          </View>
          <View
            testID="release-newest"
            role="button"
            onPress={() => {
              pendingFiles.pop()?.(["README.md", "src/new-file.ts"]);
            }}
          >
            <Text>ReleaseNew</Text>
          </View>
          <View
            testID="release-oldest"
            role="button"
            onPress={() => {
              pendingFiles.shift()?.(["README.md", "stale-only.ts"]);
            }}
          >
            <Text>ReleaseOld</Text>
          </View>
          <View
            testID="clear-project"
            role="button"
            onPress={() => projectId.set(undefined)}
          >
            <Text>ClearProject</Text>
          </View>
          <View
            testID="set-project"
            role="button"
            onPress={() => projectId.set("proj-1")}
          >
            <Text>SetProject</Text>
          </View>
        </View>
        <Text testID="skills-calls">{`CALLS:${skillsCallCount()}`}</Text>
        <Text testID="file-calls">{`FILES:${filesCallCount()}`}</Text>
        <Text testID="sent-result">{sent()}</Text>
        <View style={{ flex: 1, justifyContent: "flex-end" }}>
          <If when={mode() === "next"}>
            <EditorSurfaceSkin surface="next">
              <NextComposer
                conversationId="conv-next"
                name="Next"
                members={members}
                steward="ada"
                group
                projectId={projectId()}
                writing={false}
                held={[]}
              />
            </EditorSurfaceSkin>
          </If>
          <If when={mode() === "legacy"}>
            <EditorSurfaceSkin surface="legacy">
              <Composer
                id="conv-legacy"
                name="Legacy"
                members={members}
                steward="ada"
                group
                projectId={projectId()}
                tablet={false}
                writing={false}
                phone={false}
                held={[]}
              />
            </EditorSurfaceSkin>
          </If>
          <If when={mode() === "task"}>
            <EditorSurfaceSkin surface="next">
              <NextTaskCommentBox
                taskId={taskDetail().id}
                task={taskDetail()}
                activity={[]}
                assigneeName="Ada"
              />
            </EditorSurfaceSkin>
          </If>
        </View>
      </View>
    </Host.Provider>
  );
}

mount(Fixture);
