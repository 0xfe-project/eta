/**
 * An ACP agent's models, as a session's model layer.
 *
 * An agent says what it can be set to in the `configOptions` of a session it opened: the option
 * of category `model` is its models, the one of category `thought_level` its reasoning levels.
 * Because `thought_level` can vary per model (switching `model` may add, remove, or replace
 * `thought_level` options), each model keeps its own `efforts` rather than sharing the initial
 * model's. An agent that offers neither has no list, and its sessions run on whatever it defaults
 * to.
 *
 * As with any external runtime the provider is the runtime's id (`acp.gemini:<model>`), and
 * nothing here generates: the agent does.
 */
import type { SessionConfigOption } from "@agentclientprotocol/sdk";
import type { AgentRuntimeModel } from "@eta/client-contracts";
import type { Api, KernelModels, Model, ThinkingLevel } from "@eta/core";
import { THINKING_LEVELS } from "@eta/core";

/** One thing a session can be set to: the option's id, where it stands, what it takes. */
export interface AcpChoice {
  configId: string;
  current: string;
  values: { value: string; name: string }[];
}

export interface AcpChoices {
  model?: AcpChoice;
  effort?: AcpChoice;
}

function choiceOf(option: SessionConfigOption): AcpChoice | undefined {
  if (option.type !== "select") return undefined;
  const values: AcpChoice["values"] = [];
  for (const item of option.options) {
    if ("options" in item)
      for (const inner of item.options)
        values.push({ value: inner.value, name: inner.name });
    else values.push({ value: item.value, name: item.name });
  }
  return { configId: option.id, current: option.currentValue, values };
}

/** The model and reasoning-level options among a session's config options. */
export function choicesOf(
  options: readonly SessionConfigOption[] | null | undefined,
): AcpChoices {
  const choices: AcpChoices = {};
  for (const option of options ?? []) {
    if (option.category === "model" && choices.model === undefined) {
      const choice = choiceOf(option);
      if (choice !== undefined) choices.model = choice;
    } else if (
      option.category === "thought_level" &&
      choices.effort === undefined
    ) {
      const choice = choiceOf(option);
      if (choice !== undefined) choices.effort = choice;
    }
  }
  return choices;
}

/** Optional capability lookup (e.g. Host-side `models.dev` cache) to rule out non-reasoning models. */
export type AcpModelCapabilityLookup = (
  modelId: string,
) => { reasoning?: boolean | undefined } | undefined;

export interface ModelsOfOptions {
  observed?: ReadonlyMap<string, readonly string[]> | undefined;
  modelCapabilities?: AcpModelCapabilityLookup | undefined;
}

/** The reasoning-level values offered in `choices`, or empty when none are listed. */
export function effortValuesOf(choices: AcpChoices): string[] {
  return choices.effort?.values.map((item) => item.value) ?? [];
}

function resolveModelsOfOptions(
  options?: ReadonlyMap<string, readonly string[]> | ModelsOfOptions,
): ModelsOfOptions {
  if (options === undefined) return {};
  if (
    typeof (options as ReadonlyMap<string, readonly string[]>).get ===
    "function"
  ) {
    return { observed: options as ReadonlyMap<string, readonly string[]> };
  }
  return options as ModelsOfOptions;
}

function unprobedModelEntry(
  id: string,
  name: string,
  isDefault: boolean,
  modelCapabilities?: AcpModelCapabilityLookup,
): AgentRuntimeModel {
  // When `models.dev` explicitly states `reasoning === false`, suppress lazy probing and mark none.
  if (modelCapabilities?.(id)?.reasoning === false) {
    return { id, name, default: isDefault, efforts: [] };
  }
  return { id, name, default: isDefault, efforts: [], effortsUnknown: true };
}

/**
 * The choices as a runtime's model list, attaching each model's own observed reasoning levels.
 *
 * When `observed` is given (from persisted/learned cache), models present in it carry their exact
 * levels (empty when that model has no `thought_level` option). Models absent from it check
 * `modelCapabilities` (`reasoning === false` -> `efforts: []`, no probe) and otherwise stay marked
 * `effortsUnknown: true` until lazily probed on selection or learned from a live session.
 */
export function modelsOf(
  choices: AcpChoices,
  options?: ReadonlyMap<string, readonly string[]> | ModelsOfOptions,
): AgentRuntimeModel[] {
  const modelChoice = choices.model;
  if (modelChoice === undefined) return [];
  const { observed, modelCapabilities } = resolveModelsOfOptions(options);
  const known = new Map<string, readonly string[]>(observed ?? []);
  if (modelChoice.current !== "" && !known.has(modelChoice.current)) {
    known.set(modelChoice.current, effortValuesOf(choices));
  }
  return modelChoice.values.map((item) => {
    const isDefault = item.value === modelChoice.current;
    const efforts = known.get(item.value);
    if (efforts !== undefined) {
      return {
        id: item.value,
        name: item.name,
        default: isDefault,
        efforts: [...efforts],
      };
    }
    return unprobedModelEntry(
      item.value,
      item.name,
      isDefault,
      modelCapabilities,
    );
  });
}

/**
 * Merge a live session's `choices` into previously cached models without clobbering other models'
 * learned reasoning levels or flipping the catalog's default model.
 */
export function mergeLearnedModels(
  previous: readonly AgentRuntimeModel[],
  choices: AcpChoices,
  options?: ModelsOfOptions,
): AgentRuntimeModel[] {
  const modelChoice = choices.model;
  if (modelChoice === undefined) return [...previous];
  const prevById = new Map(previous.map((model) => [model.id, model]));
  const currentId = modelChoice.current;
  const currentEfforts = effortValuesOf(choices);
  const existingDefault = previous.find(
    (model) =>
      model.default &&
      modelChoice.values.some((item) => item.value === model.id),
  )?.id;
  const defaultId = existingDefault ?? currentId;
  return modelChoice.values.map((item) => {
    const isDefault = item.value === defaultId;
    if (item.value === currentId) {
      return {
        id: item.value,
        name: item.name,
        default: isDefault,
        efforts: [...currentEfforts],
      };
    }
    const observed = options?.observed?.get(item.value);
    if (observed !== undefined) {
      return {
        id: item.value,
        name: item.name,
        default: isDefault,
        efforts: [...observed],
      };
    }
    const prior = prevById.get(item.value);
    if (prior !== undefined) {
      return {
        id: item.value,
        name: item.name,
        default: isDefault,
        efforts: [...prior.efforts],
        ...(prior.effortsUnknown === true ? { effortsUnknown: true } : {}),
      };
    }
    return unprobedModelEntry(
      item.value,
      item.name,
      isDefault,
      options?.modelCapabilities,
    );
  });
}

/**
 * The reasoning level an agent is asked for at a thinking level: the level itself where the agent
 * has it, `minimal` falling back to `low`. `off` is the agent's `none` (or `off`) where it lists
 * one; otherwise `off`, and a level it lacks, ask for nothing.
 */
export function effortFor(
  level: ThinkingLevel,
  efforts: readonly string[],
): string | undefined {
  if (level === "off")
    return ["none", "off"].find((word) => efforts.includes(word));
  if (efforts.includes(level)) return level;
  if (level === "minimal" && efforts.includes("low")) return "low";
  return undefined;
}

/**
 * The levels a listed model takes: undefined when not listed or when the levels are still unknown,
 * so the model layer does not clamp them away.
 */
function listedEfforts(
  model: AgentRuntimeModel | undefined,
): readonly string[] | undefined {
  return model === undefined || model.effortsUnknown === true
    ? undefined
    : model.efforts;
}

function modelOf(
  runtime: string,
  id: string,
  listed: AgentRuntimeModel | undefined,
): Model<Api> {
  const efforts = listedEfforts(listed);
  return {
    id,
    name: listed?.name ?? id,
    api: runtime,
    provider: runtime,
    baseUrl: "",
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
 * The session's model layer. A name resolves whether the agent lists it or not: the list is what
 * a probe saw, the agent may take more, and a name it refuses is said when the session is set.
 */
export function acpModels(
  runtime: string,
  listed: () => readonly AgentRuntimeModel[],
): KernelModels {
  const refuse = (): never => {
    throw new Error(
      `${runtime} generates on its own; eta does not call its models`,
    );
  };
  return {
    getModel: (provider: string, id: string) => {
      if (provider !== runtime) return undefined;
      const models = listed();
      const match =
        models.find((model) => model.id === id) ??
        (id === "default" ? models.find((model) => model.default) : undefined);
      return modelOf(runtime, id, match);
    },
    streamSimple: refuse,
    completeSimple: refuse,
  } as unknown as KernelModels;
}
