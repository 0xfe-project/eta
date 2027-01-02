import type { Api, KernelModels, Model, ThinkingLevel } from "@eta/core";
import { THINKING_LEVELS } from "@eta/core";

/** Minimal shape needed from a runtime catalog's model entry to compute thinking efforts. */
export interface ListedRuntimeModel {
  readonly name: string;
  readonly efforts: readonly string[];
  readonly effortsUnknown?: boolean | undefined;
}

/**
 * The reasoning-effort levels a listed model takes: undefined when not listed or when the levels
 * are still unknown, so the model layer does not clamp them away.
 */
export function listedEfforts(
  model: Pick<ListedRuntimeModel, "efforts" | "effortsUnknown"> | undefined,
): readonly string[] | undefined {
  return model === undefined || model.effortsUnknown === true
    ? undefined
    : model.efforts;
}

/**
 * The effort a runtime is asked for at a thinking level: the level itself where the model takes
 * it, `minimal` falling back to `low`. `off` is the runtime's `none` (or `off`) where the model
 * lists one; otherwise `off` (and a level the model lacks) asks for nothing.
 */
export function effortFor(
  level: ThinkingLevel,
  efforts: readonly string[] | undefined,
): string | undefined {
  if (level === "off")
    return ["none", "off"].find((word) => efforts?.includes(word) === true);
  if (efforts === undefined) return level;
  if (efforts.includes(level)) return level;
  if (level === "minimal" && efforts.includes("low")) return "low";
  return undefined;
}

/** Build a synthetic `Model<Api>` entry for an external runtime's `KernelModels` layer. */
export function buildExternalModel(options: {
  id: string;
  name?: string | undefined;
  api: string;
  provider: string;
  efforts: readonly string[] | undefined;
}): Model<Api> {
  const { id, name, api, provider, efforts } = options;
  return {
    id,
    name: name ?? id,
    api,
    provider,
    baseUrl: "",
    // A model that names no effort levels still thinks as the runtime decides; only one the
    // catalog lists with none is held to `off`.
    reasoning: efforts === undefined || efforts.length > 0,
    ...(efforts === undefined
      ? {}
      : {
          thinkingLevelMap: Object.fromEntries(
            THINKING_LEVELS.filter((level) => level !== "off").map((level) => [
              level,
              effortFor(level, efforts) ?? null,
            ]),
          ),
        }),
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 0,
    maxTokens: 0,
  } as Model<Api>;
}

/**
 * Wrap a runtime's `getModel` resolver into a `KernelModels` object that refuses direct
 * `streamSimple`/`completeSimple` calls (external runtimes generate on their own).
 */
export function createExternalKernelModels(
  runtime: string,
  getModel: (provider: string, id: string) => Model<Api> | undefined,
): KernelModels {
  const refuse = (): never => {
    throw new Error(
      `${runtime} generates on its own; eta does not call its models`,
    );
  };
  return {
    getModel,
    streamSimple: refuse,
    completeSimple: refuse,
  } as unknown as KernelModels;
}
