/**
 * A small ACP agent on stdio, for tests: the agent side of the same SDK the runtime uses.
 *
 * What it does is chosen by words in the prompt (`tool`, `write`, `slow`, `die`, `state`,
 * `[usage:...]`, `[[call ...]]`), and what it is by its environment:
 *
 * - `FAKE_ACP_DIR`: where it keeps its sessions (so one survives its process) and its log.
 * - `FAKE_ACP_CAPS`: `resume` (default), `load`, or `none`: how a session can be picked up.
 * - `FAKE_ACP_AUTH=1`: `session/new` answers that a sign-in is needed.
 * - `FAKE_ACP_SYSTEM_PROMPT=1`: it takes a system prompt.
 * - `FAKE_ACP_HTTP_MCP=0`: it accepts only stdio MCP servers (no `mcpCapabilities.http`).
 * - `FAKE_ACP_INIT_DELAY_MS`: how long `initialize` waits before it answers (none by default).
 * - `FAKE_ACP_MODEL_EFFORTS`: JSON map of `modelId -> { configId?, default?, values } | null`
 *   to simulate per-model dynamic `thought_level` options (first key is the initial model).
 * - `FAKE_ACP_SET_MODEL_FAIL`: `"unsupported"` (-32601 on `set_config_option`) or comma-separated
 *   model ids that fail `set_config_option`.
 * - `FAKE_ACP_SET_MODEL_DELAY_MS`: comma-separated `modelId:ms` delays before `set_config_option` answers.
 * - `FAKE_ACP_EXIT_ON_SET_MODEL`: comma-separated model ids that disconnect the peer process immediately.
 */
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

const { methods } = acp;
const dir = process.env.FAKE_ACP_DIR ?? process.cwd();
const caps = process.env.FAKE_ACP_CAPS ?? "resume";

interface Stored {
  /** The `eta` MCP server the session was given, when it was over HTTP. */
  eta?: { url: string; headers: { name: string; value: string }[] };
  /** The `eta` MCP server the session was given, when it was bridged over stdio. */
  etaStdio?: {
    command: string;
    args: string[];
    env: { name: string; value: string }[];
  };
  prompts: string[];
  model: string;
  effort: string;
  systemPrompt: string | null;
  openedBy: string;
}

interface StdioMcpReply {
  id?: number;
  method?: string;
  result?: unknown;
  error?: { message: string };
}

interface StdioMcpClient {
  request: (
    method: string,
    params?: Record<string, unknown>,
  ) => Promise<StdioMcpReply>;
  close: () => void;
}

const log = (entry: Record<string, unknown>): void =>
  appendFileSync(
    join(dir, "log.jsonl"),
    `${JSON.stringify({ pid: process.pid, ...entry })}\n`,
  );

const stdioClients = new Map<string, StdioMcpClient>();

function closeStdioClient(sessionId: string): void {
  const client = stdioClients.get(sessionId);
  if (client === undefined) return;
  stdioClients.delete(sessionId);
  client.close();
}

function closeAllStdioClients(): void {
  for (const sessionId of [...stdioClients.keys()]) closeStdioClient(sessionId);
}

function captureEtaServer(
  stored: Stored,
  mcpServers: readonly acp.McpServer[] | undefined,
): void {
  if (mcpServers === undefined) return;
  const eta = mcpServers.find((server) => server.name === "eta");
  delete stored.eta;
  delete stored.etaStdio;
  if (eta === undefined) return;
  if ("url" in eta) {
    stored.eta = { url: eta.url, headers: eta.headers };
  } else if ("command" in eta) {
    stored.etaStdio = {
      command: eta.command,
      args: [...eta.args],
      env: eta.env.map((entry) => ({ name: entry.name, value: entry.value })),
    };
  }
}

async function getStdioClient(
  sessionId: string,
  spec: NonNullable<Stored["etaStdio"]>,
): Promise<StdioMcpClient> {
  const existing = stdioClients.get(sessionId);
  if (existing !== undefined) return existing;
  const child: ChildProcessWithoutNullStreams = spawn(spec.command, spec.args, {
    env: {
      ...process.env,
      ...Object.fromEntries(spec.env.map((entry) => [entry.name, entry.value])),
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let nextId = 1;
  let buffer = "";
  const pending = new Map<
    number,
    {
      resolve: (reply: StdioMcpReply) => void;
      reject: (error: Error) => void;
    }
  >();
  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    for (let nl = buffer.indexOf("\n"); nl >= 0; nl = buffer.indexOf("\n")) {
      const line = buffer.slice(0, nl).replace(/\r$/u, "");
      buffer = buffer.slice(nl + 1);
      if (line.trim() === "") continue;
      let msg: StdioMcpReply;
      try {
        msg = JSON.parse(line) as StdioMcpReply;
      } catch {
        continue;
      }
      if (typeof msg.id === "number") {
        const waiter = pending.get(msg.id);
        if (waiter !== undefined) {
          pending.delete(msg.id);
          waiter.resolve(msg);
        }
      } else if (typeof msg.method === "string") {
        log({
          method: "eta/notification",
          sessionId,
          notification: msg.method,
        });
      }
    }
  });
  const send = (payload: Record<string, unknown>): void => {
    child.stdin.write(`${JSON.stringify(payload)}\n`);
  };
  const request = (
    method: string,
    params?: Record<string, unknown>,
  ): Promise<StdioMcpReply> => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      send({
        jsonrpc: "2.0",
        id,
        method,
        ...(params === undefined ? {} : { params }),
      });
    });
  };
  const client: StdioMcpClient = {
    request,
    close: () => {
      try {
        child.stdin.end();
      } catch {
        // Ignore already closed stdin.
      }
      child.kill();
    },
  };
  child.once("exit", () => {
    for (const waiter of pending.values())
      waiter.reject(new Error("stdio mcp bridge exited"));
    pending.clear();
    if (stdioClients.get(sessionId) === client) stdioClients.delete(sessionId);
  });
  stdioClients.set(sessionId, client);
  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "fake-agent", version: "0.0.1" },
  });
  send({ jsonrpc: "2.0", method: "notifications/initialized" });
  return client;
}

async function etaRequest(
  sessionId: string,
  stored: Stored,
  method: string,
  params?: Record<string, unknown>,
): Promise<StdioMcpReply | undefined> {
  if (stored.eta !== undefined) {
    const response = await fetch(stored.eta.url, {
      method: "POST",
      headers: {
        ...Object.fromEntries(stored.eta.headers.map((h) => [h.name, h.value])),
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        ...(params === undefined ? {} : { params }),
      }),
    });
    return (await response.json()) as StdioMcpReply;
  }
  if (stored.etaStdio !== undefined) {
    const client = await getStdioClient(sessionId, stored.etaStdio);
    return await client.request(method, params);
  }
  return undefined;
}

const fileOf = (sessionId: string): string => join(dir, `${sessionId}.json`);
const load = (sessionId: string): Stored => {
  if (!existsSync(fileOf(sessionId)))
    throw new acp.RequestError(-32002, `no session ${sessionId}`);
  return JSON.parse(readFileSync(fileOf(sessionId), "utf8")) as Stored;
};
const save = (sessionId: string, stored: Stored): void =>
  writeFileSync(fileOf(sessionId), JSON.stringify(stored));

interface DynamicEffortSpec {
  configId?: string;
  default?: string;
  values: string[];
}

const dynamicModelEfforts:
  | Record<string, DynamicEffortSpec | null>
  | undefined =
  process.env.FAKE_ACP_MODEL_EFFORTS === undefined
    ? undefined
    : (JSON.parse(process.env.FAKE_ACP_MODEL_EFFORTS) as Record<
        string,
        DynamicEffortSpec | null
      >);

const setModelFailRaw = process.env.FAKE_ACP_SET_MODEL_FAIL ?? "";
const setModelUnsupported = setModelFailRaw === "unsupported";
const setModelFailIds = new Set(
  setModelUnsupported
    ? []
    : setModelFailRaw
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item !== ""),
);
const setModelExitIds = new Set(
  (process.env.FAKE_ACP_EXIT_ON_SET_MODEL ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== ""),
);
const setModelDelays = new Map<string, number>();
for (const part of (process.env.FAKE_ACP_SET_MODEL_DELAY_MS ?? "").split(",")) {
  const [id, rawMs] = part.split(":");
  const ms = Number(rawMs);
  if (id && id.trim() !== "" && Number.isFinite(ms) && ms > 0) {
    setModelDelays.set(id.trim(), ms);
  }
}

const defaultDynamicModel =
  dynamicModelEfforts === undefined
    ? "model-a"
    : (Object.keys(dynamicModelEfforts)[0] ?? "model-a");

const effortSpecOf = (model: string): DynamicEffortSpec | null => {
  if (dynamicModelEfforts === undefined) {
    return { configId: "effort", default: "low", values: ["low", "high"] };
  }
  return dynamicModelEfforts[model] ?? null;
};

const defaultEffortOf = (model: string): string => {
  const spec = effortSpecOf(model);
  return spec === null ? "" : (spec.default ?? spec.values[0] ?? "");
};

const configOptions = (stored: Stored): acp.SessionConfigOption[] => {
  const models =
    dynamicModelEfforts === undefined
      ? [
          { value: "model-a", name: "Model A" },
          { value: "model-b", name: "Model B" },
        ]
      : Object.keys(dynamicModelEfforts).map((id) => ({ value: id, name: id }));
  const options: acp.SessionConfigOption[] = [
    {
      type: "select",
      id: "model",
      name: "Model",
      category: "model",
      currentValue: stored.model,
      options: models,
    },
  ];
  const spec = effortSpecOf(stored.model);
  if (spec !== null) {
    options.push({
      type: "select",
      id: spec.configId ?? "effort",
      name: "Effort",
      category: "thought_level",
      currentValue: stored.effort,
      options: spec.values.map((value) => ({
        value,
        name: value.slice(0, 1).toUpperCase() + value.slice(1),
      })),
    });
  }
  return options;
};

const systemPromptOf = (prompt: acp.SystemPrompt | null | undefined) =>
  prompt?.content.map((b) => (b.type === "text" ? b.text : "")).join("") ??
  null;

const cancelled = new Set<string>();
let clientCapabilities: acp.ClientCapabilities | undefined;
const sleep = async (ms: number) =>
  await new Promise((resolve) => setTimeout(resolve, ms));

const app = acp
  .agent({ name: "fake-agent" })
  .onRequest(methods.agent.initialize, async ({ params }) => {
    clientCapabilities = params.clientCapabilities;
    await sleep(Number(process.env.FAKE_ACP_INIT_DELAY_MS ?? 0));
    return {
      protocolVersion: Math.min(params.protocolVersion, acp.PROTOCOL_VERSION),
      agentCapabilities: {
        loadSession: caps === "load",
        promptCapabilities: { image: true },
        mcpCapabilities:
          process.env.FAKE_ACP_HTTP_MCP === "0" ? {} : { http: true },
        sessionCapabilities: {
          ...(caps === "resume" ? { resume: {} } : {}),
          close: {},
          ...(process.env.FAKE_ACP_SYSTEM_PROMPT === "1"
            ? { systemPrompt: {} }
            : {}),
        },
      },
      agentInfo: { name: "fake-agent", title: "Fake Agent", version: "0.0.1" },
      authMethods:
        process.env.FAKE_ACP_AUTH === "1"
          ? [
              {
                id: "login",
                name: "Fake login",
                description: "Run `fake login`",
              },
            ]
          : [],
    };
  })
  .onRequest(methods.agent.session.new, ({ params }) => {
    if (process.env.FAKE_ACP_AUTH === "1")
      throw new acp.RequestError(-32000, "Authentication required");
    const sessionId = `fake-${crypto.randomUUID()}`;
    const stored: Stored = {
      prompts: [],
      model: defaultDynamicModel,
      effort: defaultEffortOf(defaultDynamicModel),
      systemPrompt: systemPromptOf(params.systemPrompt),
      openedBy: "new",
    };
    captureEtaServer(stored, params.mcpServers);
    save(sessionId, stored);
    log({
      method: "session/new",
      sessionId,
      cwd: params.cwd,
      mcpServers: params.mcpServers,
    });
    return { sessionId, configOptions: configOptions(stored) };
  })
  .onRequest(methods.agent.session.resume, ({ params }) => {
    const stored = load(params.sessionId);
    captureEtaServer(stored, params.mcpServers);
    closeStdioClient(params.sessionId);
    save(params.sessionId, { ...stored, openedBy: "resume" });
    log({ method: "session/resume", sessionId: params.sessionId });
    return { configOptions: configOptions(stored) };
  })
  .onRequest(methods.agent.session.load, async ({ params, client }) => {
    const stored = load(params.sessionId);
    captureEtaServer(stored, params.mcpServers);
    closeStdioClient(params.sessionId);
    save(params.sessionId, { ...stored, openedBy: "load" });
    log({ method: "session/load", sessionId: params.sessionId });
    // The replay a client that keeps its own transcript has to drop.
    for (const text of stored.prompts) {
      await client.notify(methods.client.session.update, {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: "user_message_chunk",
          content: { type: "text", text },
        },
      });
      await client.notify(methods.client.session.update, {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: `replayed: ${text}` },
        },
      });
    }
    return { configOptions: configOptions(stored) };
  })
  .onRequest(methods.agent.session.close, ({ params }) => {
    closeStdioClient(params.sessionId);
    log({ method: "session/close", sessionId: params.sessionId });
    return {};
  })
  .onRequest(methods.agent.session.setConfigOption, async ({ params }) => {
    const stored = load(params.sessionId);
    if (setModelUnsupported) {
      throw new acp.RequestError(-32601, "Method not found");
    }
    if (params.configId === "model") {
      const nextModel = String(params.value);
      if (setModelExitIds.has(nextModel)) {
        log({
          method: "session/set_config_option_exit",
          sessionId: params.sessionId,
          configId: params.configId,
          value: nextModel,
        });
        process.exit(1);
      }
      const delayMs = setModelDelays.get(nextModel);
      if (delayMs !== undefined) {
        log({
          method: "session/set_config_option",
          sessionId: params.sessionId,
          configId: params.configId,
          value: nextModel,
          delayedMs: delayMs,
        });
        stored.model = nextModel;
        stored.effort = defaultEffortOf(nextModel);
        save(params.sessionId, stored);
        await sleep(delayMs);
        return { configOptions: configOptions(stored) };
      }
      if (setModelFailIds.has(nextModel)) {
        log({
          method: "session/set_config_option_fail",
          sessionId: params.sessionId,
          configId: params.configId,
          value: nextModel,
        });
        throw new acp.RequestError(-32602, `model ${nextModel} is unavailable`);
      }
      stored.model = nextModel;
      stored.effort = defaultEffortOf(nextModel);
    } else {
      const spec = effortSpecOf(stored.model);
      const expectedConfigId = spec?.configId ?? "effort";
      if (
        dynamicModelEfforts !== undefined &&
        (spec === null ||
          params.configId !== expectedConfigId ||
          !spec.values.includes(String(params.value)))
      ) {
        throw new acp.RequestError(
          -32602,
          `unsupported config option ${params.configId} = ${String(params.value)} for ${stored.model}`,
        );
      }
      if (params.configId === expectedConfigId) {
        stored.effort = String(params.value);
      }
    }
    save(params.sessionId, stored);
    log({
      method: "session/set_config_option",
      sessionId: params.sessionId,
      configId: params.configId,
      value: params.value,
    });
    return { configOptions: configOptions(stored) };
  })
  .onNotification(methods.agent.session.cancel, ({ params }) => {
    cancelled.add(params.sessionId);
    log({ method: "session/cancel", sessionId: params.sessionId });
  })
  .onRequest(methods.agent.session.prompt, async ({ params, client }) => {
    const { sessionId } = params;
    const text = params.prompt
      .map((block) => (block.type === "text" ? block.text : `[${block.type}]`))
      .join("");
    // What it is asked to do is in the user's words, not in who it was told it is.
    const asked = text.replace(/^<agent>[\s\S]*<\/agent>\s*/, "");
    const stored = load(sessionId);
    stored.prompts.push(text);
    save(sessionId, stored);
    log({ method: "session/prompt", sessionId, text });
    const say = async (words: string, messageId?: string) =>
      await client.notify(methods.client.session.update, {
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: words },
          ...(messageId === undefined ? {} : { messageId }),
        },
      });
    // `[[call <tool> <base64url JSON>]]`, any number of them: it calls each of the host's tools over
    // the `eta` MCP server it was given, in order, says what each answered, and ends its turn. The
    // arguments are base64url so a directive can carry another one (a watch's handoff) unharmed.
    const calls = [...asked.matchAll(/\[\[call (\S+) ([\w-]*)\]\]/g)];
    if (calls.length > 0) {
      for (const [, name, encoded] of calls) {
        const args = JSON.parse(
          Buffer.from(encoded!, "base64url").toString("utf8"),
        ) as Record<string, unknown>;
        let answer = "no eta server";
        const reply = (await etaRequest(sessionId, stored, "tools/call", {
          name,
          arguments: args,
        })) as
          | {
              result?: { content: { text?: string }[] };
              error?: { message: string };
            }
          | undefined;
        if (reply !== undefined) {
          answer =
            reply.result?.content.map((part) => part.text ?? "").join("") ??
            reply.error?.message ??
            "no result";
        }
        log({ method: "eta/tool", name, answer });
        await say(`${name}: ${answer}\n`);
      }
      return { stopReason: "end_turn" };
    }
    // `[usage:<json>]`: it works as a task's executor does (calls `finish_task` over the MCP server
    // it was given) and answers the prompt with that JSON as the turn's tokens (ACP's unstable
    // `PromptResponse.usage`); `[usage:none]` answers with none. Either way it sends a
    // `usage_update` first, which tells the context's size and the cost, never the tokens used.
    const usage = /\[usage:(.*?)\]/.exec(asked)?.[1];
    if (usage !== undefined) {
      await client.notify(methods.client.session.update, {
        sessionId,
        update: {
          sessionUpdate: "usage_update",
          used: 64_000,
          size: 128_000,
          cost: { amount: 0.5, currency: "USD" },
        },
      });
      const silent = asked.includes("[silent]");
      if (!silent) await say("worked. ");
      await etaRequest(sessionId, stored, "tools/call", {
        name: "finish_task",
        arguments: { summary: "worked" },
      });
      if (!silent) await say("finished.");
      return usage === "none"
        ? { stopReason: "end_turn" }
        : ({
            stopReason: "end_turn",
            usage: JSON.parse(usage) as unknown,
          } as acp.PromptResponse);
    }
    // `[[elicit <base64url JSON>]]`: sends an `elicitation/create` request to the client.
    // Must run before substring checks like `late` / `die` so `[late-elicit]` and
    // `[die-during-elicit]` are handled here.
    const elicitMatch = /\[\[elicit ([\w-]+)\]\]/.exec(asked);
    if (elicitMatch !== null) {
      const raw = JSON.parse(
        Buffer.from(elicitMatch[1]!, "base64url").toString("utf8"),
      ) as Record<string, unknown>;
      const req = (
        "sessionId" in raw || "requestId" in raw ? raw : { sessionId, ...raw }
      ) as acp.CreateElicitationRequest;
      if (asked.includes("[late-elicit]")) {
        void (async () => {
          while (!existsSync(join(dir, "late-elicit.go"))) await sleep(10);
          const response = await client.request(
            methods.client.elicitation.create,
            req,
          );
          log({ method: "late-elicitation", response });
        })();
        await say("Done for now.");
        return { stopReason: "end_turn" };
      }
      if (asked.includes("[die-during-elicit]")) {
        void client
          .request(methods.client.elicitation.create, req)
          .catch(() => undefined);
        while (!existsSync(join(dir, "elicit.die"))) await sleep(10);
        process.exit(7);
      }
      if (asked.includes("[cancel-elicit]")) {
        const controller = new AbortController();
        const pending = client.request(methods.client.elicitation.create, req, {
          cancellationSignal: controller.signal,
        });
        void (async () => {
          while (!existsSync(join(dir, "elicit.cancel"))) await sleep(10);
          controller.abort();
        })();
        const response = await pending;
        log({ method: "elicitation", response });
        await say(`elicit:${JSON.stringify(response)}`);
        return { stopReason: "end_turn" };
      }
      const response = await client.request(
        methods.client.elicitation.create,
        req,
      );
      log({ method: "elicitation", response });
      await say(`elicit:${JSON.stringify(response)}`);
      if (cancelled.delete(sessionId)) return { stopReason: "cancelled" };
      return { stopReason: "end_turn" };
    }
    if (asked.includes("late")) {
      // Ends its turn now, and asks for a permission only once the test says the turn is over
      // (by writing `late.go`): a request that belongs to no turn.
      void (async () => {
        while (!existsSync(join(dir, "late.go"))) await sleep(10);
        const decision = await client.request(
          methods.client.session.requestPermission,
          {
            sessionId,
            toolCall: {
              toolCallId: "t-late",
              title: "Write late.txt",
              kind: "edit",
            },
            options: [
              { optionId: "yes", name: "Allow", kind: "allow_once" },
              {
                optionId: "always",
                name: "Always allow",
                kind: "allow_always",
              },
              { optionId: "no", name: "Reject", kind: "reject_once" },
            ],
          },
        );
        log({
          method: "late-permission",
          outcome:
            decision.outcome.outcome === "selected"
              ? decision.outcome.optionId
              : "cancelled",
        });
      })();
      await say("Done for now.");
      return { stopReason: "end_turn" };
    }
    if (asked.includes("die")) {
      await say("about to die");
      await sleep(30);
      process.exit(7);
    }
    if (asked.includes("listing")) {
      // What the host's MCP server lists now, as an agent lists it again on `list_changed`.
      let names = "no eta server";
      const reply = (await etaRequest(sessionId, stored, "tools/list")) as
        | {
            result: {
              tools: {
                name: string;
                description?: string;
                inputSchema: { properties?: object };
              }[];
            };
          }
        | undefined;
      if (reply !== undefined) {
        names = reply.result.tools
          .map((tool) =>
            [
              tool.name,
              tool.description,
              JSON.stringify(tool.inputSchema.properties ?? {}),
            ]
              .filter((part) => part !== undefined)
              .join(" "),
          )
          .join(" | ");
      }
      await say(`tools: ${names}`);
      return { stopReason: "end_turn" };
    }
    if (asked.includes("state")) {
      await say(
        JSON.stringify({
          prompts: stored.prompts.length,
          model: stored.model,
          effort: stored.effort,
          openedBy: stored.openedBy,
          systemPrompt: stored.systemPrompt,
          clientCapabilities,
        }),
      );
      return { stopReason: "end_turn" };
    }
    await client.notify(methods.client.session.update, {
      sessionId,
      update: {
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "thinking. " },
      },
    });
    await say("heard: ");
    await say(text);
    if (asked.includes("widget gateway")) {
      const args = {
        title: "Review",
        widget_code: `<p>${"a".repeat(600)}</p>`,
      };
      const server = asked.includes("foreign") ? "other" : "eta";
      for (const id of ["first", "duplicate"]) {
        await client.notify(methods.client.session.update, {
          sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: id,
            title: asked.includes("direct")
              ? "mcp_eta_show_html"
              : "call_mcp_tool",
            status: "in_progress",
            rawInput: asked.includes("direct")
              ? args
              : {
                  ServerName: server,
                  ToolName: "show_html",
                  Arguments: asked.includes("malformed")
                    ? "{"
                    : asked.includes("encoded")
                      ? JSON.stringify(args)
                      : args,
                },
          },
        });
        if (id === "first" && !asked.includes("unbacked"))
          await etaRequest(sessionId, stored, "tools/call", {
            name: "show_html",
            arguments: args,
          });
        await client.notify(methods.client.session.update, {
          sessionId,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: id,
            title: "MCP Tool show_html",
            status:
              asked.includes("failed") && id === "first"
                ? "failed"
                : "completed",
            rawOutput: "Drew Review",
          },
        });
      }
      return { stopReason: "end_turn" };
    }
    if (asked.includes("board")) {
      // One of the host's tools, called the way an agent does: over the MCP server it was given.
      await client.notify(methods.client.session.update, {
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "t-note",
          title: "note",
          kind: "other",
          status: "in_progress",
          rawInput: { text: "from the agent" },
        },
      });
      let answer = "no eta server";
      let failed = true;
      const reply = (await etaRequest(sessionId, stored, "tools/call", {
        name: "note",
        arguments: { text: "from the agent" },
      })) as
        | {
            result?: { content: { text?: string }[]; isError?: boolean };
            error?: { message: string };
          }
        | undefined;
      if (reply !== undefined) {
        answer =
          reply.result?.content.map((part) => part.text ?? "").join("") ??
          reply.error?.message ??
          "no result";
        failed = reply.result === undefined || reply.result.isError === true;
      }
      await client.notify(methods.client.session.update, {
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "t-note",
          status: failed ? "failed" : "completed",
          content: [
            { type: "content", content: { type: "text", text: answer } },
          ],
        },
      });
      return { stopReason: "end_turn" };
    }
    if (asked.includes("slow")) {
      for (let i = 0; i < 400 && !cancelled.has(sessionId); i++)
        await sleep(25);
      return {
        stopReason: cancelled.delete(sessionId) ? "cancelled" : "end_turn",
      };
    }
    if (asked.includes("tool")) {
      // Opened bare, filled in after, as real agents do.
      await client.notify(methods.client.session.update, {
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "t-read",
          title: "read",
          kind: "read",
          status: "pending",
          rawInput: {},
        },
      });
      await client.notify(methods.client.session.update, {
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "t-read",
          title: "Read notes.md",
          status: "in_progress",
          rawInput: { path: "notes.md" },
        },
      });
      await client.notify(methods.client.session.update, {
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "t-read",
          status: "completed",
          content: [
            { type: "content", content: { type: "text", text: "the notes" } },
          ],
          locations: [{ path: "notes.md" }],
        },
      });
      await say(" The notes say hi.");
    }
    if (asked.includes("write")) {
      await client.notify(methods.client.session.update, {
        sessionId,
        update: {
          sessionUpdate: "tool_call",
          toolCallId: "t-write",
          title: "Write out.txt",
          kind: "edit",
          status: "pending",
          rawInput: { path: "out.txt" },
        },
      });
      const decision = await client.request(
        methods.client.session.requestPermission,
        {
          sessionId,
          toolCall: {
            toolCallId: "t-write",
            title: "Write out.txt",
            kind: "edit",
            rawInput: { path: "out.txt" },
          },
          options: [
            { optionId: "yes", name: "Allow", kind: "allow_once" },
            { optionId: "always", name: "Always allow", kind: "allow_always" },
            { optionId: "no", name: "Reject", kind: "reject_once" },
          ],
        },
      );
      const outcome =
        decision.outcome.outcome === "selected"
          ? decision.outcome.optionId
          : "cancelled";
      log({ method: "permission", outcome });
      const allowed = outcome === "yes" || outcome === "always";
      await client.notify(methods.client.session.update, {
        sessionId,
        update: {
          sessionUpdate: "tool_call_update",
          toolCallId: "t-write",
          status: allowed ? "completed" : "failed",
          content: [
            allowed
              ? {
                  type: "diff",
                  path: "out.txt",
                  oldText: null,
                  newText: "hello",
                }
              : {
                  type: "content",
                  content: { type: "text", text: `not written: ${outcome}` },
                },
          ],
        },
      });
      if (outcome === "cancelled") {
        cancelled.delete(sessionId);
        return { stopReason: "cancelled" };
      }
      await say(allowed ? " Written." : " Not written.");
    }
    return { stopReason: "end_turn" };
  });

log({ method: "started", caps, cwd: process.cwd() });
const connection = app.connect(
  acp.ndJsonStream(
    Writable.toWeb(process.stdout) as WritableStream<Uint8Array>,
    Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>,
  ),
);
void connection.closed.then(() => {
  closeAllStdioClients();
  process.exit(0);
});
