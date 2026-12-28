/**
 * Boundary tests for `xsai-adapter`: message conversion, toolCall stream
 * assembly, usage mapping, and abort/error handling.
 */
import type {
  AssistantMessage,
  AssistantMessageEvent,
  Context,
  Model,
} from "@eta/core";
import { Kernel, Runner } from "@eta/core";
import { describe, expect, it } from "vitest";
import { buildModels } from "../src/providers/runtime";
import { xsaiProviderStreams } from "../src/providers/xsai-adapter";

const MODEL: Model<"openai-completions"> = {
  id: "m1",
  name: "m1",
  api: "openai-completions",
  provider: "local",
  baseUrl: "http://127.0.0.1:1/v1",
  reasoning: false,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 32_000,
  maxTokens: 1_000,
};

function sseResponse(chunks: unknown[]): Response {
  const body = `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`;
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

async function collect(
  stream: AsyncIterable<AssistantMessageEvent> & {
    result: () => Promise<AssistantMessage>;
  },
) {
  const events: AssistantMessageEvent[] = [];
  for await (const event of stream) events.push(event);
  return { events, message: await stream.result() };
}

describe("xsai-adapter boundary mapping", () => {
  const { streamSimple } = xsaiProviderStreams();

  it("converts Context messages, assembles streamed toolCalls, and maps usage", async () => {
    let sentBody: { messages: Record<string, unknown>[] } | undefined;
    const fakeFetch = (async (input: unknown, init?: RequestInit) => {
      sentBody = (
        input instanceof Request
          ? await input.clone().json()
          : JSON.parse(String(init?.body))
      ) as typeof sentBody;
      return sseResponse([
        {
          id: "c1",
          object: "chat.completion.chunk",
          model: "m1",
          choices: [
            {
              index: 0,
              delta: {
                role: "assistant",
                tool_calls: [
                  {
                    index: 0,
                    id: "tc_2",
                    type: "function",
                    function: { name: "search", arguments: '{"q":' },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        },
        {
          id: "c1",
          object: "chat.completion.chunk",
          model: "m1",
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [{ index: 0, function: { arguments: '"eta"}' } }],
              },
              finish_reason: "tool_calls",
            },
          ],
          usage: {
            prompt_tokens: 100,
            completion_tokens: 20,
            total_tokens: 120,
            prompt_tokens_details: { cached_tokens: 40 },
            completion_tokens_details: { reasoning_tokens: 5 },
          },
        },
      ]);
    }) as unknown as typeof fetch;

    const context: Context = {
      systemPrompt: "sys",
      tools: [
        { name: "search", description: "find", parameters: { type: "object" } },
      ],
      messages: [
        { role: "user", content: "hi", timestamp: 0 },
        {
          role: "assistant",
          api: "openai-completions",
          provider: "local",
          model: "m1",
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              total: 0,
            },
          },
          stopReason: "toolUse",
          timestamp: 1,
          content: [
            {
              type: "toolCall",
              id: "tc_1",
              name: "search",
              arguments: { q: "old" },
            },
          ],
        },
        {
          role: "toolResult",
          toolCallId: "tc_1",
          toolName: "search",
          content: [{ type: "text", text: "err" }],
          isError: true,
          timestamp: 2,
        },
      ],
    };

    const { events, message } = await collect(
      streamSimple(MODEL, context, { fetch: fakeFetch }),
    );
    expect(sentBody?.messages.map((m) => m.role)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
    ]);
    expect(events.map((e) => e.type)).toEqual([
      "start",
      "toolcall_start",
      "toolcall_delta",
      "toolcall_delta",
      "toolcall_end",
      "done",
    ]);
    expect(message.stopReason).toBe("toolUse");
    expect(message.content).toEqual([
      { type: "toolCall", id: "tc_2", name: "search", arguments: { q: "eta" } },
    ]);
    expect(message.usage).toMatchObject({
      input: 60,
      output: 20,
      cacheRead: 40,
      cacheWrite: 0,
      reasoning: 5,
      totalTokens: 120,
    });
  });

  it.each(["sequential", "parallel"] as const)(
    "rejects malformed tool arguments without running the tool or losing siblings (%s)",
    async (toolExecution) => {
      const args = {
        incomplete: '{"q":',
        object: "{}",
        nil: "null",
        array: "[]",
        scalar: '"text"',
        empty: "",
      };
      const tool_calls = Object.entries(args).map(([id, raw], index) => ({
        index,
        id,
        type: "function",
        function: { name: "search", arguments: raw },
      }));
      let requests = 0;
      const fetch = (async () => {
        const first = requests++ === 0;
        const delta = first ? { tool_calls } : { content: "done" };
        const finish_reason = first ? "tool_calls" : "stop";
        return sseResponse([{ choices: [{ index: 0, delta, finish_reason }] }]);
      }) as unknown as typeof globalThis.fetch;
      const { models } = await buildModels([
        {
          id: MODEL.provider,
          baseUrl: MODEL.baseUrl,
          models: [{ id: MODEL.id }],
        },
      ]);
      const kernel = Kernel.create({
        config: {
          model: { provider: MODEL.provider, modelId: MODEL.id },
          streamOptions: { fetch },
          toolExecution,
        },
      });
      const executed: string[] = [];
      kernel.tools.register({
        name: "search",
        execute: (_args, call) => {
          executed.push(call.toolCallId);
          return "found";
        },
      });
      try {
        const runner = new Runner(kernel, { models: models! });
        kernel.inject({ role: "user", content: "search", timestamp: 0 });
        expect(await runner.run()).toMatchObject({
          status: "completed",
          turns: 2,
        });
        expect(executed).toEqual(["object", "empty"]);
        const results = runner
          .getTranscript()
          .filter((m) => m.role === "toolResult");
        expect(results).toMatchObject(
          tool_calls.map(({ id }) => ({
            toolCallId: id,
            isError: !executed.includes(id),
          })),
        );
        expect(results[0]?.content).toMatchObject([
          { text: expect.stringContaining("JSON object") },
        ]);
      } finally {
        await kernel.dispose();
      }
    },
  );

  it("emits error without throwing on HTTP 400 and aborted on aborted signal", async () => {
    const errFetch = (async () =>
      Response.json(
        { error: { message: "bad request" } },
        { status: 400 },
      )) as unknown as typeof fetch;
    const httpErr = await collect(
      streamSimple(
        MODEL,
        { messages: [{ role: "user", content: "hi", timestamp: 0 }] },
        { fetch: errFetch },
      ),
    );
    expect(httpErr.events.at(-1)?.type).toBe("error");
    expect(httpErr.message.stopReason).toBe("error");
    expect(httpErr.message.errorMessage).toContain("400");
    expect(httpErr.message.errorMessage).toContain("bad request");

    const controller = new AbortController();
    controller.abort();
    const aborted = await collect(
      streamSimple(
        MODEL,
        { messages: [{ role: "user", content: "hi", timestamp: 0 }] },
        { signal: controller.signal },
      ),
    );
    expect(aborted.events.at(-1)?.type).toBe("error");
    expect(aborted.message.stopReason).toBe("aborted");
  });
});

describe("chat completions tool thought signatures", () => {
  const { stream, streamSimple } = xsaiProviderStreams();
  const user = { role: "user", content: "hi", timestamp: 0 } as const;
  const extra = (signature: unknown) => ({
    google: { thought_signature: signature },
  });
  const chunk = (delta: unknown, finish_reason: string | null = null) => ({
    choices: [{ index: 0, delta, finish_reason }],
  });
  const call = (index: number, id: string, args = "{}") => ({
    index,
    id,
    type: "function",
    function: { name: "search", arguments: args },
  });
  const reply = (chunks: unknown[]) =>
    (async () => sseResponse(chunks)) as unknown as typeof fetch;

  function receive(model: typeof MODEL, id: string, signature?: unknown) {
    const tool = call(0, id);
    const signed =
      signature === undefined
        ? tool
        : { ...tool, extra_content: extra(signature) };
    const fetch = reply([chunk({ tool_calls: [signed] }, "tool_calls")]);
    return collect(streamSimple(model, { messages: [user] }, { fetch }));
  }

  async function replay(messages: Context["messages"], model = MODEL) {
    let body: { messages: { tool_calls?: unknown[] }[] } | undefined;
    const capture = (async (input: unknown, init?: RequestInit) => {
      body =
        input instanceof Request
          ? await input.json()
          : JSON.parse(String(init?.body));
      return sseResponse([chunk({ content: "ok" }, "stop")]);
    }) as typeof fetch;
    const { message } = await collect(
      streamSimple(model, { messages }, { fetch: capture }),
    );
    expect(message.stopReason).toBe("stop");
    return body!.messages.flatMap((m) => m.tool_calls ?? []);
  }

  it("keeps signatures on the original parallel call across interleaved deltas", async () => {
    // xsai content indexes include text and reasoning, unlike Chat tool indexes.
    const { events, message } = await collect(
      stream(
        MODEL,
        { messages: [user] },
        {
          fetch: reply([
            chunk({ reasoning_content: "thinking", content: "looking up" }),
            chunk({ tool_calls: [call(1, "b"), call(0, "a", "{")] }),
            chunk({ tool_calls: [{ index: 0, function: { arguments: "}" } }] }),
            chunk(
              {
                tool_calls: [{ index: 0, extra_content: extra("opaque+/==") }],
              },
              "tool_calls",
            ),
          ]),
        },
      ),
    );
    const calls = events
      .filter((e) => e.type === "toolcall_end")
      .map((e) => e.toolCall);
    expect(calls[0]).not.toHaveProperty("thoughtSignature");
    expect(calls[1]).toMatchObject({
      id: "a",
      arguments: {},
      thoughtSignature: "opaque+/==",
    });
    const wire = await replay([user, message]);
    expect(wire[0]).not.toHaveProperty("extra_content");
    expect(wire[1]).toMatchObject({
      id: "a",
      extra_content: extra("opaque+/=="),
    });
  });

  it("scopes repeated IDs to their own assistant message and never invents a signature", async () => {
    const model = { ...MODEL, id: "gemini-test" };
    const history: Context["messages"] = [user];
    for (const signature of ["first", undefined, "second", "", 42]) {
      const { message } = await receive(model, "same", signature);
      history.push(message, {
        role: "toolResult",
        toolCallId: "same",
        toolName: "search",
        content: [{ type: "text", text: "ok" }],
        isError: false,
        timestamp: 1,
      });
    }
    const wire = await replay(history, model);
    expect(wire).toHaveLength(5);
    expect(wire[0]).toHaveProperty("extra_content", extra("first"));
    expect(wire[2]).toHaveProperty("extra_content", extra("second"));
    for (const i of [1, 3, 4])
      expect(wire[i]).not.toHaveProperty("extra_content");
  });

  it("leaves an unsigned Gemini relay request unchanged", async () => {
    const model = { ...MODEL, id: "google/gemini-relay" };
    const { message } = await receive(model, "c");
    expect(message.content).toEqual([
      { type: "toolCall", id: "c", name: "search", arguments: {} },
    ]);
    expect(await replay([user, message], model)).toEqual([
      {
        id: "c",
        type: "function",
        function: { name: "search", arguments: "{}" },
      },
    ]);
  });

  it("does not replay a signature to a different provider, model, or endpoint", async () => {
    const { message } = await receive(MODEL, "x", "private");
    expect(message.content[0]).toHaveProperty("thoughtSignature", "private");
    for (const change of [
      { provider: "other" },
      { id: "other" },
      { baseUrl: "http://127.0.0.1:2/v1" },
    ]) {
      const [wire] = await replay([user, message], { ...MODEL, ...change });
      expect(wire).toHaveProperty("id", "x");
      expect(wire).not.toHaveProperty("extra_content");
    }
  });
});
