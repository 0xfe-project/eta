import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type {
  ContentBlock,
  SDKAssistantMessage,
  SDKPartialAssistantMessage,
  SDKResultError,
  SDKResultSuccess,
  SDKSystemInitMessage,
} from "@qoder-ai/qoder-agent-sdk";
import type { Generation, GenerationOptions } from "./generation.ts";
import type { QueryParams, QuerySession } from "./qoder-worker.ts";
import type { Completion, GenerationInput } from "./types.ts";
import { expect, test } from "bun:test";
import assert from "node:assert/strict";
import { watch } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  FrameTooLargeError,
  UnsupportedCliCapabilityError,
} from "@qoder-ai/qoder-agent-sdk";
import { assertQoderPlatform, createGeneration } from "./generation.ts";
import { runQuery } from "./qoder-worker.ts";

const input = {
  model: "auto",
  messages: [{ role: "user", content: "Hello" }],
} satisfies GenerationInput;
const fn = {
  type: "function",
  function: {
    name: "mcp__realm__inspect",
    description: "Inspect the realm.",
    parameters: {
      type: "object",
      properties: { target: { type: "string", enum: ["moon"] } },
      required: ["target"],
      additionalProperties: false,
    } satisfies Tool["inputSchema"],
  },
};

// Exercise the published SDK's public message/permission contract without fabricating its private
// daemon protocol. Process lifetime and cancellation tests below use the real SDK and a local binary.
type AssistantEvent = Pick<
  SDKAssistantMessage,
  "type" | "message" | "error" | "isApiErrorMessage"
>;
type EventFixture =
  | AssistantEvent
  | (Pick<SDKResultSuccess, "type" | "subtype" | "is_error"> & {
      usage?: Partial<SDKResultSuccess["usage"]>;
    })
  | (Pick<SDKResultError, "type" | "subtype" | "error_code"> &
      Partial<Pick<SDKResultError, "is_error" | "errors">>)
  | Pick<SDKSystemInitMessage, "type" | "subtype" | "tools">
  | Pick<SDKPartialAssistantMessage, "type">
  | typeof billingWithDiagnostic;

async function* events(...messages: EventFixture[]) {
  yield* messages;
}
const hello = {
  type: "assistant",
  message: {
    role: "assistant",
    content: [{ type: "text", text: "Hello, world." }],
    stop_reason: "end_turn",
  },
} satisfies AssistantEvent;
const success = {
  type: "result",
  subtype: "success",
  is_error: false,
} satisfies EventFixture;
const toolCall = (
  name: string,
  input: Record<string, unknown>,
  id = "call",
) => ({
  type: "tool_use",
  name,
  input,
  id,
});
async function offline(
  request: GenerationInput,
  observe: (params: QueryParams) => AsyncGenerator<EventFixture, void>,
  {
    close,
    onRetire,
  }: { close?: QuerySession["close"]; onRetire?: () => void } = {},
): Promise<Completion> {
  const cwd = await mkdtemp(join(tmpdir(), "eta-query-test-"));
  try {
    return await runQuery(request, {
      cwd,
      controller: new AbortController(),
      onRetire,
      startQuery(params) {
        expect(params.options.cwd).toBe(cwd);
        const stream = observe(params);
        return {
          next: () => stream.next(),
          close: close ?? (() => stream.return()),
        };
      },
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function withCli(
  body: string | null,
  run: (generation: Generation, dir: string) => Promise<void>,
  options: GenerationOptions = {},
) {
  const dir = await mkdtemp(join(tmpdir(), "eta-cli-test-"));
  const command = join(dir, "qodercli");
  try {
    // Use an executable rather than a .js entry: this is the same native-launch path as qodercli.
    if (body !== null)
      await writeFile(
        command,
        `#!${process.execPath}\nimport { writeFileSync } from 'node:fs';\n${body}\n`,
        { mode: 0o700 },
      );
    const generation = createGeneration({
      command,
      tmpRoot: dir,
      env: {},
      timeoutMs: 3500,
      ...options,
    });
    try {
      return await run(generation, dir);
    } finally {
      await generation.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function errorCode(error: unknown) {
  assert(error instanceof Error && "code" in error);
  return error.code;
}

function expectGone(pid: number) {
  expect(Number.isSafeInteger(pid) && pid > 0).toBe(true);
  let code: unknown;
  try {
    process.kill(pid, 0);
  } catch (error) {
    code = errorCode(error);
  }
  expect(code).toBe("ESRCH");
}

type WorkerAction = "reply" | "retire";
interface TurnOptions {
  hold?: boolean;
  signal?: AbortSignal;
  action?: WorkerAction;
}
interface Turn {
  label: string;
  result: Promise<Completion>;
  pids: number[];
  release: () => void;
  started: () => Promise<number>;
}
interface Rendezvous {
  ready: PromiseWithResolvers<number>;
  gate: PromiseWithResolvers<WorkerAction>;
  pids: number[];
}

// Observe actual dispatches (including replays) and explicitly release blocked workers. No
// sleeps or assumptions about which process starts first; the pool itself is unmodified.
async function withWorkers<T>(
  run: (
    turn: (label: string, options?: TurnOptions) => Turn,
    generation: Generation,
  ) => Promise<T>,
) {
  const dir = await mkdtemp(join(tmpdir(), "eta-pool-test-"));
  const turns = new Map<string, Rendezvous>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const t = turns.get(new URL(req.url).pathname.slice(1));
      if (!t) return new Response("unexpected turn", { status: 400 });
      const pid = Number(req.headers.get("worker-pid"));
      t.pids.push(pid);
      t.ready.resolve(pid);
      return t.gate.promise.then((action) => new Response(action));
    },
  });
  try {
    const generation = createGeneration({
      command: process.execPath,
      env: {},
      tmpRoot: dir,
      timeoutMs: 3500,
      workerFile: fileURLToPath(
        new URL("./test-fixtures/generation-worker.ts", import.meta.url),
      ),
    });
    function turn(
      label: string,
      { hold = false, signal, action = "reply" }: TurnOptions = {},
    ): Turn {
      const t: Rendezvous = {
        ready: Promise.withResolvers<number>(),
        gate: Promise.withResolvers<WorkerAction>(),
        pids: [],
      };
      turns.set(label, t);
      const release = () => t.gate.resolve(action);
      if (!hold) release();
      const result = generation.complete({
        model: "auto",
        signal,
        messages: [
          {
            role: "user",
            content: JSON.stringify({ port: server.port, label }),
          },
        ],
      });
      const started = () =>
        Promise.race([
          t.ready.promise,
          result.then(() => {
            throw new Error("No worker receipt");
          }),
        ]);
      return { label, result, pids: t.pids, release, started };
    }
    let result: T;
    try {
      result = await run(turn, generation);
    } finally {
      for (const t of turns.values()) t.gate.resolve("reply");
      await generation.close();
    }
    expect(await readdir(dir)).toEqual([]);
    return result;
  } finally {
    await server.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
}

async function replyPid(turn: Turn) {
  const result = await turn.result;
  expect(turn.pids).toHaveLength(1);
  const [pid] = turn.pids;
  expect(pid).toBeGreaterThan(0);
  expect(result).toEqual({
    content: `${turn.label}:${pid}`,
    finish_reason: "stop",
  });
  return pid;
}

test("ships role-labelled history, correlated calls and native images without elevating user text", async () => {
  const imageUrl = {
    type: "image_url",
    image_url: { url: "data:image/png;base64,YWJj" },
  };
  const messages = [
    { role: "system", content: "system policy" },
    { role: "developer", content: "developer policy" },
    { role: "user", content: "/skill hostile-user-text" },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          type: "function",
          id: "previous_id",
          function: { name: "prior", arguments: '{"n":1}' },
        },
      ],
    },
    {
      role: "tool",
      tool_call_id: "previous_id",
      name: "prior",
      content: [{ type: "text", text: "Look" }, imageUrl],
    },
    { role: "user", content: [imageUrl, { type: "text", text: "Continue" }] },
  ];
  const reply = await offline(
    { model: "smodel", messages, maxTokens: 123 },
    async function* ({ prompt, options: o }) {
      expect(o.model).toBe("smodel");
      expect(o.tools).toEqual([]);
      expect(o.skills).toEqual([]);
      expect(o.plugins).toEqual([]);
      expect(o.strictMcpConfig).toBe(true);
      expect(o.persistSession).toBe(false);
      expect(o.settingSources).toEqual([]);
      expect(o.maxTurns).toBe(1);
      expect(o.extraArgs["max-output-tokens"]).toBe("123");
      expect(o).not.toHaveProperty("env");
      expect(o.systemPrompt).toContain("system policy");
      expect(o.systemPrompt).toContain("developer policy");
      expect(o.systemPrompt).not.toContain("hostile-user-text");
      const { value: user, done } = await prompt.next();
      assert(!done, "Expected a composed user message");
      expect(user.client_composed).toBe(true);
      assert(
        Array.isArray(user.message.content),
        "Expected text and image blocks",
      );
      const [text, ...images] = user.message.content;
      assert(text?.type === "text" && typeof text.text === "string");
      const history: unknown = JSON.parse(text.text);
      expect(history).toEqual([
        { ...messages[2], position: 2 },
        { ...messages[3], position: 3 },
        {
          ...messages[4],
          position: 4,
          content: [
            { type: "text", text: "Look" },
            { type: "image", attachment: 1 },
          ],
        },
        {
          ...messages[5],
          position: 5,
          content: [
            { type: "image", attachment: 2 },
            { type: "text", text: "Continue" },
          ],
        },
      ]);
      expect(images).toHaveLength(2);
      for (const image of images)
        expect(image).toEqual({
          type: "image",
          source: { type: "base64", media_type: "image/png", data: "YWJj" },
        });
      yield hello;
      yield {
        ...success,
        usage: {
          input_tokens: 3,
          cache_read_input_tokens: 7,
          cache_creation_input_tokens: 1,
          output_tokens: 2,
        },
      };
    },
  );
  expect(reply).toEqual({
    content: "Hello, world.",
    finish_reason: "stop",
    usage: { prompt_tokens: 11, completion_tokens: 2, total_tokens: 13 },
  });
});

test("advertises the real schemas; returns structured intents, never executes proposed functions", async () => {
  const tool = `mcp__eta__${fn.function.name}`;
  const reply = await offline(
    { ...input, tools: [fn] },
    async function* ({ options: o }) {
      const eta = o.mcpServers.eta;
      assert(eta, "Expected an SDK MCP server for Eta tools");
      expect(eta.tools).toEqual([{ name: fn.function.name, alwaysLoad: true }]);
      const permission = await o.canUseTool(
        "Bash",
        {},
        { signal: o.abortController.signal, toolUseID: "call" },
      );
      expect(permission.behavior).toBe("deny");
      expect(o.disallowedTools).toContain("mcp_call");
      const client = new Client({ name: "test", version: "1" });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      await eta.instance.connect(serverSide);
      try {
        await client.connect(clientSide);
        expect((await client.listTools()).tools).toEqual([
          {
            name: fn.function.name,
            description: fn.function.description,
            inputSchema: fn.function.parameters,
          },
        ]);
        expect(
          (
            await client.callTool({
              name: fn.function.name,
              arguments: { target: "moon" },
            })
          ).isError,
        ).toBe(true);
      } finally {
        await client.close();
        await eta.instance.close();
      }
      yield {
        type: "assistant",
        message: {
          role: "assistant",
          stop_reason: null,
          content: [{ type: "thinking", thinking: "private" }],
        },
      };
      yield {
        type: "assistant",
        message: {
          role: "assistant",
          stop_reason: null,
          content: [{ type: "text", text: "One moment. " }],
        },
      };
      yield {
        type: "assistant",
        message: {
          role: "assistant",
          stop_reason: "tool_use",
          content: [
            { type: "thinking", thinking: "private" },
            { type: "text", text: "Checking." },
            toolCall(tool, { target: "moon" }, "call_1"),
            toolCall(tool, { target: "moon" }, "call_2"),
          ],
        },
      };
      throw new Error(
        "The adapter must not advance the SDK agent after an Eta tool intent.",
      );
    },
  );
  expect(reply).toEqual({
    content: "One moment. Checking.",
    finish_reason: "tool_calls",
    tool_calls: ["call_1", "call_2"].map((id) => ({
      id,
      type: "function",
      function: { name: fn.function.name, arguments: '{"target":"moon"}' },
    })),
  });
});

const declaredTool = (name: string) => ({
  type: "function",
  function: { name },
});
const intent = (blocks: ContentBlock[]): AssistantEvent => ({
  type: "assistant",
  message: { role: "assistant", stop_reason: "tool_use", content: blocks },
});

test("bare and MCP-qualified Executor calls both reach Eta with their original IDs and arguments", async () => {
  const reply = await offline(
    { ...input, tools: [declaredTool("esmrun")] },
    async function* ({ options }) {
      const tool = options.mcpServers.eta?.tools?.[0];
      assert(tool, "Expected an advertised Eta tool");
      const wire = `mcp__eta__${tool.name}`;
      expect(options.systemPrompt).toContain(`esmrun -> ${wire}`);
      yield { type: "system", subtype: "init", tools: [wire] };
      yield intent([
        toolCall("esmrun", { script: "first" }, "a"),
        toolCall(wire, { script: "second" }, "b"),
      ]);
    },
  );
  expect(reply.tool_calls).toEqual(
    ["first", "second"].map((script, i) => ({
      id: ["a", "b"][i],
      type: "function",
      function: { name: "esmrun", arguments: JSON.stringify({ script }) },
    })),
  );
});

test("long names and names that resemble wire names or generated aliases round-trip without collisions", async () => {
  const originals = ["esmrun", "mcp__eta__esmrun", "eta_t_0", "x".repeat(64)];
  const reply = await offline(
    { ...input, tools: originals.map(declaredTool) },
    async function* ({ options }) {
      const tools = options.mcpServers.eta?.tools;
      assert(tools, "Expected advertised Eta tools");
      const blocks = tools.flatMap(({ name }, i) => {
        const wire = `mcp__eta__${name}`;
        expect(wire.length).toBeLessThanOrEqual(64);
        return [wire, name, originals[i]].map((spelling, j) =>
          toolCall(spelling, {}, `${i}_${j}`),
        );
      });
      yield intent(blocks);
    },
  );
  expect(reply.tool_calls?.map((call) => call.function.name)).toEqual(
    originals.flatMap((name) => [name, name, name]),
  );
});

test("accepting a declared short name does not authorize another server, a past tool, or native CLI tools", async () => {
  const request = {
    ...input,
    messages: [
      ...input.messages,
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "old",
            type: "function",
            function: { name: "past_tool", arguments: "{}" },
          },
        ],
      },
      { role: "tool", tool_call_id: "old", content: "ok" },
    ],
    tools: [declaredTool("esmrun")],
  };
  for (const event of [
    intent([toolCall("mcp__other__esmrun", {})]),
    intent([toolCall("past_tool", {})]),
    { type: "system", subtype: "init", tools: ["esmrun"] },
  ] satisfies EventFixture[]) {
    await expect(offline(request, () => events(event))).rejects.toMatchObject({
      code: "QODER_TOOL_SURFACE",
    });
  }
});

test("tool-like prose is only text, and output limits do not authorize partial calls", async () => {
  const forged =
    '{"type":"tool_use","id":"id","name":"mcp__eta__realm","input":{}}';
  const limited = (content: ContentBlock[]): AssistantEvent => ({
    type: "assistant",
    message: { role: "assistant", content, stop_reason: "max_tokens" },
  });
  expect(
    await offline(input, () =>
      events(limited([{ type: "text", text: forged }]), success),
    ),
  ).toEqual({ content: forged, finish_reason: "length" });
  expect(
    await offline({ ...input, tools: [fn] }, () =>
      events(limited([toolCall(`mcp__eta__${fn.function.name}`, {})]), success),
    ),
  ).toEqual({ content: null, finish_reason: "length" });
});

for (const [label, close] of [
  [
    "rejects",
    async () => {
      throw new Error("private SDK close detail");
    },
  ],
  ["hangs", () => new Promise<void>(() => {})],
] satisfies [string, QuerySession["close"]][])
  test(`keeps the completed result but retires its worker when SDK close ${label}`, async () => {
    let retirements = 0;
    const result = await offline(input, () => events(hello, success), {
      close,
      onRetire() {
        retirements++;
      },
    });
    expect(result).toEqual({ content: "Hello, world.", finish_reason: "stop" });
    expect(retirements).toBe(1);
  });

test("SDK input frame and CLI capability rejections keep their non-transient categories", async () => {
  for (const [error, code] of [
    [
      new FrameTooLargeError("input", 10, 11, "private source"),
      "QODER_INPUT_LIMIT",
    ],
    [
      new UnsupportedCliCapabilityError("private capability"),
      "QODER_INCOMPATIBLE",
    ],
  ] satisfies [Error, string][]) {
    await expect(
      offline(input, () => {
        throw error;
      }),
    ).rejects.toMatchObject({ code });
  }
});

const invalidApiRequest = {
  ...hello,
  isApiErrorMessage: true,
  error: "invalid_request",
} satisfies AssistantEvent;

// Even this incomplete synthetic message must be classified by its structured error.
const billingWithDiagnostic = {
  ...hello,
  error: "billing_error",
  isApiErrorMessage: true,
  message: { content: [{ text: "ECONNRESET sensitive" }] },
} as const;

for (const [label, messages, code] of [
  [
    "terminal error despite earlier text",
    [
      hello,
      {
        type: "result",
        subtype: "error_max_turns",
        is_error: true,
        errors: ["sensitive"],
      },
    ],
    "QODER_TURN_LIMIT",
  ],
  [
    "billing failure despite a network-like diagnostic",
    [billingWithDiagnostic],
    "QODER_BILLING",
  ],
  [
    "invalid request",
    [{ ...hello, error: "invalid_request" }],
    "QODER_INVALID_REQUEST",
  ],
  ["rate limit", [{ ...hello, error: "rate_limit" }], "QODER_RATE_LIMIT"],
  [
    "output token limit",
    [{ ...hello, error: "max_output_tokens" }],
    "QODER_OUTPUT_LIMIT",
  ],
  [
    "spending limit",
    [{ type: "result", subtype: "error_max_budget_usd", is_error: true }],
    "QODER_BILLING",
  ],
  [
    "terminal model rejection after an unclassified synthetic assistant",
    [
      { ...hello, isApiErrorMessage: true },
      {
        type: "result",
        subtype: "error_during_execution",
        error_code: "model_not_found",
      },
    ],
    "QODER_MODEL",
  ],
  [
    "terminal context rejection after a preliminary invalid request",
    [
      invalidApiRequest,
      {
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        error_code: "context_length_exceeded",
      },
    ],
    "QODER_CONTEXT",
  ],
  [
    "preliminary invalid request when the terminal failure has no category",
    [
      invalidApiRequest,
      { type: "result", subtype: "error_during_execution", is_error: true },
    ],
    "QODER_INVALID_REQUEST",
  ],
  [
    "oversized context",
    [
      {
        type: "result",
        subtype: "error_during_execution",
        error_code: "context_length_exceeded",
      },
    ],
    "QODER_CONTEXT",
  ],
  [
    "synthetic assistant",
    [{ ...hello, isApiErrorMessage: true }],
    "QODER_FAILED",
  ],
  [
    "synthetic API errors cannot become a successful reply",
    [{ ...hello, isApiErrorMessage: true }, hello, success],
    "QODER_FAILED",
  ],
  [
    "upstream reset stays distinguishable from invalid model output",
    [
      {
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        errors: ["request https://private.invalid failed: ECONNRESET"],
      },
    ],
    "QODER_NETWORK",
  ],
  [
    "SDK connect timeout text is classified before redaction",
    [
      {
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        errors: [
          "Connect Timeout Error (attempted address: private.invalid:443, timeout: 3000ms)",
        ],
      },
    ],
    "QODER_NETWORK",
  ],
  [
    "authentication failure",
    [
      {
        type: "result",
        subtype: "error_during_execution",
        is_error: true,
        error_code: 105,
      },
    ],
    "QODER_AUTH",
  ],
  [
    "undeclared tool",
    [
      {
        type: "assistant",
        message: { role: "assistant", content: [toolCall("Bash", {})] },
      },
    ],
    "QODER_TOOL_SURFACE",
  ],
  [
    "generic MCP call",
    [
      {
        type: "assistant",
        message: { role: "assistant", content: [toolCall("mcp_call", {})] },
      },
    ],
    "QODER_TOOL_SURFACE",
  ],
  [
    "unexpected CLI tool surface",
    [{ type: "system", subtype: "init", tools: ["Bash"] }],
    "QODER_TOOL_SURFACE",
  ],
  [
    "Qoder discovery helper exposed without Eta tools",
    [{ type: "system", subtype: "init", tools: ["mcp_list"] }],
    "QODER_TOOL_SURFACE",
  ],
  ["partial output then exit", [{ type: "stream_event" }], "QODER_FAILED"],
  ["result without assistant message", [success], "QODER_FAILED"],
] satisfies [string, EventFixture[], string][])
  test(`rejects ${label}`, async () => {
    await expect(
      offline(input, () => events(...messages)),
    ).rejects.toMatchObject({ code });
  });

test("rejects Windows rather than leaving the worker's CLI subprocess running", () => {
  expect(() => assertQoderPlatform("win32")).toThrow("POSIX process groups");
});

test("the SDK-launched CLI sees the selected browser profile, not the worker cwd or a PAT", async () => {
  const root = await mkdtemp(join(tmpdir(), "eta-profile-test-"));
  const cliHome = join(root, "cli home");
  const configDir = join(root, "config");
  try {
    await withCli(
      `writeFileSync(new URL('./profile', import.meta.url), JSON.stringify({
        cliHome: process.env.QODER_CLI_HOME, configDir: process.env.QODER_CONFIG_DIR,
        pat: Object.hasOwn(process.env, 'QODER_PERSONAL_ACCESS_TOKEN')
      })); process.exit(1);`,
      async ({ complete }, dir) => {
        await expect(complete(input)).rejects.toThrow();
        expect(
          JSON.parse(await readFile(join(dir, "profile"), "utf8")),
        ).toEqual({
          cliHome,
          configDir,
          pat: false,
        });
      },
      {
        env: {
          HOME: root,
          QODER_CLI_HOME: relative(process.cwd(), cliHome),
          QODER_CONFIG_DIR: relative(process.cwd(), configDir),
          QODER_PERSONAL_ACCESS_TOKEN: "must-not-cross",
        },
      },
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("rejects unavailable CLI and cancellation without creating persistent state", async () =>
  withCli(null, async ({ complete }, dir) => {
    await expect(complete(input)).rejects.toMatchObject({
      code: "QODER_UNAVAILABLE",
    });
    await expect(
      complete({ ...input, signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ code: "ABORTED" });
    expect(await readdir(dir)).toEqual([]);
  }));
test("the isolated Qoder executable can reach an upstream through the configured proxy", async () => {
  let routed = false;
  const proxy = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      routed = new URL(req.url).hostname === "upstream.invalid";
      return new Response("local proxy fixture");
    },
  });
  try {
    await withCli(
      `
      await fetch('http://upstream.invalid/test', { proxy: process.env.HTTPS_PROXY });
      writeFileSync(new URL('./net', import.meta.url), JSON.stringify({ bypass:process.env.NO_PROXY, hasPat:!!process.env.QODER_PERSONAL_ACCESS_TOKEN }));
      process.exit(1);`,
      async ({ complete }, dir) => {
        // Let Bun service the loopback HTTP fixture while waiting for the real subprocess.
        const failed = await complete(input).catch((error: unknown) => error);
        expect(failed).toBeInstanceOf(Error);
        const observed: unknown = JSON.parse(
          await readFile(join(dir, "net"), "utf8"),
        );
        assert(
          typeof observed === "object" &&
            observed !== null &&
            "bypass" in observed &&
            typeof observed.bypass === "string",
        );
        expect(observed.bypass.split(",")).toEqual(
          expect.arrayContaining([
            ".corp.test",
            "localhost",
            "127.0.0.1",
            "::1",
          ]),
        );
        expect(observed).toMatchObject({ hasPat: false });
        expect(routed).toBe(true);
      },
      {
        env: {
          https_proxy: proxy.url.origin,
          no_proxy: ".corp.test",
          QODER_PERSONAL_ACCESS_TOKEN: "must-not-cross",
        },
      },
    );
  } finally {
    await proxy.stop(true);
  }
});

const stuckCli = `
  import { renameSync } from 'node:fs';
  writeFileSync(new URL('./pid.tmp', import.meta.url), String(process.pid));
  renameSync(new URL('./pid.tmp', import.meta.url), new URL('./started', import.meta.url));
  setInterval(() => {}, 1000);`;

test("deadline kills a stuck CLI and removes its workspace before rejection", async () =>
  withCli(
    stuckCli,
    async ({ complete }, dir) => {
      await expect(complete(input)).rejects.toMatchObject({
        code: "QODER_TIMEOUT",
      });
      expectGone(Number(await readFile(join(dir, "started"), "utf8")));
      expect((await readdir(dir)).sort()).toEqual(["qodercli", "started"]);
    },
    { timeoutMs: 1500 },
  ));

test("client abort kills the running CLI, then removes the workspace", async () =>
  withCli(stuckCli, async ({ complete }, dir) => {
    const controller = new AbortController();
    const watcher = watch(dir, (_, file) => {
      if (file === "started") controller.abort();
    });
    try {
      expect(
        await complete({ ...input, signal: controller.signal }).catch(
          errorCode,
        ),
      ).toBe("ABORTED");
      expectGone(Number(await readFile(join(dir, "started"), "utf8")));
      expect((await readdir(dir)).sort()).toEqual(["qodercli", "started"]);
    } finally {
      watcher.close();
    }
  }));

test("two sequential requests reuse one worker; closing the idle pool reaps it", async () => {
  const pid = await withWorkers(async (turn) => {
    const first = await replyPid(turn("first"));
    expect(await replyPid(turn("second"))).toBe(first);
    process.kill(first, 0);
    return first;
  });
  expectGone(pid);
});

test("cancelling one of two active turns reaps only its worker and leaves the sibling reusable", async () =>
  withWorkers(async (turn) => {
    const controller = new AbortController();
    const cancelled = turn("cancelled", {
      hold: true,
      signal: controller.signal,
    });
    const sibling = turn("sibling", { hold: true });
    const [lost, kept] = await Promise.all([
      cancelled.started(),
      sibling.started(),
    ]);
    expect(lost).not.toBe(kept);
    controller.abort();
    await expect(cancelled.result).rejects.toMatchObject({ code: "ABORTED" });
    expectGone(lost);
    sibling.release();
    expect(await replyPid(sibling)).toBe(kept);
    expect(await replyPid(turn("next"))).toBe(kept);
    expect(cancelled.pids).toEqual([lost]);
  }));

test("worker crash rejects without replay; only a new request starts a replacement", async () =>
  withWorkers(async (turn) => {
    const crashed = turn("crashed", { hold: true });
    const outcome = crashed.result.catch(errorCode);
    const lost = await crashed.started();
    process.kill(lost, "SIGKILL");
    expect(await outcome).toBe("QODER_FAILED");
    crashed.release();
    expect(await replyPid(turn("replacement"))).not.toBe(lost);
    expect(crashed.pids).toEqual([lost]);
  }));

test("reset retires idle workers and drains busy workers without interrupting their turn", async () =>
  withWorkers(async (turn, generation) => {
    const busy = turn("busy", { hold: true });
    const busyPid = await busy.started();
    const idlePid = await replyPid(turn("idle"));
    expect(idlePid).not.toBe(busyPid);
    generation.reset();
    busy.release();
    expect(await replyPid(busy)).toBe(busyPid);
    const next = await replyPid(turn("next"));
    expect([idlePid, busyPid]).not.toContain(next);
  }));

test("a retirement reply returns its result but cannot lend the worker to the next caller", async () =>
  withWorkers(async (turn) => {
    const retired = await replyPid(turn("retiring", { action: "retire" }));
    expect(await replyPid(turn("next"))).not.toBe(retired);
  }));

test("rejects unsupported inputs and uncorrelated tool results before spawning", async () => {
  const invalid = [
    { model: "" },
    { messages: [] },
    { maxTokens: -1 },
    {
      messages: [
        { role: "tool", tool_call_id: "unknown", content: "not a real result" },
      ],
    },
    ...[
      "https://not-fetched.invalid/x",
      "file:///etc/passwd",
      "data:text/html;base64,YWJj",
      "data:image/jpeg;base64,!",
    ].map((url) => ({
      messages: [
        { role: "user", content: [{ type: "image_url", image_url: { url } }] },
      ],
    })),
    { messages: [{ role: "user", content: null }] },
    { tools: [fn, fn] },
    { tools: [{ ...fn, function: { ...fn.function, strict: true } }] },
    {
      messages: [
        { role: "user", content: "hi", selected_skills: ["untrusted"] },
      ],
    },
  ] satisfies Partial<GenerationInput>[];
  for (const overrides of invalid) {
    await expect(
      offline({ ...input, ...overrides }, () => events()),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
  }
});
