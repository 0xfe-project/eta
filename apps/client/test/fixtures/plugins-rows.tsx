import type { PluginView } from "@eta/client-contracts";
import { mount, View } from "nsh";
import { Plugins } from "../../src/pages/plugins/plugins";
import { createHost, Host } from "../../src/services/host";

/**
 * One plugin with two servers, and two rows of each kind: the environment variables of a stdio
 * server and the request headers of a remote one. Two rows of the same kind are two controls, and
 * each says which row it belongs to.
 */
const plugin: PluginView = {
  name: "rows-plugin",
  version: "1.0.0",
  description: "d",
  source: { kind: "local", path: "/p/rows-plugin" },
  enabled: true,
  state: "ready",
  problem: null,
  reports: [],
  skills: [],
  servers: [
    {
      name: "local",
      transport: "stdio",
      command: ["node", "server.js"],
      env: ["API_KEY", "REGION"],
      headers: [],
      plainHttp: false,
      problem: null,
    },
    {
      name: "remote",
      transport: "streamable-http",
      url: "https://example.com/mcp",
      env: [],
      headers: ["Authorization", "X-Api-Key"],
      plainHttp: true,
      problem: null,
    },
  ],
  requires: [],
  machines: [],
  fields: [],
  headers: [
    {
      server: "remote",
      name: "Authorization",
      secret: true,
      value: null,
      plainOk: false,
      blocked: null,
    },
    {
      server: "remote",
      name: "X-Api-Key",
      secret: true,
      value: null,
      plainOk: false,
      blocked: null,
    },
  ],
  env: [
    { server: "local", name: "API_KEY", secret: true, value: null },
    { server: "local", name: "REGION", secret: false, value: "eu" },
  ],
  agents: [],
  bundledAgents: [],
};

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
  const stub = Object.assign(host, {
    call: async (_target: string, _method: string, _args: unknown) => undefined,
    action: async <T,>(run: () => Promise<T>) => await run(),
  });
  return (
    <Host.Provider value={stub}>
      <View style={{ flex: 1 }}>
        <Plugins onSettings={() => {}} layout="desktop" />
      </View>
    </Host.Provider>
  );
}
mount(() => <Fixture />);
