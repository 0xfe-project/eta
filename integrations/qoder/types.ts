export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Messages and tool declarations arrive as JSON. qoderTurn validates their nested shape before use.
export interface GenerationInput {
  model: string;
  messages: unknown[];
  tools?: unknown[];
  maxTokens?: number;
}

export interface GenerationRequest extends GenerationInput {
  signal?: AbortSignal;
}

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface Completion {
  content: string | null;
  finish_reason: "stop" | "length" | "tool_calls";
  tool_calls?: ToolCall[];
  usage?: TokenUsage;
}

export interface AccountModel {
  id: string;
  name: string;
  isDefault?: boolean;
  input?: ("text" | "image")[];
  contextWindow?: number;
  maxTokens?: number;
}

export interface ModelCatalog {
  current: () => AccountModel[];
  refresh: (signal?: AbortSignal) => Promise<AccountModel[]>;
}
