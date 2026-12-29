/**
 * Wire adapter: xsai LanguageModel (`(options) => Promise<ReadableStream<TextEvent>>`)
 * -> eta's `ProviderStreams` (`AssistantMessageEventStream`).
 *
 * Uses only xsai's LanguageModel wire layer (`@xsai/text-chat`, `@xsai/text-responses`,
 * `@xsai/text-messages`) — never `streamText`. Eta's own runner/generation loops,
 * tool execution, retry, compaction, and journal message format remain untouched.
 */
import type {
  Api,
  AssistantMessage,
  Context,
  FetchFunction,
  Model,
  ProviderHeaders,
  ProviderStreams,
  ProviderThinkingLevel,
  SimpleStreamOptions,
  StopReason,
  StreamOptions,
  TextContent,
  ThinkingContent,
  ToolCall,
  Usage,
} from "@eta/core";
import type { HttpOptions } from "@xsai/shared";
import type {
  AssistantMessageContent,
  JSONSchema7,
  LanguageModel,
  LanguageModelOptions,
  LanguageModelProviderOptions,
  TextEvent,
  ToolResultPart,
  UserMessageContent,
  Message as XsaiMessage,
  Tool as XsaiTool,
  Usage as XsaiUsage,
} from "@xsai/text";
import type {
  MessagesCacheControl,
  MessagesProviderOptions,
  MessagesThinkingConfig,
} from "@xsai/text-messages";
import { createHash } from "node:crypto";
import {
  createAssistantMessageEventStream,
  emptyUsage,
  isAbortError,
} from "@eta/core";
import { HttpError, requestURL, XSAIError } from "@xsai/shared";
import { chat } from "@xsai/text-chat";
import { messages } from "@xsai/text-messages";
import { responses } from "@xsai/text-responses";

const DEFAULT_ANTHROPIC_THINKING_BUDGETS: Record<
  ProviderThinkingLevel,
  number
> = {
  minimal: 1_024,
  low: 2_048,
  medium: 8_192,
  high: 16_384,
  xhigh: 32_768,
  max: 32_768,
};

function sourceUrlFor(api: Api, baseUrl: string): string {
  const path =
    api === "anthropic-messages"
      ? "messages"
      : api === "openai-responses"
        ? "responses"
        : "chat/completions";
  try {
    return requestURL(path, baseUrl).toString();
  } catch {
    return `${baseUrl.replace(/\/+$/, "")}/${path}`;
  }
}

// Never store a provider URL (which can contain credentials) in the journal.
function signatureSource(url: string): string {
  return createHash("sha256").update(url).digest("hex");
}

interface ChatToolCall {
  id?: string;
  extra_content?: { google?: { thought_signature?: string } };
}

// Raw Chat chunks precede their normalized events. xsai groups tool deltas by
// wire index and ends the calls in first-seen order, including unsigned calls.
// Its content index also counts text and reasoning, so it is NOT the wire index.
function collectChatSignatures(
  detail: unknown,
  slots: Map<number, string | undefined>,
): void {
  const chunk = detail as {
    choices?: {
      index: number;
      delta?: {
        tool_calls?: (ChatToolCall & { index: number })[];
      };
    }[];
  };
  for (const choice of chunk.choices ?? []) {
    if (choice.index !== 0) continue;
    for (const call of choice.delta?.tool_calls ?? []) {
      const signature = call.extra_content?.google?.thought_signature;
      if (typeof signature === "string" && signature.length > 0) {
        slots.set(call.index, signature);
      } else if (!slots.has(call.index)) {
        slots.set(call.index, undefined);
      }
    }
  }
}

// xsai serializes only the standard function fields. Restore the extension
// by position AND id: gateways may reuse an id (e.g. call_0) in later turns.
function restoreChatSignatures(
  body: Record<string, unknown>,
  calls: (ToolCall | undefined)[],
): void {
  const messages = body.messages as {
    role: string;
    tool_calls?: ChatToolCall[];
  }[];
  let position = 0;
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const call of message.tool_calls ?? []) {
      const saved = calls[position++];
      if (!saved?.thoughtSignature || saved.id !== call.id) continue;
      const extra = (call.extra_content ??= {});
      const google = (extra.google ??= {});
      google.thought_signature ??= saved.thoughtSignature;
    }
  }
}

/** Convert eta's `Context` into xsai's `Message[]` input. */
function toXsaiMessages(context: Context, model: Model<Api>) {
  const signedCalls: (ToolCall | undefined)[] = [];
  const out: XsaiMessage[] = [];
  const source = sourceUrlFor(model.api, model.baseUrl);
  let endpoint: string | undefined;
  const signatureEndpoint = () => (endpoint ??= signatureSource(source));
  if (context.systemPrompt !== undefined && context.systemPrompt.length > 0) {
    out.push({ role: "system", content: context.systemPrompt });
  }
  let pendingToolResults: ToolResultPart[] = [];
  const flushToolResults = (): void => {
    if (pendingToolResults.length === 0) return;
    out.push({ role: "user", content: pendingToolResults });
    pendingToolResults = [];
  };

  for (const msg of context.messages) {
    if (msg.role === "toolResult") {
      const allText = msg.content.every((part) => part.type === "text");
      const output = allText
        ? msg.content.map((part) => (part as TextContent).text).join("")
        : msg.content.map((part) =>
            part.type === "text"
              ? { type: "text" as const, text: part.text }
              : {
                  type: "image" as const,
                  data: `data:${part.mimeType};base64,${part.data}`,
                },
          );
      pendingToolResults.push({
        type: "tool-result",
        callId: msg.toolCallId,
        ...(msg.isError ? { isError: true } : {}),
        output,
      });
      continue;
    }
    flushToolResults();
    if (msg.role === "user") {
      if (typeof msg.content === "string") {
        out.push({ role: "user", content: msg.content });
      } else {
        const parts: UserMessageContent[] = msg.content.map((part) =>
          part.type === "text"
            ? { type: "text", text: part.text }
            : {
                type: "image",
                data: `data:${part.mimeType};base64,${part.data}`,
              },
        );
        out.push({ role: "user", content: parts });
      }
      continue;
    }
    if (msg.role === "assistant") {
      const parts: AssistantMessageContent[] = [];
      const sameOrigin =
        msg.api === model.api && msg.provider === model.provider;
      for (const block of msg.content) {
        if (block.type === "text") {
          parts.push({ type: "text", text: block.text });
        } else if (block.type === "thinking") {
          if (
            block.redacted === true &&
            block.thinkingSignature !== undefined
          ) {
            parts.push({
              type: "reasoning",
              content: [],
              providerMetadata: {
                messages: { redactedData: block.thinkingSignature },
              },
            });
          } else {
            parts.push({
              type: "reasoning",
              content: [{ type: "text", text: block.thinking }],
              ...(block.thinkingSignature === undefined
                ? {}
                : {
                    providerMetadata: {
                      messages: { signature: block.thinkingSignature },
                    },
                  }),
            });
          }
        } else if (block.type === "toolCall") {
          if (model.api === "openai-completions") {
            const replay =
              sameOrigin &&
              msg.model === model.id &&
              block.thoughtSignature &&
              (block.thoughtSignatureSource === undefined ||
                block.thoughtSignatureSource === signatureEndpoint());
            signedCalls.push(replay ? block : undefined);
          }
          parts.push({
            type: "tool-call",
            callId: block.id,
            name: block.name,
            arguments: JSON.stringify(block.arguments ?? {}),
          });
        }
      }
      if (parts.length > 0) {
        out.push({
          role: "assistant",
          content: parts,
          ...(sameOrigin ? { source } : {}),
        });
      }
    }
  }
  flushToolResults();
  return { input: out, signedCalls, signatureEndpoint };
}

function toXsaiTools(context: Context): XsaiTool[] | undefined {
  if (context.tools === undefined || context.tools.length === 0)
    return undefined;
  return context.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: { schema: tool.parameters as unknown as JSONSchema7 },
  }));
}

/**
 * Resolve thinking/reasoning options from eta's `thinkingLevel` + `model.thinkingLevelMap`.
 * For anthropic-messages, maps onto `providerOptions.messages.thinking` (budget_tokens,
 * adaptive, between_tools, disabled) and `cacheControl` (ttl 1h/5m).
 */
function resolveReasoningAndProviderOptions(
  model: Model<Api>,
  options: SimpleStreamOptions | undefined,
  maxOutputTokens: number,
): {
  reasoningEffort?: LanguageModelOptions["reasoningEffort"];
  providerOptions?: LanguageModelProviderOptions;
} {
  const level = options?.reasoning;
  const map = model.thinkingLevelMap;
  const mapped = level === undefined ? undefined : map?.[level];
  const effective =
    level === undefined
      ? undefined
      : mapped === null
        ? undefined
        : (mapped ?? level);

  if (model.api === "anthropic-messages") {
    const msgOpts: MessagesProviderOptions = {};
    // Cache control (ttl 1h/5m) via providerOptions
    if (options?.cacheRetention !== "none") {
      const cacheControl: MessagesCacheControl =
        options?.cacheRetention === "long"
          ? { type: "ephemeral", ttl: "1h" }
          : { type: "ephemeral", ttl: "5m" };
      msgOpts.cacheControl = cacheControl;
    }
    let reasoningEffort: LanguageModelOptions["reasoningEffort"];
    if (effective !== undefined) {
      if (effective === "disabled" || effective === "none") {
        msgOpts.thinking = { type: "disabled" };
      } else if (effective === "adaptive") {
        msgOpts.thinking = { type: "adaptive" };
        reasoningEffort = level;
      } else if (effective === "between_tools") {
        msgOpts.thinking = { type: "between_tools" };
      } else {
        const budgetFromOption =
          level === "minimal" ||
          level === "low" ||
          level === "medium" ||
          level === "high"
            ? options?.thinkingBudgets?.[level]
            : undefined;
        const numericMapped = Number(effective);
        const rawBudget =
          budgetFromOption ??
          (Number.isFinite(numericMapped) && numericMapped > 0
            ? numericMapped
            : DEFAULT_ANTHROPIC_THINKING_BUDGETS[level!]);
        const maxAllowed = Math.max(1_024, maxOutputTokens - 1);
        const budgetTokens = Math.min(Math.max(1_024, rawBudget), maxAllowed);
        const thinking: MessagesThinkingConfig = {
          type: "enabled",
          budget_tokens: budgetTokens,
        };
        msgOpts.thinking = thinking;
      }
    }
    return {
      ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
      providerOptions: { messages: msgOpts },
    };
  }

  return effective === undefined
    ? {}
    : { reasoningEffort: effective as LanguageModelOptions["reasoningEffort"] };
}

/**
 * Split headers into concrete strings to send and lowercase names to suppress.
 */
function splitHeaders(headers: ProviderHeaders | undefined): {
  send: Record<string, string>;
  suppressed: Set<string>;
} {
  const send: Record<string, string> = {};
  const suppressed = new Set<string>();
  if (headers === undefined) return { send, suppressed };
  for (const [name, value] of Object.entries(headers)) {
    if (value === null) {
      suppressed.add(name.toLowerCase());
    } else {
      send[name] = value;
    }
  }
  return { send, suppressed };
}

/**
 * Inject Anthropic-style `cache_control` markers for OpenRouter `anthropic/*`
 * models over `openai-completions` (`@xsai/text-chat` has no native cacheControl
 * option, unlike `@xsai/text-messages` for `anthropic-messages`).
 */
function applyOpenRouterCacheControl(
  body: Record<string, unknown>,
  retention: StreamOptions["cacheRetention"],
): void {
  const marker =
    retention === "long"
      ? { type: "ephemeral", ttl: "1h" }
      : { type: "ephemeral" };
  const msgs = body.messages as
    | { role: string; content: unknown }[]
    | undefined;
  if (Array.isArray(msgs)) {
    const attach = (msg: { content: unknown }): void => {
      if (typeof msg.content === "string") {
        msg.content = [
          { type: "text", text: msg.content, cache_control: marker },
        ];
      } else if (Array.isArray(msg.content) && msg.content.length > 0) {
        const last = msg.content.at(-1);
        if (last !== null && typeof last === "object") {
          (last as Record<string, unknown>).cache_control = marker;
        }
      }
    };
    const sys = msgs.find((m) => m.role === "system");
    if (sys !== undefined) attach(sys);
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i]!;
      if (m.role === "user" || m.role === "assistant" || m.role === "tool") {
        attach(m);
        break;
      }
    }
  }
  const tools = body.tools as Record<string, unknown>[] | undefined;
  const lastTool = Array.isArray(tools) ? tools.at(-1) : undefined;
  if (lastTool !== undefined && typeof lastTool === "object") {
    lastTool.cache_control = marker;
  }
}

/**
 * Minimal fetch wrapper for wire guarantees xsai does not express natively:
 * - delete headers suppressed via `null` (`HttpOptions.headers` is `Record<string, string>`)
 * - strip `tools[].function.strict` (`@xsai/text-chat` always emits `strict: false`)
 * - inject OpenRouter Claude `cache_control` markers over Chat Completions
 * - replay signed Chat tool calls omitted by `@xsai/text-chat`
 * - merge passthrough `samplingParams`
 */
function createAdapterFetch(
  baseFetch: FetchFunction,
  model: Model<Api>,
  options: StreamOptions | undefined,
  suppressedHeaders: Set<string>,
  signedCalls: (ToolCall | undefined)[],
): FetchFunction {
  const replaySignatures = signedCalls.some(Boolean);
  const stripStrict =
    model.api === "openai-completions" &&
    model.compat?.supportsStrictMode === false;
  const openRouterCache =
    model.api === "openai-completions" &&
    model.compat?.cacheControlFormat === "anthropic" &&
    options?.cacheRetention !== "none";
  const samplingParams =
    model.samplingParams !== undefined || options?.samplingParams !== undefined
      ? { ...model.samplingParams, ...options?.samplingParams }
      : undefined;
  const needsBodyRewrite =
    stripStrict ||
    openRouterCache ||
    replaySignatures ||
    samplingParams !== undefined;

  if (!needsBodyRewrite && suppressedHeaders.size === 0) return baseFetch;

  return (async (input: string | Request | URL, init?: RequestInit) => {
    if (!(input instanceof Request)) return await baseFetch(input, init);
    const headers = new Headers(input.headers);
    for (const name of suppressedHeaders) headers.delete(name);
    let bodyText: string | undefined;
    if (needsBodyRewrite) {
      const raw = await input.clone().text();
      if (raw.length > 0) {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (stripStrict && Array.isArray(parsed.tools)) {
          for (const tool of parsed.tools as {
            function?: Record<string, unknown>;
          }[]) {
            if (tool?.function !== undefined) delete tool.function.strict;
          }
        }
        if (openRouterCache) {
          applyOpenRouterCacheControl(parsed, options?.cacheRetention);
        }
        if (replaySignatures) restoreChatSignatures(parsed, signedCalls);
        if (samplingParams !== undefined) {
          Object.assign(parsed, samplingParams);
        }
        bodyText = JSON.stringify(parsed);
      }
    }
    return await baseFetch(input.url, {
      method: input.method,
      headers,
      ...(bodyText === undefined ? {} : { body: bodyText }),
      signal: input.signal,
    });
  }) as FetchFunction;
}

/** Map xsai's normalized `Usage` into eta's persisted journal `Usage` shape. */
function toEtaUsage(usage: XsaiUsage | undefined): Usage {
  if (usage === undefined) return emptyUsage();
  const cacheRead = usage.cacheReadInputTokens ?? 0;
  const cacheWrite = usage.cacheCreationInputTokens ?? 0;
  const input = Math.max(0, usage.inputTokens - cacheRead - cacheWrite);
  const output = usage.outputTokens;
  const totalTokens =
    usage.totalTokens > 0
      ? usage.totalTokens
      : input + output + cacheRead + cacheWrite;
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    ...(usage.reasoningTokens === undefined
      ? {}
      : { reasoning: usage.reasoningTokens }),
    totalTokens,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

function parseToolArguments(raw: string): Record<string, unknown> | undefined {
  const trimmed = raw.trim();
  // Some providers omit the payload for a call with no arguments.
  if (trimmed.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed))
      return parsed as Record<string, unknown>;
    return undefined;
  } catch {
    return undefined;
  }
}

function formatError(caught: unknown): string {
  if (caught instanceof HttpError) {
    const trimmed = caught.body.trim();
    return trimmed.length === 0
      ? `${caught.status} status code (no body)`
      : `${caught.status}: ${trimmed}`;
  }
  if (caught instanceof XSAIError) {
    return caught.message;
  }
  return caught instanceof Error ? caught.message : String(caught);
}

function mapStopReason(
  reason: string | undefined,
  hasToolCalls: boolean,
): Extract<StopReason, "stop" | "length" | "toolUse"> {
  if (reason === "length") return "length";
  if (reason === "tool-calls") return "toolUse";
  if (reason === undefined && hasToolCalls) return "toolUse";
  return "stop";
}

function buildLanguageModel(api: Api, httpOptions: HttpOptions): LanguageModel {
  if (api === "anthropic-messages") return messages(httpOptions);
  if (api === "openai-responses") return responses(httpOptions);
  return chat(httpOptions);
}

function runXsaiStream(
  model: Model<Api>,
  context: Context,
  options: SimpleStreamOptions | undefined,
) {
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

  const fail = (caught: unknown, aborted: boolean): void => {
    const reason: "aborted" | "error" = aborted ? "aborted" : "error";
    partial.stopReason = reason;
    partial.errorMessage = aborted
      ? "Request was aborted"
      : formatError(caught);
    out.push({ type: "error", reason, error: partial });
    out.end(partial);
  };

  void (async () => {
    const signal = options?.signal;
    if (signal?.aborted) {
      fail(signal.reason, true);
      return;
    }
    try {
      const { send: headerRecord, suppressed } = splitHeaders(options?.headers);
      const maxOutputTokens = options?.maxTokens ?? model.maxTokens ?? 8_192;
      const { reasoningEffort, providerOptions } =
        resolveReasoningAndProviderOptions(model, options, maxOutputTokens);

      const { input, signedCalls, signatureEndpoint } = toXsaiMessages(
        context,
        model,
      );
      const adapterFetch = createAdapterFetch(
        options?.fetch ?? globalThis.fetch,
        model,
        options,
        suppressed,
        signedCalls,
      );

      const httpOptions: HttpOptions = {
        baseURL: model.baseUrl,
        model: model.id,
        ...(options?.apiKey === undefined ? {} : { apiKey: options.apiKey }),
        ...(Object.keys(headerRecord).length === 0
          ? {}
          : { headers: headerRecord }),
        fetch: adapterFetch,
      };

      const languageModel = buildLanguageModel(model.api, httpOptions);
      const tools = toXsaiTools(context);
      const modelOptions: LanguageModelOptions = {
        input,
        includeRawEvents: model.api === "openai-completions",
        maxOutputTokens,
        ...(tools === undefined ? {} : { tools }),
        ...(options?.toolChoice === undefined
          ? {}
          : { toolChoice: options.toolChoice }),
        ...(options?.temperature === undefined
          ? {}
          : { temperature: options.temperature }),
        ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
        ...(providerOptions === undefined ? {} : { providerOptions }),
        ...(signal === undefined ? {} : { signal }),
      };

      const eventStream = await languageModel(modelOptions);
      let started = false;
      const ensureStarted = (): void => {
        if (started) return;
        started = true;
        out.push({ type: "start", partial });
      };

      const indexMap = new Map<number, number>();
      const kindMap = new Map<number, "text" | "thinking" | "toolCall">();
      const toolArgBuffers = new Map<number, string>();
      const signatures = new Map<number, string | undefined>();
      const orderedSignatures = signatures.values();
      let terminated = false;

      for await (const event of eventStream as unknown as AsyncIterable<TextEvent>) {
        if (event.type === "raw") {
          collectChatSignatures(event.detail, signatures);
          continue;
        }
        if (event.type === "step.start") {
          ensureStarted();
          continue;
        }
        if (event.type === "content.start") {
          ensureStarted();
          if (event.contentType === "text" || event.contentType === "refusal") {
            const contentIndex = partial.content.length;
            partial.content.push({ type: "text", text: "" });
            indexMap.set(event.index, contentIndex);
            kindMap.set(event.index, "text");
            out.push({ type: "text_start", contentIndex, partial });
          } else if (event.contentType === "reasoning") {
            const contentIndex = partial.content.length;
            partial.content.push({ type: "thinking", thinking: "" });
            indexMap.set(event.index, contentIndex);
            kindMap.set(event.index, "thinking");
            out.push({ type: "thinking_start", contentIndex, partial });
          } else if (event.contentType === "tool-call") {
            const contentIndex = partial.content.length;
            partial.content.push({
              type: "toolCall",
              id: "",
              name: "",
              arguments: {},
            });
            indexMap.set(event.index, contentIndex);
            kindMap.set(event.index, "toolCall");
            toolArgBuffers.set(event.index, "");
            out.push({ type: "toolcall_start", contentIndex, partial });
          }
          continue;
        }
        if (event.type === "text.delta" || event.type === "refusal.delta") {
          const contentIndex = indexMap.get(event.index);
          if (contentIndex === undefined) continue;
          const block = partial.content[contentIndex] as TextContent;
          block.text += event.delta;
          out.push({
            type: "text_delta",
            contentIndex,
            delta: event.delta,
            partial,
          });
          continue;
        }
        if (event.type === "reasoning.delta") {
          const contentIndex = indexMap.get(event.index);
          if (contentIndex === undefined) continue;
          const block = partial.content[contentIndex] as ThinkingContent;
          block.thinking += event.delta;
          out.push({
            type: "thinking_delta",
            contentIndex,
            delta: event.delta,
            partial,
          });
          continue;
        }
        if (event.type === "tool-call.delta") {
          const contentIndex = indexMap.get(event.index);
          if (contentIndex === undefined) continue;
          const block = partial.content[contentIndex] as ToolCall;
          if (event.callId) block.id = event.callId;
          if (event.name) block.name = event.name;
          const nextRaw = (toolArgBuffers.get(event.index) ?? "") + event.delta;
          toolArgBuffers.set(event.index, nextRaw);
          out.push({
            type: "toolcall_delta",
            contentIndex,
            delta: event.delta,
            partial,
          });
          continue;
        }
        if (event.type === "content.end") {
          const contentIndex = indexMap.get(event.index);
          const kind = kindMap.get(event.index);
          if (contentIndex === undefined || kind === undefined) continue;
          if (kind === "text") {
            const block = partial.content[contentIndex] as TextContent;
            out.push({
              type: "text_end",
              contentIndex,
              content: block.text,
              partial,
            });
          } else if (kind === "thinking") {
            const block = partial.content[contentIndex] as ThinkingContent;
            if (event.content.type === "reasoning") {
              const meta = event.content.providerMetadata?.messages;
              if (meta?.redactedData !== undefined) {
                block.redacted = true;
                block.thinkingSignature = meta.redactedData;
              } else if (meta?.signature !== undefined) {
                block.thinkingSignature = meta.signature;
              }
            }
            out.push({
              type: "thinking_end",
              contentIndex,
              content: block.thinking,
              partial,
            });
          } else if (kind === "toolCall") {
            const block = partial.content[contentIndex] as ToolCall;
            let raw = toolArgBuffers.get(event.index) ?? "";
            if (event.content.type === "tool-call") {
              if (event.content.callId) block.id = event.content.callId;
              if (event.content.name) block.name = event.content.name;
              raw = event.content.arguments;
            }
            const args = parseToolArguments(raw);
            if (args === undefined) block.invalidArguments = true;
            else block.arguments = args;
            const signature = orderedSignatures.next().value;
            if (signature !== undefined) {
              block.thoughtSignature = signature;
              block.thoughtSignatureSource = signatureEndpoint();
            }
            out.push({
              type: "toolcall_end",
              contentIndex,
              toolCall: block,
              partial,
            });
          }
          continue;
        }
        if (event.type === "step.end") {
          terminated = true;
          if (event.model !== undefined) partial.responseModel = event.model;
          if (event.usage !== undefined)
            partial.usage = toEtaUsage(event.usage);
          if (event.status === "failed") {
            fail(event.error, false);
            return;
          }
          if (event.status === "cancelled") {
            fail(signal?.reason, true);
            return;
          }
          const hasToolCalls = partial.content.some(
            (block) => block.type === "toolCall",
          );
          const stopReason = mapStopReason(event.reason, hasToolCalls);
          partial.stopReason = stopReason;
          out.push({ type: "done", reason: stopReason, message: partial });
          out.end(partial);
          return;
        }
      }

      if (!terminated) {
        if (signal?.aborted) {
          fail(signal.reason, true);
        } else {
          fail(new Error("wire stream ended without a terminal signal"), false);
        }
      }
    } catch (caught) {
      const aborted = signal?.aborted === true || isAbortError(caught);
      fail(caught, aborted);
    }
  })();

  return out;
}

export function xsaiProviderStreams(): ProviderStreams {
  return {
    stream: (model, context, options) => runXsaiStream(model, context, options),
    streamSimple: (model, context, options) =>
      runXsaiStream(model, context, options),
  };
}
