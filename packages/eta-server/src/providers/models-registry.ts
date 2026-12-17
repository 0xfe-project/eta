/**
 * Eta's own provider & model registry.
 *
 * Replaces pi-ai's `createModels` and `createProvider`: holds configured providers,
 * merges provider/model/request headers (respecting `null` suppression), dispatches
 * each model to its API adapter, and supports dynamic `refresh()` without wiping
 * previously configured models.
 */
import type {
  Api,
  AssistantMessage,
  AssistantMessageEventStreamLike,
  Context,
  Model,
  ModelsRefreshOptions,
  ModelsRefreshResult,
  MutableModels,
  Provider,
  ProviderHeaders,
  ProviderStreams,
  SimpleStreamOptions,
  StreamOptions,
} from "@eta/core";
import { createAssistantMessageEventStream, emptyUsage } from "@eta/core";

export interface CreateProviderConfig {
  id: string;
  name?: string;
  baseUrl?: string;
  headers?: ProviderHeaders;
  apiKey?: string;
  models: readonly Model<Api>[];
  api: ProviderStreams | Partial<Record<Api, ProviderStreams>>;
  fetchModels?: (context: { signal: AbortSignal }) => Promise<Model<Api>[]>;
}

function isProviderStreams(
  value: ProviderStreams | Partial<Record<Api, ProviderStreams>>,
): value is ProviderStreams {
  return typeof (value as ProviderStreams).streamSimple === "function";
}

function mergeHeaders(
  ...layers: (ProviderHeaders | Record<string, string> | undefined)[]
): ProviderHeaders | undefined {
  let merged: ProviderHeaders | undefined;
  for (const layer of layers) {
    if (layer === undefined) continue;
    merged ??= {};
    for (const [name, value] of Object.entries(layer)) {
      const lower = name.toLowerCase();
      for (const existing of Object.keys(merged)) {
        if (existing.toLowerCase() === lower) delete merged[existing];
      }
      merged[name] = value;
    }
  }
  return merged;
}

function errorStream(
  model: Model<Api>,
  message: string,
): AssistantMessageEventStreamLike {
  const stream = createAssistantMessageEventStream();
  const error: AssistantMessage = {
    role: "assistant",
    content: [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: emptyUsage(),
    stopReason: "error",
    errorMessage: message,
    timestamp: Date.now(),
  };
  stream.push({ type: "error", reason: "error", error });
  stream.end(error);
  return stream;
}

export function createProvider(config: CreateProviderConfig): Provider<Api> {
  const initialModels = [...config.models];
  let currentModels: Model<Api>[] = [...initialModels];

  const resolveStreams = (api: Api): ProviderStreams | undefined =>
    isProviderStreams(config.api) ? config.api : config.api[api];

  const withDefaults = <T extends StreamOptions>(
    model: Model<Api>,
    options: T | undefined,
  ): T => {
    const headers = mergeHeaders(
      config.headers,
      model.headers,
      options?.headers,
    );
    const apiKey =
      options?.apiKey ??
      (config.apiKey !== undefined && config.apiKey.length > 0
        ? config.apiKey
        : "eta-no-key");
    return {
      ...options,
      apiKey,
      ...(headers === undefined ? {} : { headers }),
    } as T;
  };

  return {
    id: config.id,
    name: config.name ?? config.id,
    ...(config.baseUrl === undefined ? {} : { baseUrl: config.baseUrl }),
    ...(config.headers === undefined ? {} : { headers: config.headers }),
    getModels: () => currentModels,
    ...(config.fetchModels === undefined
      ? {}
      : {
          refreshModels: async (context: { signal: AbortSignal }) => {
            const fetched = await config.fetchModels!(context);
            const byId = new Map<string, Model<Api>>();
            for (const model of initialModels) byId.set(model.id, model);
            for (const model of fetched) byId.set(model.id, model);
            currentModels = [...byId.values()];
          },
        }),
    stream: (model, context, options) => {
      const streams = resolveStreams(model.api);
      if (streams === undefined)
        return errorStream(model, `unsupported API protocol: ${model.api}`);
      return streams.stream(model, context, withDefaults(model, options));
    },
    streamSimple: (model, context, options) => {
      const streams = resolveStreams(model.api);
      if (streams === undefined)
        return errorStream(model, `unsupported API protocol: ${model.api}`);
      return streams.streamSimple(model, context, withDefaults(model, options));
    },
  };
}

export function createModels(): MutableModels {
  const providers = new Map<string, Provider<Api>>();

  const getModels = (provider?: string): readonly Model<Api>[] => {
    if (provider !== undefined) {
      const entry = providers.get(provider);
      if (entry === undefined) return [];
      try {
        return entry.getModels();
      } catch {
        return [];
      }
    }
    const all: Model<Api>[] = [];
    for (const entry of providers.values()) {
      try {
        all.push(...entry.getModels());
      } catch {
        // Best-effort.
      }
    }
    return all;
  };

  const stream = (
    model: Model<Api>,
    context: Context,
    options?: StreamOptions,
  ): AssistantMessageEventStreamLike => {
    const entry = providers.get(model.provider);
    if (entry === undefined)
      return errorStream(model, `unknown provider: ${model.provider}`);
    return entry.stream(model, context, options);
  };

  const streamSimple = (
    model: Model<Api>,
    context: Context,
    options?: SimpleStreamOptions,
  ): AssistantMessageEventStreamLike => {
    const entry = providers.get(model.provider);
    if (entry === undefined)
      return errorStream(model, `unknown provider: ${model.provider}`);
    return entry.streamSimple(model, context, options);
  };

  return {
    setProvider: (provider) => {
      providers.set(provider.id, provider);
    },
    deleteProvider: (id) => {
      providers.delete(id);
    },
    clearProviders: () => {
      providers.clear();
    },
    getProviders: () => [...providers.values()],
    getProvider: (id) => providers.get(id),
    getModels,
    getModel: (provider, id) =>
      getModels(provider).find((model) => model.id === id),
    refresh: async (
      options?: ModelsRefreshOptions,
    ): Promise<ModelsRefreshResult> => {
      const errors = new Map<string, Error>();
      if (options?.allowNetwork === false) {
        return { aborted: false, errors };
      }
      const controller = new AbortController();
      const signal =
        options?.signal === undefined
          ? controller.signal
          : AbortSignal.any([options.signal, controller.signal]);
      const targetIds = options?.providers;
      const candidates = [...providers.values()].filter(
        (provider) =>
          provider.refreshModels !== undefined &&
          (targetIds === undefined || targetIds.includes(provider.id)),
      );
      await Promise.all(
        candidates.map(async (provider) => {
          if (signal.aborted) return;
          try {
            await provider.refreshModels!({ signal });
          } catch (caught) {
            if (signal.aborted) return;
            errors.set(
              provider.id,
              caught instanceof Error ? caught : new Error(String(caught)),
            );
          }
        }),
      );
      return { aborted: signal.aborted, errors };
    },
    stream,
    complete: async (model, context, options) =>
      await stream(model, context, options).result(),
    streamSimple,
    completeSimple: async (model, context, options) =>
      await streamSimple(model, context, options).result(),
  };
}
