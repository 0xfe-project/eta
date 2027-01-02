import type {
  ComposioToolkit,
  MachineView,
  PluginView,
  SkillSummary,
} from "@eta/client-contracts";
import { host as nshHost, mount, signal, Text, View } from "nsh";
import { EtaQueryProvider } from "../../src/api/eta-query";
import { NotificationHost } from "../../src/components/notifications";
import { PluginsPage } from "../../src/next/pages/plugins";
import { NextAgentPluginSetup } from "../../src/next/pages/settings/agent-plugin-setup";
import { createHost, Host } from "../../src/services/host";
import { palette, Palette } from "../../src/shared/theme";
import { activeToasts } from "../../src/shared/toast-store";

const base = (name: string, patch: Partial<PluginView>): PluginView => ({
  name,
  version: "1.0.0",
  description: "d",
  source: { kind: "local", path: `/p/${name}` },
  enabled: true,
  state: "ready",
  problem: null,
  reports: [],
  skills: [],
  servers: [],
  requires: [],
  machines: [],
  fields: [],
  env: [],
  headers: [],
  agents: [],
  ...patch,
});

const git = (name: string) =>
  base(name, {
    source: {
      kind: "git",
      repo: `https://example.com/${name}.git`,
      path: "",
      rev: "main",
      sha: "a".repeat(40),
    },
  });

const remote = {
  name: "api",
  transport: "streamable-http" as const,
  url: "https://example.com/mcp",
  env: [],
  headers: [],
  plainHttp: false,
  problem: null,
};

const field = {
  name: "api",
  type: "string" as const,
  title: "Api key",
  description: "",
  agent: "none" as const,
  required: true,
  secret: false,
  set: false,
  value: null,
  level: "none" as const,
  levels: ["none" as const, "value" as const],
  issue: null,
};

const plugins: PluginView[] = [
  git("one-git"),
  git("two-git"),
  base("remote-plugin", { servers: [{ ...remote, login: "needs_login" }] }),
  base("signed-plugin", { servers: [{ ...remote, login: "signed_in" }] }),
  base("cursor-plugin", {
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
  base("env-plugin", {
    state: "needs_config",
    servers: [
      {
        name: "std",
        transport: "stdio",
        command: ["node"],
        env: ["TOKEN"],
        missingEnv: ["TOKEN"],
        headers: [],
        plainHttp: false,
        problem: null,
      },
    ],
  }),
  base("field-plugin", {
    fields: [field],
    skills: [{ name: "plugin-skill", description: "From a plugin" }],
  }),
];

const entry = (name: string) => ({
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
  source: A,
  sourceName: "Alpha",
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
const A = "http://a.test/c.json";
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
  source(A, "Alpha", [entry("alpha-one"), entry("alpha-two")]),
  {
    ...source("composio", "Composio", []),
    toolkits: [
      toolkit("exa", "Exa", "none"),
      toolkit("notion", "Notion", "oauth"),
      toolkit("gmail", "Gmail", "oauth"),
      toolkit("hn", "Hacker News", "none"),
    ],
  },
];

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

const skillTarget = {
  machineId: "m1",
  home: "/home/u",
  scope: "personal" as const,
};

const skill: SkillSummary = {
  path: "/home/u/.agents/skills/notes/SKILL.md",
  name: "notes",
  description: "Take notes",
  kind: "file",
  size: 1,
  writable: true,
  diagnostics: [],
};

let skillText = "---\nname: notes\ndescription: Take notes\n---\n\n# Notes\n";

interface Args {
  mode?: string;
  source?: string;
  name?: string;
  input?: { skill?: string; path?: string };
}

let holdComposioPlugins = false;
let needsSetup = false;
let notionConnected = false;

function answer(op: string, args: Args): unknown {
  switch (op) {
    case "plugins.marketCatalog": {
      if (args.mode === "cached") {
        return { proxy: "", sources: parts };
      }
      return {
        proxy: "",
        sources: parts.filter((one) => one.source.url === args.source),
      };
    }
    case "plugins.marketPreview":
    case "plugins.previewGit":
      return {
        ...preview(args.name ?? "from-git"),
        fields: needsSetup ? [field] : [],
      };
    case "plugins.add":
      return { name: "from-git" };
    case "plugins.composioAdd":
    case "plugins.composioDisconnect":
      return { status: "ready" };
    case "plugins.composioLink":
      return { redirectUrl: "https://connect.test/x" };
    case "plugins.loginServer":
      return { authorizationUrl: "https://login.test/authorize" };
    case "plugins.configure":
      return { name: args.name, state: "ready", issues: [] };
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
      return {
        status: "ready",
        slugs: notionConnected ? ["gmail", "notion"] : ["gmail"],
      };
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
    case "skills.list":
      return {
        target: skillTarget,
        result: {
          root: "/home/u/.agents/skills",
          exists: true,
          entries: [skill],
          next: null,
        },
      };
    case "skills.open":
      return {
        target: skillTarget,
        result: {
          detail: "d1",
          path: skill.path,
          writable: true,
          diagnostics: [],
        },
      };
    case "skills.directory":
      return { target: skillTarget, result: { entries: [], next: null } };
    case "skills.read":
      return {
        target: skillTarget,
        result: {
          kind: "text",
          path: "SKILL.md",
          text: skillText,
          version: "v1",
          size: skillText.length,
          diagnostics: [],
        },
      };
    case "skills.planDelete":
      return {
        target: skillTarget,
        result: { version: "v1", files: ["SKILL.md"], directories: [] },
      };
    case "skills.create":
      return {
        target: skillTarget,
        result: {
          path: `/home/u/.agents/skills/${args.input?.skill}/SKILL.md`,
          version: "v1",
          diagnostics: [],
        },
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
  "plugins.cursorLoginStatus",
  "skills.list",
  "skills.open",
  "skills.directory",
  "skills.read",
  "skills.close",
  "skills.planDelete",
]);

interface Pending {
  op: string;
  args: Args;
  resolve: (value: never) => void;
  reject: (error: Error) => void;
}

const machine = {
  id: "m1",
  name: "Desk",
  kind: "primary",
  home: "/home/u",
  status: "online",
} as unknown as MachineView;

function Fixture() {
  const host = createHost();
  host.address.set({ origin: "http://127.0.0.1:4242" });
  const view = signal("none");
  const calls = signal<string[]>([]);
  const reads = signal<string[]>([]);
  const queue: Pending[] = [];

  const section = (value: unknown) => ({
    version: 1,
    revisions: {},
    sections: value as Record<string, unknown>,
  });

  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: [
      "plugins.marketClearCache",
      "plugins.setLevel",
      "plugins.setEnv",
      "plugins.setTokenHeader",
      "skills.list",
    ],
    targets: {
      ...state.targets,
      plugins: section({ list: plugins, audit: [] }),
      machines: section({ list: [machine] }),
    },
  }));

  host.call = ((target: string, action: string, args?: Args) => {
    const op = `${target}.${action}`;
    const line = `${action}${JSON.stringify(args)}`;
    if (
      immediate.has(op) &&
      !(holdComposioPlugins && op === "plugins.composioPlugins")
    ) {
      reads.update((all) => [...all, action]);
      return Promise.resolve(answer(op, args ?? {}));
    }
    calls.update((all) => [...all, line]);
    return new Promise((resolve, reject) => {
      queue.push({ op, args: args ?? {}, resolve, reject });
    });
  }) as typeof host.call;

  nshHost.on("resolve", () => {
    const next = queue.shift();
    next?.resolve(answer(next.op, next.args) as never);
  });
  nshHost.on("resolve-missing-key", () => {
    queue.shift()?.resolve({ status: "needs_key" } as never);
  });
  nshHost.on("refuse", () => {
    queue.shift()?.reject(new Error("Host said no"));
  });
  nshHost.on("refuse-no-login", () => {
    queue.shift()?.reject(new Error("composio_no_managed_login: notion"));
  });
  nshHost.on("needs-setup", () => {
    needsSetup = true;
  });
  nshHost.on("notion-connected", () => {
    notionConnected = true;
  });
  nshHost.on("hold-composio-plugins", () => {
    holdComposioPlugins = true;
  });
  nshHost.on("invalid-skill-yaml", () => {
    skillText =
      "---\nname: notes\nlicense: MIT\nallowed-tools: [read_file\n---\n\n# Notes\n";
  });
  for (const name of ["none", "installed", "market", "skills", "setup"])
    nshHost.on(`show-${name}`, () => view.set(name));

  return (
    <Host.Provider value={host}>
      <EtaQueryProvider host={host}>
        <Palette.Provider value={() => palette("light")}>
          <View style={{ flex: 1 }}>
            <Text>{`calls: ${calls().join(" ; ")}`}</Text>
            <Text>{`reads: ${reads().join(" ")}`}</Text>
            <Text>{`banner: ${host.error()}`}</Text>
            <Text>{`toasts: ${activeToasts()
              .map((toast) => toast.title)
              .join("|")}`}</Text>
            <View style={{ flex: 1, minHeight: 0 }}>
              <If when={view() === "installed"}>
                <PluginsPage onSettings={() => {}} />
              </If>
              <If when={view() === "market"}>
                <PluginsPage mode="market" onSettings={() => {}} />
              </If>
              <If when={view() === "skills"}>
                <PluginsPage initialScene="skills" onSettings={() => {}} />
              </If>
              <If when={view() === "setup"}>
                <NextAgentPluginSetup item={plugins[6]!} onClose={() => {}} />
              </If>
            </View>
            <NotificationHost />
          </View>
        </Palette.Provider>
      </EtaQueryProvider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
