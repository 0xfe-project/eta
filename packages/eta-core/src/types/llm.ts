/**
 * Eta-owned LLM wire & message types.
 *
 * Keeps eta's journal message format, streaming event protocol, and model seam
 * decoupled from any specific upstream wire SDK.
 */

export type KnownApi =
  | "openai-completions"
  | "openai-responses"
  | "anthropic-messages";

export type Api = KnownApi | (string & {});

export type ProviderId = string;

export type ToolChoice = "auto" | "none";

/** Provider-layer reasoning effort vocabulary (excludes eta-only levels like `off` / `ultra`). */
export type ProviderThinkingLevel =
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";

export type ModelThinkingLevel = "off" | ProviderThinkingLevel;

export type ThinkingLevelMap = Partial<
  Record<ModelThinkingLevel, string | null>
>;

export interface ThinkingBudgets {
  minimal?: number;
  low?: number;
  medium?: number;
  high?: number;
}

export type CacheRetention = "none" | "short" | "long";

export type ProviderHeaders = Record<string, string | null>;

export type FetchFunction = typeof globalThis.fetch;

export interface StreamOptions {
  signal?: AbortSignal;
  apiKey?: string;
  fetch?: FetchFunction;
  headers?: ProviderHeaders;
  maxRetries?: number;
  temperature?: number;
  samplingParams?: Record<string, unknown>;
  maxTokens?: number;
  cacheRetention?: CacheRetention;
  sessionId?: string;
}

export interface SimpleStreamOptions extends StreamOptions {
  toolChoice?: ToolChoice;
  reasoning?: ProviderThinkingLevel;
  thinkingBudgets?: ThinkingBudgets;
}

export interface TextContent {
  type: "text";
  text: string;
  textSignature?: string;
}

export interface ThinkingContent {
  type: "thinking";
  thinking: string;
  thinkingSignature?: string;
  redacted?: boolean;
}

export interface ImageContent {
  type: "image";
  data: string;
  mimeType: string;
}

export interface ToolCall {
  type: "toolCall";
  id: string;
  name: string;
  arguments: Record<string, any>;
  thoughtSignature?: string;
  /** Fingerprint of the Chat endpoint that supplied the opaque signature. */
  thoughtSignatureSource?: string;
  /** The provider sent invalid arguments. The empty object is for replay only. */
  invalidArguments?: true;
}

export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Subset of `cacheWrite` written with 1h retention (Anthropic). */
  cacheWrite1h?: number;
  /** Reasoning/thinking tokens, when reported by the provider (subset of `output`). */
  reasoning?: number;
  totalTokens: number;
  cost: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
}

export type StopReason =
  | "pending"
  | "stop"
  | "length"
  | "toolUse"
  | "error"
  | "aborted"
  | "deferred";

export interface UserMessage {
  /** If undelivered, discard this steer instead of carrying it to a later run. */
  currentRunOnly?: boolean;
  role: "user";
  content: string | (TextContent | ImageContent)[];
  timestamp: number;
}

export interface AssistantMessage {
  role: "assistant";
  content: (TextContent | ThinkingContent | ToolCall)[];
  api: Api;
  provider: ProviderId;
  model: string;
  responseModel?: string;
  responseId?: string;
  providerThinkingLevel?: string;
  usage: Usage;
  stopReason: StopReason;
  errorMessage?: string;
  rawStopReason?: string;
  timestamp: number;
}
export interface ToolResultMessage<TDetails = any> {
  role: "toolResult";
  toolCallId: string;
  toolName: string;
  content: (TextContent | ImageContent)[];
  details?: TDetails;
  usage?: Usage;
  addedToolNames?: string[];
  isError: boolean;
  timestamp: number;
}

export type Message = UserMessage | AssistantMessage | ToolResultMessage;

export interface Tool<TParameters = Record<string, unknown>> {
  name: string;
  description: string;
  parameters: TParameters;
}

export interface Context {
  systemPrompt?: string;
  messages: Message[];
  tools?: Tool[];
}

export type AssistantMessageEvent =
  | {
      type: "start";
      partial: AssistantMessage;
    }
  | {
      type: "text_start";
      contentIndex: number;
      partial: AssistantMessage;
    }
  | {
      type: "text_delta";
      contentIndex: number;
      delta: string;
      partial: AssistantMessage;
    }
  | {
      type: "text_end";
      contentIndex: number;
      content: string;
      partial: AssistantMessage;
    }
  | {
      type: "thinking_start";
      contentIndex: number;
      partial: AssistantMessage;
    }
  | {
      type: "thinking_delta";
      contentIndex: number;
      delta: string;
      partial: AssistantMessage;
    }
  | {
      type: "thinking_end";
      contentIndex: number;
      content: string;
      partial: AssistantMessage;
    }
  | {
      type: "toolcall_start";
      contentIndex: number;
      partial: AssistantMessage;
    }
  | {
      type: "toolcall_delta";
      contentIndex: number;
      delta: string;
      partial: AssistantMessage;
    }
  | {
      type: "toolcall_end";
      contentIndex: number;
      toolCall: ToolCall;
      partial: AssistantMessage;
    }
  | {
      type: "done";
      reason: Extract<StopReason, "stop" | "length" | "toolUse" | "deferred">;
      message: AssistantMessage;
    }
  | {
      type: "error";
      reason: Extract<StopReason, "aborted" | "error">;
      error: AssistantMessage;
    };

export interface ModelCost {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ModelCompat {
  supportsStore?: boolean;
  supportsDeveloperRole?: boolean;
  maxTokensField?: "max_completion_tokens" | "max_tokens";
  supportsStrictMode?: boolean;
  cacheControlFormat?: "anthropic";
  [key: string]: unknown;
}

export interface Model<TApi extends Api = Api> {
  id: string;
  name: string;
  api: TApi;
  provider: ProviderId;
  baseUrl: string;
  reasoning: boolean;
  thinkingLevelMap?: ThinkingLevelMap;
  input: ("text" | "image")[];
  cost: ModelCost;
  contextWindow: number;
  maxTokens: number;
  samplingParams?: Record<string, unknown>;
  headers?: Record<string, string>;
  compat?: ModelCompat;
  assumedContextWindow?: boolean;
  sessionHeader?: string;
}

export interface RetryPolicy {
  enabled: boolean;
  /** Max retry attempts (0 = no retries). The initial call never counts as a retry. */
  maxRetries: number;
  /** Base delay in ms. Per-attempt delay is `baseDelayMs * 2^(attempt-1)`. */
  baseDelayMs: number;
}

export interface ModelsRefreshOptions {
  allowNetwork?: boolean;
  providers?: readonly string[];
  force?: boolean;
  signal?: AbortSignal;
}

export interface ModelsRefreshResult {
  aborted: boolean;
  errors: ReadonlyMap<string, Error>;
}

export interface ProviderStreams {
  stream: (
    model: Model<Api>,
    context: Context,
    options?: StreamOptions,
  ) => AssistantMessageEventStreamLike;
  streamSimple: (
    model: Model<Api>,
    context: Context,
    options?: SimpleStreamOptions,
  ) => AssistantMessageEventStreamLike;
}

export interface AssistantMessageEventStreamLike
  extends AsyncIterable<AssistantMessageEvent> {
  push: (event: AssistantMessageEvent) => void;
  end: (result?: AssistantMessage) => void;
  result: () => Promise<AssistantMessage>;
}

export interface Provider<TApi extends Api = Api> {
  readonly id: string;
  readonly name: string;
  readonly baseUrl?: string;
  readonly headers?: ProviderHeaders;
  getModels: () => readonly Model<TApi>[];
  refreshModels?: (context: { signal: AbortSignal }) => Promise<void>;
  stream: (
    model: Model<TApi>,
    context: Context,
    options?: StreamOptions,
  ) => AssistantMessageEventStreamLike;
  streamSimple: (
    model: Model<TApi>,
    context: Context,
    options?: SimpleStreamOptions,
  ) => AssistantMessageEventStreamLike;
}

export interface Models {
  getProviders: () => readonly Provider[];
  getProvider: (id: string) => Provider | undefined;
  getModels: (provider?: string) => readonly Model<Api>[];
  getModel: (provider: string, id: string) => Model<Api> | undefined;
  refresh: (options?: ModelsRefreshOptions) => Promise<ModelsRefreshResult>;
  stream: (
    model: Model<Api>,
    context: Context,
    options?: StreamOptions,
  ) => AssistantMessageEventStreamLike;
  complete: (
    model: Model<Api>,
    context: Context,
    options?: StreamOptions,
  ) => Promise<AssistantMessage>;
  streamSimple: (
    model: Model<Api>,
    context: Context,
    options?: SimpleStreamOptions,
  ) => AssistantMessageEventStreamLike;
  completeSimple: (
    model: Model<Api>,
    context: Context,
    options?: SimpleStreamOptions,
  ) => Promise<AssistantMessage>;
}

export interface MutableModels extends Models {
  setProvider: (provider: Provider<Api>) => void;
  deleteProvider: (id: string) => void;
  clearProviders: () => void;
}
