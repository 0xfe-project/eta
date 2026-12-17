import type {
  AgentRuntimeInfo,
  MachineView,
  ProvidersView,
} from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { createSavedHosts, SavedHosts } from "../../src/app/saved-hosts";
import { NextSettingsPage } from "../../src/next/pages/settings";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";

interface DeferredCall {
  resolve: (value: { runtimes: AgentRuntimeInfo[] }) => void;
  reject: (reason?: unknown) => void;
}

function Fixture() {
  const host = createHost();
  const savedHosts = createSavedHosts({ syncLegacy: false });
  const rpcLog: { machineId: string | null; fresh: boolean }[] = [];
  const rpcSummary = signal("rpc:[]");
  const stormTriggered = signal(false);
  const pending = new Map<string, DeferredCall[]>();

  const list = <T,>(items: T[]) => ({
    sections: { list: items },
    revisions: {},
    version: 0,
  });

  const initialMachines: MachineView[] = [
    {
      id: "mac-1",
      name: "mac-studio",
      kind: "primary",
      status: "online",
      platform: "darwin/arm64",
    } as MachineView,
    {
      id: "linux-1",
      name: "linux-dev-box",
      kind: "daemon",
      status: "online",
      platform: "linux/x64",
    } as MachineView,
    {
      id: "win-1",
      name: "win-worker",
      kind: "daemon",
      status: "offline",
      platform: "win32/x64",
    } as MachineView,
  ];

  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: ["agents.runtimes"],
    targets: {
      ...s.targets,
      agents: list([]),
      plugins: list([]),
      machines: list(initialMachines),
      providers: {
        sections: {
          config: {
            revision: "rev-1",
            providers: [],
            privateNetwork: { loopback: true, allow: [], invalid: [] },
          } satisfies ProvidersView,
        },
        revisions: {},
        version: 0,
      },
      acp: { sections: { machines: {} }, revisions: {}, version: 0 },
      mcp: list([]),
      channels: list([]),
      tasks: {
        sections: { list: [], archived: [] },
        revisions: {},
        version: 0,
      },
      conversations: list([]),
      projects: list([]),
      memory: { sections: {}, revisions: {}, version: 0 },
    },
  }));

  host.call = ((target: string, action: string, args: unknown) => {
    if (target === "agents" && action === "runtimes") {
      const a = (args ?? {}) as { machineId?: string; fresh?: boolean };
      const key = `${a.machineId ?? "primary"}:${a.fresh ? "fresh" : "initial"}`;
      rpcLog.push({ machineId: a.machineId ?? null, fresh: Boolean(a.fresh) });
      queueMicrotask(() => {
        rpcSummary.set(`rpc:${JSON.stringify(rpcLog)}`);
        if (rpcLog.length > 25) stormTriggered.set(true);
      });
      if (rpcLog.length > 25) {
        return Promise.reject(new Error("Runaway RPC storm detected"));
      }
      return new Promise<{ runtimes: AgentRuntimeInfo[] }>(
        (resolve, reject) => {
          const listForKey = pending.get(key) ?? [];
          listForKey.push({ resolve, reject });
          pending.set(key, listForKey);
        },
      );
    }
    return Promise.resolve({});
  }) as typeof host.call;

  function resolveKey(key: string, runtimes: AgentRuntimeInfo[]) {
    const queue = pending.get(key);
    const next = queue?.shift();
    if (next) next.resolve({ runtimes });
  }

  function bringWinOnline() {
    host.state.update((s) => ({
      ...s,
      targets: {
        ...s.targets,
        machines: list(
          initialMachines.map((m) =>
            m.id === "win-1" ? ({ ...m, status: "online" } as MachineView) : m,
          ),
        ),
      },
    }));
  }

  return (
    <Host.Provider value={host}>
      <SavedHosts.Provider value={savedHosts}>
        <Palette.Provider value={() => palette("light")}>
          <View style={{ flex: 1, minHeight: 0 }}>
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                gap: 8,
                padding: 6,
              }}
            >
              <Text
                testID="resolve-mac-1"
                role="button"
                onPress={() =>
                  resolveKey("primary:initial", [
                    {
                      id: "claude",
                      label: "Claude Code",
                      status: "available",
                      version: "2.1.4",
                      detail: "",
                      models: [{ id: "sonnet", name: "Sonnet" }],
                    } as AgentRuntimeInfo,
                  ])
                }
              >
                Resolve mac-1
              </Text>
              <Text
                testID="resolve-linux-1"
                role="button"
                onPress={() =>
                  resolveKey("linux-1:initial", [
                    {
                      id: "codex",
                      label: "Codex",
                      status: "unauthenticated",
                      version: "0.9.0",
                      detail: "Sign in required",
                      models: [],
                    } as AgentRuntimeInfo,
                  ])
                }
              >
                Resolve linux-1
              </Text>
              <Text
                testID="resolve-refresh"
                role="button"
                onPress={() =>
                  resolveKey("primary:fresh", [
                    {
                      id: "claude",
                      label: "Claude Code",
                      status: "available",
                      version: "2.1.5",
                      detail: "",
                      models: [{ id: "sonnet", name: "Sonnet" }],
                    } as AgentRuntimeInfo,
                  ])
                }
              >
                Resolve refresh
              </Text>
              <Text
                testID="bring-win-online"
                role="button"
                onPress={bringWinOnline}
              >
                Bring win online
              </Text>
              <Text
                testID="resolve-win-1"
                role="button"
                onPress={() =>
                  resolveKey("win-1:initial", [
                    {
                      id: "pi",
                      label: "Pi",
                      status: "available",
                      version: "1.2.0",
                      detail: "",
                      models: [],
                    } as AgentRuntimeInfo,
                  ])
                }
              >
                Resolve win-1
              </Text>
              <Text testID="rpc-summary">{rpcSummary()}</Text>
              <Text>{`storm:${String(stormTriggered())}`}</Text>
            </View>
            <NextSettingsPage
              theme="light"
              onTheme={() => {}}
              paletteId="default"
              onPalette={() => {}}
              flavor="mocha"
              onFlavor={() => {}}
              chatWidth="standard"
              onChatWidth={() => {}}
              chatRail={true}
              onChatRail={() => {}}
              onFonts={() => {}}
              uiVersion="colorful"
              onUiVersion={() => {}}
              iconVariant="colorful"
              onIconVariant={() => {}}
              onConnect={() => {}}
              onBack={() => {}}
            />
          </View>
        </Palette.Provider>
      </SavedHosts.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
