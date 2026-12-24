import type { BoardTaskDetail, BoardTaskView } from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { keymap, mount, Overlay, signal, Text, View } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { Button } from "../../src/components";
import { NotificationHost } from "../../src/components/notifications";
import { NextTaskDetailPane } from "../../src/next/pages/tasks/task-detail-pane";
import { CreateTaskModal } from "../../src/next/pages/tasks/create-task-modal";
import {
  NextTaskDeleteModal,
  NextTaskEditModal,
} from "../../src/next/pages/tasks/task-action-modals";
import { NextTaskDetailModal } from "../../src/next/pages/tasks/task-detail-modal";
import { NextTaskReturnModal } from "../../src/next/pages/tasks/task-return-modal";
import { NextTaskRunConfirm } from "../../src/next/pages/tasks/task-run-confirm";
import { NextTaskLiveRunStrip } from "../../src/next/pages/tasks/task-run-process";
import { NextTasksPage } from "../../src/next/pages/tasks/tasks-page";
import { NextTasksPlanBoard } from "../../src/next/pages/tasks/tasks-plan";
import { NewTask } from "../../src/pages/tasks/new-task";
import { TaskRunConfirm } from "../../src/pages/tasks/run-confirm";
import { TaskDetail } from "../../src/pages/tasks/task-detail";
import { Tasks } from "../../src/pages/tasks/tasks";
import { createHost, Host } from "../../src/services/host";
import { activeToasts } from "../../src/shared/toast-store";

const now = Date.now();
const user = { kind: "user" as const, agentId: null };

const run = (id: string, agentId: string) =>
  ({
    id,
    agentId,
    status: "running",
    sessionId: `s-${id}`,
    createdAt: now,
    startedAt: now,
    finishedAt: null,
    error: null,
  }) as unknown as BoardTaskDetail["runs"][number];

const edge = (number: number) => ({
  taskId: `t${number}`,
  number,
  title: `Prerequisite ${number}`,
  status: "todo" as const,
  state: "waiting" as const,
  requireDone: false,
  via: null,
});

const detail = {
  id: "t1",
  number: 1,
  title: "Submit task",
  description: "Body",
  status: "todo",
  assigneeAgentId: "ada",
  createdBy: user,
  conversationId: null,
  projectId: null,
  parentId: null,
  workspace: { mode: "local", path: null, base: null, branch: null },
  createdAt: now,
  updatedAt: now,
  archivedAt: null,
  archivedBy: null,
  runs: [],
  runStatus: null,
  artifacts: [],
  comments: 0,
  dependsOn: [edge(2), edge(3)],
} as unknown as BoardTaskDetail;

const liveTask = {
  ...detail,
  runs: [run("r1", "ada"), run("r2", "bo")],
} as unknown as BoardTaskDetail;

const listed = detail as unknown as BoardTaskView;

const cancelled = (number: number) => ({
  ...edge(number),
  status: "cancelled" as const,
  state: "cancelled" as const,
});

const other = (number: number, title: string) =>
  ({
    ...detail,
    id: `t${number}`,
    number,
    title,
    dependsOn: [],
  }) as unknown as BoardTaskView;

const stuck = {
  ...detail,
  status: "blocked",
  dependsOn: [cancelled(2), cancelled(3)],
  waitingOn: [cancelled(2), cancelled(3)],
} as unknown as BoardTaskDetail;

const running = {
  ...liveTask,
  runStatus: "running",
} as unknown as BoardTaskDetail;

/** The task as each view starts with it, and the tasks listed beside it. */
const scenes: Record<
  string,
  { task: BoardTaskDetail; others?: BoardTaskView[] }
> = {
  stuck: { task: stuck, others: [other(4, "Another")] },
  running: { task: running },
  "running-next": { task: running },
  plan: {
    task: { ...detail, dependsOn: [] } as unknown as BoardTaskDetail,
    others: [
      {
        ...other(2, "Second"),
        dependsOn: [edge(1)],
      } as unknown as BoardTaskView,
      {
        ...other(3, "Third"),
        dependsOn: [edge(1)],
      } as unknown as BoardTaskView,
    ],
  },
};

const viewOf: Record<string, string> = {
  stuck: "detail-legacy",
  running: "detail-legacy",
  "running-next": "detail-next",
};

const section = (sections: Record<string, unknown>) => ({
  version: 1,
  revisions: {},
  sections,
});

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://example.invalid" });
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      agents: section({
        list: [
          { id: "ada", name: "Ada" },
          { id: "bo", name: "Bo" },
        ],
      }),
      conversations: section({
        list: [
          {
            id: "group",
            projectId: "project",
            kind: "group",
            name: "Launch",
            archived: false,
            participants: [{ agentId: "ada" }, { agentId: "bo" }],
            createdAt: now,
            updatedAt: now,
          },
        ],
      }),
      tasks: section({ list: [listed] }),
      "tasks.t1": section({ task: detail, activity: [] }),
    },
  }));

  const calls = signal<string[]>([]);
  const sentArgs = signal<string[]>([]);
  const askMoves = signal(false);
  const can = host.can;
  host.can = (name: string) =>
    name === "tasks.moveAnswer" ? askMoves() : can(name);
  const events = signal<string[]>([]);
  const waiting: {
    action: string;
    resolve: (value: unknown) => void;
    reject: (error: unknown) => void;
  }[] = [];
  host.call = (<T,>(target: string, action: string, args?: unknown) => {
    calls.update((all) => [...all, `${target}.${action}`]);
    sentArgs.update((all) => [
      ...all,
      `${target}.${action} ${JSON.stringify(args)}`,
    ]);
    if (action === "moveAnswer")
      return Promise.resolve({
        answer: {
          ambiguous: true,
          stopsRuns: false,
          choices: ["start"],
          causes: ["run_would_start"],
        },
      } as T);
    return new Promise<T>((resolve, reject) => {
      waiting.push({
        action,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
    });
  }) as typeof host.call;

  const note = (event: string) => events.update((all) => [...all, event]);
  const view = signal("");
  const open = signal(true);
  // Mounted after the view's own overlays, so a dialog never covers the two buttons.
  const controls = signal(false);
  const show = (next: string) => {
    controls.set(false);
    open.set(true);
    const scene = scenes[next];
    if (scene)
      host.state.update((state) => ({
        ...state,
        targets: {
          ...state.targets,
          tasks: section({
            list: [scene.task, ...(scene.others ?? [])],
          }),
          "tasks.t1": section({ task: scene.task, activity: [] }),
        },
      }));
    askMoves.set(next === "board-legacy");
    view.set(viewOf[next] ?? next);
    setTimeout(() => controls.set(true), 300);
  };

  const row = () => {
    const task = host.section<BoardTaskDetail>("tasks.t1", "task");
    return task
      ? [
          task.status,
          task.title,
          task.archivedAt ? "archived" : "listed",
          task.description,
        ].join("|")
      : "";
  };

  function settle(ok: boolean) {
    const next = waiting.shift();
    if (!next) return;
    if (!ok) {
      next.reject(new WireError("server", `refused ${next.action}`));
      return;
    }
    next.resolve(
      next.action === "create" ? { tasks: [{ id: "made" }] } : { task: detail },
    );
  }

  // The same two answers as keys, for where a dialog opened since covers the buttons.
  keymap.bind("f8", () => settle(true), { when: "always" });
  keymap.bind("f9", () => settle(false), { when: "always" });

  return (
    <Host.Provider value={host}>
      <EtaQueryProvider host={host}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            {[
              "new-legacy",
              "new-next",
              "detail-legacy",
              "detail-next",
              "edit",
              "delete",
              "return",
              "runs",
              "stuck",
              "running",
              "running-next",
              "pane-next",
              "board-legacy",
              "board-next",
              "plan",
            ].map((name) => (
              <Button label={`show ${name}`} onPress={() => show(name)} />
            ))}
          </View>
          <Text>{`calls: ${calls().join(" ")}`}</Text>
          <Text>{`banner: ${host.error()}`}</Text>
          <Text>{`toasts: ${activeToasts()
            .map((toast) => toast.title)
            .join("|")}`}</Text>
          <Text>{`events: ${events().join(" ")}`}</Text>
          <Text>{`row: ${row()}`}</Text>
          <Text>{`sent: ${sentArgs().join(" ;; ")}`}</Text>
          <View style={{ flex: 1, minHeight: 0 }}>
            <If when={view() === "new-legacy" && open()}>
              <NewTask
                phone={false}
                title="Legacy new"
                conversation="group"
                onOpen={(id) => note(`opened:${id}`)}
                onClose={() => open.set(false)}
              />
            </If>
            <If when={view() === "new-next" && open()}>
              <CreateTaskModal
                initialTitle="Next new"
                initialConversationId="group"
                onClose={() => open.set(false)}
                onCreated={(id) => {
                  note(`created:${id}`);
                  open.set(false);
                }}
              />
            </If>
            <If when={view() === "detail-legacy" && open()}>
              <TaskDetail
                id="t1"
                layout="desktop"
                onClose={() => open.set(false)}
                onTask={() => {}}
              />
            </If>
            <If when={view() === "detail-next" && open()}>
              <NextTaskDetailModal
                taskId="t1"
                onClose={() => open.set(false)}
                onOpenInChat={() => {}}
              />
            </If>
            <If when={view() === "edit"}>
              <NextTaskEditModal
                task={listed}
                open={open()}
                onClose={() => open.set(false)}
                onSaved={() => note("saved")}
              />
            </If>
            <If when={view() === "delete"}>
              <NextTaskDeleteModal
                task={listed}
                open={open()}
                onClose={() => open.set(false)}
                onDeleted={() => note("deleted")}
              />
            </If>
            <If when={view() === "return"}>
              <NextTaskReturnModal
                task={listed}
                open={open()}
                onClose={() => open.set(false)}
                onSubmitted={() => note("returned")}
              />
            </If>
            <If when={view() === "pane-next"}>
              <NextTaskDetailPane
                taskId="t1"
                isBoard={false}
                onClose={() => {}}
                onOpenInChat={() => {}}
                onOpenModal={() => {}}
              />
            </If>
            <If when={view() === "board-legacy"}>
              <Tasks layout="desktop" onOpen={() => {}} onCreate={() => {}} />
              <TaskRunConfirm layout="desktop" />
            </If>
            <If when={view() === "board-next"}>
              <NextTasksPage onOpenTaskInChat={() => {}} />
            </If>
            <If when={view() === "plan"}>
              <NextTasksPlanBoard
                tasks={host.tasks()}
                selectedTaskId=""
                onSelectTask={() => {}}
                onCreateSubtask={() => {}}
                onAddStep={() => {}}
              />
            </If>
            <If when={view() === "detail-next"}>
              <NextTaskRunConfirm />
            </If>
            <If when={view() === "runs"}>
              <NextTaskLiveRunStrip task={liveTask} executorName="Ada" />
            </If>
          </View>
          <NotificationHost />
        </View>
        <If when={controls()}>
          {() => (
            <Overlay
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                pointerEvents: "box-none",
              }}
            >
              <View
                style={{
                  position: "absolute",
                  left: 0,
                  bottom: 0,
                  width: 200,
                  height: 40,
                  flexDirection: "row",
                  zIndex: 10000,
                }}
              >
                <Button label="resolve" onPress={() => settle(true)} />
                <Button label="refuse" onPress={() => settle(false)} />
              </View>
            </Overlay>
          )}
        </If>
      </EtaQueryProvider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
