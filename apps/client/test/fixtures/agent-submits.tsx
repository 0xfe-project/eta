import type {
  AcpAgentView,
  AcpMachineList,
  AgentRuntimeInfo,
  AgentView,
  ChannelView,
  MachineView,
  ProvidersView,
} from "@eta/client-contracts";
import { WireError } from "@eta/client-contracts/wire";
import { host as nshHost, mount, signal, Storage, Text, View } from "nsh";
import { palette, Palette } from "../../src/components/theme";
import { AgentsSection } from "../../src/next/pages/settings/crud-agents";
import { ChannelsSection } from "../../src/next/pages/settings/crud-channels";
import { ExternalAgentsSection } from "../../src/next/pages/settings/crud-external-agents";
import { RuntimesSection } from "../../src/next/pages/settings/sections-general";
import { NextTemplateGallery } from "../../src/next/pages/templates/template-gallery";
import { Onboard } from "../../src/pages/onboarding";
import { AgentEditor } from "../../src/pages/settings/agents/editor";
import { ChannelForm } from "../../src/pages/settings/channels/channel-form";
import { ChannelSettings } from "../../src/pages/settings/channels/channel-list";
import { ExternalAgentDetail } from "../../src/pages/settings/external-agent";
import { ExternalAgentForm } from "../../src/pages/settings/external-agent-form";
import { createRuntimeListing } from "../../src/pages/settings/runtimes/listing";
import { RuntimeList } from "../../src/pages/settings/runtimes/runtime-list";
import { TemplateGallery } from "../../src/pages/templates/gallery";
import {
  createHost,
  Host,
  isConnectionWireError,
} from "../../src/services/host";
import { activeToasts } from "../../src/shared/toast-store";

// The agent, chat channel, external agent and runtime submits of both skins on a Host that holds
// every submit until the test sends "ok", "fail" or "drop" for the oldest one, or "unwell" to
// answer it with a failed test result. "no-preview" toggles whether the host offers the removal
// preview and "hide" unmounts the screen. Reads of runtime lists answer at once. Storage `screen` picks what is mounted; `closed` counts onClose and
// onCreated / onSaved calls.

const now = Date.now();
const hidden = signal(false);
const calls = signal<string[]>([]);
const closed = signal<string[]>([]);
const waiting: {
  action: string;
  args: Record<string, unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}[] = [];

const machine: MachineView = {
  id: "m-studio",
  kind: "primary",
  name: "studio",
  status: "online",
  fingerprint: null,
  home: "/home/studio",
  os: "linux",
  maxActiveRuns: 2,
  createdAt: now,
  lastSeenAt: now,
  version: "1.0.0",
  platform: "linux-x64",
  install: null,
  protocol: 1,
  updateError: null,
  tailnetNode: null,
  build: null,
};

const ada: AgentView = {
  id: "a-ada",
  name: "Ada",
  instructions: "",
  persona: "",
  runtime: "eta",
  model: "source:model",
  thinkingLevel: null,
  machineId: null,
  plugins: [],
  skippedPlugins: [],
  systemRole: null,
  avatarSeed: "s2",
  avatarSeeds: ["s2", "s1", "s0"],
  home: "/agents/a-ada",
  homeProjectId: "p-ada",
  status: "idle",
  createdAt: now,
  updatedAt: now,
};

const channel = (id: string, name: string): ChannelView => ({
  id,
  platform: "telegram",
  name,
  target: { kind: "captain" },
  language: "en",
  allowedSenders: ["42"],
  senderNames: {},
  unreachableSenders: [],
  mirror: false,
  guilds: false,
  enabled: true,
  tokenSet: true,
  status: "connected",
  lastMessageAt: null,
  lastError: null,
  retryAt: null,
  droppedCount: 0,
  createdAt: 0,
  updatedAt: 0,
});

const external = (id: string, label: string): AcpAgentView => ({
  id,
  label,
  command: `${id}-acp`,
  args: [],
  env: {},
  runtime: `acp.${id}`,
  status: "available",
});

const acpList: AcpMachineList = {
  agents: [external("fake", "Fake Agent"), external("other", "Other Agent")],
};

const runtime = (
  id: AgentRuntimeInfo["id"],
  label: string,
): AgentRuntimeInfo => ({
  id,
  label,
  status: "available",
  version: "1.0.0",
  detail: "",
  models: [],
});

const runtimes = [runtime("claude", "Claude Code"), runtime("codex", "Codex")];

/** A plugin that is on but still waits for its key: no agent can have it yet. */
const needsKey = {
  name: "needs-key",
  version: "1.0.0",
  description: "",
  source: { kind: "local" },
  enabled: true,
  state: "needs_config",
  problem: null,
  reports: [],
  skills: [],
  servers: [],
  requires: [],
  machines: [],
  fields: [
    {
      key: "apiKey",
      title: "API key",
      kind: "string",
      required: true,
      secret: true,
      set: false,
    },
  ],
  headers: [],
  agents: [],
};

/** A signed-in subscription's model, under the gateway. */
const gateway = {
  accounts: { ready: true, connectors: [], connections: [] },
  models: [
    {
      id: "codex/gpt-5",
      connector: "codex",
      name: "GPT-5",
      reasoning: true,
      reasoningEfforts: ["low", "high"],
      status: "available",
      available: true,
    },
  ],
};

const sections = {
  machines: { list: [machine], installs: [] },
  agents: { list: [ada] },
  channels: { list: [channel("c1", "Ops bot"), channel("c2", "Dev bot")] },
  acp: { machines: { [machine.id]: acpList } },
  plugins: { list: [], audit: [] },
  conversations: { list: [] },
  usage: { providers: [] },
  personas: {
    cards: [
      { id: "engineer", name: "Engineer", description: "Writes code." },
      { id: "researcher", name: "Researcher", description: "Reads sources." },
    ],
  },
  providers: {
    config: {
      revision: "r1",
      providers: [
        {
          id: "source",
          kind: "openai-compatible",
          name: "Source",
          baseUrl: "http://models.invalid",
          hasApiKey: true,
          models: [{ id: "model", name: "Model" }],
        },
      ],
      privateNetwork: { allow: [], loopback: true, invalid: [] },
    } satisfies ProvidersView,
  },
};

function Screen(props: { name: string }) {
  const host = createHost();
  host.address.set({ origin: "http://host.invalid" });
  host.state.update((state) => ({
    ...state,
    status: "open",
    ops: [
      "agents.runtimes",
      "agents.delete",
      "channels.add",
      "channels.update",
      "channels.setEnabled",
      "channels.remove",
      "acp.save",
      "acp.test",
      "acp.delete",
      "acp.deletePreview",
    ],
    targets: {
      ...state.targets,
      ...Object.fromEntries(
        Object.entries({
          ...sections,
          ...(props.name === "next-agents-more"
            ? { plugins: { list: [needsKey], audit: [] }, llm: gateway }
            : {}),
        }).map(([name, value]) => [
          name,
          { version: 1, revisions: {}, sections: value },
        ]),
      ),
    },
  }));

  function answer(action: string, args: Record<string, unknown>): unknown {
    if (action === "runtimeAccount")
      return {
        account: {
          auth: {
            kind: "logged_in",
            email: `${String(args.runtime)}@example.com`,
          },
        },
      };
    if (action === "create") return { agent: { ...ada, id: "made" } };
    if (action === "update") return { agent: ada, channel: {} };
    if (action === "deletePreview")
      return {
        id: args.id,
        machineId: args.machineId,
        agents: [
          {
            id: "a-cody",
            name: `Cody of ${String(args.id)}`,
            groupCount: 0,
            busy: false,
          },
        ],
      };
    if (action === "delete") return { agentId: args.agentId };
    if (action === "test")
      return { ok: true, status: "available", agentName: "Fake", detail: "" };
    if (action === "save") return external("saved", "Saved Agent");
    if (action === "weixinLoginStart")
      return {
        sessionId: "s1",
        state: "wait",
        qrUrl: "https://liteapp.weixin.qq.com/q/fixture",
      };
    return {};
  }

  host.call = (<T,>(
    target: string,
    action: string,
    args: Record<string, unknown>,
    options?: { timeoutMs?: number; silent?: boolean },
  ): Promise<T> => {
    if (action === "runtimes") return Promise.resolve({ runtimes } as T);
    if (action === "composioPlugins")
      return Promise.resolve({ plugins: [] } as T);
    if (action === "senderAvatar")
      return Promise.resolve({ image: null, name: null } as T);
    if (action === "weixinLoginStatus") return new Promise<T>(() => {});
    calls.update((all) => [
      ...all,
      `${target}.${action} ${JSON.stringify(args)}${options?.timeoutMs === undefined ? "" : ` timeoutMs=${options.timeoutMs}`}`,
    ]);
    if (action === "weixinLoginCancel") return Promise.resolve({} as T);
    return new Promise<T>((resolve, reject) => {
      waiting.push({
        action,
        args,
        resolve: resolve as (value: unknown) => void,
        reject: (error) => {
          if (!options?.silent && isConnectionWireError(error))
            host.noteBlocked();
          reject(error);
        },
      });
    });
  }) as typeof host.call;

  nshHost.on("ok", () => {
    const call = waiting.shift();
    if (call) call.resolve(answer(call.action, call.args));
  });
  nshHost.on("fail", () => {
    waiting.shift()?.reject(new WireError("server", "refused by host"));
  });
  nshHost.on("unwell", () => {
    waiting
      .shift()
      ?.resolve({ ok: false, status: "error", detail: "no handshake" });
  });
  nshHost.on("hide", () => hidden.set(true));
  nshHost.on("no-preview", () => {
    host.state.update((state) => ({
      ...state,
      ops: state.ops.filter((op) => op !== "acp.deletePreview"),
    }));
  });
  nshHost.on("drop", () => {
    host.state.update((state) => ({ ...state, status: "reconnecting" }));
    waiting
      .shift()
      ?.reject(new WireError("disconnected", "the connection dropped"));
  });

  const done = (what: string) => () => closed.update((all) => [...all, what]);
  const noop = () => {};

  function LegacyRuntimes() {
    const listing = createRuntimeListing();
    return (
      <RuntimeList listing={listing} phone={false} onExternalAgent={noop} />
    );
  }

  const screen = () => {
    switch (props.name) {
      case "editor":
        return (
          <AgentEditor
            id="a-ada"
            phone={false}
            onClose={done("closed")}
            onModelServices={noop}
          />
        );
      case "new-editor":
        return (
          <AgentEditor
            phone={false}
            onClose={done("closed")}
            onModelServices={noop}
          />
        );
      case "next-agents":
      case "next-agents-more":
        return <AgentsSection />;
      case "channels":
        return (
          <ChannelSettings
            phone={false}
            adding={false}
            onAdd={noop}
            onAddClose={noop}
            onNetwork={noop}
          />
        );
      case "channel-add":
        return <ChannelForm phone={false} onClose={done("closed")} />;
      case "channel-edit":
        return (
          <ChannelForm
            phone={false}
            channel={channel("c1", "Ops bot")}
            onClose={done("closed")}
          />
        );
      case "next-channels":
        return <ChannelsSection />;
      case "external-detail":
        return (
          <ExternalAgentDetail
            agent={external("fake", "Fake Agent")}
            machineId={machine.id}
            machine={machine}
            phone={false}
            onClose={done("closed")}
          />
        );
      case "external-form":
        return (
          <ExternalAgentForm
            machines={[machine]}
            lists={{ [machine.id]: acpList }}
            machineId={machine.id}
            phone={false}
            onSaved={done("saved")}
            onClose={done("closed")}
          />
        );
      case "next-external":
        return <ExternalAgentsSection />;
      case "runtimes":
        return <LegacyRuntimes />;
      case "next-runtimes":
        return <RuntimesSection />;
      case "templates":
        return (
          <TemplateGallery
            phone={false}
            initialId="triage"
            onClose={noop}
            onCreated={done("created")}
            onModelServices={noop}
          />
        );
      case "next-templates":
        return (
          <NextTemplateGallery
            initialId="triage"
            onClose={noop}
            onCreated={done("created")}
            onModelServices={noop}
            onOpenMarket={noop}
            onOpenPlugins={noop}
          />
        );
      case "onboard":
        return (
          <Onboard
            phone={false}
            steps={["agents"]}
            welcome={false}
            onClose={done("closed")}
          />
        );
      default:
        return null;
    }
  };

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light")}>
        <View style={{ flex: 1 }}>
          <Text testID="calls">{`calls:${calls().length}`}</Text>
          {calls().map((call, index) => (
            <Text>{`#${index + 1} ${call}`}</Text>
          ))}
          <Text>{`closed:${closed().join(",")}`}</Text>
          <Text>{`banner:${host.error()}`}</Text>
          <Text>{`toasts:${activeToasts()
            .map((toast) => `${toast.title}/${toast.body ?? ""}`)
            .join(";")}`}</Text>
          <If when={!hidden()}>
            <View style={{ flex: 1 }}>{screen()}</View>
          </If>
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

void Storage.getItem("screen").then((name) =>
  mount(() => <Screen name={name ?? ""} />),
);
