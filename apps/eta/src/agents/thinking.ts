/**
 * An agent's thinking level, settled against the model it ends up on.
 *
 * The agents target and Captain's `setModel` both go through here, so a level is refused or
 * cleared the same way in both places. The level list itself stays the model's (`modelLevels` /
 * `thinkingLevelsFor`); this file does not keep one of its own.
 */
import type {
  AgentRuntime,
  ModelThinking,
  ThinkingLevel,
} from "@eta/client-contracts";
import {
  agentThinking,
  isThinkingLevel,
  levelSupport,
} from "@eta/client-contracts";

/** Where an agent runs, and the level it has now. */
export interface ThinkingPlace {
  runtime: AgentRuntime;
  model: string | null;
  machineId: string | null;
  thinkingLevel: ThinkingLevel | null;
}

/** The part of an edit that can move the level. A field left out is one the edit does not set. */
export interface ThinkingFields {
  runtime?: AgentRuntime;
  model?: string | null;
  machineId?: string | null;
  thinkingLevel?: ThinkingLevel | null;
}

/**
 * A `thinkingLevel` argument: absent stays absent (the stored level is not touched here), `null`
 * or `""` is the model's default, and anything else has to be a level.
 */
export function thinkingLevelField(
  level: string | null | undefined,
): ThinkingLevel | null | undefined {
  if (level === undefined) return undefined;
  if (level === null || level === "") return null;
  if (!isThinkingLevel(level))
    throw new Error(`unknown thinking level: ${level}`);
  return level;
}

/**
 * The levels an eta model takes, as `modelLevels` reports them. Unknown when the model cannot be
 * resolved: a level is then passed on, and the model decides.
 */
export function modelThinkingFromLevels(
  levels: readonly ThinkingLevel[] | undefined,
): ModelThinking {
  return levels === undefined
    ? agentThinking("eta", null, {})
    : { basis: "declared", levels };
}

/** Refuse a level the model is known not to take, naming the ones it does. */
export function refuseLevel(
  level: ThinkingLevel,
  model: string | null,
  thinking: ModelThinking,
): void {
  if (levelSupport(thinking, level) !== "unsupported") return;
  const name = model ?? "the runtime's default model";
  throw new Error(
    thinking.levels.length === 0
      ? `${name} takes no thinking level: leave it on the model's default`
      : `${name} does not take thinking level ${level}; it takes ${thinking.levels.join(", ")}`,
  );
}

/**
 * An update's level, settled against the model the agent ends up on. A level the call names that
 * the model does not take is refused; a level the agent kept that its new model does not take is
 * cleared, and said back (`thinkingCleared`). Nothing is checked when neither the level nor where
 * the agent runs changes.
 */
export async function settleLevel(
  before: ThinkingPlace,
  fields: ThinkingFields,
  thinkingOf: (
    runtime: AgentRuntime,
    model: string | null,
    machineId: string | null,
  ) => Promise<ModelThinking>,
): Promise<ThinkingLevel | undefined> {
  const runtime = fields.runtime ?? before.runtime;
  const model = fields.model === undefined ? before.model : fields.model;
  const machineId =
    fields.machineId === undefined ? before.machineId : fields.machineId;
  if (fields.thinkingLevel !== undefined) {
    if (fields.thinkingLevel !== null)
      refuseLevel(
        fields.thinkingLevel,
        model,
        await thinkingOf(runtime, model, machineId),
      );
    return undefined;
  }
  const kept = before.thinkingLevel;
  const moved =
    runtime !== before.runtime ||
    model !== before.model ||
    machineId !== before.machineId;
  if (kept === null || !moved) return undefined;
  const thinking = await thinkingOf(runtime, model, machineId);
  if (levelSupport(thinking, kept) !== "unsupported") return undefined;
  fields.thinkingLevel = null;
  return kept;
}
