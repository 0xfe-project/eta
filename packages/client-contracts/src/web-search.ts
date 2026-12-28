/**
 * Unified Web Search configuration types and provider catalog shared between host and clients.
 * Secrets (API keys) are never part of `WebSearchConfig`.
 */

export type WebSearchMode = "off" | "searxng" | "provider";

export const WEB_SEARCH_PROVIDERS = [
  "brave",
  "tavily",
  "deepseek",
  "keenable",
  "exa",
  "serper",
  "serpapi",
  "perplexity",
  "you",
  "linkup",
  "parallel",
  "firecrawl",
  "context",
  "tinyfish",
  "valyu",
] as const;

export type WebSearchProviderId = (typeof WEB_SEARCH_PROVIDERS)[number];

export interface WebSearchProviderMeta {
  id: WebSearchProviderId;
  name: string;
}

export const WEB_SEARCH_PROVIDER_META: readonly WebSearchProviderMeta[] = [
  { id: "brave", name: "Brave Search" },
  { id: "tavily", name: "Tavily" },
  { id: "deepseek", name: "DeepSeek Search" },
  { id: "keenable", name: "Keenable" },
  { id: "exa", name: "Exa" },
  { id: "serper", name: "Serper" },
  { id: "serpapi", name: "SerpApi" },
  { id: "perplexity", name: "Perplexity" },
  { id: "you", name: "You.com" },
  { id: "linkup", name: "Linkup" },
  { id: "parallel", name: "Parallel" },
  { id: "firecrawl", name: "Firecrawl" },
  { id: "context", name: "Context" },
  { id: "tinyfish", name: "Tinyfish" },
  { id: "valyu", name: "Valyu" },
];

export interface WebSearchConfig {
  mode: WebSearchMode;
  /** Selected third-party provider when mode is "provider" (or last selected). */
  provider?: WebSearchProviderId;
  /** True when an API key is stored for the selected provider (never echoed in plaintext). */
  hasApiKey: boolean;
  /** Providers that currently have a stored API key (ids only, never secrets). */
  configuredProviders?: WebSearchProviderId[];
  /** Optional external SearXNG URL when configured. */
  searxngUrl?: string;
}
