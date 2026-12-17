/**
 * Real models for offline-skipped e2e smoke tests (REFACTOR.md §2.2).
 *
 * Minimal OpenAI-compatible SSE client so `@eta/core` stays free of wire-SDK
 * dependencies.
 */

import type { KernelModels } from "../kernel/providers";
import type {
  Api,
  AssistantMessage,
  Context,
  Model,
  SimpleStreamOptions,
  TextContent,
  ToolCall,
} from "../types/llm";
import { createAssistantMessageEventStream } from "../kernel/event-stream";
import { emptyUsage } from "../types/usage";

export interface ProviderSpec {
  id: string;
  baseUrl: string;
  apiKey?: string | undefined;
  headers?: Record<string, string | null> | undefined;
  models: ModelSpec[];
}

export interface ModelSpec {
  id: string;
  name?: string | undefined;
  contextWindow?: number | undefined;
  maxTokens?: number | undefined;
  input?: ("text" | "image")[] | undefined;
  reasoning?: boolean | undefined;
}

const DEFAULT_CONTEXT_WINDOW = 128_000;

function toModel(provider: ProviderSpec, model: ModelSpec): Model<Api> {
  const contextWindow = model.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
  return {
    id: model.id,
    name: model.name ?? model.id,
    api: "openai-completions",
    provider: provider.id,
    baseUrl: provider.baseUrl,
    reasoning: model.reasoning ?? false,
    input: model.input ?? ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow,
    maxTokens: model.maxTokens ?? Math.min(8_192, contextWindow),
  };
}

function buildMessages(context: Context): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  if (context.systemPrompt) {
    out.push({ role: "system", content: context.systemPrompt });
  }
  for (const msg of context.messages) {
    if (msg.role === "user") {
      out.push({
        role: "user",
        content:
          typeof msg.content === "string"
            ? msg.content
            : msg.content
                .filter((p): p is TextContent => p.type === "text")
                .map((p) => p.text)
                .join(""),
      });
    } else if (msg.role === "assistant") {
      const content = msg.content
        .filter((b): b is TextContent => b.type === "text")
        .map((b) => b.text)
        .join("");
      const tool_calls = msg.content
        .filter((b): b is ToolCall => b.type === "toolCall")
        .map((b) => ({
          id: b.id,
          type: "function",
          function: {
            name: b.name,
            arguments: JSON.stringify(b.arguments ?? {}),
          },
        }));
      out.push({
        role: "assistant",
        content,
        ...(tool_calls.length > 0 ? { tool_calls } : {}),
      });
    } else if (msg.role === "toolResult") {
      const text = msg.content
        .filter((b): b is TextContent => b.type === "text")
        .map((b) => b.text)
        .join("");
      out.push({
        role: "tool",
        tool_call_id: msg.toolCallId,
        content: text || "(no output)",
      });
    }
  }
  return out;
}

/** A `KernelModels` over a real OpenAI-compatible provider for smoke tests. */
export function realModels(spec: ProviderSpec): KernelModels {
  const models = spec.models.map((model) => toModel(spec, model));
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${spec.apiKey || "no-key"}`,
  };
  for (const [k, v] of Object.entries(spec.headers ?? {})) {
    if (v === null) delete headers[k];
    else headers[k] = v;
  }

  const streamSimple = (
    model: Model<Api>,
    context: Context,
    options?: SimpleStreamOptions,
  ) => {
    const out = createAssistantMessageEventStream();
    const partial: AssistantMessage = {
      role: "assistant",
      content: [],
      api: model.api,
      provider: model.provider,
      model: model.id,
      usage: emptyUsage(),
      stopReason: "stop",
      timestamp: Date.now(),
    };
    const fail = (reason: "aborted" | "error", errorMessage: string) => {
      partial.stopReason = reason;
      partial.errorMessage = errorMessage;
      out.push({ type: "error", reason, error: partial });
      out.end(partial);
    };

    void (async () => {
      try {
        const res = await (options?.fetch ?? fetch)(
          `${spec.baseUrl.replace(/\/+$/, "")}/chat/completions`,
          {
            method: "POST",
            headers,
            signal: options?.signal,
            body: JSON.stringify({
              model: model.id,
              stream: true,
              stream_options: { include_usage: true },
              messages: buildMessages(context),
              max_tokens: options?.maxTokens ?? model.maxTokens,
              ...(context.tools?.length
                ? {
                    tools: context.tools.map((t) => ({
                      type: "function",
                      function: {
                        name: t.name,
                        description: t.description,
                        parameters: t.parameters,
                      },
                    })),
                  }
                : {}),
            }),
          },
        );
        if (!res.ok || res.body === null) {
          fail("error", `${res.status}: ${await res.text().catch(() => "")}`);
          return;
        }
        out.push({ type: "start", partial });
        const decoder = new TextDecoder();
        const reader = res.body.getReader();
        const toolMap = new Map<number, { idx: number; raw: string }>();
        let buf = "";
        let textIdx: number | undefined;
        let finishReason: string | null = null;

        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop() ?? "";
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const payload = trimmed.slice(5).trim();
            if (payload === "[DONE]") continue;
            let chunk: Record<string, any>;
            try {
              chunk = JSON.parse(payload) as Record<string, any>;
            } catch {
              continue;
            }
            if (chunk.usage) {
              const cached =
                chunk.usage.prompt_tokens_details?.cached_tokens ?? 0;
              const input = Math.max(
                0,
                (chunk.usage.prompt_tokens ?? 0) - cached,
              );
              const output = chunk.usage.completion_tokens ?? 0;
              partial.usage = {
                ...emptyUsage(),
                input,
                output,
                cacheRead: cached,
                totalTokens:
                  chunk.usage.total_tokens ?? input + cached + output,
              };
            }
            const choice = chunk.choices?.[0];
            if (choice?.finish_reason) finishReason = choice.finish_reason;
            const delta = choice?.delta;
            if (delta?.content) {
              if (textIdx === undefined) {
                textIdx = partial.content.length;
                partial.content.push({ type: "text", text: "" });
                out.push({
                  type: "text_start",
                  contentIndex: textIdx,
                  partial,
                });
              }
              (partial.content[textIdx] as TextContent).text += delta.content;
              out.push({
                type: "text_delta",
                contentIndex: textIdx,
                delta: delta.content,
                partial,
              });
            }
            for (const tc of delta?.tool_calls ?? []) {
              let entry = toolMap.get(tc.index);
              if (entry === undefined) {
                const idx = partial.content.length;
                partial.content.push({
                  type: "toolCall",
                  id: tc.id ?? "",
                  name: tc.function?.name ?? "",
                  arguments: {},
                });
                entry = { idx, raw: "" };
                toolMap.set(tc.index, entry);
                out.push({
                  type: "toolcall_start",
                  contentIndex: idx,
                  partial,
                });
              }
              const block = partial.content[entry.idx] as ToolCall;
              if (tc.id) block.id = tc.id;
              if (tc.function?.name) block.name = tc.function.name;
              const frag = tc.function?.arguments ?? "";
              if (frag) {
                entry.raw += frag;
                out.push({
                  type: "toolcall_delta",
                  contentIndex: entry.idx,
                  delta: frag,
                  partial,
                });
              }
            }
          }
        }
        if (textIdx !== undefined) {
          out.push({
            type: "text_end",
            contentIndex: textIdx,
            content: (partial.content[textIdx] as TextContent).text,
            partial,
          });
        }
        for (const entry of toolMap.values()) {
          const block = partial.content[entry.idx] as ToolCall;
          try {
            block.arguments = JSON.parse(entry.raw || "{}");
          } catch {
            block.arguments = {};
          }
          out.push({
            type: "toolcall_end",
            contentIndex: entry.idx,
            toolCall: block,
            partial,
          });
        }
        const reason =
          finishReason === "length"
            ? "length"
            : finishReason === "tool_calls" || toolMap.size > 0
              ? "toolUse"
              : "stop";
        partial.stopReason = reason;
        out.push({ type: "done", reason, message: partial });
        out.end(partial);
      } catch (caught) {
        fail(
          options?.signal?.aborted ? "aborted" : "error",
          caught instanceof Error ? caught.message : String(caught),
        );
      }
    })();
    return out;
  };

  return {
    getModel: (provider, id) =>
      provider === spec.id ? models.find((m) => m.id === id) : undefined,
    streamSimple,
    completeSimple: async (model, context, options) =>
      await streamSimple(model, context, options).result(),
  };
}
