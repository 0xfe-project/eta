import type {
  ComposioToolkit,
  MarketCatalog,
  MarketSettings,
  PluginView,
} from "@eta/client-contracts";
import { host as nshHost, mount, signal, Text, View } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { NotificationHost } from "../../src/components/notifications";
import { Market } from "../../src/pages/plugins/market";
import { Plugins } from "../../src/pages/plugins/plugins";
import { PluginSettings } from "../../src/pages/settings/plugins";
import { createHost, Host } from "../../src/services/host";
import { activeToasts } from "../../src/shared/toast-store";

const git = (name: string): PluginView => ({
  name,
  version: "1.0.0",
  description: "d",
  source: {
    kind: "git",
    repo: `https://example.com/${name}.git`,
    path: "",
    rev: "main",
    sha: "a".repeat(40),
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
});

const remote = {
  name: "fc",
  transport: "streamable-http" as const,
  url: "https://example.com/mcp",
  env: [],
  headers: [],
  plainHttp: false,
  problem: null,
};

const local = (name: string, patch: Partial<PluginView>): PluginView => ({
  ...git(name),
  source: { kind: "local", path: `/p/${name}` },
  ...patch,
});

const plugins: PluginView[] = [
  git("one-git"),
  git("two-git"),
  local("remote-plugin", { servers: [{ ...remote, login: "needs_login" }] }),
  local("signed-plugin", { servers: [{ ...remote, login: "signed_in" }] }),
  local("cursor-plugin", {
    servers: [
      {
        ...remote,
        name: "drive",
        url: "https://api.cursor.com/rest-mcp/google-drive/mcp",
        login: "needs_login",
        cursorServer: true,
        cursorSignedIn: false,
      },
    ],
  }),
  local("need-plugin", {
    state: "needs_config",
    env: [],
    servers: [
      {
        name: "std",
        transport: "stdio",
        command: ["node"],
        env: ["TOKEN"],
        missingEnv: ["TOKEN"],
        headers: [],
        problem: null,
      } as unknown as PluginView["servers"][number],
    ],
    fields: [
      {
        name: "api",
        type: "string",
        title: "Api key",
        required: true,
        secret: true,
        set: false,
        value: null,
        level: "none",
        levels: ["none", "value"],
        issue: null,
      },
    ],
  } as unknown as Partial<PluginView>),
];

const A = "http://a.test/c.json";
const B = "http://b.test/c.json";
const entry = (name: string, source: string) => ({
  name,
  description: "d",
  author: "t",
  version: "1.0.0",
  repo: "",
  path: "",
  rev: null,
  homepage: null,
  requires: [],
  installed: "no" as const,
  unsupported: null,
  source,
  sourceName: "S",
});
const toolkit = (
  slug: string,
  name: string,
  auth: ComposioToolkit["auth"],
): ComposioToolkit => ({
  kind: "composio",
  slug,
  name,
  description: "d",
  auth,
  authSchemes: [],
  managed: true,
  categories: [],
  logo: null,
  appUrl: null,
  toolsCount: 1,
  source: "composio",
  sourceName: "Composio",
});
const source = (
  url: string,
  name: string,
  entries: ReturnType<typeof entry>[],
) => ({
  source: { url, name, enabled: true },
  entries,
  rejected: [],
  error: null,
  updatedAt: 1_700_000_000_000,
});
const parts = [
  source(A, "Alpha", [entry("alpha-one", A), entry("alpha-two", A)]),
  source(B, "Beta", [entry("beta-one", B)]),
  {
    ...source("composio", "Composio", []),
    toolkits: [
      toolkit("exa", "Exa", "none"),
      toolkit("gmail", "Gmail", "oauth"),
    ],
  },
];

const marketSettings: MarketSettings = {
  sources: [
    { name: "Cursor", url: A, enabled: true },
    { name: "Composio", url: "composio", enabled: true, kind: "composio" },
  ],
  proxy: "",
};

const preview = (name: string) => ({
  name,
  repo: "r",
  path: "p",
  sha: "b".repeat(40),
  requires: [],
  skills: [],
  servers: [],
  fields: [],
  layout: null,
  reports: [],
  proxy: null,
});

interface Args {
  mode?: string;
  source?: string;
  name?: string;
  slugs?: string[];
}

function answer(op: string, args: Args): unknown {
  switch (op) {
    case "plugins.marketCatalog": {
      if (args.mode === "cached") return { proxy: "", sources: parts };
      return {
        proxy: "",
        sources: parts.filter((one) => one.source.url === args.source),
      } satisfies MarketCatalog;
    }
    case "plugins.marketPreview":
      return preview(args.name ?? "");
    case "plugins.marketSettings":
    case "plugins.marketAddSource":
    case "plugins.marketRemoveSource":
    case "plugins.marketSetSourceEnabled":
    case "plugins.marketSetProxy":
      return marketSettings;
    case "plugins.composioSetKey":
      return { hasKey: true };
    case "plugins.composioClearKey":
      return { hasKey: false };
    case "plugins.composioAdd":
    case "plugins.composioDisconnect":
      return { status: "ready" };
    case "plugins.composioLink":
      return { redirectUrl: "https://connect.test/x" };
    case "plugins.loginServer":
      return { authorizationUrl: "https://login.test/authorize" };
    case "plugins.configure":
      return { name: "need-plugin", state: "ready", issues: [] };
    case "plugins.testServer":
      return {
        status: "ok",
        message: "",
        ms: 1,
        serverName: "fake",
        serverVersion: "1",
        tools: [],
        toolCount: 0,
      };
    case "plugins.cursorLoginStart":
      return { id: "c1", url: "https://cursor.test/login" };
    case "plugins.cursorLoginStatus":
      return { state: "done" };
    case "plugins.composioConnected":
      return { status: "ready", slugs: ["gmail"] };
    case "plugins.composioAdded":
      return { slugs: ["hn"] };
    case "plugins.composioStatus":
      return { hasKey: true, enabled: true };
    case "plugins.composioToolkits":
      return {
        toolkits: [
          { slug: "gmail", name: "Gmail", description: "d" },
          { slug: "hn", name: "Hacker News", description: "d" },
        ],
      };
    case "plugins.composioPlugins":
      return {
        plugins: [
          {
            slug: "gmail",
            name: "@composio/gmail",
            state: "ready",
            enabled: true,
          },
        ],
      };
    default:
      return {};
  }
}

const immediate = new Set([
  "plugins.composioConnected",
  "plugins.composioAdded",
  "plugins.composioStatus",
  "plugins.composioToolkits",
  "plugins.composioPlugins",
  "plugins.logo",
  "plugins.logosCached",
]);

interface Pending {
  op: string;
  args: Args;
  resolve: (value: never) => void;
  reject: (error: Error) => void;
}

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://127.0.0.1:4242" });
  const view = signal("none");
  const calls = signal<string[]>([]);
  const opened = signal<string[]>([]);
  const queue: Pending[] = [];

  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: ["plugins.marketClearCache", "plugins.setLevel", "plugins.setEnv"],
    targets: {
      ...state.targets,
      plugins: {
        version: 1,
        revisions: {},
        sections: { list: plugins, audit: [] },
      },
    },
  }));

  host.call = ((target: string, action: string, args?: Args) => {
    const op = `${target}.${action}`;
    if (immediate.has(op)) return Promise.resolve(answer(op, args ?? {}));
    calls.update((all) => [...all, `${action}${JSON.stringify(args)}`]);
    return new Promise((resolve, reject) => {
      queue.push({ op, args: args ?? {}, resolve, reject });
    });
  }) as typeof host.call;

  nshHost.on("resolve", () => {
    const next = queue.shift();
    next?.resolve(answer(next.op, next.args) as never);
  });
  nshHost.on("refuse", () => {
    queue.shift()?.reject(new Error("Host said no"));
  });
  const saveEnv = (plain: string) =>
    host.state.update((state) => ({
      ...state,
      targets: {
        ...state.targets,
        plugins: {
          version: (state.targets.plugins?.version ?? 0) + 1,
          revisions: {},
          sections: {
            list: plugins.map((item) =>
              item.name === "need-plugin"
                ? {
                    ...item,
                    env: [
                      {
                        server: "std",
                        name: "KEEP",
                        secret: true,
                        value: null,
                      },
                      {
                        server: "std",
                        name: "PLAIN",
                        secret: false,
                        value: plain,
                      },
                      {
                        server: "other",
                        name: "ELSE",
                        secret: false,
                        value: "e",
                      },
                    ],
                  }
                : item,
            ),
            audit: [],
          },
        },
      },
    }));
  nshHost.on("saved-env", () => saveEnv("p"));
  nshHost.on("edited-elsewhere", () => saveEnv("p2"));
  for (const name of ["none", "market", "plugins", "settings"])
    nshHost.on(`show-${name}`, () => view.set(name));

  const open = async (url: string) => {
    opened.update((all) => [...all, url]);
  };

  return (
    <Host.Provider value={host}>
      <EtaQueryProvider host={host}>
        <View style={{ flex: 1 }}>
          <Text>{`calls: ${calls().join(" ; ")}`}</Text>
          <Text>{`banner: ${host.error()}`}</Text>
          <Text>{`toasts: ${activeToasts()
            .map((toast) => toast.title)
            .join("|")}`}</Text>
          <Text>{`opened: ${opened().join(" ")}`}</Text>
          <View style={{ flex: 1, minHeight: 0 }}>
            <If when={view() === "market"}>
              <Market
                layout="desktop"
                tabs={() => <Text>tabs</Text>}
                onSettings={() => {}}
                open={open}
              />
            </If>
            <If when={view() === "plugins"}>
              <Plugins layout="desktop" onSettings={() => {}} open={open} />
            </If>
            <If when={view() === "settings"}>
              <PluginSettings />
            </If>
          </View>
          <NotificationHost />
        </View>
      </EtaQueryProvider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
