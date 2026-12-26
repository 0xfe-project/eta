// Model rules (`modelsOf`, `gatewayModels`) as pure functions over the `providers` and `llm` targets' sections.

import type {
  LlmAccounts,
  LlmModel,
  ModelThinking,
  ProvidersView,
} from "@eta/client-contracts";
import type { Locale } from "../../config/types";
import {
  etaModelThinking,
  keyMissing,
  LLM_PROVIDER_ID,
  providerLabel,
} from "@eta/client-contracts";
import { llmProblemText } from "./errors";

/** A model a chat can run on, as a picker lists it. */
export interface Model {
  /** `providerId:modelId`, the id an agent names; `llm:<id>` for the gateway's. */
  id: string;
  provider: string;
  providerName: string;
  name: string;
  contextWindow?: number | undefined;
  /** Not while its provider lacks a key it cannot run without, or the gateway says it is down. */
  available: boolean;
  /** Why it cannot be used, when the gateway says, in the user's language. */
  unavailableReason?: string | undefined;
  /** The thinking levels it declares (`etaModelThinking`). */
  thinking: ModelThinking;
}

function configuredModels(view: ProvidersView): Model[] {
  return view.providers.flatMap((provider) => {
    const providerName = providerLabel(provider);
    const available = !keyMissing(provider);
    return provider.models.map(
      (model): Model => ({
        id: `${provider.id}:${model.id}`,
        provider: provider.id,
        providerName,
        name: model.name ?? model.id,
        contextWindow: model.contextWindow,
        available,
        thinking: etaModelThinking(model),
      }),
    );
  });
}

function gatewayModels(
  models: readonly LlmModel[],
  connectors: LlmAccounts["connectors"],
  locale: Locale,
): Model[] {
  const names = new Map(connectors.map((c) => [c.id, c.name]));
  return models.map((model) => ({
    id: `${LLM_PROVIDER_ID}:${model.id}`,
    provider: LLM_PROVIDER_ID,
    providerName: names.get(model.connector) ?? model.connector,
    name: model.name,
    contextWindow: model.contextWindow,
    available: model.available,
    unavailableReason:
      model.reason === undefined
        ? undefined
        : llmProblemText(model.reason, locale),
    thinking: etaModelThinking(model),
  }));
}

/** The sections of the `llm` target a model list reads; undefined when the gateway is not mounted. */
export interface LlmSections {
  accounts: LlmAccounts | undefined;
  models: readonly LlmModel[] | undefined;
}

/**
 * Every configured provider's models, then the gateway's; undefined until the providers' config
 * has come.
 */
export function buildModels(input: {
  providers: ProvidersView | undefined;
  llm: LlmSections | undefined;
  locale: Locale;
}): Model[] | undefined {
  const { providers, llm, locale } = input;
  if (providers === undefined) return undefined;
  return [
    ...configuredModels(providers),
    ...gatewayModels(
      llm?.models ?? [],
      llm?.accounts?.connectors ?? [],
      locale,
    ),
  ];
}

/** The models that can be used now, in order. */
export function usableModels(models: readonly Model[]): Model[] {
  return models.filter((model) => model.available);
}
