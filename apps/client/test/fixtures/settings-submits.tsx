import type {
  BoardTaskView,
  ProvidersView,
  TaskBoardSettings,
} from "@eta/client-contracts";
import { mount, Overlay, signal, Text, View } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { Button } from "../../src/components";
import { NotificationHost } from "../../src/components/notifications";
import {
  ArchivedSection,
  NetworkSection,
  TasksSection,
} from "../../src/next/pages/settings/sections-general";
import { ArchiveSettings } from "../../src/pages/settings/archive";
import { NetworkSettings } from "../../src/pages/settings/network";
import { TaskSettings } from "../../src/pages/settings/tasks";
import { createHost, Host } from "../../src/services/host";
import { activeToasts } from "../../src/shared/toast-store";

const at = new Date(2026, 0, 2, 9, 0).getTime();

const settings: TaskBoardSettings = {
  archiveAfterDays: 7,
  autoAnswerAsks: false,
  reactToResults: false,
  captainAcceptance: false,
  draftTimeout: { enabled: false, minutes: 10, action: "discard" },
  maxAutoWakeLimit: 10,
};

const config: ProvidersView = {
  revision: "rev-1",
  providers: [],
  network: { mode: "system" },
  webSearch: { mode: "provider", provider: "brave", hasApiKey: true },
  privateNetwork: { loopback: false, allow: ["10.0.0.0/8"], invalid: [] },
};

interface Pending {
  op: string;
  resolve: (value: never) => void;
  reject: (error: Error) => void;
}

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://127.0.0.1:4242" });
  const view = signal("none");
  const calls = signal<string[]>([]);
  const queue: Pending[] = [];
  const controls = signal(true);

  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: [
      "tasks.setSettings",
      "tasks.unarchive",
      "tasks.delete",
      "providers.setWebSearch",
      "providers.setPrivateNetwork",
      "conversations.update",
    ],
    targets: {
      ...state.targets,
      providers: { version: 1, revisions: {}, sections: { config } },
      tasks: {
        version: 1,
        revisions: {},
        sections: {
          settings,
          list: [],
          archived: [
            {
              id: "t-arch",
              number: 9,
              title: "Archived cleanup",
              status: "done",
              archivedAt: at,
              updatedAt: at,
              archivedBy: "user",
            } as BoardTaskView,
          ],
        },
      },
      conversations: {
        version: 1,
        revisions: {},
        sections: {
          list: [
            {
              id: "c-arch",
              name: "Old chat",
              kind: "group",
              archived: true,
              projectId: null,
              stewardId: "ada",
              participants: [],
              unread: 0,
              updatedAt: at,
              lastMessageAt: at,
              preview: "",
            },
          ],
        },
      },
    },
  }));

  host.call = ((target: string, action: string, args?: unknown) => {
    const op = `${target}.${action}`;
    calls.update((all) => [...all, `${op}${JSON.stringify(args)}`]);
    if (op === "tasks.delete") {
      controls.set(false);
      setTimeout(() => controls.set(true), 300);
    }
    return new Promise((resolve, reject) => {
      queue.push({ op, resolve, reject });
    });
  }) as typeof host.call;

  function settle(ok: boolean) {
    const next = queue.shift();
    if (!next) return;
    if (ok) {
      next.resolve(
        (next.op === "tasks.delete" ? { taskId: "t-arch" } : {}) as never,
      );
      return;
    }
    next.reject(
      new Error(
        next.op === "providers.setPrivateNetwork"
          ? "invalid_private_network: port 10.0.0.1:99999"
          : "Host said no",
      ),
    );
  }

  const rows = () =>
    `rows: task=${host.list<BoardTaskView>("tasks", "archived")[0]?.archivedAt === at ? "archived" : "restoring"} chat=${host.conversations()[0]?.archived ? "archived" : "restoring"}`;

  return (
    <Host.Provider value={host}>
      <EtaQueryProvider host={host}>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
            {[
              "none",
              "tasks-legacy",
              "tasks-next",
              "network-legacy",
              "network-next",
              "archive-legacy",
              "archive-next",
            ].map((name) => (
              <Button label={`show ${name}`} onPress={() => view.set(name)} />
            ))}
          </View>
          <Text>{`calls: ${calls().join(" ; ")}`}</Text>
          <Text>{`banner: ${host.error()}`}</Text>
          <Text>{`toasts: ${activeToasts()
            .map((toast) => toast.title)
            .join("|")}`}</Text>
          <Text>{rows()}</Text>
          <View style={{ flex: 1, minHeight: 0 }}>
            <If when={view() === "tasks-legacy"}>
              <TaskSettings />
            </If>
            <If when={view() === "tasks-next"}>
              <TasksSection />
            </If>
            <If when={view() === "network-legacy"}>
              <NetworkSettings />
            </If>
            <If when={view() === "network-next"}>
              <NetworkSection />
            </If>
            <If when={view() === "archive-legacy"}>
              <ArchiveSettings />
            </If>
            <If when={view() === "archive-next"}>
              <ArchivedSection />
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
