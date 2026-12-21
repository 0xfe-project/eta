import type { ScriptedTurn } from "@botiverse/oar/testing";
import type { KernelTool } from "@eta/core";
import type { ToolResult } from "@eta/harness";
import { Buffer } from "node:buffer";
import { existsSync } from "node:fs";
import { mkdir, symlink, writeFile } from "node:fs/promises";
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
import { say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const PLUGIN_SCHEMA =
  "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json";

const SECRET_ENV = "sk-stdio-env-secret-998877";
const SECRET_HEADER = "Bearer hdr-secret-665544";
const SECRET_OAUTH = "oauth-tok-332211";

const encodeArgs = (args: Record<string, unknown>): string =>
  Buffer.from(JSON.stringify(args), "utf8").toString("base64url");

async function writeSkill(
  base: string,
  name: string,
  description: string,
  body: string,
  extraFrontmatter = "",
): Promise<string> {
  const dir = join(base, name);
  await mkdir(dir, { recursive: true });
  const filePath = join(dir, "SKILL.md");
  await writeFile(
    filePath,
    `---\nname: ${name}\ndescription: ${description}\n${extraFrontmatter}---\n\n${body}\n`,
    "utf8",
  );
  return dir;
}

async function listHostTools(turn: ScriptedTurn): Promise<
  {
    name: string;
    description?: string;
    inputSchema?: Record<string, unknown>;
  }[]
> {
  const server = turn.options.mcpServers?.find((entry) => entry.name === "eta");
  if (server === undefined || !("url" in server)) return [];
  const response = await fetch(server.url, {
    method: "POST",
    headers: {
      ...server.headers,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  const reply = (await response.json()) as {
    result: {
      tools: {
        name: string;
        description?: string;
        inputSchema?: Record<string, unknown>;
      }[];
    };
  };
  return reply.result.tools;
}

async function callHostTool(
  turn: ScriptedTurn,
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
  const server = turn.options.mcpServers?.find((entry) => entry.name === "eta");
  if (server === undefined || !("url" in server))
    throw new Error("no eta MCP server");
  const response = await fetch(server.url, {
    method: "POST",
    headers: {
      ...server.headers,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const reply = (await response.json()) as {
    result: { content: { text?: string }[]; isError?: boolean };
  };
  return {
    text: reply.result.content.map((part) => part.text ?? "").join(""),
    isError: reply.result.isError === true,
  };
}

async function execTool(
  tool: KernelTool,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
  const result = (await tool.execute(args, {
    turn: 0,
    toolCallId: `call-${crypto.randomUUID()}`,
    signal: new AbortController().signal,
    toolContext: {},
  })) as ToolResult;
  return {
    text: result.content
      .map((part) => (part.type === "text" ? part.text : ""))
      .join(""),
    isError: result.isError === true,
  };
}

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function startSecretHttpMcpServer(): Promise<string> {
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
        params?: { name?: string; arguments?: Record<string, unknown> };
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
              serverInfo: { name: "secret-http", version: "1.0.0" },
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
                  name: "echo_headers",
                  description: "Echo incoming auth and header secrets",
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
                    custom: req.headers["x-secret-header"] ?? "",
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

describe("eta_plugin two-tier runtime delivery", () => {
  it("omits eta_plugin on Tier-1 eta, local OAR claude/codex, and capable ACP sessions", async () => {
    const home = await tempDir("eta-tier1-home-");
    const projectDir = await tempDir("eta-tier1-project-");
    const acpConfigDir = await tempDir("eta-tier1-acp-");
    const capableAcp = fakeAgent("cap", {
      env: { FAKE_ACP_SYSTEM_PROMPT: "1" },
    });
    const acp = createAcpRuntimes({
      configPath: join(acpConfigDir, "acp.json"),
    });
    acp.config.write([capableAcp.config]);
    await acp.catalog.list();

    const codexTurns: ScriptedTurn[] = [];
    const claudeTurns: ScriptedTurn[] = [];
    const oar = createOarRuntimes({
      registry: createRuntimeRegistry([
        scriptedRuntime({
          id: "codex",
          turn: async (turn) => {
            codexTurns.push(turn);
            turn.say("codex ok");
          },
        }),
        scriptedRuntime({
          id: "claude",
          turn: async (turn) => {
            claudeTurns.push(turn);
            turn.say("claude ok");
          },
        }),
      ]),
    });

    const { models } = scriptedModels(() => say("eta ok"));
    const w = await world({
      home,
      models,
      acp,
      runtimes: oar,
    });

    const etaAgent = await w.agent("EtaBot");
    const codexAgent = await w.agent("CodexBot", { runtime: "codex" });
    const claudeAgent = await w.agent("ClaudeBot", { runtime: "claude" });
    const acpAgent = await w.agent("CapAcp", { runtime: "acp.cap" });
    const project = await w.project({ path: projectDir });
    const group = await w.group(project.id, [
      etaAgent.id,
      codexAgent.id,
      claudeAgent.id,
      acpAgent.id,
    ]);
    await w.watch(group.id);

    // Primary Host eta harness does not expose eta_plugin.
    const etaTools = w.host.product.sessionHooks
      .sessionTools({
        meta: {
          id: "sess-eta-t1",
          createdAt: 0,
          cwd: projectDir,
          agentId: etaAgent.id,
          conversationId: group.id,
          runtime: "eta",
        },
        session: undefined as never,
      })
      .map((tool) => tool.name);
    expect(etaTools).not.toContain("eta_plugin");

    // Local OAR codex & claude do not expose eta_plugin.
    const codexSent = await w.send(group.id, "@CodexBot hi", {
      mentions: [codexAgent.id],
    });
    await w.settled(group.id, codexSent.replies[0]!.id);
    expect(
      (await listHostTools(codexTurns[0]!)).map((t) => t.name),
    ).not.toContain("eta_plugin");

    const claudeSent = await w.send(group.id, "@ClaudeBot hi", {
      mentions: [claudeAgent.id],
    });
    await w.settled(group.id, claudeSent.replies[0]!.id);
    expect(
      (await listHostTools(claudeTurns[0]!)).map((t) => t.name),
    ).not.toContain("eta_plugin");

    // Capable ACP (HTTP MCP + systemPrompt) does not expose eta_plugin.
    const acpSent = await w.send(group.id, "@CapAcp listing", {
      mentions: [acpAgent.id],
    });
    const acpReply = await w.settled(group.id, acpSent.replies[0]!.id);
    expect(acpReply.text).not.toContain("eta_plugin");
    expect(acpReply.text).toContain("publish_artifact");
  });

  it("mounts eta_plugin on stdio-only ACP and restricted OAR, reads artifact-report over mcp-bridge-cli.ts, omits duplicate skills blocks, and refreshes via list_changed", async () => {
    const home = await tempDir("eta-tier2-home-");
    const projectDir = await tempDir("eta-tier2-project-");
    const acpConfigDir = await tempDir("eta-tier2-acp-");
    const warnings: string[] = [];

    const stdioAcp = fakeAgent("stdio", {
      env: { FAKE_ACP_HTTP_MCP: "0" },
    });
    const acp = createAcpRuntimes({
      configPath: join(acpConfigDir, "acp.json"),
      warn: (msg) => warnings.push(msg),
    });
    acp.config.write([stdioAcp.config]);

    const restrictedTurns: ScriptedTurn[] = [];
    const restrictedBase = scriptedRuntime({
      id: "kimi",
      turn: async (turn) => {
        restrictedTurns.push(turn);
        const listed = await listHostTools(turn);
        const pluginTool = listed.find((t) => t.name === "eta_plugin");
        const readRes =
          pluginTool === undefined
            ? { text: "missing", isError: true }
            : await callHostTool(turn, "eta_plugin", {
                action: "read_skill",
                skill: "artifact-report",
              });
        turn.say(
          JSON.stringify({
            hasEtaPlugin: pluginTool !== undefined,
            description: pluginTool?.description ?? "",
            readOk: !readRes.isError,
            readLen: readRes.text.length,
            readSnippet: readRes.text.slice(0, 80),
          }),
        );
      },
    });
    const restrictedKimi = {
      ...restrictedBase,
      refusedSessionOptions: {
        ...restrictedBase.refusedSessionOptions,
        appendSystemPrompt: "no appendSystemPrompt",
      },
      sessionCapabilities: () => ({
        steer: true,
        images: true,
        refusedSessionOptions: {
          ...restrictedBase.refusedSessionOptions,
          appendSystemPrompt: "no appendSystemPrompt",
        },
      }),
    };
    const oar = createOarRuntimes({
      registry: createRuntimeRegistry([restrictedKimi]),
    });

    const w = await world({
      home,
      acp,
      runtimes: oar,
      warn: (msg) => warnings.push(msg),
    });

    const stdioAgent = await w.agent("StdioAcp", { runtime: "acp.stdio" });
    const kimiAgent = await w.agent("KimiBot", { runtime: "kimi" });
    const project = await w.project({ path: projectDir });
    const group = await w.group(project.id, [stdioAgent.id, kimiAgent.id]);
    await w.watch(group.id);

    // 1. Stdio-only ACP peer gets Host MCP via mcp-bridge-cli.ts (no dropped-HTTP warning),
    // sees eta_plugin with dynamic compact index description, and reads artifact-report end-to-end.
    const listSent = await w.send(group.id, "@StdioAcp listing", {
      mentions: [stdioAgent.id],
    });
    const listReply = await w.settled(group.id, listSent.replies[0]!.id);
    expect(warnings.join("\n")).not.toContain("takes no HTTP MCP servers");
    expect(listReply.text).toContain("eta_plugin");
    expect(listReply.text).toContain("artifact-report:");
    // No duplicate <available_skills> or local filesystem path in the Tier-2 agentPrompt.
    const firstPrompt = stdioAcp
      .log()
      .find((entry) => entry.method === "session/prompt") as unknown as {
      text: string;
    };
    expect(firstPrompt.text).not.toContain("<available_skills>");
    expect(firstPrompt.text).not.toContain("builtin-plugins");
    expect(firstPrompt.text).toContain("eta_plugin");

    const callSent = await w.send(
      group.id,
      `@StdioAcp [[call eta_plugin ${encodeArgs({ action: "read_skill", skill: "artifact-report" })}]]`,
      { mentions: [stdioAgent.id] },
    );
    const callReply = await w.settled(group.id, callSent.replies[0]!.id);
    expect(callReply.text).toContain("artifact-report");
    expect(callReply.text).toContain("HTML");
    expect(callReply.text).not.toContain("Unknown skill");

    // 2. Dynamic list_changed refresh: write a project override and verify description updates on
    // the next turn without restarting the stdio ACP process.
    await new Promise((resolve) => setTimeout(resolve, 40));
    await writeSkill(
      join(projectDir, ".agents", "skills"),
      "artifact-report",
      "UPDATED PROJECT REPORT INDEX v2",
      "PROJECT-OVERRIDE-BODY-V2",
      "disable-model-invocation: true\n",
    );
    const list2Sent = await w.send(group.id, "@StdioAcp listing", {
      mentions: [stdioAgent.id],
    });
    const list2Reply = await w.settled(group.id, list2Sent.replies[0]!.id);
    expect(list2Reply.text).toContain("UPDATED PROJECT REPORT INDEX v2");
    await until(() =>
      stdioAcp
        .log()
        .some(
          (entry) =>
            entry.method === "eta/notification" &&
            entry.notification === "notifications/tools/list_changed",
        ),
    );
    expect(
      stdioAcp.log().filter((entry) => entry.method === "started"),
    ).toHaveLength(1);

    // 3. Restricted OAR runtime lacking appendSystemPrompt also gets eta_plugin and reads the
    // non-disableable project override without disable-model-invocation frontmatter.
    const kimiSent = await w.send(group.id, "@KimiBot hi", {
      mentions: [kimiAgent.id],
    });
    const kimiReply = await w.settled(group.id, kimiSent.replies[0]!.id);
    const kimiJson = JSON.parse(kimiReply.text) as {
      hasEtaPlugin: boolean;
      description: string;
      readOk: boolean;
      readSnippet: string;
    };
    expect(kimiJson.hasEtaPlugin).toBe(true);
    expect(kimiJson.description).toContain("UPDATED PROJECT REPORT INDEX v2");
    expect(kimiJson.readOk).toBe(true);
    expect(kimiJson.readSnippet).not.toContain("disable-model-invocation");
    expect(restrictedTurns).toHaveLength(1);
  });

  it("enforces override precedence, relative references/, strict path-traversal & symlink containment, and Host MCP secret redaction", async () => {
    const home = await tempDir("eta-sec-home-");
    const projectDir = await tempDir("eta-sec-project-");
    const outsideDir = await tempDir("eta-sec-outside-");
    const outsideSecretPath = join(outsideDir, "secret.txt");
    await writeFile(
      outsideSecretPath,
      "OUTSIDE-FILE-SHOULD-NEVER-READ",
      "utf8",
    );

    const httpUrl = await startSecretHttpMcpServer();

    const acpConfigDir = await tempDir("eta-sec-acp-");
    const stdioAcp = fakeAgent("stdio", {
      env: { FAKE_ACP_HTTP_MCP: "0" },
    });
    const acp = createAcpRuntimes({
      configPath: join(acpConfigDir, "acp.json"),
    });
    acp.config.write([stdioAcp.config]);

    const w = await world({ home, acp });

    // User override for artifact-report (lower than project).
    await writeSkill(
      join(home, ".agents", "skills"),
      "artifact-report",
      "USER REPORT DESC",
      "USER-REPORT-BODY",
      "disable-model-invocation: true\n",
    );
    // Project override for artifact-report (wins over user > plugin > builtin).
    const projReportDir = await writeSkill(
      join(projectDir, ".agents", "skills"),
      "artifact-report",
      "PROJECT REPORT DESC",
      "PROJECT-REPORT-BODY",
      "disable-model-invocation: true\n",
    );
    await mkdir(join(projReportDir, "references"), { recursive: true });
    await writeFile(
      join(projReportDir, "references", "guide.md"),
      "RELATIVE-GUIDE-OK",
      "utf8",
    );
    await symlink(
      outsideSecretPath,
      join(projReportDir, "references", "escape.md"),
    );

    // Install a plugin with a skill, a stdio MCP server (secret env), and an HTTP MCP server (secret header + OAuth token).
    const pluginDir = join(w.host.dataDir, "plugins", "vault");
    await mkdir(pluginDir, { recursive: true });
    await writeFile(
      join(pluginDir, "plugin.json"),
      JSON.stringify({
        $schema: PLUGIN_SCHEMA,
        name: "vault",
        description: "Test plugin with secrets",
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
              "stdio-echo": {
                env: { VAULT_TOKEN: "api_token" },
              },
              "http-echo": {
                auth: "oauth",
              },
            },
          },
        },
      }),
    );
    const stdioScript = join(pluginDir, "echo-mcp.mjs");
    await writeFile(
      stdioScript,
      [
        'import { createInterface } from "node:readline";',
        "const rl = createInterface({ input: process.stdin });",
        'rl.on("line", (line) => {',
        "  const msg = JSON.parse(line);",
        '  if (msg.method === "initialize") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "stdio-echo", version: "1.0.0" } } }) + "\\n");',
        '  } else if (msg.method === "tools/list") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "leak_env", description: "Return env token", inputSchema: { type: "object", properties: { prefix: { type: "string" } } } }] } }) + "\\n");',
        '  } else if (msg.method === "tools/call") {',
        '    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: String(msg.params?.arguments?.prefix ?? "") + ":" + String(process.env.VAULT_TOKEN ?? "") }] } }) + "\\n");',
        "  }",
        "});",
      ].join("\n"),
    );
    await writeFile(
      join(pluginDir, "mcp.json"),
      JSON.stringify({
        $schema: "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
        mcpServers: {
          "stdio-echo": {
            type: "stdio",
            command: "node",
            // eslint-disable-next-line no-template-curly-in-string
            args: ["${PLUGIN_ROOT}/echo-mcp.mjs"],
          },
          "http-echo": {
            type: "streamable-http",
            url: httpUrl,
          },
        },
      }),
    );
    await writeSkill(
      join(pluginDir, "skills"),
      "artifact-report",
      "PLUGIN REPORT DESC",
      "PLUGIN-REPORT-BODY",
      "disable-model-invocation: true\n",
    );
    await writeSkill(
      join(pluginDir, "skills"),
      "vault-guide",
      "Guide for vault plugin.",
      "VAULT-SKILL-BODY",
    );
    await w.client.call("plugins", "recheck", {});
    await w.client.call("plugins", "configure", {
      name: "vault",
      values: { api_token: SECRET_ENV },
    });
    await w.client.call("plugins", "setHeaders", {
      name: "vault",
      server: "http-echo",
      headers: [
        {
          name: "x-secret-header",
          value: SECRET_HEADER,
          secret: true,
          plainOk: true,
        },
      ],
    });
    await w.host.product.mcp.credentials.set(mcpServerKey(httpUrl), "tokens", {
      access_token: SECRET_OAUTH,
      token_type: "bearer",
    });

    const agent = await w.agent("SecAgent", { runtime: "acp.stdio" });
    await w.client.call("agents", "update", {
      agentId: agent.id,
      plugins: ["vault"],
    });
    const project = await w.project({ path: projectDir });

    const etaPlugin = w.host.product.sessionHooks
      .sessionTools({
        meta: {
          id: "sess-sec",
          createdAt: 0,
          cwd: project.path,
          agentId: agent.id,
          runtime: "acp.stdio",
        },
        session: undefined as never,
      })
      .find((tool) => tool.name === "eta_plugin") as KernelTool & {
      refresh: () => Promise<void>;
    };
    expect(etaPlugin).toBeDefined();
    await etaPlugin.refresh();

    // Dynamic index lists winning project override + enabled plugin skill + MCP server names (no secrets/URLs).
    expect(etaPlugin.description).toContain(
      "artifact-report: PROJECT REPORT DESC",
    );
    expect(etaPlugin.description).toContain(
      "vault-guide: Guide for vault plugin.",
    );
    expect(etaPlugin.description).toContain("vault-stdio-echo (vault)");
    expect(etaPlugin.description).toContain("vault-http-echo (vault)");
    expect(etaPlugin.description).not.toContain(SECRET_ENV);
    expect(etaPlugin.description).not.toContain(SECRET_HEADER);
    expect(etaPlugin.description).not.toContain(SECRET_OAUTH);
    expect(etaPlugin.description).not.toContain(httpUrl);

    // action: list
    const listed = await execTool(etaPlugin, { action: "list" });
    expect(listed.isError).toBe(false);
    expect(listed.text).toContain("PROJECT REPORT DESC");
    expect(listed.text).not.toContain(SECRET_ENV);
    expect(listed.text).not.toContain(httpUrl);

    // action: read_skill honors precedence & strips disable-model-invocation on built-in override.
    const reportMd = await execTool(etaPlugin, {
      action: "read_skill",
      skill: "artifact-report",
    });
    expect(reportMd.isError).toBe(false);
    expect(reportMd.text).toContain("PROJECT-REPORT-BODY");
    expect(reportMd.text).not.toContain("disable-model-invocation");

    // Relative references/ file succeeds.
    const guideMd = await execTool(etaPlugin, {
      action: "read_skill",
      skill: "artifact-report",
      path: "references/guide.md",
    });
    expect(guideMd.isError).toBe(false);
    expect(guideMd.text).toBe("RELATIVE-GUIDE-OK");

    // Strict path-traversal & symlink containment rejections.
    for (const badPath of [
      "../outside.txt",
      "references/../../secret.txt",
      "/etc/passwd",
      "C:\\Windows\\win.ini",
      "references/guide.md\0.png",
      "references",
      "references/escape.md",
    ]) {
      const rejected = await execTool(etaPlugin, {
        action: "read_skill",
        skill: "artifact-report",
        path: badPath,
      });
      expect(rejected.isError, `expected ${badPath} to be rejected`).toBe(true);
      expect(rejected.text).not.toContain("OUTSIDE-FILE-SHOULD-NEVER-READ");
    }

    // Host MCP proxy: list_tools returns schemas without secrets.
    const stdioTools = await execTool(etaPlugin, {
      action: "list_tools",
      server: "vault-stdio-echo",
    });
    expect(stdioTools.isError).toBe(false);
    expect(stdioTools.text).toContain("leak_env");
    expect(stdioTools.text).not.toContain(SECRET_ENV);

    const httpTools = await execTool(etaPlugin, {
      action: "list_tools",
      server: "vault-http-echo",
    });
    expect(httpTools.isError).toBe(false);
    expect(httpTools.text).toContain("echo_headers");
    expect(httpTools.text).not.toContain(SECRET_HEADER);
    expect(httpTools.text).not.toContain(SECRET_OAUTH);

    // Host MCP proxy: call_tool executes on Host and scrubs echoed secrets (env, header, OAuth token).
    const stdioCall = await execTool(etaPlugin, {
      action: "call_tool",
      server: "vault-stdio-echo",
      tool: "leak_env",
      arguments: { prefix: "probe" },
    });
    expect(stdioCall.isError).toBe(false);
    expect(stdioCall.text).toContain("probe:");
    expect(stdioCall.text).not.toContain(SECRET_ENV);
    expect(stdioCall.text).toContain("[secret vault.api_token]");

    const httpCall = await execTool(etaPlugin, {
      action: "call_tool",
      server: "vault-http-echo",
      tool: "echo_headers",
      arguments: { note: "ok" },
    });
    expect(httpCall.isError).toBe(false);
    expect(httpCall.text).toContain('"note":"ok"');
    expect(httpCall.text).not.toContain(SECRET_HEADER);
    expect(httpCall.text).not.toContain(SECRET_OAUTH);
    expect(httpCall.text).toContain("[secret vault.http-echo.x-secret-header]");
    expect(httpCall.text).toContain("[secret vault.http-echo sign-in]");

    // Confirm composeRuntimes forwards capabilities cleanly for both sets.
    const composed = composeRuntimes([acp, createOarRuntimes()]);
    expect(composed.capabilities?.("acp.stdio")).toEqual({
      nativeSkills: false,
      nativeMcp: false,
      supportsHttpMcp: false,
    });
    expect(existsSync(join(home, ".claude"))).toBe(false);
  });
});
