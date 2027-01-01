/**
 * Context-overflow and recoverable-length detection.
 *
 * Owned by eta so provider wire layers (xsai or otherwise) only need to surface
 * HTTP status + body text in `errorMessage` and accurate usage/stopReason.
 */
import type { AssistantMessage } from "../types/llm";

const OVERFLOW_PATTERNS: readonly RegExp[] = [
  /prompt is too long/i,
  /request[_ ]too[_ ]large/i,
  /input is too long for requested model/i,
  /exceeds the context window/i,
  /exceeds (?:the )?(?:model'?s )?maximum context length(?: of [\d,]+ tokens?|\s*\([\d,]+\))/i,
  /input token count.*exceeds the maximum/i,
  /maximum prompt length is \d+/i,
  /reduce the length of the messages/i,
  /maximum context length is \d+ tokens/i,
  /exceeds (?:the )?maximum allowed input length of [\d,]+ tokens?/i,
  /input \(\d+ tokens\) is longer than the model'?s context length \(\d+ tokens\)/i,
  /exceeds the limit of \d+/i,
  /exceeds the available context size/i,
  /greater than the context length/i,
  /context window exceeds limit/i,
  /exceeded model token limit/i,
  /too large for model with \d+ maximum context length/i,
  /prompt has [\d,]+ tokens?, but the configured context size is [\d,]+ tokens?/i,
  /model_context_window_exceeded/i,
  /prompt too long; exceeded (?:max )?context length/i,
  /range of input length should be/i,
  /context[_ ]length[_ ]exceeded/i,
  /too many tokens/i,
  /token limit exceeded/i,
  /^4(?:00|13)\s*(?:status code\s*)?\(no body\)/i,
  /^HTTP 4(?:00|13):\s*$/i,
];

const NON_OVERFLOW_PATTERNS: readonly RegExp[] = [
  /^(?:Throttling error|Service unavailable):/i,
  /rate limit/i,
  /too many requests/i,
];

/** Whether an error message string matches a known context-overflow pattern. */
export function isContextOverflowErrorMessage(errorMessage: string): boolean {
  if (!errorMessage) return false;
  const isNonOverflow = NON_OVERFLOW_PATTERNS.some((p) => p.test(errorMessage));
  return !isNonOverflow && OVERFLOW_PATTERNS.some((p) => p.test(errorMessage));
}

/**
 * Check whether an assistant message indicates context overflow:
 * 1. Error-based overflow (provider error message matches a known overflow pattern).
 * 2. Silent overflow (stopReason "stop" with input + cacheRead exceeding contextWindow).
 * 3. Length-stop overflow (stopReason "length" with output === 0 and input filling >= 99% of contextWindow).
 */
export function isContextOverflow(
  message: AssistantMessage,
  contextWindow?: number,
): boolean {
  if (
    message.stopReason === "error" &&
    message.errorMessage &&
    isContextOverflowErrorMessage(message.errorMessage)
  ) {
    return true;
  }
  if (contextWindow && message.stopReason === "stop") {
    const inputTokens = message.usage.input + message.usage.cacheRead;
    if (inputTokens > contextWindow) return true;
  }
  if (
    contextWindow &&
    message.stopReason === "length" &&
    message.usage.output === 0
  ) {
    const inputTokens = message.usage.input + message.usage.cacheRead;
    if (inputTokens >= contextWindow * 0.99) return true;
  }
  return false;
}

/**
 * Check whether a length stop ended below the intended output limit,
 * indicating context pressure or provider-side truncation worth a compact-and-retry.
 */
export function isRecoverableLength(
  message: AssistantMessage,
  desiredMaxOutput: number,
): boolean {
  return (
    message.stopReason === "length" &&
    desiredMaxOutput > 0 &&
    message.usage.output < desiredMaxOutput
  );
}
