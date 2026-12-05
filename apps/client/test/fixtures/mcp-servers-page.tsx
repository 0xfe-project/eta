import type {
  MachineView,
  McpFileView,
  McpServerView,
  ProjectView,
} from "@eta/client-contracts";
import { mount, signal, Text, View, windowSize } from "nsh";
import { Settings } from "../../src/pages/settings/settings";
import { createHost, Host } from "../../src/services/host";

// The scripted host under Settings › MCP servers, which keeps ~/.eta/mcp.json and a project's
// .mcp.json in memory and answers `mcp.servers` / `mcp.saveServer` / `mcp.deleteServer` the way
// the real one does:
// - "studio" is the primary; its projects are "app" (writable) and "remote" (on the daemon
//   gpu-box, so the host would refuse it and the form does not offer it).
// - The global file holds `fake-server` (a command), the project file holds `app-server` (a url).
// - `saveServer` without `previousName` replaces the entry of the same name; with one it renames
//   that entry. A name with no transport, or a `plugin:` prefix, is refused.
// Every call is written on the page as `target.action args`, where the tests read it back.
// `mountMcpPage` mounts it; the entry fixtures decide whose servers the host starts with.

const now = Date.now();

const machine = (
  id: string,
  name: string,
  kind: MachineView["kind"],
  status: MachineView["status"],
): MachineView => ({
  id,
  name,
  kind,
  status,
  fingerprint: null,
  home: null,
  os: "linux",
  maxActiveRuns: 2,
  createdAt: now,
  lastSeenAt: now,
  version: null,
  platform: "linux-x64",
  install: null,
  protocol: null,
  updateError: null,
  tailnetNode: null,
  build: null,
});

const machines = [
  machine("m-studio", "studio", "primary", "online"),
  machine("m-gpu", "gpu-box", "daemon", "online"),
];

const projects: ProjectView[] = [
  {
    id: "p-app",
    machineId: "m-studio",
    path: "/home/user/app",
    display: "~/app",
    name: "app",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: "p-remote",
    machineId: "m-gpu",
    path: "/home/user/remote",
    display: "~/remote",
    name: "remote",
    kind: "project",
    ownerAgentId: null,
    archived: false,
    createdAt: now,
    updatedAt: now,
  },
];

const files: Record<string, McpFileView> = {
  global: {
    path: "/home/user/.eta/mcp.json",
    servers: [{ name: "fake-server", command: "fake-mcp", args: ["--stdio"] }],
  },
  "p-app": {
    path: "/home/user/app/.mcp.json",
    servers: [{ name: "app-server", url: "https://app.example.com/mcp" }],
  },
};

/** The stored file a scope names, creating it when no server was saved there yet. */
const fileOf = (scope: unknown): McpFileView => {
  const kind = (scope as { kind?: string } | undefined)?.kind;
  const id =
    kind === "project"
      ? ((scope as { projectId?: string } | undefined)?.projectId ?? "")
      : "global";
  return (files[id] ??= { path: `/${id}/.mcp.json`, servers: [] });
};

const serversOf = (scope: unknown): McpFileView => {
  // A copy: the form re-reads after every save, and only a new value redraws it.
  const file = fileOf(scope);
  return { path: file.path, servers: [...file.servers] };
};

const list = (): McpServerView[] => [
  {
    agentId: "a-one",
    agentName: "Agent One",
    server: "plugin-only",
    source: "plugin:tools",
    transport: "http",
    lifecycle: "lazy",
    state: "not-connected",
    toolCount: 0,
    error: null,
    auth: "none",
    overriddenBy: null,
    overrides: null,
  },
  {
    agentId: "a-one",
    agentName: "Agent One",
    server: "fake-server",
    source: "~/.eta/mcp.json",
    transport: "stdio",
    lifecycle: "lazy",
    state: "not-connected",
    toolCount: 0,
    error: null,
    auth: "none",
    overriddenBy: null,
    overrides: null,
  },
];

/** What the mounted page starts with: this host's servers, or none for an empty page. */
export function mountMcpPage(opts?: { servers?: McpServerView[] }) {
  const start = opts?.servers ?? list();
  function Fixture() {
    const host = createHost();
    const calls = signal<string[]>([]);
    const publish = () =>
      host.state.update((prev) => ({
        ...prev,
        targets: {
          ...prev.targets,
          mcp: { version: 1, revisions: {}, sections: { list: start } },
          machines: { version: 1, revisions: {}, sections: { list: machines } },
          projects: { version: 1, revisions: {}, sections: { list: projects } },
        },
      }));
    host.state.update((prev) => ({
      ...prev,
      status: "open",
      ops: [
        "mcp.connect",
        "mcp.reconnect",
        "mcp.login",
        "mcp.logout",
        "mcp.servers",
        "mcp.saveServer",
        "mcp.deleteServer",
      ],
      targets: {},
    }));
    publish();
    host.call = async <T,>(target: string, action: string, args?: unknown) => {
      calls.update((record) => [
        ...record,
        `${target}.${action} ${JSON.stringify(args ?? {})}`,
      ]);
      if (target !== "mcp") return {} as T;
      const given = (args ?? {}) as {
        scope?: unknown;
        server?: { name?: unknown; command?: unknown; url?: unknown };
        previousName?: string;
        name?: string;
      };
      if (action === "servers") return serversOf(given.scope) as T;
      const file = fileOf(given.scope);
      if (action === "saveServer") {
        const server = given.server ?? {};
        const name = typeof server.name === "string" ? server.name.trim() : "";
        if (name === "") throw new Error("the name is empty");
        if (
          typeof server.command !== "string" &&
          typeof server.url !== "string"
        )
          throw new Error('a server needs a "url" or a "command"');
        if (
          typeof server.command === "string" &&
          typeof server.url === "string"
        )
          throw new Error(
            'a server is reached by a "url" or started by a "command", not both',
          );
        if (name.startsWith("plugin:"))
          throw new Error('the name cannot start with "plugin:"');
        const previous = given.previousName;
        file.servers = [
          ...file.servers.filter(
            (item) => item.name !== name && item.name !== previous,
          ),
          server as McpFileView["servers"][number],
        ];
        return { path: file.path } as T;
      }
      if (action === "deleteServer") {
        const name = given.name ?? "";
        if (!file.servers.some((item) => item.name === name))
          throw new Error(`There is no server named ${JSON.stringify(name)}.`);
        file.servers = file.servers.filter((item) => item.name !== name);
        return { path: file.path } as T;
      }
      return {} as T;
    };
    const width = windowSize().width;
    const noop = () => {};
    return (
      <Host.Provider value={host}>
        <View style={{ flex: 1 }}>
          <Settings
            initial="MCP servers"
            layout={width < 600 ? "phone" : width < 1200 ? "tablet" : "desktop"}
            theme="light"
            chatWidth="standard"
            chatRail
            paletteId="default"
            flavor="mocha"
            onTheme={noop}
            onPalette={noop}
            onFlavor={noop}
            onChatWidth={noop}
            onChatRail={noop}
            onFonts={noop}
            onConnect={noop}
            onTask={noop}
            onClose={noop}
          />
          <View accessibilityLabel="Calls">
            <Each of={calls()}>{(call) => <Text>{call()}</Text>}</Each>
          </View>
        </View>
      </Host.Provider>
    );
  }
  mount(Fixture);
}
