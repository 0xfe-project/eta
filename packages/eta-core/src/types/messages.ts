/**
 * Message vocabulary.
 *
 * AgentMessage = eta's LLM Message union, extensible by declaration merging.
 */
import type { Message } from "./llm";

export type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  AssistantMessageEventStreamLike,
  CacheRetention,
  Context,
  FetchFunction,
  ImageContent,
  KnownApi,
  Message,
  Model,
  ModelCompat,
  ModelCost,
  Models,
  ModelsRefreshOptions,
  ModelsRefreshResult,
  ModelThinkingLevel,
  MutableModels,
  Provider,
  ProviderHeaders,
  ProviderId,
  ProviderStreams,
  ProviderThinkingLevel,
  RetryPolicy,
  SimpleStreamOptions,
  StopReason,
  StreamOptions,
  TextContent,
  ThinkingBudgets,
  ThinkingContent,
  ThinkingLevelMap,
  Tool,
  ToolCall,
  ToolChoice,
  ToolResultMessage,
  Usage,
  UserMessage,
} from "./llm";

/** Model thinking-level knob, mirrored from the fork. */
export type ThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"
  | "ultra";

/** A compaction summary standing in for the history it replaced. */
export interface CompactionSummaryMessage {
  role: "compactionSummary";
  summary: string;
  /** Number of following messages carried over from the previous context. */
  retainedTailLength: number;
  tokensBefore: number;
  timestamp: number;
}

/** A branch summary standing in for the branch it replaced. */
export interface BranchSummaryMessage {
  role: "branchSummary";
  summary: string;
  fromId: string | null;
  timestamp: number;
}

/** Extensible interface for custom app messages (declaration merging). */
export interface CustomAgentMessages {
  compactionSummary: CompactionSummaryMessage;
  branchSummary: BranchSummaryMessage;
}

/** Union of LLM messages + custom messages. */
export type AgentMessage =
  | Message
  | CustomAgentMessages[keyof CustomAgentMessages];
