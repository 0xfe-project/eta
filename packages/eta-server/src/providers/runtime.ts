/**
 * Config → Models: what a session actually generates through.
 *
 * Each configured provider becomes a `Provider`: a base URL, auth key from config,
 * a model list built from declared capabilities, and xsai wire adapters per protocol
 * (`openai-completions`, `openai-responses`, `anthropic-messages`).
 */

import type {
  ModelApi,
  ModelSource,
  ProviderKind,
} from "@eta/client-contracts";
import type {
  Api,
  KernelModels,
  Model,
  MutableModels,
  Provider,
  ProviderStreams,
  ThinkingLevelMap,
} from "@eta/core";
import type { EtaModelConfig, EtaProviderConfig } from "./config-types";
import { modelSource } from "@eta/client-contracts";
import { attributionHeaders } from "./attribution";
import { catalogCompat } from "./catalog";
import {
  effectiveModel,
  MODEL_THINKING_LEVELS,
  modelThinkingLevels,
} from "./config-types";
import { discoverModels } from "./discovery";
import { createModels, createProvider } from "./models-registry";
import { xsaiProviderStreams } from "./xsai-adapter";

/** The protocol a provider's models speak unless a model says otherwise. */
function kindApi(source: ModelSource): ModelApi {
  return source.api ?? "openai-completions";
}

function compatFor(
  kind: ProviderKind | undefined,
  api: ModelApi,
): Model<Api>["compat"] {
  return api === "openai-completions"
    ? (catalogCompat(kind) as Model<Api>["compat"])
    : undefined;
}

/**
 * How this model's thinking levels map onto the provider's own words.
 *
 * Every level is stated, because a missing key would leave the provider's default in charge and
 * a `null` is the only way to say "this model does not take this level". `off` becomes the
 * provider's disable token where one exists (`"disabled"` for anthropic-messages, `"none"`
 * for OpenAI-compatible).
 */
function thinkingLevelMap(
  model: EtaModelConfig,
  source: ModelSource,
  api: ModelApi,
): ThinkingLevelMap {
  const levels = modelThinkingLevels(model);
  const facts = effectiveModel(model);
  const unknown =
    facts.reasoning === true &&
    facts.thinkingMode !== "no" &&
    (facts.reasoningEfforts ?? []).length === 0;
  const offToken = api === "anthropic-messages" ? "disabled" : "none";
  const mapped: Record<string, string | null | undefined> = {};
  for (const level of MODEL_THINKING_LEVELS) {
    if (level === "off") {
      const off =
        levels.includes("off") || (unknown && facts.thinkingMode === "both");
      mapped[level] = source.noThinkingOff !== true && off ? offToken : null;
      continue;
    }
    mapped[level] = unknown || levels.includes(level) ? level : null;
  }
  return mapped as ThinkingLevelMap;
}

/** One model, as the runtime takes it. */
function runtimeModel(
  provider: EtaProviderConfig,
  configured: EtaModelConfig,
  headers: Record<string, string> | undefined,
  source: ModelSource,
): Model<ModelApi> {
  const model = effectiveModel(configured);
  const contextWindow = model.contextWindow ?? 128_000;
  const api = model.api ?? kindApi(source);
  const compat =
    provider.kind === undefined ? undefined : compatFor(provider.kind, api);
  const openRouterClaude =
    provider.kind === "openrouter" &&
    new URL(provider.baseUrl).origin === "https://openrouter.ai" &&
    api === "openai-completions" &&
    model.id.startsWith("anthropic/");
  return {
    id: model.id,
    name: model.name ?? model.id,
    api,
    provider: provider.id,
    baseUrl: provider.baseUrl,
    ...(headers === undefined ? {} : { headers }),
    reasoning: model.reasoning ?? false,
    ...(model.reasoning === true
      ? { thinkingLevelMap: thinkingLevelMap(model, source, api) }
      : {}),
    input: model.input ?? ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow,
    ...(model.contextWindow === undefined
      ? { assumedContextWindow: true }
      : {}),
    maxTokens: model.maxTokens ?? Math.min(8_192, contextWindow),
    compat: {
      ...compat,
      ...(openRouterClaude ? { cacheControlFormat: "anthropic" } : {}),
      supportsStrictMode: false,
    },
    ...(source.sessionHeader === undefined
      ? {}
      : { sessionHeader: source.sessionHeader }),
  };
}

/**
 * One session's view of a model layer: a model whose provider routes conversations by a header
 * (OpenCode's `x-opencode-session`, in its definition) gets the session's id in it on every
 * request.
 */
export function withSessionHeader(
  models: KernelModels,
  sessionId: string,
): KernelModels {
  const scoped = <O extends { headers?: Record<string, string | null> }>(
    model: Model<Api>,
    options: O | undefined,
  ): O | undefined => {
    const header = model.sessionHeader;
    if (typeof header !== "string" || sessionId.length === 0) return options;
    return {
      ...options,
      headers: { ...options?.headers, [header]: sessionId },
    } as O;
  };
  return {
    getModel: (provider, id) => models.getModel(provider, id),
    streamSimple: (model, context, options) =>
      models.streamSimple(model, context, scoped(model, options)),
    completeSimple: (model, context, options) =>
      models.completeSimple(model, context, scoped(model, options)),
  };
}

/** What one provider could not be built for, and why. */
export interface ProviderBuildFailure {
  id: string;
  error: string;
}

export interface BuildModelsResult {
  models: MutableModels | undefined;
  /** Providers that could not be built; the rest are in `models`. */
  failed: ProviderBuildFailure[];
}

/** Build the model layer from a config. */
export async function buildModels(
  providers: readonly EtaProviderConfig[],
  options: {
    /** The HTTP client discovery uses. A test supplies one; production uses `fetch`. */
    fetch?: typeof fetch | undefined;
    warn?: (message: string) => void;
  } = {},
): Promise<BuildModelsResult> {
  const failed: ProviderBuildFailure[] = [];
  if (providers.length === 0) return { models: undefined, failed };
  const models = createModels();
  for (const provider of providers) {
    try {
      models.setProvider(await buildProvider(provider, options));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failed.push({ id: provider.id, error: message });
      options.warn?.(
        `[eta-server] provider ${provider.id} is unusable: ${message}`,
      );
    }
  }
  return { models, failed };
}

/** One provider, built. Throws with the reason when the kind has no runtime. */
export async function buildProvider(
  provider: EtaProviderConfig,
  options: { fetch?: typeof fetch } = {},
): Promise<Provider<Api>> {
  const source = modelSource(provider.kind);
  if (source === undefined)
    throw new Error(
      `unsupported provider kind: ${String(provider.kind ?? "openai-compatible")}`,
    );
  const headers = attributionHeaders(provider.baseUrl, provider.headers);
  const models = provider.models.map((configured) =>
    runtimeModel(provider, configured, headers, source),
  );
  const streams = xsaiProviderStreams();
  const api: Partial<Record<ModelApi, ProviderStreams>> = {};
  for (const name of new Set([
    kindApi(source),
    ...models.map((model) => model.api),
  ]))
    api[name] = streams;
  return createProvider({
    id: provider.id,
    ...(provider.name === undefined ? {} : { name: provider.name }),
    baseUrl: provider.baseUrl,
    ...(headers === undefined ? {} : { headers }),
    ...(provider.apiKey === undefined ? {} : { apiKey: provider.apiKey }),
    models,
    api,
    ...(source.models !== "listed"
      ? {
          fetchModels: async (context: { signal: AbortSignal }) => {
            const discovered = await discoverModels({
              reference: provider,
              apiKey: provider.apiKey,
              headers: provider.headers,
              signal: context.signal,
              ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
            });
            if (discovered.error !== undefined)
              throw new Error(discovered.error);
            return discovered.models
              .filter((model) => model.deprecated !== true)
              .map((configured) =>
                runtimeModel(provider, configured, headers, source),
              );
          },
        }
      : {}),
  });
}
