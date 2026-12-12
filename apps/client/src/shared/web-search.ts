import type {
  WebSearchConfig,
  WebSearchMode,
  WebSearchProviderId,
} from "@eta/client-contracts";
import { WEB_SEARCH_PROVIDER_META } from "@eta/client-contracts";

const DEFAULT_WEB_SEARCH_PROVIDER: WebSearchProviderId = "brave";

export function webSearchModeOf(
  config: WebSearchConfig | undefined,
): WebSearchMode {
  return config?.mode ?? "off";
}

export function webSearchProviderOf(
  config: WebSearchConfig | undefined,
): WebSearchProviderId {
  return config?.provider ?? DEFAULT_WEB_SEARCH_PROVIDER;
}

export function webSearchHasKeyFor(
  config: WebSearchConfig | undefined,
  provider: WebSearchProviderId,
): boolean {
  if (!config) return false;
  if (config.configuredProviders !== undefined) {
    return config.configuredProviders.includes(provider);
  }
  return config.provider === provider && config.hasApiKey;
}

export const WEB_SEARCH_PROVIDER_OPTIONS = WEB_SEARCH_PROVIDER_META.map(
  (item) => ({
    value: item.id,
    label: item.name,
  }),
);
