/**
 * The models a source publishes: the ones its definition lists (`MODEL_SOURCES` in
 * `@eta/client-contracts`). Dynamic catalogs come from models.dev / endpoint discovery.
 */
import type { ProviderKind } from "@eta/client-contracts";
import type { EtaModelConfig } from "./config-types";
import {
  isCustomKind,
  MODEL_SOURCES,
  modelSource,
} from "@eta/client-contracts";

/** A provider reference: what a config entry says about where it points. */
export interface ProviderReference {
  kind?: ProviderKind;
  baseUrl: string;
}

/** The Chat Completions compat settings declared for a provider kind. */
export function catalogCompat(
  kind: ProviderKind | undefined,
): Record<string, unknown> | undefined {
  const source = modelSource(kind);
  return source?.pi === "catalog" ? undefined : source?.compat;
}

/** Which kind's models a config entry gets: its own, or the one whose endpoint it points at. */
function sourceKind(provider: ProviderReference): ProviderKind | undefined {
  if (!isCustomKind(provider.kind))
    return modelSource(provider.kind) === undefined ? undefined : provider.kind;
  let baseUrl: string;
  try {
    baseUrl = new URL(provider.baseUrl).href.replace(/\/+$/, "");
  } catch {
    return undefined;
  }
  return (Object.keys(MODEL_SOURCES) as ProviderKind[]).find(
    (kind) => modelSource(kind)?.baseUrl === baseUrl,
  );
}

/**
 * The models a provider serves from its built-in definition.
 * This is metadata, not an allowlist for configured or discovered IDs.
 */
export function providerModelCatalog(
  provider: ProviderReference,
): EtaModelConfig[] {
  const kind = sourceKind(provider);
  const source = modelSource(kind);
  if (kind === undefined || source === undefined) return [];
  return (source.listed ?? []).map(({ id, ...capabilities }) => ({
    id,
    ...structuredClone(capabilities),
  }));
}

export function providerModelDefinition(
  provider: ProviderReference,
  modelId: string,
): EtaModelConfig | undefined {
  return providerModelCatalog(provider).find((model) => model.id === modelId);
}

/** Fill exact catalog matches without treating the catalog as an allowlist. */
export function resolveConfiguredModels(
  provider: ProviderReference,
  models: EtaModelConfig[],
): EtaModelConfig[] {
  const resolved: EtaModelConfig[] = [];
  for (const model of models) {
    const known = providerModelDefinition(provider, model.id);
    resolved.push({ ...(known ?? {}), ...model, id: model.id });
  }
  return resolved;
}
