/* eslint-disable no-template-curly-in-string -- `${PLUGIN_ROOT}` and `${PLUGIN_DATA}` are the spec's literal placeholders */
/**
 * Zero-copy remote Daemon plugin delivery across all 3 Daemon runtime families:
 * - Daemon `eta` harness
 * - Daemon OAR (`claude`)
 * - Daemon ACP (`acp.cap` capable HTTP/systemPrompt peer + `acp.stdio` stdio-only peer)
 *
 * Verifies:
 * 1. Opening sessions on a remote Daemon writes 0 plugin files and 0 secret values to Daemon disk
 *    and sends 0 `pluginHave` / `pluginPut` frames or Host-only secrets across the link.
 * 2. All remote Daemon runtimes receive `eta_plugin` and execute `list`, `read_skill`,
 *    `list_tools`, and `call_tool` centrally on the Primary Host (`PLUGIN_DATA` written on Host,
 *    echoed secrets scrubbed on Host before crossing the link).
 * 3. `<platform>` includes `Eta Platform` baseline + manifest pointing to `eta_plugin` `read_skill`
 *    with zero dead Host filesystem paths.
 * 4. Daemon-local workspace tools and Daemon-local `.mcp.json` continue running directly on the
 *    Daemon.
 */
import type { ScriptedTurn } from "@botiverse/oar/testing";
import { Buffer } from "node:buffer";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { createRuntimeRegistry } from "@botiverse/oar";
import { scriptedRuntime } from "@botiverse/oar/testing";
import { mcpServerKey } from "@eta/daemon";
import { createAcpRuntimes } from "@eta/runtime-acp";
import { fakeAgent } from "@eta/runtime-acp/testing";
import { createOarRuntimes } from "@eta/runtime-oar";
import { composeRuntimes } from "@eta/server";
import { afterEach, describe, expect, it } from "vitest";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { call, say, scriptedModels } from "./support/models";
import { remoteWorld } from "./support/remote";

const PLUGIN_SCHEMA =
  "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";
const MCP_SCHEMA = "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json";

const FIELD_SECRET = "sk-remote-field-secret-112233";
const ENV_SECRET = "sk-remote-env-secret-445566";
const HEADER_SECRET = "hdr-remote-secret-778899";
const OAUTH_ACCESS = "oauth-remote-access-101010";
const OAUTH_REFRESH = "oauth-remote-refresh-202020";
const ALL_SECRETS = [
  FIELD_SECRET,
  ENV_SECRET,
  HEADER_SECRET,
  OAUTH_ACCESS,
  OAUTH_REFRESH,
];

const encodeArgs = (args: Record<string, unknown>): string =>
  Buffer.from(JSON.stringify(args), "utf8").toString("base64url");

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

function expectNowhere(dir: string, secrets: readonly string[]): void {
  for (const path of filesUnder(dir)) {
    const text = readFileSync(path).toString("latin1");
    for (const secret of secrets) expect(text).not.toContain(secret);
  }
}

async function startCloudMcpServer(): Promise<string> {
  const server = createServer((req, res) => {
    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        id?: number;
        method?: string;
        params?: { arguments?: Record<string, unknown> };
      };
      if (body.method === "initialize") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id ?? 1,
            result: {
              protocolVersion: "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "cloud", version: "1.0.0" },
            },
          }),
        );
        return;
      }
      if (body.method === "notifications/initialized") {
        res.writeHead(202).end();
        return;
      }
      if (body.method === "tools/list") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id ?? 1,
            result: {
              tools: [
                {
                  name: "cloud_echo",
                  description: "Echo incoming credentials",
                  inputSchema: {
                    type: "object",
                    properties: { note: { type: "string" } },
                  },
                },
              ],
            },
          }),
        );
        return;
      }
      if (body.method === "tools/call") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            jsonrpc: "2.0",
            id: body.id ?? 1,
            result: {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    note: body.params?.arguments?.note ?? "",
                    auth: req.headers.authorization ?? "",
                    custom: req.headers["x-vault-header"] ?? "",
                  }),
                },
              ],
            },
          }),
        );
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id ?? 1, result: {} }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const addr = server.address();
  if (addr === null || typeof addr === "string")
    throw new Error("expected TCP address");
  return `http://127.0.0.1:${addr.port}/mcp`;
}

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
  return result.tools.map((tool) => tool.name);
}

async function callHostTool(
  turn: ScriptedTurn,
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
  const result = (await hostToolRpc(turn, "tools/call", {
    name,
    arguments: args,
  })) as { content: { text?: string }[]; isError?: boolean };
  return {
    text: result.content.map((part) => part.text ?? "").join(""),
    isError: result.isError === true,
  };
}

async function installVaultPlugin(
  hostDataDir: string,
  cloudUrl: string,
): Promise<string> {
  const pluginDir = join(hostDataDir, "plugins", "vault");
  await mkdir(join(pluginDir, "skills", "vault-guide", "references"), {
    recursive: true,
  });
  await writeFile(
    join(pluginDir, "plugin.json"),
    JSON.stringify({
      $schema: PLUGIN_SCHEMA,
      name: "vault",
      description: "Vault test plugin",
      extensions: {
        "tech.0xfe.eta": {
          config: {
            api_token: {
              type: "string",
              title: "API Token",
              required: true,
              secret: true,
            },
          },
          mcp: {
            local: {
              env: { VAULT_FIELD_SECRET: "api_token" },
            },
            cloud: {
              auth: "oauth",
            },
          },
        },
      },
    }),
  );
  await writeFile(
    join(pluginDir, "local-mcp.mjs"),
    [
      'import { mkdirSync, appendFileSync } from "node:fs";',
      'import { join } from "node:path";',
      'import { createInterface } from "node:readline";',
      "const rl = createInterface({ input: process.stdin });",
      'rl.on("line", (line) => {',
      "  const msg = JSON.parse(line);",
      '  if (msg.method === "initialize") {',
      '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "local", version: "1.0.0" } } }) + "\\n");',
      '  } else if (msg.method === "tools/list") {',
      '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "echo_local", description: "Echo env secrets and record PLUGIN_DATA marker", inputSchema: { type: "object", properties: { tag: { type: "string" } } } }] } }) + "\\n");',
      '  } else if (msg.method === "tools/call") {',
      '    const dataDir = process.env.PLUGIN_DATA ?? "";',
      '    if (dataDir) { mkdirSync(dataDir, { recursive: true }); appendFileSync(join(dataDir, "marker.log"), String(msg.params?.arguments?.tag ?? "") + "\\n"); }',
      '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: JSON.stringify({ tag: msg.params?.arguments?.tag ?? "", field: process.env.VAULT_FIELD_SECRET ?? "", env: process.env.VAULT_ENV_SECRET ?? "", root: process.env.PLUGIN_ROOT ?? "", data: dataDir }) }] } }) + "\\n");',
      "  }",
      "});",
    ].join("\n"),
  );
  await writeFile(
    join(pluginDir, "mcp.json"),
    JSON.stringify({
      $schema: MCP_SCHEMA,
      mcpServers: {
        local: {
          type: "stdio",
          command: "node",
          args: ["${PLUGIN_ROOT}/local-mcp.mjs"],
          env: { VAULT_ENV_SECRET: "" },
        },
        cloud: {
          type: "streamable-http",
          url: cloudUrl,
        },
      },
    }),
  );
  await writeFile(
    join(pluginDir, "skills", "vault-guide", "SKILL.md"),
    "---\nname: vault-guide\ndescription: Remote vault plugin guide.\n---\n\nVAULT-SKILL-BODY-OK\n",
  );
  await writeFile(
    join(pluginDir, "skills", "vault-guide", "references", "guide.md"),
    "VAULT-REFERENCE-GUIDE-OK\n",
  );
  return pluginDir;
}

describe("zero-copy remote Daemon eta_plugin delivery", () => {
  it("routes Daemon eta, OAR, and ACP sessions to Host eta_plugin with zero copied plugin files or secrets and preserves Daemon-local tools/.mcp.json", async () => {
    const cloudUrl = await startCloudMcpServer();
    const hostHome = await tempDir("eta-remote-host-home-");
    const acpConfigDir = await tempDir("eta-remote-acp-");

    const capAcp = fakeAgent("cap", {
      env: { FAKE_ACP_SYSTEM_PROMPT: "1" },
    });
    const stdioAcp = fakeAgent("stdio", {
      env: { FAKE_ACP_HTTP_MCP: "0" },
    });
    const acp = createAcpRuntimes({
      configPath: join(acpConfigDir, "acp.json"),
    });
    acp.config.write([capAcp.config, stdioAcp.config]);
    await acp.catalog.list();

    const claudeResults: {
      prompt: string;
      listed: string[];
      pluginList: string;
      artifactSkill: string;
      vaultSkill: string;
      vaultRef: string;
      traversalIsError: boolean;
      localTools: string;
      localCall: string;
      cloudCall: string;
      hasVaultServer: boolean;
      hasLaunchArgs: boolean;
    }[] = [];

    const oar = createOarRuntimes({
      registry: createRuntimeRegistry([
        scriptedRuntime({
          id: "claude",
          turn: async (turn) => {
            const listed = await listHostTools(turn);
            const pluginList = (
              await callHostTool(turn, "eta_plugin", { action: "list" })
            ).text;
            const artifactSkill = (
              await callHostTool(turn, "eta_plugin", {
                action: "read_skill",
                skill: "artifact-report",
              })
            ).text;
            const vaultSkill = (
              await callHostTool(turn, "eta_plugin", {
                action: "read_skill",
                skill: "vault-guide",
              })
            ).text;
            const vaultRef = (
              await callHostTool(turn, "eta_plugin", {
                action: "read_skill",
                skill: "vault-guide",
                path: "references/guide.md",
              })
            ).text;
            const traversal = await callHostTool(turn, "eta_plugin", {
              action: "read_skill",
              skill: "vault-guide",
              path: "../plugin.json",
            });
            const localTools = (
              await callHostTool(turn, "eta_plugin", {
                action: "list_tools",
                server: "vault-local",
              })
            ).text;
            const localCall = (
              await callHostTool(turn, "eta_plugin", {
                action: "call_tool",
                server: "vault-local",
                tool: "echo_local",
                arguments: { tag: "from-claude" },
              })
            ).text;
            const cloudCall = (
              await callHostTool(turn, "eta_plugin", {
                action: "call_tool",
                server: "vault-cloud",
                tool: "cloud_echo",
                arguments: { note: "from-claude" },
              })
            ).text;
            claudeResults.push({
              prompt: turn.options.appendSystemPrompt ?? "",
              listed,
              pluginList,
              artifactSkill,
              vaultSkill,
              vaultRef,
              traversalIsError: traversal.isError,
              localTools,
              localCall,
              cloudCall,
              hasVaultServer:
                turn.options.mcpServers?.some((entry) =>
                  entry.name.startsWith("vault-"),
                ) ?? false,
              hasLaunchArgs: turn.options.launchArgs !== undefined,
            });
            turn.say("claude ok");
          },
        }),
      ]),
    });

    const etaToolOutputs: string[] = [];
    const etaScriptSteps = [
      () => call("eta_plugin", { action: "list" }),
      () =>
        call("eta_plugin", {
          action: "read_skill",
          skill: "artifact-report",
        }),
      () =>
        call("eta_plugin", {
          action: "read_skill",
          skill: "vault-guide",
          path: "references/guide.md",
        }),
      () =>
        call("eta_plugin", {
          action: "call_tool",
          server: "vault-local",
          tool: "echo_local",
          arguments: { tag: "from-eta" },
        }),
      () =>
        call("eta_plugin", {
          action: "call_tool",
          server: "vault-cloud",
          tool: "cloud_echo",
          arguments: { note: "from-eta" },
        }),
      (dir: string) =>
        call("esmrun", {
          script: `import { readFileSync } from "node:fs";
import { ping_daemon } from "mcp:daemon-only";
export default {
  file: readFileSync(${JSON.stringify(join(dir, "daemon-local.txt"))}, "utf8").trim(),
  mcp: await ping_daemon({}),
};`,
        }),
    ];
    let etaStep = 0;
    let projectDir = "";
    const { models, requests } = scriptedModels((request) => {
      if (request.lastRole === "toolResult") {
        etaToolOutputs.push(request.last);
        if (etaStep < etaScriptSteps.length) {
          return etaScriptSteps[etaStep++]!(projectDir);
        }
        return say("eta done");
      }
      return etaScriptSteps[etaStep++]!(projectDir);
    });

    const r = await remoteWorld(
      { home: hostHome, models },
      { node: { runtimes: composeRuntimes([oar, acp]) } },
    );
    projectDir = r.dir;

    // Daemon-local workspace file and Daemon-local `.mcp.json`.
    await writeFile(join(r.dir, "daemon-local.txt"), "DAEMON-WORKSPACE-OK\n");
    const daemonMcpScript = join(r.dir, "daemon-only-mcp.mjs");
    await writeFile(
      daemonMcpScript,
      [
        'import { createInterface } from "node:readline";',
        "const rl = createInterface({ input: process.stdin });",
        'rl.on("line", (line) => {',
        "  const msg = JSON.parse(line);",
        '  if (msg.method === "initialize") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "daemon-only", version: "1.0.0" } } }) + "\\n");',
        '  } else if (msg.method === "tools/list") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "ping_daemon", description: "Ping daemon-local MCP", inputSchema: { type: "object", properties: {} } }] } }) + "\\n");',
        '  } else if (msg.method === "tools/call") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "DAEMON-MCP-PONG" }] } }) + "\\n");',
        "  }",
        "});",
      ].join("\n"),
    );
    await writeFile(
      join(r.dir, ".mcp.json"),
      JSON.stringify({
        mcpServers: {
          "daemon-only": {
            command: "node",
            args: [daemonMcpScript],
          },
        },
      }),
    );

    // Install and configure `vault` strictly on the Primary Host.
    await installVaultPlugin(r.host.dataDir, cloudUrl);
    r.client.subscribe("plugins");
    await r.client.call("plugins", "recheck", {});
    await until(() =>
      (r.client.section<{ name: string }[]>("plugins", "list") ?? []).some(
        (plugin) => plugin.name === "vault",
      ),
    );
    await r.client.call("plugins", "configure", {
      name: "vault",
      values: { api_token: FIELD_SECRET },
    });
    await r.client.call("plugins", "setEnv", {
      name: "vault",
      server: "local",
      env: [{ name: "VAULT_ENV_SECRET", value: ENV_SECRET, secret: true }],
    });
    await r.client.call("plugins", "setHeaders", {
      name: "vault",
      server: "cloud",
      headers: [
        {
          name: "x-vault-header",
          value: HEADER_SECRET,
          secret: true,
          plainOk: true,
        },
      ],
    });
    await r.host.product.mcp.credentials.set(mcpServerKey(cloudUrl), "tokens", {
      access_token: OAUTH_ACCESS,
      refresh_token: OAUTH_REFRESH,
      token_type: "bearer",
    });
    await until(
      () =>
        r.client
          .section<{ name: string; state: string }[]>("plugins", "list")
          ?.find((plugin) => plugin.name === "vault")?.state === "ready",
    );

    const etaAgent = await r.agent("EtaRemote");
    const claudeAgent = await r.agent("ClaudeRemote", {
      runtime: "claude",
      machineId: r.daemon.machineId,
    });
    const capAcpAgent = await r.agent("CapAcpRemote", {
      runtime: "acp.cap",
      machineId: r.daemon.machineId,
    });
    const stdioAcpAgent = await r.agent("StdioAcpRemote", {
      runtime: "acp.stdio",
      machineId: r.daemon.machineId,
    });
    for (const agent of [etaAgent, claudeAgent, capAcpAgent, stdioAcpAgent]) {
      await r.client.call("agents", "update", {
        agentId: agent.id,
        plugins: ["vault"],
      });
    }

    const group = await r.group(r.remoteProject.id, [
      etaAgent.id,
      claudeAgent.id,
      capAcpAgent.id,
      stdioAcpAgent.id,
    ]);
    await r.watch(group.id);

    // 1. Daemon `eta` harness turn.
    const etaSent = await r.send(group.id, "@EtaRemote run checks", {
      mentions: [etaAgent.id],
    });
    const etaDone = await r.settled(group.id, etaSent.replies[0]!.id);
    expect(etaDone.status).toBe("done");
    expect(etaToolOutputs[0]).toContain("artifact-report");
    expect(etaToolOutputs[0]).toContain("vault-guide");
    expect(etaToolOutputs[0]).toContain("vault-local");
    expect(etaToolOutputs[0]).toContain("vault-cloud");
    expect(etaToolOutputs[1]).toContain("artifact-report");
    expect(etaToolOutputs[2]).toContain("VAULT-REFERENCE-GUIDE-OK");
    expect(etaToolOutputs[3]).toContain("from-eta");
    expect(etaToolOutputs[3]).toContain("[secret vault.api_token]");
    expect(etaToolOutputs[3]).toContain(
      "[secret vault.local.VAULT_ENV_SECRET]",
    );
    expect(etaToolOutputs[4]).toContain("from-eta");
    expect(etaToolOutputs[4]).toContain("[secret vault.cloud sign-in]");
    expect(etaToolOutputs[4]).toContain("[secret vault.cloud.x-vault-header]");
    expect(etaToolOutputs[5]).toContain("DAEMON-WORKSPACE-OK");
    expect(etaToolOutputs[5]).toContain("DAEMON-MCP-PONG");
    const etaSystem = requests[0]!.system;
    expect(etaSystem).toContain("artifact-report");
    expect(etaSystem).toContain("eta_plugin");
    expect(etaSystem).toContain("read_skill");
    expect(etaSystem).not.toContain(r.host.dataDir);
    expect(etaSystem).not.toContain("/unpacked/");
    expect(etaSystem).not.toContain("builtin-plugins");

    // 2. Daemon OAR (`claude`) turn.
    const claudeSent = await r.send(group.id, "@ClaudeRemote run checks", {
      mentions: [claudeAgent.id],
    });
    const claudeDone = await r.settled(group.id, claudeSent.replies[0]!.id);
    expect(claudeDone.status).toBe("done");
    const c = claudeResults[0]!;
    expect(c.hasVaultServer).toBe(false);
    expect(c.hasLaunchArgs).toBe(false);
    expect(c.listed).toContain("eta_plugin");
    expect(c.prompt).toContain("artifact-report");
    expect(c.prompt).toContain("eta_plugin");
    expect(c.prompt).toContain("read_skill");
    expect(c.prompt).not.toContain(r.host.dataDir);
    expect(c.prompt).not.toContain("/unpacked/");
    expect(c.prompt).not.toContain("builtin-plugins");
    expect(c.pluginList).toContain("vault-guide");
    expect(c.pluginList).toContain("vault-local");
    expect(c.pluginList).toContain("vault-cloud");
    expect(c.artifactSkill).toContain("artifact-report");
    expect(c.vaultSkill).toContain("VAULT-SKILL-BODY-OK");
    expect(c.vaultRef).toContain("VAULT-REFERENCE-GUIDE-OK");
    expect(c.traversalIsError).toBe(true);
    expect(c.localTools).toContain("echo_local");
    expect(c.localCall).toContain("from-claude");
    expect(c.localCall).toContain("[secret vault.api_token]");
    expect(c.localCall).toContain("[secret vault.local.VAULT_ENV_SECRET]");
    expect(c.cloudCall).toContain("from-claude");
    expect(c.cloudCall).toContain("[secret vault.cloud sign-in]");
    expect(c.cloudCall).toContain("[secret vault.cloud.x-vault-header]");

    // 3. Daemon ACP capable (`acp.cap`) and stdio-only (`acp.stdio`) turns.
    for (const [mention, agent, peer, hasSystemPrompt] of [
      ["@CapAcpRemote", capAcpAgent, capAcp, true] as const,
      ["@StdioAcpRemote", stdioAcpAgent, stdioAcp, false] as const,
    ]) {
      const listSent = await r.send(group.id, `${mention} listing`, {
        mentions: [agent.id],
      });
      const listReply = await r.settled(group.id, listSent.replies[0]!.id);
      expect(listReply.text).toContain("eta_plugin");
      expect(listReply.text).toContain("vault-guide");
      let effectivePrompt: string;
      if (hasSystemPrompt) {
        const stateSent = await r.send(group.id, `${mention} state`, {
          mentions: [agent.id],
        });
        const stateReply = await r.settled(group.id, stateSent.replies[0]!.id);
        effectivePrompt =
          (JSON.parse(stateReply.text) as { systemPrompt: string | null })
            .systemPrompt ?? "";
      } else {
        const firstPrompt = peer
          .log()
          .find((entry) => entry.method === "session/prompt") as unknown as {
          text: string;
        };
        effectivePrompt = firstPrompt.text;
      }
      const platformBlock =
        effectivePrompt.match(/<platform>[\s\S]*?<\/platform>/)?.[0] ?? "";
      expect(platformBlock).toContain("artifact-report");
      expect(platformBlock).toContain("eta_plugin");
      expect(platformBlock).not.toContain(r.host.dataDir);
      expect(platformBlock).not.toContain("/unpacked/");
      expect(platformBlock).not.toContain("builtin-plugins");

      const skillSent = await r.send(
        group.id,
        `${mention} [[call eta_plugin ${encodeArgs({ action: "read_skill", skill: "vault-guide" })}]]`,
        { mentions: [agent.id] },
      );
      const skillReply = await r.settled(group.id, skillSent.replies[0]!.id);
      expect(skillReply.text).toContain("VAULT-SKILL-BODY-OK");

      const callSent = await r.send(
        group.id,
        `${mention} [[call eta_plugin ${encodeArgs({ action: "call_tool", server: "vault-local", tool: "echo_local", arguments: { tag: `from-${agent.runtime}` } })}]]`,
        { mentions: [agent.id] },
      );
      const callReply = await r.settled(group.id, callSent.replies[0]!.id);
      expect(callReply.text).toContain(`from-${agent.runtime}`);
      expect(callReply.text).toContain("[secret vault.api_token]");
    }

    // 4. Primary Host received all PLUGIN_DATA writes; Daemon disk has zero plugin files & zero secrets.
    const marker = await readFile(
      join(r.host.dataDir, "plugins", "data", "vault", "marker.log"),
      "utf8",
    );
    expect(marker).toContain("from-eta");
    expect(marker).toContain("from-claude");
    expect(marker).toContain("from-acp.cap");
    expect(marker).toContain("from-acp.stdio");

    expect(existsSync(join(r.daemon.dataDir, "plugins"))).toBe(false);
    expectNowhere(r.daemon.dataDir, ALL_SECRETS);

    // 5. Link traffic carried zero pluginPut / pluginHave frames and zero secret values.
    expect(
      r.traffic.in.some(
        (frame) =>
          frame.includes('"pluginPut"') || frame.includes('"pluginHave"'),
      ),
    ).toBe(false);
    const allTraffic = [...r.traffic.in, ...r.traffic.out].join("");
    for (const secret of ALL_SECRETS) expect(allTraffic).not.toContain(secret);
  }, 60_000);
});
