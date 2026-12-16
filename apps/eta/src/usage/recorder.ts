/**
 * Counting every generation.
 *
 * The seam is the model layer (`generated` of `assembleServer`): it is told how each request a
 * session made ended, and the message it carries has what a row needs: which provider and model
 * answered, what the tokens cost, and, when it failed, the provider's words. Every request is a
 * row, whatever asked: a turn, each retry of a turn (the failed attempt and the one that
 * followed are two rows, the first with its error), a compaction's summary, a side question, a
 * memory extraction, and the turns of a subagent, which are counted for the agent and
 * conversation that spawned it. (`turn:end` would see only the attempt that settled a turn, and
 * a failed generation writes no journal row, yet "who is failing" is a question this table
 * should answer.) The session's meta says which agent and conversation it was opened for; a
 * routine's run has neither, and the routine is found from the session's directory.
 */
import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { RunMessageUsage, TokenCounts } from "@eta/client-contracts";
import type { SessionMeta } from "@eta/server";
import type { UsageEntry } from "./store";
import { sessionTokenTotal } from "@eta/core";

export function entryOf(
  meta: SessionMeta,
  message: AssistantMessage,
  routineId: string | null = null,
): UsageEntry {
  const { usage } = message;
  return {
    at: Date.now(),
    sessionId: meta.id,
    agentId: meta.agentId ?? null,
    routineId,
    conversationId: meta.conversationId ?? null,
    provider: message.provider,
    model: message.model,
    input: usage.input,
    output: usage.output,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    reasoning: usage.reasoning ?? 0,
    total: sessionTokenTotal(usage),
    cost: usage.cost.total,
    status:
      message.stopReason === "error"
        ? "error"
        : message.stopReason === "aborted"
          ? "aborted"
          : "ok",
    error:
      message.stopReason === "error" ? (message.errorMessage ?? null) : null,
  };
}

/** Whose a run's rows are: what the product finds for the session that ran. */
export interface RunAttribution {
  sessionId: string;
  agentId: string | null;
  conversationId: string | null;
  routineId: string | null;
  taskId: string | null;
  runId: string | null;
}

/** What tokens of a model cost at its list price, in dollars; undefined when the price is unknown. */
export type PriceOf = (
  provider: string,
  model: string,
  tokens: TokenCounts,
) => number | undefined;

/**
 * An external runtime's run, as rows: one per assistant message whose transcript share carries
 * tokens, at the message's own time. That is the finest the runtimes say: oar turns a runtime's
 * running total into each message's share (`usageBetween`), so a model request that wrote several
 * messages has its tokens on the one the total grew at and nothing on the others, and an ACP agent
 * reports once per prompt. A message with no tokens (null, or all zero) is not a row: it is part of
 * a request counted on another message, or a runtime that said nothing, which has no number to
 * show. The runtimes report no price: a model the catalogue knows is priced at its list price (what
 * the same tokens would cost on the API, not what a subscription charged), else 0.
 */
export function transcriptEntries(
  who: RunAttribution,
  usage: readonly RunMessageUsage[],
  priceOf: PriceOf = () => undefined,
): UsageEntry[] {
  return usage.flatMap((message): UsageEntry[] => {
    const tokens = message.tokens;
    if (
      tokens === null ||
      tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite === 0
    )
      return [];
    return [
      {
        at: message.at,
        sessionId: who.sessionId,
        agentId: who.agentId,
        routineId: who.routineId,
        conversationId: who.conversationId,
        provider: message.provider,
        model: message.model,
        input: tokens.input,
        output: tokens.output,
        cacheRead: tokens.cacheRead,
        cacheWrite: tokens.cacheWrite,
        reasoning: tokens.reasoning ?? 0,
        total:
          tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite,
        cost: priceOf(message.provider, message.model, tokens) ?? 0,
        status: "ok",
        error: null,
        taskId: who.taskId,
        runId: who.runId,
        source: "transcript",
      },
    ];
  });
}

/** Where an external runtime's models are listed with their prices, by the runtime's id. */
const PRICED_BY: Record<string, readonly string[]> = {
  claude: ["anthropic"],
  codex: ["openai", "openai-codex"],
  antigravity: ["google", "google-antigravity"],
  gemini: ["google"],
  kimi: ["moonshotai", "kimi-coding"],
  grok: ["xai"],
  "minimax-code": ["minimax", "minimax-cn"],
  vibe: ["mistral"],
};

/**
 * A `PriceOf` over a model layer's catalogue: the model under the provider itself, else under the
 * providers that list the runtime's models (`claude` → `anthropic`). Prices are per million tokens.
 */
export function catalogPrice(
  getModel: (
    provider: string,
    model: string,
  ) => { cost?: Partial<Record<keyof TokenCounts, number>> } | undefined,
): PriceOf {
  return (provider, model, tokens) => {
    for (const candidate of [provider, ...(PRICED_BY[provider] ?? [])]) {
      let found;
      try {
        found = getModel(candidate, model);
      } catch {
        found = undefined;
      }
      const cost = found?.cost;
      if (cost === undefined) continue;
      const rate = (key: keyof TokenCounts): number => cost[key] ?? 0;
      if (rate("input") + rate("output") === 0) continue;
      return (
        (tokens.input * rate("input") +
          tokens.output * rate("output") +
          tokens.cacheRead * rate("cacheRead") +
          tokens.cacheWrite * rate("cacheWrite")) /
        1e6
      );
    }
    return undefined;
  };
}
