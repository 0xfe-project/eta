import type { PluginView } from "@eta/client-contracts";
import { mount, View } from "nsh";
import { Button, Label, row } from "../../src/components";
import { space } from "../../src/components/tokens";
import { Plugins } from "../../src/pages/plugins/plugins";
import { createHost, Host } from "../../src/services/host";

const plugin: PluginView = {
  name: "git-plugin",
  version: "1.0.0",
  description: "d",
  source: {
    kind: "git",
    repo: "acme/tools",
    rev: "main",
    path: "",
    sha: "0123456789abcdef0123456789abcdef01234567",
  },
  enabled: true,
  state: "ready",
  problem: null,
  reports: [],
  skills: [],
  servers: [],
  requires: [],
  machines: [],
  fields: [],
  headers: [],
  agents: [],
};

(globalThis as { __pluginUpdateCalls?: string[] }).__pluginUpdateCalls = [];

function Fixture() {
  const host = createHost();
  host.state.update((state) => ({
    ...state,
    status: "open",
    targets: {
      ...state.targets,
      plugins: {
        version: 1,
        revisions: {},
        sections: { list: [plugin], audit: [] },
      },
    },
  }));
  const setUpgrade = (running: boolean) => {
    host.upgrade.set(
      running
        ? {
            id: "upgrade-1",
            state: "running",
            phase: "downloading",
            from: "1.0.0",
            startedAt: Date.now(),
            log: [],
          }
        : undefined,
    );
  };
  const stub = Object.assign(host, {
    call: async (_target: string, method: string) => {
      (
        globalThis as { __pluginUpdateCalls?: string[] }
      ).__pluginUpdateCalls?.push(method);
      return undefined;
    },
    action: async <T,>(run: () => Promise<T>) => await run(),
  });
  return (
    <Host.Provider value={stub}>
      <View style={{ flex: 1 }}>
        <View style={{ ...row, gap: space[8], padding: space[8] }}>
          <Button label="Start Host update" onPress={() => setUpgrade(true)} />
          <Button
            label="Finish Host update"
            onPress={() => setUpgrade(false)}
          />
          <Label>
            {`calls:${(globalThis as { __pluginUpdateCalls?: string[] }).__pluginUpdateCalls?.length ?? 0}`}
          </Label>
        </View>
        <Plugins onSettings={() => {}} layout="desktop" />
      </View>
    </Host.Provider>
  );
}
mount(() => <Fixture />);
