import type { MachineView, ProjectView } from "@eta/client-contracts";
import type { Wire } from "@eta/client-contracts/wire";
import type { NextRightTab } from "../../src/next/pages/chat/right-sidebar";
import { mount, signal, Text, View } from "nsh";
import { NextRightSidebar } from "../../src/next/pages/chat/right-sidebar";
import { NextText } from "../../src/next/ui";
import { createHost, Host } from "../../src/services/host";
import { Palette, palette, row } from "../../src/shared/theme";

const project: ProjectView = {
  id: "proj-next-term",
  machineId: "machine-1",
  path: "/tmp/eta-next-term",
  display: "/tmp/eta-next-term",
  name: "eta",
  kind: "project",
  ownerAgentId: null,
  archived: false,
  createdAt: 0,
  updatedAt: 0,
};

function makeMachine(status: MachineView["status"]): MachineView {
  return {
    id: "machine-1",
    kind: "daemon",
    name: "dev-box",
    status,
    fingerprint: null,
    home: "/home/dev",
    os: "linux",
    maxActiveRuns: 4,
    createdAt: 0,
    lastSeenAt: 0,
    version: null,
    platform: null,
    install: null,
    protocol: null,
    updateError: null,
    tailnetNode: null,
    build: null,
  };
}

function Fixture() {
  const host = createHost();
  const dark = signal(false);
  const tab = signal<NextRightTab>("members");
  const listMode = signal<"exitedOnly" | "hasOpen">("exitedOnly");
  const machineStatus = signal<MachineView["status"]>("online");
  const calls = signal<string[]>([]);
  const wireIndex = signal(0);
  const eventUnsubCount = signal(0);
  let openCounter = 0;
  let activeId = "";

  type EventListener = (event: { name: string; data: unknown }) => void;
  const makeWire = (id: number) => {
    const listeners = new Map<string, Set<EventListener>>();
    return {
      id,
      subscribe: () => () => {},
      onEvent(target: string, listener: EventListener) {
        let set = listeners.get(target);
        if (!set) {
          set = new Set();
          listeners.set(target, set);
        }
        set.add(listener);
        return () => {
          eventUnsubCount.update((n) => n + 1);
          set?.delete(listener);
        };
      },
      emit(target: string, name: string, data: unknown) {
        for (const listener of listeners.get(target) ?? []) {
          listener({ name, data });
        }
      },
    };
  };
  let currentWire = makeWire(1);
  let previousWire: ReturnType<typeof makeWire> | undefined;
  wireIndex.set(currentWire.id);
  host.subscriptionWire.set(currentWire as unknown as Wire);

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const syncMachines = (status: MachineView["status"]) => {
    host.state.update((state) => ({
      ...state,
      status: "open",
      ops: [
        "projects.terminalOpen",
        "projects.terminalList",
        "projects.terminalAttach",
        "projects.terminalInput",
        "projects.terminalResize",
      ],
      targets: {
        ...state.targets,
        machines: list([makeMachine(status)]),
        projects: list([project]),
        agents: list([]),
        tasks: list([]),
        artifacts: list([]),
      },
    }));
  };

  syncMachines("online");
  host.address.set({ origin: "http://example.invalid" });
  host.onEvent = (target, listener) =>
    currentWire.onEvent(target, listener as EventListener);

  const emit = (target: string, name: string, data: unknown) => {
    currentWire.emit(target, name, data);
  };

  host.call = (async (_target: string, action: string, args?: unknown) => {
    calls.update((prev) => [...prev, `${action} ${JSON.stringify(args)}`]);
    if (action === "terminalList") {
      if (listMode() === "exitedOnly") {
        return {
          terminals: [
            { terminalId: "term-exited", open: false, code: 0, startedAt: 0 },
          ],
        };
      }
      return {
        terminals: [
          { terminalId: "term-exited", open: false, code: 0, startedAt: 0 },
          { terminalId: "term-open", open: true, code: null, startedAt: 1 },
        ],
      };
    }
    if (action === "terminalOpen") {
      openCounter += 1;
      activeId = `term-fresh-${openCounter}`;
      return { terminalId: activeId };
    }
    if (action === "terminalAttach") {
      const id = (args as { terminalId: string }).terminalId;
      activeId = id;
      return {
        text: `$ `,
        end: 2,
        open: true,
        code: null,
      };
    }
    return undefined;
  }) as typeof host.call;

  const c = () => palette(dark() ? "dark" : "light");

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={c}>
        <View
          style={{
            ...row,
            width: "100%",
            height: "100%",
            backgroundColor: c().canvas,
          }}
        >
          <View style={{ flex: 1, padding: 12, gap: 8 }}>
            <View style={{ ...row, gap: 8 }}>
              <View
                testID="test-mode-open"
                role="button"
                onPress={() => listMode.set("hasOpen")}
              >
                <NextText variant="small">Mode open</NextText>
              </View>
              <View
                testID="test-toggle-dark"
                role="button"
                onPress={() => dark.set(!dark())}
              >
                <NextText variant="small">Toggle dark</NextText>
              </View>
              <View
                testID="test-emit-exit"
                role="button"
                onPress={() => {
                  if (activeId) {
                    emit(`projects.terminals.${activeId}`, "exit", { code: 0 });
                  }
                }}
              >
                <NextText variant="small">Emit exit</NextText>
              </View>
              <View
                testID="test-emit-reattach"
                role="button"
                onPress={() => {
                  if (activeId) {
                    emit(`projects.terminals.${activeId}`, "reattach", null);
                  }
                }}
              >
                <NextText variant="small">Emit reattach</NextText>
              </View>
              <View
                testID="test-rotate-wire"
                role="button"
                onPress={() => {
                  previousWire = currentWire;
                  currentWire = makeWire(currentWire.id + 1);
                  wireIndex.set(currentWire.id);
                  host.subscriptionWire.set(currentWire as unknown as Wire);
                }}
              >
                <NextText variant="small">Rotate wire</NextText>
              </View>
              <View
                testID="test-emit-old-wire-exit"
                role="button"
                onPress={() => {
                  if (activeId && previousWire) {
                    previousWire.emit(
                      `projects.terminals.${activeId}`,
                      "exit",
                      {
                        code: 9,
                      },
                    );
                  }
                }}
              >
                <NextText variant="small">Emit old wire exit</NextText>
              </View>
              <View
                testID="test-toggle-offline"
                role="button"
                onPress={() => {
                  const next =
                    machineStatus() === "online" ? "offline" : "online";
                  machineStatus.set(next);
                  syncMachines(next);
                }}
              >
                <NextText variant="small">Toggle offline</NextText>
              </View>
            </View>
            <Text testID="test-wire-status">{`wire=${wireIndex()} unsub=${eventUnsubCount()}`}</Text>
            <Text testID="test-calls">{calls().join("\n")}</Text>
          </View>
          <NextRightSidebar
            tab={tab()}
            onTabChange={(next) => tab.set(next)}
            conversationId="conv-1"
            conversationName="eta"
            isGroup
            archived={false}
            members={[]}
            tasks={[]}
            artifacts={[]}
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
