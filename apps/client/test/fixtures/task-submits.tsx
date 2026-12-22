import type { BoardTaskDetail, BoardTaskView } from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { mount, Overlay, signal, Text, View } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { Button } from "../../src/components";
import { NotificationHost } from "../../src/components/notifications";
import { CreateTaskModal } from "../../src/next/pages/tasks/create-task-modal";
import {
  NextTaskDeleteModal,
  NextTaskEditModal,
} from "../../src/next/pages/tasks/task-action-modals";
import { NextTaskDetailModal } from "../../src/next/pages/tasks/task-detail-modal";
import { NextTaskReturnModal } from "../../src/next/pages/tasks/task-return-modal";
import { NextTaskLiveRunStrip } from "../../src/next/pages/tasks/task-run-process";
import { NewTask } from "../../src/pages/tasks/new-task";
import { TaskDetail } from "../../src/pages/tasks/task-detail";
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
      tasks: section({ list: [listed] }),
      "tasks.t1": section({ task: detail, activity: [] }),
    },
  }));

  const calls = signal<string[]>([]);
  const events = signal<string[]>([]);
  const waiting: {
    action: string;
    resolve: (value: unknown) => void;
    reject: (error: unknown) => void;
  }[] = [];
  host.call = (<T,>(target: string, action: string) => {
    calls.update((all) => [...all, `${target}.${action}`]);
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
    view.set(next);
    setTimeout(() => controls.set(true), 300);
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
          <View style={{ flex: 1, minHeight: 0 }}>
            <If when={view() === "new-legacy" && open()}>
              <NewTask
                phone={false}
                title="Legacy new"
                onOpen={(id) => note(`opened:${id}`)}
                onClose={() => open.set(false)}
              />
            </If>
            <If when={view() === "new-next" && open()}>
              <CreateTaskModal
                initialTitle="Next new"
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
