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
import { describe, expect, it } from "vitest";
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
