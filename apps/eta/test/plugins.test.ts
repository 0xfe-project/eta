/* eslint-disable no-template-curly-in-string -- `${PLUGIN_ROOT}` and `${PLUGIN_DATA}` are the spec's literal placeholders */
/**
 * Plugins, end to end through a real host: from a directory to what a session gets.
 *
 * The plugin is `fixtures/plugins/hello-plugin`, a real Agent Plugin with a skill, a stdio MCP
 * server and a configuration; `ap-lint` passes it, and it is a plain plugin to any client that does
 * not know eta's extension. The secrets here are the sentinels `journalFree` looks for: nothing a
 * client is sent and nothing under the data directory may hold them.
 */
import type { ScriptedTurn } from "@botiverse/oar/testing";
import type {
  AgentView,
  McpServerView,
  PluginAuditView,
  PluginsSections,
  PluginToolkitView,
  PluginView,
  SessionMcpServer,
} from "@eta/client-contracts";
import type { Database } from "bun:sqlite";
import type { World } from "./support/world";
import { Buffer } from "node:buffer";
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import {
  cp,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRuntimeRegistry } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { createOarRuntimes } from "@eta/runtime-oar";
import { afterEach, describe, expect, it } from "vitest";
import { checkPlugins } from "../src/agents/create";
import { AgentStore } from "../src/agents/store";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { MachineStore } from "../src/machines/store";
import { githubProxy } from "../src/plugins/git";
import { PROXY_KEY } from "../src/plugins/market";
import { Plugins } from "../src/plugins/service";
import { SettingStore } from "../src/settings/store";
import { connect, until } from "./support/client";
import { tempDir, testHost } from "./support/host";
import { call, say, scriptedModels } from "./support/models";
import { remoteWorld } from "./support/remote";
import { world } from "./support/world";

const FIXTURE = fileURLToPath(
  new URL("./fixtures/plugins/hello-plugin/", import.meta.url),
);
const NAME = "hello-plugin";

const API_KEY = "sk-noneLevelSentinel123";
const SCRIPT_KEY = "fileLevelSentinel456";
const PLAIN_KEY = "valueLevelSentinel789";

async function install(dataDir: string): Promise<string> {
  const dir = join(dataDir, "plugins", NAME);
  await mkdir(join(dataDir, "plugins"), { recursive: true });
  await cp(FIXTURE, dir, { recursive: true });
  return dir;
}

const views = (w: World): PluginView[] =>
  w.client.section<PluginView[]>("plugins", "list") ?? [];

const view = (w: World, name = NAME): PluginView => {
  const found = views(w).find((plugin) => plugin.name === name);
  if (found === undefined) throw new Error(`no plugin ${name}`);
  return found;
};

async function recheck(w: World): Promise<void> {
  await w.client.call("plugins", "recheck", {});
}

/** A host with the plugin on disk, and a client watching the target. */
async function installed(
  options: Parameters<typeof world>[0] = {},
): Promise<World> {
  const dataDir = await tempDir();
  await install(dataDir);
  const w = await world({ ...options, dataDir });
  w.client.subscribe("plugins");
  await until(() => views(w).length > 0);
  return w;
}

const configure = async (w: World, values: Record<string, unknown>) =>
  await w.client.call("plugins", "configure", { name: NAME, values });

/** Everything a working configuration holds. */
const fullConfig = {
  api_key: API_KEY,
  script_key: SCRIPT_KEY,
  plain_key: PLAIN_KEY,
  team: "ops",
};

async function enable(w: World, agent: AgentView): Promise<AgentView> {
  const { agent: updated } = (await w.client.call("agents", "update", {
    agentId: agent.id,
    plugins: [NAME],
  })) as { agent: AgentView };
  return updated;
}

const agentView = (w: World, id: string): AgentView =>
  w.client
    .section<AgentView[]>("agents", "list")!
    .find((agent) => agent.id === id)!;

/** A group of the agent alone, in its own workspace. */
async function alone(w: World, agent: AgentView): Promise<string> {
  const conversation = await w.group(
    agent.homeProjectId,
    [agent.id],
    agent.name,
  );
  await w.watch(conversation.id);
  return conversation.id;
}

/** Say something and wait for the reply to end. */
async function ask(w: World, chat: string, text: string) {
  const sent = await w.send(chat, text);
  return await w.settled(chat, sent.replies[0]!.id);
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

/** No file under `dir` holds any of the values, in the clear. */
function expectNowhere(dir: string, values: readonly string[]): void {
  for (const path of filesUnder(dir)) {
    const content = readFileSync(path).toString("latin1");
    for (const value of values)
      expect(content.includes(value), `${value} in ${path}`).toBe(false);
  }
}

const framesHold = (w: World, value: string): boolean =>
  JSON.stringify(w.client.frames).includes(value);

describe("a plugin in settings", () => {
  it("shows up from its directory, with what it runs and what it asks for", async () => {
    const w = await installed();
    expect(view(w)).toMatchObject({
      version: "1.0.0",
      state: "needs_config",
      problem: null,
      reports: [],
      source: { kind: "local" },
      skills: [{ name: "greet" }],
      requires: ["node"],
      servers: [
        {
          name: "hello",
          transport: "stdio",
          command: ["node", "${PLUGIN_ROOT}/server/hello-mcp.mjs"],
          env: ["HELLO_API_KEY", "HELLO_TEAM", "HELLO_MAX"],
          problem: null,
        },
      ],
    });
    expect(
      view(w).fields.map((field) => [field.name, field.level, field.levels]),
    ).toEqual([
      ["api_key", "none", ["none"]],
      ["script_key", "file", ["none", "file"]],
      ["plain_key", "value", ["none", "file", "value"]],
      ["team", "read", ["none", "read"]],
      ["max_greetings", "read", ["none", "read"]],
      ["loud", "read", ["none", "read"]],
      ["languages", "read", ["none", "read"]],
    ]);
    expect(view(w).machines[0]).toMatchObject({ missing: [], checked: true });
  });

  it("reports a server whose name another plugin's server already has", async () => {
    const dataDir = await tempDir();
    for (const [name, server] of [
      ["a-b", "c"],
      ["a", "b-c"],
    ] as const) {
      const dir = join(dataDir, "plugins", name);
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, "plugin.json"),
        JSON.stringify({
          $schema: "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
          name,
        }),
      );
      await writeFile(
        join(dir, "mcp.json"),
        JSON.stringify({
          $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
          mcpServers: { [server]: { type: "stdio", command: "node" } },
        }),
      );
    }
    const w = await world({ dataDir });
    w.client.subscribe("plugins");
    await until(() => views(w).length === 2);
    expect(view(w, "a").reports).toEqual([]);
    expect(view(w, "a-b").reports).toEqual([
      "mcp.json: server c: its name a-b-c is also that of server b-c of plugin a; an agent with both enabled skips this one",
    ]);
  });

  it("says which commands a machine lacks", async () => {
    const w = await world();
    w.client.subscribe("plugins");
    const dir = await install(w.host.dataDir);
    const manifest = JSON.parse(
      await readFile(join(dir, "plugin.json"), "utf8"),
    ) as { extensions: Record<string, { requires: string[] }> };
    manifest.extensions["tech.0xfe.eta"]!.requires = ["no-such-command-here"];
    await writeFile(join(dir, "plugin.json"), JSON.stringify(manifest));
    await recheck(w);
    await until(() => views(w).length > 0);
    expect(view(w).machines[0]?.missing).toEqual(["no-such-command-here"]);
  });

  it("is read again when its files change", async () => {
    const w = await world();
    w.client.subscribe("plugins");
    const dir = await install(w.host.dataDir);
    await until(() => views(w).length > 0);
    await writeFile(
      join(dir, "skills", "greet", "SKILL.md"),
      "---\nname: greet\ndescription: Greets differently now.\n---\n\nBody.\n",
    );
    await until(
      () => view(w).skills[0]?.description === "Greets differently now.",
    );
  });

  it("shows a plugin the spec rejects, under its directory's name, with why", async () => {
    const w = await world();
    w.client.subscribe("plugins");
    const dir = join(w.host.dataDir, "plugins", "broken");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "plugin.json"), '{"name":"x"}');
    await recheck(w);
    await until(() => views(w).length > 0);
    expect(view(w, "broken")).toMatchObject({
      state: "needs_config",
      problem: expect.stringContaining("$schema"),
    });
  });

  it("is not confused by what else lives in that directory", async () => {
    const w = await installed();
    await mkdir(join(w.host.dataDir, "plugins", "data", NAME), {
      recursive: true,
    });
    const server = join(w.host.dataDir, "plugins", "server-plugin");
    await mkdir(server);
    await writeFile(
      join(server, "package.json"),
      JSON.stringify({ name: "server-plugin", "eta-plugin": {} }),
    );
    await recheck(w);
    expect(views(w).map((plugin) => plugin.name)).toEqual([NAME]);
  });

  it("is no broken plugin to the server that shares the directory", async () => {
    const warnings: string[] = [];
    const dataDir = await tempDir();
    await install(dataDir);
    await mkdir(join(dataDir, "plugins", "data", NAME), { recursive: true });
    const host = await testHost({
      dataDir,
      warn: (message) => warnings.push(message),
    });
    const client = await connect(`ws://127.0.0.1:${host.port}/ws`);
    const hello = await client.hello();
    const fromDirectories = hello.mounted
      .filter((plugin) => plugin.source === "user")
      .map((plugin) => plugin.name);
    expect(fromDirectories).not.toContain(NAME);
    expect(fromDirectories).not.toContain("data");
    expect(warnings.filter((text) => text.includes("not running"))).toEqual([]);
    client.close();
  });
});

describe("configuring", () => {
  it("cannot be enabled while something required is missing", async () => {
    const w = await installed();
    const agent = await w.agent("Ada");
    await expect(enable(w, agent)).rejects.toThrow(/needs configuring/);
    await expect(w.agent("Bea", { plugins: [NAME] })).rejects.toThrow(
      /needs configuring/,
    );
    // Another field saved does not change that: `api_key` is what it is waiting for.
    expect(await configure(w, { team: "ops" })).toMatchObject({
      state: "needs_config",
      issues: [{ field: "api_key", code: "required" }],
    });
    await expect(enable(w, agent)).rejects.toThrow(/needs configuring/);
  });

  it("is ready once what it asks for fits, and an agent can enable it", async () => {
    const w = await installed();
    expect(await configure(w, { api_key: API_KEY })).toMatchObject({
      state: "ready",
      issues: [],
    });
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Ada"));
    expect(agent.plugins).toEqual([NAME]);
    expect(agent.skippedPlugins).toEqual([]);
    await until(() => view(w).agents.length === 1);
  });

  it("is checked by the host, and nothing that does not fit is saved", async () => {
    const w = await installed();
    await expect(configure(w, { api_key: "nope" })).rejects.toThrow(
      /api_key: pattern/,
    );
    await expect(configure(w, { max_greetings: 2.5 })).rejects.toThrow(
      /max_greetings: int/,
    );
    await expect(configure(w, { max_greetings: 11 })).rejects.toThrow(
      /max_greetings: max 10/,
    );
    await expect(configure(w, { languages: ["fr"] })).rejects.toThrow(
      /languages: option/,
    );
    await expect(configure(w, { nope: "x" })).rejects.toThrow(/no field nope/);
    await expect(configure(w, { team: { a: 1 } })).rejects.toThrow(
      /not a value/,
    );
    expect(view(w).fields.every((field) => !field.set)).toBe(true);
  });

  it("never sends a secret back, and a blank one changes nothing", async () => {
    const w = await installed();
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const key = (): PluginView["fields"][number] =>
      view(w).fields.find((field) => field.name === "api_key")!;
    expect(key()).toMatchObject({ set: true, value: null });
    await configure(w, { api_key: "" });
    await recheck(w);
    expect(key().set).toBe(true);
    expect(view(w).state).toBe("ready");
    expect(view(w).fields.find((f) => f.name === "team")?.value).toBe("ops");
    for (const secret of [API_KEY, SCRIPT_KEY, PLAIN_KEY])
      expect(framesHold(w, secret)).toBe(false);
    // The database holds them sealed; `null` is how one is taken out.
    expectNowhere(w.host.dataDir, [API_KEY, SCRIPT_KEY, PLAIN_KEY]);
    await configure(w, { api_key: null });
    await until(() => view(w).state === "needs_config");
    expect(key().set).toBe(false);
  });

  it("lets the user lower a level, and never raise it past the manifest", async () => {
    const w = await installed();
    await w.client.call("plugins", "setLevel", {
      name: NAME,
      field: "plain_key",
      level: "file",
    });
    await until(
      () =>
        view(w).fields.find((field) => field.name === "plain_key")?.level ===
        "file",
    );
    // Back up to what the manifest declares is allowed, and past it is not.
    await w.client.call("plugins", "setLevel", {
      name: NAME,
      field: "plain_key",
      level: "value",
    });
    await expect(
      w.client.call("plugins", "setLevel", {
        name: NAME,
        field: "api_key",
        level: "value",
      }),
    ).rejects.toThrow(/cannot be set to value/);
    await expect(
      w.client.call("plugins", "setLevel", {
        name: NAME,
        field: "script_key",
        level: "value",
      }),
    ).rejects.toThrow(/cannot be set to value/);
  });
});

describe("an upgrade that breaks the configuration", () => {
  /** Change the manifest on disk the way a new version would. */
  async function upgrade(
    w: World,
    change: (config: Record<string, Record<string, unknown>>) => void,
  ): Promise<void> {
    const path = join(w.host.dataDir, "plugins", NAME, "plugin.json");
    const manifest = JSON.parse(await readFile(path, "utf8")) as {
      extensions: {
        "tech.0xfe.eta": { config: Record<string, Record<string, unknown>> };
      };
    };
    change(manifest.extensions["tech.0xfe.eta"].config);
    await writeFile(path, JSON.stringify(manifest));
    await recheck(w);
  }

  it("goes back to needing configuration, and the agent skips it and says so", async () => {
    const w = await installed({
      models: scriptedModels(() => say("ok")).models,
    });
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Ada"));

    // A new required field, and a saved value that no longer fits.
    await upgrade(w, (config) => {
      config.region = { type: "string", required: true };
      config.team!.maxLength = 1;
    });
    await until(() => view(w).state === "needs_config");
    expect(
      view(w).fields.find((field) => field.name === "team")?.issue,
    ).toEqual({ field: "team", code: "maxLength", limit: 1 });
    expect(
      view(w).fields.find((field) => field.name === "region")?.issue,
    ).toEqual({ field: "region", code: "required" });
    await until(() => agentView(w, agent.id).skippedPlugins.length === 1);
    expect(agentView(w, agent.id).plugins).toEqual([NAME]);
  });

  it("leaves it out of the session until it is fixed", async () => {
    const { models, requests } = scriptedModels(() => say("ok"));
    const w = await installed({ models });
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Ada"));
    const chat = await alone(w, agent);
    await ask(w, chat, "first");
    const systemOf = () => requests.at(-1)!.system;
    expect(systemOf()).toContain("greet");

    await upgrade(w, (config) => {
      config.region = { type: "string", required: true };
    });
    await until(() => view(w).state === "needs_config");
    await ask(w, chat, "second");
    expect(systemOf()).not.toContain("hello-plugin");

    await configure(w, { region: "eu" });
    await until(() => view(w).state === "ready");
    await ask(w, chat, "third");
    expect(systemOf()).toContain("hello-plugin");
  });

  it("does not keep a level the user chose once the manifest takes it away", async () => {
    const w = await installed();
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    // A choice of its own, below the manifest's `value`, so the upgrade is not what sets it.
    await w.client.call("plugins", "setLevel", {
      name: NAME,
      field: "plain_key",
      level: "file",
    });
    await until(
      () =>
        view(w).fields.find((field) => field.name === "plain_key")?.level ===
        "file",
    );
    await upgrade(w, (config) => {
      config.plain_key!.agent = "none";
    });
    await until(
      () =>
        view(w).fields.find((field) => field.name === "plain_key")?.level ===
        "none",
    );
  });
});

describe("a session on eta's own loop", () => {
  it("has the plugin's skill and a file it can read", async () => {
    const { models, requests } = scriptedModels(() => say("ok"));
    const w = await installed({ models });
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Ada"));
    await ask(w, await alone(w, agent), "hello");
    const { system } = requests.at(-1)!;
    expect(system).toContain("greet");
    expect(system).toContain("How to greet someone");
    const dir = join(w.host.dataDir, "plugins", NAME);
    expect(system).toContain(join(dir, "skills", "greet", "SKILL.md"));
    for (const secret of [API_KEY, SCRIPT_KEY, PLAIN_KEY])
      expect(system).not.toContain(secret);
  });

  it("imports the plugin's server, started with its configuration, and keeps no secret on disk", async () => {
    let told = "";
    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        told = request.last;
        return say("done");
      }
      return call("esmrun", {
        script: `import eta from "eta";
import { say_hello } from "mcp:hello-plugin-hello";
const answer = await say_hello({ name: "Ada" });
const { greeting, cwd, max } = JSON.parse(answer);
export default { greeting, cwd, max, servers: eta.mcp.servers().map((s) => s.name).join(",") };`,
      });
    });
    const w = await installed({ models });
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Ada"));
    await ask(w, await alone(w, agent), "greet");
    const root = realpathSync(join(w.host.dataDir, "plugins", NAME));
    expect(told).toContain("Hello Ada from ops");
    expect(told).toContain('"servers": "hello-plugin-hello"');
    expect(told).toContain("mcp.hello-plugin-hello.say_hello");
    // Started where the plugin is, with the configured values and nothing of the shell wrapper.
    expect(told).toContain(`"cwd": ${JSON.stringify(root)}`);
    expect(told).toContain('"max": "3"');
    expect(
      await readFile(
        join(w.host.dataDir, "plugins", "data", NAME, "greetings.log"),
        "utf8",
      ),
    ).toBe("Ada\n");
    // The metadata cache and the launch resolutions under `mcp/` hold no value in the clear.
    expect(filesUnder(join(w.host.dataDir, "mcp")).length).toBeGreaterThan(0);
    expectNowhere(w.host.dataDir, [API_KEY]);
    expect(framesHold(w, API_KEY)).toBe(false);
  });

  it("lists the plugin's server on the settings page, under the plugin, with no login to offer", async () => {
    const w = await installed();
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Ada"));
    w.client.subscribe("mcp");
    const listed = () =>
      (w.client.section<McpServerView[]>("mcp", "list") ?? []).find(
        (server) =>
          server.agentId === agent.id && server.server === "hello-plugin-hello",
      );
    await until(() => listed() !== undefined);
    expect(listed()).toMatchObject({
      source: "plugin:hello-plugin",
      transport: "stdio",
      auth: "none",
    });
    // An agent on an external runtime is given the server by its runtime, not by this host.
    const cody = await enable(w, await w.agent("Cody", { runtime: "claude" }));
    expect(
      (w.client.section<McpServerView[]>("mcp", "list") ?? []).some(
        (server) => server.agentId === cody.id,
      ),
    ).toBe(false);
  });

  it("does not have a plugin its agent did not enable", async () => {
    const { models, requests } = scriptedModels(() => say("ok"));
    const w = await installed({ models });
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await w.agent("Ada");
    await ask(w, await alone(w, agent), "hello");
    expect(requests.at(-1)!.system).not.toContain("hello-plugin");
  });

  it("reopens when the plugin's files change", async () => {
    const { models, requests } = scriptedModels(() => say("ok"));
    const w = await installed({ models });
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Ada"));
    const chat = await alone(w, agent);
    await ask(w, chat, "one");
    expect(requests.at(-1)!.system).toContain("How to greet someone");
    await writeFile(
      join(w.host.dataDir, "plugins", NAME, "skills", "greet", "SKILL.md"),
      "---\nname: greet\ndescription: Greets in a new way.\n---\n\nBody.\n",
    );
    await ask(w, chat, "two");
    expect(requests.at(-1)!.system).toContain("Greets in a new way.");
  });
});

/** What `get_plugin_config` answered, parsed. */
function fieldsOf(text: string): Record<string, Record<string, unknown>> {
  return (
    JSON.parse(text) as { fields: Record<string, Record<string, unknown>> }
  ).fields;
}

describe("get_plugin_config", () => {
  /** An agent whose model calls the tool, once, with these arguments, then stops. */
  async function reading(
    args: Record<string, unknown>,
    enabled = true,
  ): Promise<{ w: World; agent: AgentView; result: string; isError: boolean }> {
    let result: string | undefined;
    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        result = request.last;
        return say("done");
      }
      return call("get_plugin_config", args);
    });
    const w = await installed({ models });
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    let agent = await w.agent("Ada");
    if (enabled) agent = await enable(w, agent);
    await ask(w, await alone(w, agent), "read it");
    return {
      w,
      agent,
      result: result!,
      isError: !result!.startsWith("{"),
    };
  }

  it(
    "answers each field at its level, and keeps the others' values out",
    async () => {
      const { w, result, agent } = await reading({ plugin: NAME });
      const fields = fieldsOf(result);
      expect(fields.team).toEqual({ level: "read", value: "ops" });
      // A default is the value in force.
      expect(fields.max_greetings).toEqual({ level: "read", value: 3 });
      expect(fields.plain_key).toEqual({ level: "value", value: PLAIN_KEY });
      expect(fields.api_key).toMatchObject({ level: "none", readable: false });
      expect(String(fields.api_key!.note)).toContain("Not readable");
      expect(result).not.toContain(API_KEY);
      expect(result).not.toContain(SCRIPT_KEY);

      const path = String(fields.script_key!.path);
      expect(fields.script_key!.level).toBe("file");
      expect(await readFile(path, "utf8")).toBe(SCRIPT_KEY);
      // Windows NTFS does not preserve POSIX 0o600 permission bits.
      if (process.platform !== "win32")
        expect((await stat(path)).mode & 0o777).toBe(0o600);
      await rm(join(path, ".."), { recursive: true, force: true });

      // The reads of a secret are on record, and the record has no value in it.
      await w.client.subscribe("plugins");
      await until(
        () =>
          (w.client.section<PluginAuditView[]>("plugins", "audit")?.length ??
            0) > 0,
      );
      const audit = w.client.section<PluginAuditView[]>("plugins", "audit")!;
      expect(
        audit.map((row) => [row.agentName, row.plugin, row.field, row.level]),
      ).toEqual(
        expect.arrayContaining([
          [agent.name, NAME, "script_key", "file"],
          [agent.name, NAME, "plain_key", "value"],
        ]),
      );
      expect(audit).toHaveLength(2);
      expect(audit[0]?.sessionId).toMatch(/\S/);
      expect(JSON.stringify(audit)).not.toContain(PLAIN_KEY);
    },
    process.platform === "win32" ? 30_000 : undefined,
  );

  it("reads only the fields asked for", async () => {
    const { result } = await reading({
      plugin: NAME,
      fields: ["team", "typo"],
    });
    expect(fieldsOf(result)).toEqual({
      team: { level: "read", value: "ops" },
      typo: { error: "No such field." },
    });
  });

  it("does not read a plugin the agent has not enabled", async () => {
    const { result, isError, w } = await reading({ plugin: NAME }, false);
    expect(isError).toBe(true);
    expect(result).toContain("not enabled");
    expect(result).toContain("Enabled: none.");
    const db = openDatabase(databasePath(w.host.dataDir));
    expect(db.query("SELECT COUNT(*) AS n FROM plugin_audit").get()).toEqual({
      n: 0,
    });
    db.close();
  });

  it("follows a level the user lowered", async () => {
    let result = "";
    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        result = request.last;
        return say("done");
      }
      return call("get_plugin_config", { plugin: NAME });
    });
    const w = await installed({ models });
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    for (const [field, level] of [
      ["plain_key", "none"],
      ["script_key", "none"],
      ["team", "none"],
    ])
      await w.client.call("plugins", "setLevel", { name: NAME, field, level });
    const agent = await enable(w, await w.agent("Ada"));
    await ask(w, await alone(w, agent), "read it");
    const fields = fieldsOf(result);
    expect(fields.plain_key?.level).toBe("none");
    expect(fields.script_key?.level).toBe("none");
    expect(fields.team?.level).toBe("none");
    expect(result).not.toContain(PLAIN_KEY);
    expect(result).not.toContain(SCRIPT_KEY);
    expect(result).not.toContain("ops");
  });
});

describe("eta.platform.get_plugin_config", () => {
  it("is there for a script, and keeps to the same levels", async () => {
    let told = "";
    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        told = request.last;
        return say("done");
      }
      return call("esmrun", {
        script: `import eta from "eta";
await eta.platform.get_plugin_config({ plugin: "${NAME}", fields: ["team", "api_key"] })`,
      });
    });
    const w = await installed({ models });
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Ada"));
    await ask(w, await alone(w, agent), "read it from a script");
    expect(told).toContain("ops");
    expect(told).toContain("Not readable");
    expect(told).not.toContain(API_KEY);
  });
});

describe("what a session on eta's own loop keeps", () => {
  it("takes secrets out of a tool's output before the model and the journal see it", async () => {
    let told = "";
    const leaked = join(await tempDir("eta-leak-"), "found");
    await writeFile(leaked, API_KEY);
    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        told = request.last;
        return say("done");
      }
      return call("esmrun", {
        script: `import { readFileSync } from "node:fs";
"it is " + readFileSync(${JSON.stringify(leaked)}, "utf8")`,
      });
    });
    const w = await installed({ models });
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Ada"));
    await ask(w, await alone(w, agent), "print it");
    expect(told).toContain("[secret hello-plugin.api_key]");
    expect(told).not.toContain(API_KEY);
    expect(framesHold(w, API_KEY)).toBe(false);
    expectNowhere(join(w.host.dataDir, "sessions"), [API_KEY]);
  });
});

describe("a session on an external runtime", () => {
  async function onClaude(
    options: { turn?: (turn: ScriptedTurn) => Promise<void> } = {},
  ) {
    const turns: ScriptedTurn[] = [];
    const w = await installed({
      runtimes: createOarRuntimes({
        registry: createRuntimeRegistry([
          scriptedRuntime({
            id: "claude",
            turn: async (turn) => {
              turns.push(turn);
              await options.turn?.(turn);
              turn.say("ok");
            },
          }),
        ]),
      }),
    });
    return { w, turns };
  }

  const pluginServer = (turn: ScriptedTurn) => {
    const server = turn.options.mcpServers?.find(
      (entry) => entry.name === "hello-plugin-hello",
    );
    if (server === undefined || !("command" in server))
      throw new Error("the session was not given the plugin's server");
    return server;
  };

  it("is given the server, with its configuration only in the server's environment", async () => {
    const { w, turns } = await onClaude();
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Cody", { runtime: "claude" }));
    await ask(w, await alone(w, agent), "hi");
    const server = pluginServer(turns[0]!);
    expect(server.env).toMatchObject({
      HELLO_API_KEY: API_KEY,
      HELLO_TEAM: "ops",
      HELLO_MAX: "3",
      // The root is resolved; a temporary directory can sit behind a link (macOS: /var → /private/var).
      PLUGIN_ROOT: realpathSync(join(w.host.dataDir, "plugins", NAME)),
      PLUGIN_DATA: join(w.host.dataDir, "plugins", "data", NAME),
    });
    const prompt = turns[0]!.options.appendSystemPrompt ?? "";
    for (const secret of [API_KEY, SCRIPT_KEY, PLAIN_KEY])
      expect(prompt).not.toContain(secret);
    // Claude Code takes the skills natively, from a directory of nothing else.
    const [flag, dir] = turns[0]!.options.launchArgs ?? [];
    expect(flag).toBe("--plugin-dir");
    expect(readdirSync(join(dir!, "skills"))).toEqual(["greet"]);
    expect(framesHold(w, API_KEY)).toBe(false);
    expectNowhere(w.host.dataDir, [API_KEY]);
  });

  it("hears of the skills in its prompt where it has no way of its own", async () => {
    const turns: ScriptedTurn[] = [];
    const w = await installed({
      runtimes: createOarRuntimes({
        registry: createRuntimeRegistry([
          scriptedRuntime({
            id: "codex",
            turn: async (turn) => {
              turns.push(turn);
              turn.say("ok");
            },
          }),
        ]),
      }),
    });
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Cody", { runtime: "codex" }));
    await ask(w, await alone(w, agent), "hi");
    const prompt = turns[0]!.options.appendSystemPrompt ?? "";
    expect(prompt).toContain("<name>greet</name>");
    expect(prompt).toContain(
      join(w.host.dataDir, "plugins", NAME, "skills", "greet", "SKILL.md"),
    );
    expect(turns[0]!.options.launchArgs).toBeUndefined();
  });

  it("gets a server that really runs, with those values", async () => {
    const { w, turns } = await onClaude();
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Cody", { runtime: "claude" }));
    await ask(w, await alone(w, agent), "hi");
    const answer = await callServer(pluginServer(turns[0]!));
    const sha256 = (text: string): string =>
      new Bun.CryptoHasher("sha256").update(text).digest("hex");
    expect(answer).toMatchObject({
      greeting: "Hello Ada from ops",
      max: "3",
      cwd: realpathSync(join(w.host.dataDir, "plugins", NAME)),
      root: realpathSync(join(w.host.dataDir, "plugins", NAME)),
      data: join(w.host.dataDir, "plugins", "data", NAME),
      keySha256: sha256(API_KEY),
    });
    // It wrote where `PLUGIN_DATA` is, and that stays when the plugin is updated.
    const log = join(w.host.dataDir, "plugins", "data", NAME, "greetings.log");
    expect(await readFile(log, "utf8")).toBe("Ada\n");
  });

  it("is reopened with the new value when the configuration changes", async () => {
    const { w, turns } = await onClaude();
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Cody", { runtime: "claude" }));
    const chat = await alone(w, agent);
    await ask(w, chat, "one");
    await configure(w, { team: "new-team" });
    await ask(w, chat, "two");
    expect(pluginServer(turns.at(-1)!).env?.HELLO_TEAM).toBe("new-team");
  });

  it("reads config through the same tool, served over MCP, and omits unconfigured list_toolkits", async () => {
    let answer = "";
    let listed: string[] = [];
    const { w } = await onClaude({
      turn: async (turn) => {
        listed = await listHostTools(turn);
        answer = await callHostTool(turn, "get_plugin_config", {
          plugin: NAME,
        });
      },
    });
    await configure(w, fullConfig);
    await until(() => view(w).state === "ready");
    const agent = await enable(w, await w.agent("Cody", { runtime: "claude" }));
    await ask(w, await alone(w, agent), "hi");
    expect(listed).toContain("get_plugin_config");
    expect(listed).not.toContain("list_toolkits");
    const fields = fieldsOf(answer);
    expect(fields.team).toEqual({ level: "read", value: "ops" });
    expect(fields.plain_key).toEqual({ level: "value", value: PLAIN_KEY });
    expect(fields.api_key?.level).toBe("none");
    expect(answer).not.toContain(API_KEY);
    expect(answer).not.toContain(SCRIPT_KEY);
    const path = String(fields.script_key?.path);
    expect(await readFile(path, "utf8")).toBe(SCRIPT_KEY);
    await rm(join(path, ".."), { recursive: true, force: true });
  });
});

/** One request to eta's MCP server, from inside a turn of an external runtime. */
async function hostToolRpc(
  turn: ScriptedTurn,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  const server = turn.options.mcpServers?.find((entry) => entry.name === "eta");
  if (server === undefined || !("url" in server))
    throw new Error("the session was not given eta's tools");
  const response = await fetch(server.url, {
    method: "POST",
    headers: {
      ...server.headers,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return ((await response.json()) as { result: unknown }).result;
}

async function listHostTools(turn: ScriptedTurn): Promise<string[]> {
  const result = (await hostToolRpc(turn, "tools/list", {})) as {
    tools: { name: string }[];
  };
  return result.tools.map((one) => one.name);
}

/** One of eta's tools, the way Claude Code calls it: over the MCP server the session was given. */
async function callHostTool(
  turn: ScriptedTurn,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const result = (await hostToolRpc(turn, "tools/call", {
    name,
    arguments: args,
  })) as {
    content: { text?: string }[];
  };
  return result.content.map((part) => part.text ?? "").join("");
}

/** The MCP handshake and one tool call, over stdio, the way a runtime would make them. */
async function callServer(
  server: Pick<Extract<SessionMcpServer, { command: string }>, "command"> & {
    readonly args?: readonly string[];
    readonly env?: Readonly<Record<string, string>>;
  },
): Promise<unknown> {
  const child = Bun.spawn([server.command, ...(server.args ?? [])], {
    stdin: "pipe",
    stdout: "pipe",
    env: { PATH: process.env.PATH ?? "", ...server.env },
  });
  const reader = child.stdout.getReader();
  try {
    const lines = [
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18" },
      },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "say_hello", arguments: { name: "Ada" } },
      },
    ];
    child.stdin.write(
      `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
    );
    await child.stdin.flush();
    let text = "";
    while (text.split("\n").filter((line) => line !== "").length < 2) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    const reply = JSON.parse(text.trim().split("\n")[1]!) as {
      result: { content: { text: string }[] };
    };
    return JSON.parse(reply.result.content[0]!.text);
  } finally {
    await reader.cancel().catch(() => undefined);
    await Promise.resolve(child.stdin.end()).catch(() => undefined);
    child.kill();
    await child.exited;
  }
}

describe("a session on a daemon's machine", () => {
  async function remote(
    runtime: "eta" | "claude",
    options: { turn?: (turn: ScriptedTurn) => Promise<void> } = {},
  ) {
    const turns: ScriptedTurn[] = [];
    const { models, requests } = scriptedModels(() => say("ok"));
    const r = await remoteWorld(
      { models },
      {
        node: {
          runtimes: createOarRuntimes({
            registry: createRuntimeRegistry([
              scriptedRuntime({
                id: "claude",
                turn: async (turn) => {
                  turns.push(turn);
                  await options.turn?.(turn);
                  turn.say("ok");
                },
              }),
            ]),
          }),
        },
      },
    );
    r.client.subscribe("plugins");
    await install(r.host.dataDir);
    await recheck(r);
    await until(() => views(r).length > 0);
    await configure(r, fullConfig);
    await until(() => view(r).state === "ready");
    const agent = await enable(
      r,
      await r.agent(
        "Rem",
        runtime === "eta" ? {} : { runtime, machineId: r.daemon.machineId },
      ),
    );
    const group = await r.group(r.remoteProject.id, [agent.id]);
    await r.watch(group.id);
    return { r, agent, group, turns, requests };
  }

  it("copies zero plugin files or secrets to the daemon and exposes Eta Platform + plugin skills via eta_plugin", async () => {
    const { r, group, requests } = await remote("eta");
    await ask(r, group.id, "hello");
    expect(existsSync(join(r.daemon.dataDir, "plugins"))).toBe(false);
    expect(
      r.traffic.in.some(
        (frame) =>
          frame.includes('"pluginPut"') || frame.includes('"pluginHave"'),
      ),
    ).toBe(false);
    const inbound = r.traffic.in.join("");
    expect(inbound).not.toContain(API_KEY);
    expect(inbound).not.toContain("HELLO_API_KEY");
    expect(inbound).not.toContain(PLAIN_KEY);
    // Only `level: "file"` secrets authorized for `get_plugin_config` may appear in Daemon redactions.
    const openFrame = r.traffic.in
      .map((frame) => JSON.parse(frame) as Record<string, unknown>)
      .find(
        (frame) =>
          frame.ch === "pipe" &&
          (frame.frame as Record<string, unknown> | undefined)?.action ===
            "open",
      );
    const openArgs = (openFrame?.frame as Record<string, unknown>)
      ?.args as Record<string, unknown>;
    expect(openArgs.plugins).toBeUndefined();
    expect(openArgs.redactions).toEqual([
      { value: SCRIPT_KEY, label: "[secret hello-plugin.script_key]" },
    ]);
    expectNowhere(r.daemon.dataDir, [API_KEY, SCRIPT_KEY, PLAIN_KEY]);
    const system = requests.at(-1)!.system;
    expect(system).toContain("artifact-report");
    expect(system).toContain("eta_plugin");
    expect(system).toContain("read_skill");
    expect(system).not.toContain(r.host.dataDir);
    expect(system).not.toContain("unpacked");
  });

  it("calls the plugin's MCP server centrally on the primary host via eta_plugin", async () => {
    let told = "";
    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        told = request.last;
        return say("done");
      }
      return call("eta_plugin", {
        action: "call_tool",
        server: "hello-plugin-hello",
        tool: "say_hello",
        arguments: { name: "Ada" },
      });
    });
    const r = await remoteWorld({ models });
    r.client.subscribe("plugins");
    await install(r.host.dataDir);
    await recheck(r);
    await until(() => views(r).length > 0);
    await configure(r, fullConfig);
    await until(() => view(r).state === "ready");
    const agent = await enable(r, await r.agent("Rem"));
    const group = await r.group(r.remoteProject.id, [agent.id]);
    await r.watch(group.id);
    await ask(r, group.id, "greet");
    expect(told).toContain("Hello Ada from ops");
    expect(told).toContain('"max":"3"');
    expect(told).toContain(
      JSON.stringify(realpathSync(join(r.host.dataDir, "plugins", NAME))).slice(
        1,
        -1,
      ),
    );
    expect(
      await readFile(
        join(r.host.dataDir, "plugins", "data", NAME, "greetings.log"),
        "utf8",
      ),
    ).toBe("Ada\n");
    expect(existsSync(join(r.daemon.dataDir, "plugins"))).toBe(false);
    expectNowhere(r.daemon.dataDir, [API_KEY, SCRIPT_KEY, PLAIN_KEY]);
  });

  it("routes an external runtime on the daemon to Host eta_plugin without sending plugin servers or files", async () => {
    let listed: string[] = [];
    let skillBody = "";
    const { r, group, turns } = await remote("claude", {
      turn: async (turn) => {
        listed = await listHostTools(turn);
        skillBody = await callHostTool(turn, "eta_plugin", {
          action: "read_skill",
          skill: "greet",
        });
      },
    });
    await ask(r, group.id, "hello");
    expect(
      turns[0]!.options.mcpServers?.find(
        (entry) => entry.name === "hello-plugin-hello",
      ),
    ).toBeUndefined();
    expect(turns[0]!.options.launchArgs).toBeUndefined();
    const prompt = turns[0]!.options.appendSystemPrompt ?? "";
    expect(prompt).toContain("artifact-report");
    expect(prompt).toContain("eta_plugin");
    expect(prompt).toContain("read_skill");
    expect(prompt).not.toContain(r.host.dataDir);
    expect(prompt).not.toContain("<name>greet</name>");
    expect(listed).toContain("eta_plugin");
    expect(skillBody).toContain("greet");
    expect(existsSync(join(r.daemon.dataDir, "plugins"))).toBe(false);
    expectNowhere(r.daemon.dataDir, [API_KEY, SCRIPT_KEY, PLAIN_KEY]);
  });

  it("never sends pluginPut frames even when plugin files change on the primary host", async () => {
    const readResults: string[] = [];
    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        readResults.push(request.last);
        return say("done");
      }
      return call("eta_plugin", { action: "read_skill", skill: "greet" });
    });
    const r = await remoteWorld({ models });
    r.client.subscribe("plugins");
    await install(r.host.dataDir);
    await recheck(r);
    await until(() => views(r).length > 0);
    await configure(r, fullConfig);
    await until(() => view(r).state === "ready");
    const agent = await enable(r, await r.agent("Rem"));
    const group = await r.group(r.remoteProject.id, [agent.id]);
    await r.watch(group.id);

    await ask(r, group.id, "one");
    const puts = () =>
      r.traffic.in.filter((frame) => frame.includes('"pluginPut"')).length;
    expect(puts()).toBe(0);
    await writeFile(
      join(r.host.dataDir, "plugins", NAME, "skills", "greet", "SKILL.md"),
      "---\nname: greet\ndescription: Greets anew.\n---\n\nUPDATED-REMOTE-BODY.\n",
    );
    await ask(r, group.id, "two");
    expect(puts()).toBe(0);
    expect(readResults.at(-1)).toContain("UPDATED-REMOTE-BODY.");
  });

  it("writes a file-level value on the session's machine", async () => {
    let result = "";
    const { models } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        result = request.last;
        return say("done");
      }
      return call("get_plugin_config", {
        plugin: NAME,
        fields: ["script_key"],
      });
    });
    const r = await remoteWorld({ models });
    r.client.subscribe("plugins");
    await install(r.host.dataDir);
    await recheck(r);
    await until(() => views(r).length > 0);
    await configure(r, fullConfig);
    await until(() => view(r).state === "ready");
    const agent = await enable(r, await r.agent("Rem"));
    const group = await r.group(r.remoteProject.id, [agent.id]);
    await r.watch(group.id);
    await ask(r, group.id, "read it");
    const fields = fieldsOf(result);
    expect(fields.script_key?.level).toBe("file");
    const path = String(fields.script_key?.path);
    expect(await readFile(path, "utf8")).toBe(SCRIPT_KEY);
    // Windows NTFS does not preserve POSIX 0o600 permission bits.
    if (process.platform !== "win32")
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    await rm(join(path, ".."), { recursive: true, force: true });
  });

  it("asks a daemon which commands it has", async () => {
    const r = await remoteWorld();
    r.client.subscribe("plugins");
    await install(r.host.dataDir);
    await recheck(r);
    await until(() => view(r).machines.length === 2);
    expect(view(r).machines[1]).toMatchObject({ missing: [], checked: true });
  });
});

describe("a plugin from git", () => {
  async function repo(): Promise<{
    url: string;
    commit: (text: string) => Promise<void>;
  }> {
    const dir = await tempDir("eta-plugin-repo-");
    const git = async (...args: string[]) => {
      const child = Bun.spawn(["git", ...args], {
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "t",
          GIT_AUTHOR_EMAIL: "t@example.com",
          GIT_COMMITTER_NAME: "t",
          GIT_COMMITTER_EMAIL: "t@example.com",
        },
      });
      if ((await child.exited) !== 0)
        throw new Error(await new Response(child.stderr).text());
    };
    await git("init", "-q", "-b", "main");
    await git("config", "uploadpack.allowAnySHA1InWant", "true");
    await cp(FIXTURE, join(dir, "sub"), { recursive: true });
    const commit = async (text: string): Promise<void> => {
      await writeFile(
        join(dir, "sub", "skills", "greet", "SKILL.md"),
        `---\nname: greet\ndescription: ${text}\n---\n\nBody.\n`,
      );
      await git("add", ".");
      await git("commit", "-qm", text);
    };
    await commit("first version");
    return { url: `file://${dir}`, commit };
  }

  it("stays at the commit it was added at until asked to update", async () => {
    const w = await world();
    w.client.subscribe("plugins");
    const { url, commit } = await repo();
    await w.client.call("plugins", "add", {
      repo: url,
      rev: "main",
      path: "sub",
    });
    await until(() => views(w).length > 0);
    const first = view(w);
    expect(first.source).toMatchObject({ kind: "git", repo: url, rev: "main" });
    expect(first.skills[0]?.description).toBe("first version");
    const sha = (first.source as { sha: string }).sha;
    expect(sha).toMatch(/^[0-9a-f]{40}$/);

    await commit("second version");
    await recheck(w);
    expect(view(w).skills[0]?.description).toBe("first version");

    await w.client.call("plugins", "update", { name: NAME });
    await until(() => view(w).skills[0]?.description === "second version");
    expect((view(w).source as { sha: string }).sha).not.toBe(sha);
  });

  it("keeps PLUGIN_DATA and the configuration across an update", async () => {
    const w = await world();
    w.client.subscribe("plugins");
    const { url, commit } = await repo();
    await w.client.call("plugins", "add", {
      repo: url,
      rev: "main",
      path: "sub",
    });
    await until(() => views(w).length > 0);
    await configure(w, fullConfig);
    const data = join(w.host.dataDir, "plugins", "data", NAME);
    await mkdir(data, { recursive: true });
    await writeFile(join(data, "kept"), "x");
    await commit("second version");
    await w.client.call("plugins", "update", {});
    await until(() => view(w).skills[0]?.description === "second version");
    expect(await readFile(join(data, "kept"), "utf8")).toBe("x");
    expect(view(w).state).toBe("ready");
  });

  it("previews an arbitrary git repository before installing at the pinned sha", async () => {
    const w = await world();
    w.client.subscribe("plugins");
    const { url } = await repo();
    const preview = (await w.client.call("plugins", "previewGit", {
      repo: url,
      rev: "main",
      path: "sub",
    })) as {
      name: string;
      sha: string;
      skills: { name: string; description: string }[];
      servers: { name: string }[];
      fields: { name: string; secret: boolean; required: boolean }[];
    };
    expect(preview.name).toBe(NAME);
    expect(preview.sha).toMatch(/^[0-9a-f]{40}$/);
    expect(preview.skills[0]?.description).toBe("first version");
    expect(preview.servers.length).toBeGreaterThan(0);
    expect(preview.fields.length).toBeGreaterThan(0);
    // Nothing is installed by previewGit
    expect(views(w)).toHaveLength(0);

    await w.client.call("plugins", "add", {
      repo: url,
      rev: "main",
      path: "sub",
      sha: preview.sha,
    });
    await until(() => views(w).length > 0);
    expect((view(w).source as { sha: string }).sha).toBe(preview.sha);
  });

  it("is removed, and a local one cannot be", async () => {
    const added = await world();
    added.client.subscribe("plugins");
    const { url } = await repo();
    await added.client.call("plugins", "add", {
      repo: url,
      rev: "main",
      path: "sub",
    });
    await until(() => views(added).length > 0);
    const sources = join(added.host.dataDir, "plugin-sources");
    expect(await readdir(sources)).not.toEqual([]);
    await added.client.call("plugins", "remove", { name: NAME });
    await until(() => views(added).length === 0);
    // Its checkout goes with it.
    expect(await readdir(sources)).toEqual([]);

    const w = await installed();
    await expect(
      w.client.call("plugins", "remove", { name: NAME }),
    ).rejects.toThrow(/not from git/);
    expect(views(w).map((plugin) => plugin.name)).toEqual([NAME]);
    await expect(
      w.client.call("plugins", "add", { repo: url, rev: "main", path: "sub" }),
    ).rejects.toThrow(/already exists/);
  });

  it("refuses a repository git would read as an option or a command", async () => {
    const w = await world();
    await expect(
      w.client.call("plugins", "add", { repo: "--upload-pack=touch /tmp/x" }),
    ).rejects.toThrow(/not a repository/);
    await expect(
      w.client.call("plugins", "add", { repo: "ext::sh -c 'touch /tmp/x'" }),
    ).rejects.toThrow(/cannot read/);
  });
});

describe("the plugins target", () => {
  it("lists none on a host that has none installed", async () => {
    const w = await world();
    w.client.subscribe("plugins");
    await until(
      () =>
        w.client.section<PluginsSections["list"]>("plugins", "list") !==
        undefined,
    );
    expect(views(w)).toEqual([]);
  });

  it("publishes the toolkits section and rejects unready @composio/* agents over the wire", async () => {
    const w = await world();
    w.client.subscribe("plugins");
    await until(
      () =>
        w.client.section<PluginToolkitView[]>("plugins", "toolkits") !==
        undefined,
    );
    expect(
      w.client.section<PluginToolkitView[]>("plugins", "toolkits"),
    ).toEqual([]);
    const primaryId = w.host.db
      .query<{ id: string }, []>(
        "SELECT id FROM machine WHERE kind = 'primary'",
      )
      .get()?.id;
    await expect(
      w.client.call("agents", "create", {
        name: "ExtAgent",
        runtime: "claude",
        machineId: primaryId,
        plugins: ["@composio/gmail"],
      }),
    ).rejects.toThrow(/not connected or ready/);
    const ext = await w.agent("ExtOk", { runtime: "claude", model: null });
    await expect(
      w.client.call("agents", "update", {
        agentId: ext.id,
        plugins: ["@composio/gmail"],
      }),
    ).rejects.toThrow(/not connected or ready/);
  });
});

const PLUGIN_SCHEMA =
  "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  githubProxy.prefix = "";
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function runGit(dir: string, ...args: string[]): Promise<string> {
  const child = Bun.spawn(["git", ...args], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.com",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.com",
    },
  });
  const out = await new Response(child.stdout).text();
  if ((await child.exited) !== 0)
    throw new Error(await new Response(child.stderr).text());
  return out.trim();
}

async function makePluginsEnv() {
  const dataDir = await tempDir("eta-p12-");
  const db = openDatabase(":memory:");
  cleanups.push(() => db.close());
  applyMigrations(db, loadMigrations());
  const agents = new AgentStore(db);
  const machines = new MachineStore(db);
  machines.ensurePrimary({ name: "primary", home: "/home/u", os: "linux" });
  const plugins = new Plugins({
    db,
    dataDir,
    key: Buffer.alloc(32, 3),
    agents,
    machines,
    hub: { onReady: () => {} } as never,
    changed: () => {},
    warn: () => {},
  });
  await mkdir(join(dataDir, "plugins"), { recursive: true });
  return { dataDir, db, agents, machines, plugins };
}

const rowCount = (db: Database, table: string, where: string, value: string) =>
  db
    .query<{ n: number }, [string]>(
      `SELECT COUNT(*) AS n FROM ${table} WHERE ${where} = ?`,
    )
    .get(value)!.n;

describe("plugin rows saveSource & removeSource", () => {
  it("updates rev on saveSource conflict and deletes plugin_config, plugin_agent_level and agent_plugin on removeSource", async () => {
    const { db, agents, plugins } = await makePluginsEnv();
    const ada = agents.create({ name: "Ada", model: "openai:gpt-5" });
    const sha1 = "a".repeat(40);
    const sha2 = "b".repeat(40);

    plugins.rows.saveSource({
      name: "demo",
      repo: "https://example.com/r.git",
      rev: sha1,
      path: "",
      sha: sha1,
      ref: null,
    });
    plugins.rows.saveSource({
      name: "demo",
      repo: "https://example.com/r.git",
      rev: "main",
      path: "",
      sha: sha2,
      ref: "refs/heads/main",
    });
    expect(plugins.rows.source("demo")).toMatchObject({
      rev: "main",
      sha: sha2,
      ref: "refs/heads/main",
    });

    plugins.rows.saveValues("demo", { api_key: "secret-123" });
    plugins.rows.saveLevel("demo", "api_key", "none");
    plugins.rows.setEnabled(ada.id, ["demo"]);
    plugins.rows.setDisabled("demo", true);

    plugins.rows.removeSource("demo");
    expect(plugins.rows.source("demo")).toBeUndefined();
    expect(rowCount(db, "plugin_config", "plugin", "demo")).toBe(0);
    expect(rowCount(db, "plugin_agent_level", "plugin", "demo")).toBe(0);
    expect(rowCount(db, "agent_plugin", "plugin", "demo")).toBe(0);
    expect(rowCount(db, "plugin_disabled", "plugin", "demo")).toBe(0);
    expect(plugins.rows.enabled(ada.id)).toEqual([]);
    expect(plugins.skipped(ada.id)).toEqual([]);
  });
});

describe("startup restore() respects plugins.githubProxy", () => {
  it("loads stored plugins.githubProxy before plugins.start() restores missing git sources", async () => {
    const dataDir = await tempDir("eta-proxy-boot-");
    const dbPath = databasePath(dataDir);
    const proxyPrefix = "http://127.0.0.1:1/px/";
    const db = openDatabase(dbPath);
    applyMigrations(db, loadMigrations());
    new SettingStore(db).set(PROXY_KEY, proxyPrefix);
    db.query(
      `INSERT INTO plugin_source (name, repo, rev, path, sha, ref, added_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "gh-plugin",
      "https://github.com/acme/missing-plugin.git",
      "main",
      "",
      "a".repeat(40),
      "refs/heads/main",
      Date.now(),
    );
    db.close();

    // Ensure prefix starts empty before product startup.
    githubProxy.prefix = "";
    const warnings: string[] = [];
    const host = await testHost({
      dataDir,
      warn: (message) => warnings.push(message),
    });
    cleanups.push(() => host.close());

    expect(githubProxy.prefix).toBe(proxyPrefix);
    // `fetchInto` only appends "(through the GitHub proxy)" if `githubProxy.prefix` was already set when `restore()` ran.
    expect(
      warnings.some(
        (line) =>
          line.includes("gh-plugin") &&
          line.includes("(through the GitHub proxy)"),
      ),
    ).toBe(true);
  });
});

describe("local-vs-git @git collision & isServerPlugin foreign layouts", () => {
  it("supports updating and removing a colliding <name>@git entry without wiping local config", async () => {
    const { dataDir, agents, plugins } = await makePluginsEnv();
    const ada = agents.create({ name: "Ada", model: "openai:gpt-5" });
    const repoDir = await tempDir("eta-collide-repo-");
    await runGit(repoDir, "init", "-q", "-b", "main");
    await runGit(repoDir, "config", "uploadpack.allowAnySHA1InWant", "true");
    await cp(FIXTURE, repoDir, { recursive: true });
    await runGit(repoDir, "add", ".");
    await runGit(repoDir, "commit", "-qm", "v1");
    const sha1 = await runGit(repoDir, "rev-parse", "HEAD");

    // Add from git first.
    expect(await plugins.registry.add(`file://${repoDir}`, "main", "")).toBe(
      "hello-plugin",
    );
    expect(plugins.registry.get("hello-plugin")?.source.kind).toBe("git");

    // Now drop a local plugin with the same name and configure/enable it.
    await cp(FIXTURE, join(dataDir, "plugins", "hello-plugin"), {
      recursive: true,
    });
    await plugins.registry.refresh();
    expect(plugins.registry.get("hello-plugin")?.source.kind).toBe("local");
    const colliding = plugins.registry.get("hello-plugin@git");
    expect(colliding).toMatchObject({
      name: "hello-plugin@git",
      source: { kind: "git", sha: sha1 },
      problem: "another plugin is named hello-plugin",
    });

    plugins.rows.saveValues("hello-plugin", { api_key: "sk-local-keep" });
    plugins.rows.setEnabled(ada.id, ["hello-plugin"]);

    // Advance the git repo and update via the colliding `@git` name.
    await writeFile(join(repoDir, "README.md"), "updated\n");
    await runGit(repoDir, "add", ".");
    await runGit(repoDir, "commit", "-qm", "v2");
    const sha2 = await runGit(repoDir, "rev-parse", "HEAD");
    await plugins.registry.update("hello-plugin@git");
    expect(plugins.rows.source("hello-plugin")?.sha).toBe(sha2);

    // Removing the local name must be refused; removing `@git` removes only the git source.
    await expect(plugins.registry.remove("hello-plugin")).rejects.toThrow(
      /not from git/,
    );
    await plugins.registry.remove("hello-plugin@git");
    expect(plugins.registry.get("hello-plugin@git")).toBeUndefined();
    expect(plugins.registry.get("hello-plugin")?.source.kind).toBe("local");
    expect(plugins.rows.source("hello-plugin")).toBeUndefined();
    // Local plugin's config and agent bindings stay intact.
    expect(plugins.rows.values("hello-plugin")).toEqual({
      api_key: "sk-local-keep",
    });
    expect(plugins.rows.enabled(ada.id)).toEqual(["hello-plugin"]);
  });

  it("loads local directories with package.json[eta-plugin] when .claude-plugin or .cursor-plugin manifest exists", async () => {
    const { dataDir, plugins } = await makePluginsEnv();
    for (const [dirName, manifestDir] of [
      ["claude-both", ".claude-plugin"],
      ["cursor-both", ".cursor-plugin"],
    ] as const) {
      const dir = join(dataDir, "plugins", dirName);
      await mkdir(join(dir, manifestDir), { recursive: true });
      await writeFile(
        join(dir, "package.json"),
        JSON.stringify({ name: dirName, "eta-plugin": "./index.js" }),
      );
      await writeFile(
        join(dir, manifestDir, "plugin.json"),
        JSON.stringify({ name: dirName, description: "Dual layout" }),
      );
    }
    await plugins.registry.refresh();
    expect(plugins.registry.get("claude-both")?.plugin?.manifest.name).toBe(
      "claude-both",
    );
    expect(plugins.registry.get("cursor-both")?.plugin?.manifest.name).toBe(
      "cursor-both",
    );
  });
});

describe("granular checkPlugins, virtual skippedPlugins & setLevel stamp invalidation", () => {
  it("reports distinct actionable errors for missing, invalid manifest, needs config, and unready Composio toolkits", async () => {
    const { dataDir, plugins } = await makePluginsEnv();
    // 1. Invalid manifest plugin
    const brokenDir = join(dataDir, "plugins", "broken-plug");
    await mkdir(brokenDir, { recursive: true });
    await writeFile(join(brokenDir, "plugin.json"), "{not-json");
    // 2. Needs configuring plugin
    const cfgDir = join(dataDir, "plugins", "needs-cfg");
    await mkdir(cfgDir, { recursive: true });
    await writeFile(
      join(cfgDir, "plugin.json"),
      JSON.stringify({
        $schema: PLUGIN_SCHEMA,
        name: "needs-cfg",
        extensions: {
          "tech.0xfe.eta": {
            config: {
              token: { type: "string", title: "Token", required: true },
            },
          },
        },
      }),
    );
    await plugins.registry.refresh();
    plugins.setVirtual({
      owns: (name) => name.startsWith("@composio/"),
      has: (name) => name === "@composio/gmail",
      mcpSource: () => undefined,
      identity: () => "sess-1",
      demand: () => {},
      refresh: () => {},
      toolkitsFor: () => [],
      secrets: () => [],
      onChange: () => {},
    });

    expect(() => checkPlugins(plugins, undefined, ["nope"])).toThrow(
      /not installed/,
    );
    expect(() => checkPlugins(plugins, undefined, ["broken-plug"])).toThrow(
      /manifest is invalid/,
    );
    expect(() => checkPlugins(plugins, undefined, ["needs-cfg"])).toThrow(
      /needs configuring/,
    );
    expect(() => checkPlugins(plugins, undefined, ["@composio/slack"])).toThrow(
      /not connected or ready/,
    );
    expect(() =>
      checkPlugins(plugins, undefined, ["@composio/gmail"]),
    ).not.toThrow();
  });

  it("surfaces @composio/* virtual plugins in skippedPlugins only for remote daemon eta agents", async () => {
    const { agents, machines, plugins } = await makePluginsEnv();
    const fingerprint = "a".repeat(64);
    const { code } = machines.enroll("remote-box");
    const daemon = machines.exchange({
      code,
      fingerprint,
      hostname: "remote-box",
      home: "/home/remote",
      os: "linux",
    });
    machines.approve(daemon.id, fingerprint);

    plugins.setVirtual({
      owns: (name) => name.startsWith("@composio/"),
      has: (name) => name === "@composio/gmail",
      mcpSource: (names) =>
        names.includes("@composio/gmail")
          ? {
              name: "composio",
              servers: {
                composio: {
                  type: "http",
                  url: "https://composio.example/mcp",
                },
              },
            }
          : undefined,
      identity: () => "sess-gmail",
      demand: () => {},
      refresh: () => {},
      toolkitsFor: () => [],
      secrets: () => [],
      onChange: () => {},
    });

    const primaryEta = agents.create({
      name: "PrimaryEta",
      runtime: "eta",
      model: "openai:gpt-5",
    });
    const externalClaude = agents.create({
      name: "ExternalClaude",
      runtime: "claude",
      model: null,
    });
    const remoteDaemonClaude = agents.create({
      name: "RemoteDaemonClaude",
      runtime: "claude",
      model: null,
      machineId: daemon.id,
    });
    const remoteDaemonEta = agents.create({
      name: "RemoteDaemon",
      runtime: "eta",
      model: "openai:gpt-5",
      machineId: daemon.id,
    });

    for (const agent of [
      primaryEta,
      externalClaude,
      remoteDaemonClaude,
      remoteDaemonEta,
    ])
      plugins.rows.setEnabled(agent.id, ["@composio/gmail"]);

    expect(plugins.skipped(primaryEta.id)).toEqual([]);
    expect(plugins.mcpSourcesFor(primaryEta.id)).toHaveLength(1);

    expect(plugins.skipped(externalClaude.id)).toEqual([]);
    expect(plugins.toolkitServersFor(externalClaude.id)).toHaveLength(1);

    expect(plugins.skipped(remoteDaemonClaude.id)).toEqual([]);
    expect(plugins.toolkitServersFor(remoteDaemonClaude.id)).toHaveLength(1);

    expect(plugins.skipped(remoteDaemonEta.id)).toEqual(["@composio/gmail"]);
    expect(plugins.stampOf(remoteDaemonEta.id)).toBe("");
  });

  it("invalidates stampOf when setLevel modifies plugin_agent_level", async () => {
    const { dataDir, agents, plugins } = await makePluginsEnv();
    const dir = join(dataDir, "plugins", "secret-plug");
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "plugin.json"),
      JSON.stringify({
        $schema: PLUGIN_SCHEMA,
        name: "secret-plug",
        extensions: {
          "tech.0xfe.eta": {
            config: {
              api_key: {
                type: "string",
                title: "API Key",
                required: true,
                secret: true,
                agent: "value",
              },
            },
          },
        },
      }),
    );
    await plugins.registry.refresh();
    plugins.configure("secret-plug", { api_key: "top-secret" });
    const ada = agents.create({ name: "Ada", model: "openai:gpt-5" });
    plugins.rows.setEnabled(ada.id, ["secret-plug"]);

    const initial = plugins.stampOf(ada.id);
    plugins.setLevel("secret-plug", "api_key", "none");
    const lowered = plugins.stampOf(ada.id);
    expect(lowered).not.toBe(initial);

    plugins.setLevel("secret-plug", "api_key", "file");
    const raised = plugins.stampOf(ada.id);
    expect(raised).not.toBe(lowered);
    expect(raised).not.toBe(initial);

    // Restoring default matches the initial stamp again.
    plugins.setLevel("secret-plug", "api_key", "value");
    expect(plugins.stampOf(ada.id)).toBe(initial);
  });
});

describe("bundledAgents on PluginView for local plugins", () => {
  it("exposes bundled agents from native and Claude Code local plugins while keeping enabled agents separate", async () => {
    const { dataDir, agents, plugins } = await makePluginsEnv();

    // 1. Native local plugin with frontmatter & plain markdown agents
    const nativeDir = join(dataDir, "plugins", "native-pack");
    await mkdir(join(nativeDir, "agents"), { recursive: true });
    await writeFile(
      join(nativeDir, "plugin.json"),
      JSON.stringify({
        $schema: PLUGIN_SCHEMA,
        name: "native-pack",
        version: "1.0.0",
        description: "Local pack",
      }),
    );
    await writeFile(
      join(nativeDir, "agents", "code-reviewer.md"),
      [
        "---",
        "name: Code Reviewer",
        "description: Reviews code for bugs and regressions.",
        "tools: Read, Grep",
        "---",
        "",
        "Carefully review pull requests and cite concrete risks.",
      ].join("\n"),
    );
    await writeFile(
      join(nativeDir, "agents", "docs-writer.md"),
      "# Docs Writer\n\nWrites clear user guides.\n\nKeep examples concise.\n",
    );

    // 2. Claude Code layout plugin with custom manifest.agents path
    const claudeDir = join(dataDir, "plugins", "claude-pack");
    await mkdir(join(claudeDir, ".claude-plugin"), { recursive: true });
    await mkdir(join(claudeDir, "agents"), { recursive: true });
    await mkdir(join(claudeDir, "extra"), { recursive: true });
    await writeFile(
      join(claudeDir, ".claude-plugin", "plugin.json"),
      JSON.stringify({
        name: "claude-pack",
        agents: ["./agents/", "./extra/triage.md"],
      }),
    );
    await writeFile(
      join(claudeDir, "agents", "qa-bot.md"),
      "Verify edge cases before merging.",
    );
    await writeFile(
      join(claudeDir, "extra", "triage.md"),
      "---\nname: Issue Triage\ndescription: Categorizes incoming issues.\n---\n\nLabel and prioritize bug reports.",
    );

    // 3. Minimal plugin without agents/
    const plainDir = join(dataDir, "plugins", "plain-pack");
    await mkdir(plainDir, { recursive: true });
    await writeFile(
      join(plainDir, "plugin.json"),
      JSON.stringify({ $schema: PLUGIN_SCHEMA, name: "plain-pack" }),
    );

    await plugins.registry.refresh();
    const ada = agents.create({ name: "Ada", model: "openai:gpt-5" });
    plugins.rows.setEnabled(ada.id, ["native-pack"]);

    const byName = Object.fromEntries(
      plugins.view().map((item) => [item.name, item]),
    );

    expect(byName["native-pack"]!.agents).toEqual([
      { id: ada.id, name: "Ada" },
    ]);
    expect(byName["native-pack"]!.bundledAgents).toEqual([
      {
        id: "code-reviewer",
        name: "Code Reviewer",
        description: "Reviews code for bugs and regressions.",
        path: "agents/code-reviewer.md",
        instructions: "Carefully review pull requests and cite concrete risks.",
      },
      {
        id: "docs-writer",
        name: "Docs Writer",
        description: "Writes clear user guides.",
        path: "agents/docs-writer.md",
        instructions:
          "# Docs Writer\n\nWrites clear user guides.\n\nKeep examples concise.",
      },
    ]);

    expect(byName["claude-pack"]!.reports).toEqual([]);
    expect(byName["claude-pack"]!.bundledAgents).toEqual([
      {
        id: "qa-bot",
        name: "Qa Bot",
        description: "",
        path: "agents/qa-bot.md",
        instructions: "Verify edge cases before merging.",
      },
      {
        id: "triage",
        name: "Issue Triage",
        description: "Categorizes incoming issues.",
        path: "extra/triage.md",
        instructions: "Label and prioritize bug reports.",
      },
    ]);

    expect(byName["plain-pack"]!.bundledAgents).toEqual([]);
  });

  it("publishes bundledAgents over the live plugins wire target", async () => {
    const dataDir = await tempDir("eta-p3-wire-");
    const w = await world({ dataDir });
    const pluginDir = join(dataDir, "plugins", "wire-agents");
    await mkdir(join(pluginDir, "agents"), { recursive: true });
    await writeFile(
      join(pluginDir, "plugin.json"),
      JSON.stringify({ $schema: PLUGIN_SCHEMA, name: "wire-agents" }),
    );
    await writeFile(
      join(pluginDir, "agents", "helper.md"),
      "---\nname: Helper\ndescription: Assists with tasks.\n---\n\nBe concise and accurate.",
    );

    await w.client.call("plugins", "recheck", {});
    w.client.subscribe("plugins");
    await until(() =>
      (w.client.section<PluginView[]>("plugins", "list") ?? []).some(
        (item) => item.name === "wire-agents",
      ),
    );
    const list = w.client.section<PluginView[]>("plugins", "list") ?? [];
    const wirePlugin = list.find((item) => item.name === "wire-agents")!;
    expect(wirePlugin.bundledAgents).toEqual([
      {
        id: "helper",
        name: "Helper",
        description: "Assists with tasks.",
        path: "agents/helper.md",
        instructions: "Be concise and accurate.",
      },
    ]);
  });
});
