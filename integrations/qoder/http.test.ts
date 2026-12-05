import type {
  Context,
  Model,
  SimpleStreamOptions,
  StreamFunction,
  ToolResultMessage,
  UserMessage,
} from "@earendil-works/pi-ai";
import type { BridgeOptions } from "./http.ts";
import type {
  AccountModel,
  GenerationRequest,
  ModelCatalog,
  ToolCall,
} from "./types.ts";
import { afterEach, expect, test } from "bun:test";
import { once } from "node:events";
import { connect } from "node:net";
import { join } from "node:path";
import { startBridge } from "./http.ts";
import { isRecord } from "./types.ts";

// Use the exact public pi-ai transport imported by eta-server, including its request builder,
// OpenAI SDK, SSE parser, and tool history conversion. Only the CLI-backed generator is replaced.
const {
  streamSimple,
}: {
  streamSimple: StreamFunction<"openai-completions", SimpleStreamOptions>;
} = await import(
  Bun.resolveSync(
    "@earendil-works/pi-ai/api/openai-completions",
    join(import.meta.dir, "../../packages/eta-server"),
  )
);
const token = "http-test-local-bearer";
const headers = {
  Authorization: `Bearer ${token}`,
  "Content-Type": "application/json",
};
const user = {
  role: "user",
  content: "Check the order.",
  timestamp: 1,
} satisfies UserMessage;
const body = {
  model: "auto",
  messages: [{ role: "user", content: user.content }],
};
const usage = { prompt_tokens: 45, completion_tokens: 8, total_tokens: 53 };
const lookup = {
  name: "lookup_order",
  description: "Find an order.",
  parameters: {
    type: "object",
    properties: { id: { type: "string" } },
    required: ["id"],
  },
};
const toolCalls = ["A", "B"].map<ToolCall>((id) => ({
  id: `call-${id}`,
  type: "function",
  function: { name: lookup.name, arguments: JSON.stringify({ id }) },
}));
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
const servers: Bun.Server<undefined>[] = [];
const models: AccountModel[] = [
  { id: "auto", name: "Auto" },
  { id: "smodel", name: "Sonus", input: ["text", "image"] },
];
function bridge(
  complete: BridgeOptions["complete"],
  catalog: ModelCatalog = {
    current: () => models,
    refresh: async () => models,
  },
) {
  const server = startBridge({
    token,
    complete,
    catalog,
  });
  servers.push(server);
  return `${server.url.origin}/v1`;
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop(true)));
});

function post(base: string, data: unknown, options: RequestInit = {}) {
  return fetch(`${base}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify(data),
    ...options,
  });
}
function modelFor(baseUrl: string): Model<"openai-completions"> {
  return {
    api: "openai-completions",
    provider: "qoder",
    id: "auto",
    name: "auto",
    baseUrl,
    input: ["text", "image"],
    reasoning: false,
    contextWindow: 128000,
    maxTokens: 8192,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    compat: { supportsStrictMode: false },
  };
}

test("Eta's installed pi-ai streams multiple tool intents, then replays their results and an image", async () => {
  const received: GenerationRequest[] = [];
  const base = bridge(async (input) => {
    received.push(input);
    if (received.length === 1)
      return {
        content: null,
        tool_calls: toolCalls,
        finish_reason: "tool_calls",
        usage,
      };
    return { content: "Both orders are ready.", finish_reason: "stop", usage };
  });
  const model = modelFor(base);
  const options: SimpleStreamOptions = { apiKey: token, maxRetries: 0 };
  const context: Context = {
    systemPrompt: "Assist the captain.",
    tools: [lookup],
    messages: [user],
  };
  const first = await streamSimple(model, context, options).result();
  expect(first.stopReason).toBe("toolUse");
  expect(first.content).toMatchObject(
    ["A", "B"].map((id) => ({
      type: "toolCall",
      id: `call-${id}`,
      name: lookup.name,
      arguments: { id },
    })),
  );
  expect(first.usage).toMatchObject({ input: 45, output: 8, totalTokens: 53 });
  expect(received[0]).toMatchObject({
    model: "auto",
    maxTokens: 8192,
    tools: [{ type: "function", function: lookup }],
    messages: [
      { role: "system", content: context.systemPrompt },
      ...body.messages,
    ],
  });

  const history = first.content.map<ToolResultMessage<unknown>>((call) => {
    if (call.type !== "toolCall" || typeof call.arguments.id !== "string")
      throw new Error("Expected a lookup tool call with a string order ID.");
    return {
      role: "toolResult",
      toolCallId: call.id,
      toolName: call.name,
      content: [{ type: "text", text: `Ready: ${call.arguments.id}` }],
      isError: false,
      timestamp: 2,
    };
  });
  const follow: UserMessage = {
    role: "user",
    timestamp: 3,
    content: [
      { type: "text", text: "Check this receipt." },
      { type: "image", mimeType: "image/png", data: png },
    ],
  };
  const last = await streamSimple(
    model,
    { ...context, messages: [user, first, ...history, follow] },
    options,
  ).result();
  expect(last.stopReason).toBe("stop");
  expect(last.content).toMatchObject([
    { type: "text", text: "Both orders are ready." },
  ]);
  expect(received[1].messages.slice(2)).toEqual([
    { role: "assistant", content: null, tool_calls: toolCalls },
    { role: "tool", content: "Ready: A", tool_call_id: "call-A" },
    { role: "tool", content: "Ready: B", tool_call_id: "call-B" },
    {
      role: "user",
      content: [
        { type: "text", text: "Check this receipt." },
        {
          type: "image_url",
          image_url: { url: `data:image/png;base64,${png}` },
        },
      ],
    },
  ]);
});

test("JSON and SSE preserve choice metadata, tool indices, finish and opt-in usage", async () => {
  const base = bridge(async () => ({
    content: "Looking up both.",
    tool_calls: toolCalls,
    finish_reason: "tool_calls",
    usage,
  }));
  const data = {
    ...body,
    model: "smodel",
    tools: [{ type: "function", function: lookup }],
  };
  const json = await (await post(base, data)).json();
  expect(json).toMatchObject({
    object: "chat.completion",
    model: "smodel",
    usage,
    choices: [
      {
        index: 0,
        message: {
          role: "assistant",
          content: "Looking up both.",
          tool_calls: toolCalls,
        },
        finish_reason: "tool_calls",
      },
    ],
  });
  for (const include_usage of [false, true]) {
    const res = await post(base, {
      ...data,
      stream: true,
      stream_options: { include_usage },
    });
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    const frames = (await res.text()).trim().split("\n\n");
    expect(frames.pop()).toBe("data: [DONE]");
    const chunks = frames.map((frame) => {
      const chunk: unknown = JSON.parse(frame.slice("data: ".length));
      if (!isRecord(chunk))
        throw new Error("Expected a JSON object in the SSE frame.");
      return chunk;
    });
    const id = chunks[0].id;
    expect(id).toMatch(/^chatcmpl-/);
    expect(
      chunks.every(
        (c) =>
          c.id === id &&
          c.object === "chat.completion.chunk" &&
          c.model === "smodel",
      ),
    ).toBe(true);
    if (include_usage)
      expect(chunks.pop()).toMatchObject({ usage, choices: [] });
    else expect(chunks.some((c) => "usage" in c)).toBe(false);
    expect(chunks.map((c) => c.choices)).toEqual(
      [
        { index: 0, delta: { role: "assistant" }, finish_reason: null },
        {
          index: 0,
          delta: { content: "Looking up both." },
          finish_reason: null,
        },
        {
          index: 0,
          delta: {
            tool_calls: toolCalls.map((call, index) => ({ ...call, index })),
          },
          finish_reason: null,
        },
        { index: 0, delta: {}, finish_reason: "tool_calls" },
      ].map((choice) => [choice]),
    );
  }
});

test("only exact local bearer can discover account models or submit a completion; no permissive CORS", async () => {
  let calls = 0;
  const base = bridge(async () => {
    calls++;
    return { content: "ok", finish_reason: "stop" };
  });
  expect(new URL(base).hostname).toBe("127.0.0.1");
  for (const Authorization of [
    "",
    token,
    `bearer ${token}`,
    `Bearer ${token}x`,
  ]) {
    const res = await post(base, body, {
      headers: { ...headers, Authorization, Origin: "https://example.org" },
    });
    expect(res.status).toBe(401);
    expect(await res.text()).not.toContain(token);
    expect(res.headers.has("Access-Control-Allow-Origin")).toBe(false);
  }
  expect((await fetch(`${base}/models`)).status).toBe(401);
  const catalog: unknown = await (
    await fetch(`${base}/models`, { headers })
  ).json();
  expect(catalog).toEqual({
    object: "list",
    data: [
      expect.objectContaining({ id: "auto", name: "Auto" }),
      expect.objectContaining({ id: "smodel", name: "Sonus" }),
    ],
  });
  expect(calls).toBe(0);
});

test("invalid and unrepresentable requests never reach generation", async () => {
  let calls = 0;
  const base = bridge(async () => {
    calls++;
    throw new Error("An invalid request reached generation");
  });
  for (const extra of [
    { messages: [] },
    { model: "qoder:auto" },
    { response_format: { type: "json_object" } },
    { stop: "END" },
    { temperature: 0 },
    { tool_choice: "required" },
    { tool_choice: { type: "function", function: { name: lookup.name } } },
    { parallel_tool_calls: false },
    { n: 2 },
    { store: true },
    { max_tokens: 9, max_completion_tokens: 9 },
    { max_tokens: -1 },
    { stream_options: { include_usage: true } },
    { stream: true, stream_options: { include_usage: "true" } },
    { tools: [{ type: "function", function: { ...lookup, strict: true } }] },
    {
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image_url",
              image_url: { url: "data:image/png;base64,AAAA", detail: "high" },
            },
          ],
        },
      ],
    },
  ]) {
    const res = await post(base, { ...body, ...extra });
    expect(res.status >= 400 && res.status < 500).toBe(true);
    expect(await res.json()).toMatchObject({
      error: { type: "invalid_request_error" },
    });
  }
  expect((await post(base, body, { body: "{" })).status).toBe(400);
  expect(
    (
      await post(base, body, {
        headers: { ...headers, "Content-Type": "text/plain" },
      })
    ).status,
  ).toBe(415);
  expect(calls).toBe(0);
});

test("provider failures are closed HTTP errors even for stream clients; exception details stay private", async () => {
  for (const [code, status, publicCode] of [
    ["QODER_AUTH", 401, "qoder_login_required"],
    ["QODER_BILLING", 402, "insufficient_quota"],
    ["QODER_INVALID_REQUEST", 400, "invalid_request"],
    ["QODER_MODEL", 404, "model_not_found"],
    ["QODER_CONTEXT", 400, "context_length_exceeded"],
    ["QODER_INPUT_LIMIT", 413, "input_too_large"],
    ["QODER_OUTPUT_LIMIT", 422, "output_limit_exceeded"],
    ["QODER_TURN_LIMIT", 422, "turn_limit_exceeded"],
    ["QODER_TOOL_SURFACE", 422, "qoder_tool_mismatch"],
    ["QODER_RATE_LIMIT", 429, "rate_limit_exceeded"],
    ["QODER_NETWORK", 502, "qoder_network_error"],
    ["INVALID_INPUT", 400, "invalid_input"],
    ["QODER_TIMEOUT", 504, "qoder_timeout"],
    ["unknown", 502, "qoder_failed"],
  ] satisfies [string, number, string][]) {
    let calls = 0;
    const base = bridge(async () => {
      calls++;
      throw Object.assign(new Error(`${token}: ${user.content}`), { code });
    });
    const res = await post(base, { ...body, stream: true });
    expect(res.status).toBe(status);
    expect(res.headers.get("x-should-retry")).toBe("false");
    const text = await res.text();
    expect(text).not.toContain(token);
    expect(text).not.toContain(user.content);
    expect(text).not.toContain("[DONE]");
    expect(JSON.parse(text)).toMatchObject({ error: { code: publicCode } });
    if (
      [
        "QODER_AUTH",
        "QODER_BILLING",
        "QODER_INVALID_REQUEST",
        "unknown",
      ].includes(code)
    ) {
      const msg = await streamSimple(
        modelFor(base),
        { messages: [user] },
        { apiKey: token, maxRetries: 1 },
      ).result();
      expect(msg.stopReason).toBe("error");
      expect(msg.errorMessage).toContain(`${status}:`);
      expect(msg.errorMessage).toContain(publicCode);
      expect(calls).toBe(2); // One fetch, one pi-ai request, no replay even after a 502.
      if (code === "QODER_AUTH")
        expect(msg.errorMessage).toContain("qoder login");
    }
  }
});

test("disconnecting a model check cancels its live catalog refresh", async () => {
  const entered = Promise.withResolvers<AbortSignal | undefined>();
  const stopped = Promise.withResolvers<void>();
  const base = bridge(
    async () => {
      throw new Error("A catalog refresh must not run generation.");
    },
    {
      current: () => models,
      async refresh(signal) {
        entered.resolve(signal);
        if (!signal) throw new Error("Expected catalog cancellation signal.");
        await once(signal, "abort");
        stopped.resolve();
        throw signal.reason;
      },
    },
  );
  const controller = new AbortController();
  const pending = fetch(`${base}/models`, {
    headers,
    signal: controller.signal,
  }).catch((error: unknown) => error);
  expect(await entered.promise).toBeInstanceOf(AbortSignal);
  controller.abort();
  expect(await pending).toMatchObject({ name: "AbortError" });
  await stopped.promise;
});

test("closing the HTTP client aborts in-flight generation", async () => {
  const entered = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<void>();
  const base = bridge(async ({ signal }) => {
    entered.resolve();
    if (!signal) throw new Error("Expected generation cancellation signal.");
    await once(signal, "abort");
    aborted.resolve();
    throw Object.assign(new Error("Generation aborted"), { code: "ABORTED" });
  });
  const controller = new AbortController();
  const pending = post(
    base,
    { ...body, stream: true },
    { signal: controller.signal },
  ).catch((error: unknown) => error);
  await entered.promise;
  controller.abort();
  expect(await pending).toMatchObject({ name: "AbortError" });
  await aborted.promise;
});

test("concurrent admissions and request body bytes are bounded", async () => {
  const full = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let calls = 0;
  const base = bridge(async () => {
    if (++calls === 4) full.resolve();
    await release.promise;
    return { content: "done", finish_reason: "length" };
  });
  const pending = Array.from({ length: 4 }, () => post(base, body));
  try {
    await full.promise;
    expect((await post(base, body)).status).toBe(429);
  } finally {
    release.resolve();
  }
  for (const res of await Promise.all(pending))
    expect(await res.json()).toMatchObject({
      choices: [{ finish_reason: "length" }],
    });
  expect((await post(base, body)).status).toBe(200);
  // Exercise early admission without allocating an oversized buffer.
  const response = Promise.withResolvers<string>();
  const socket = connect(Number(new URL(base).port), "127.0.0.1", () => {
    socket.write(
      [
        "POST /v1/chat/completions HTTP/1.1",
        "Host: 127.0.0.1",
        `Authorization: Bearer ${token}`,
        "Content-Type: application/json",
        `Content-Length: ${17 * 1024 * 1024}`,
        "Connection: close",
        "",
        "",
      ].join("\r\n"),
    );
  });
  socket.on("error", response.reject);
  socket.once("data", (bytes) => {
    response.resolve(bytes.toString());
    socket.destroy();
  });
  expect(await response.promise).toMatch(/^HTTP\/1\.1 413 /);
  expect(calls).toBe(5);
});
