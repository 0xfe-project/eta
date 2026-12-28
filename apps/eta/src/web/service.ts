/**
 * Web search in the host process, with three modes:
 *
 * - **`off` (default)**: zero background processes, `web_search` is not registered.
 * - **`searxng`**: built-in `@searxng-js/searxng` (`startServer()`), started lazily on the first
 *   search and stopped cleanly on mode switch or host shutdown (or external `--searxng-url`).
 * - **`provider`**: third-party HTTP search providers via `@searxng-js/searchkit`
 *   (`createSearch({ provider })`), zero child processes, API key stored in config.
 */
import type { WebSearchProviderId } from "@eta/client-contracts";
import type { WebSearchSecretConfig } from "@eta/server";
import type { FetchTransport, SearchProvider } from "@searxng-js/searchkit";
import type {
  Category,
  FetchLike,
  SearxngClient,
  SearxngServer,
  StartServerOptions,
  TimeRange,
} from "@searxng-js/searxng";
import process from "node:process";
import {
  brave,
  context,
  createSearch,
  deepseek,
  exa,
  firecrawl,
  keenable,
  linkup,
  parallel,
  perplexity,
  SearchError,
  serpapi,
  serper,
  tavily,
  tinyfish,
  valyu,
  you,
} from "@searxng-js/searchkit";
import {
  createClient,
  SearxngError,
  startServer,
  StartServerError,
  TARGETS,
} from "@searxng-js/searxng";

export interface WebOptions {
  /** External SearXNG base URL from `--searxng-url` or `ETA_SEARXNG_URL`. */
  searxngUrl?: string | undefined;
  /** Override platform detection (tests only). */
  platform?: { os: string; cpu: string } | undefined;
  /** Override `startServer` (tests only). */
  startSearxng?:
    | ((options?: StartServerOptions) => Promise<SearxngServer>)
    | undefined;
  /** Override fetch transport for `@searxng-js/searchkit` (tests only). */
  fetch?: FetchTransport | undefined;
  /** Override fetch for `@searxng-js/searxng` client (tests only). */
  searxngFetch?: FetchLike | undefined;
  /** Per-search timeout in ms (default 30_000). */
  timeoutMs?: number | undefined;
  warn: (message: string) => void;
}

export interface WebSearchRequest {
  query: string;
  limit?: number;
  sources?: readonly ("web" | "news")[];
  includeDomains?: readonly string[];
  excludeDomains?: readonly string[];
  timeRange?: TimeRange;
  lang?: string;
}

interface WebSearchItem {
  title?: string | undefined;
  url?: string | undefined;
  snippet?: string | undefined;
  date?: string | undefined;
}

export interface WebSearchOutcome {
  web: WebSearchItem[];
  news: WebSearchItem[];
  warning?: string | undefined;
}

export class WebSearchError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
    this.name = "WebSearchError";
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RESULTS = 5;

const PROVIDER_FACTORIES: Record<
  WebSearchProviderId,
  (options: { apiKey: string; fetch?: FetchTransport }) => SearchProvider
> = {
  brave,
  tavily,
  deepseek,
  keenable,
  exa,
  serper,
  serpapi,
  perplexity,
  you,
  linkup,
  parallel,
  firecrawl,
  context,
  tinyfish,
  valyu,
};

export class Web {
  private readonly options: WebOptions;
  private readonly timeoutMs: number;
  private readonly platformSupported: boolean;
  private readonly startSearxngFn: (
    options?: StartServerOptions,
  ) => Promise<SearxngServer>;
  private config: WebSearchSecretConfig | undefined;
  private configKey = "";
  private searxngServer: SearxngServer | undefined;
  private searxngStarting: Promise<SearxngServer> | undefined;
  private searxngStopping: Promise<void> | undefined;
  private closed = false;
  private warnedUnsupported = false;
  private warnedUnusable = false;

  constructor(options: WebOptions) {
    this.options = options;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.startSearxngFn = options.startSearxng ?? startServer;
    const os = options.platform?.os ?? process.platform;
    const cpu = options.platform?.cpu ?? process.arch;
    this.platformSupported =
      options.startSearxng !== undefined ||
      TARGETS.some((target) => target.os === os && target.cpu === cpu);
  }

  /** Effective mode: explicit config wins; otherwise CLI `--searxng-url` enables SearXNG; else `off`. */
  private effectiveMode(): "off" | "searxng" | "provider" {
    if (this.config !== undefined) return this.config.mode;
    if (this.cliSearxngUrl() !== undefined) return "searxng";
    return "off";
  }

  private cliSearxngUrl(): string | undefined {
    const raw = this.options.searxngUrl?.trim();
    return raw !== undefined && raw.length > 0
      ? raw.replace(/\/+$/, "")
      : undefined;
  }

  private effectiveSearxngUrl(): string | undefined {
    const fromConfig = this.config?.searxngUrl?.trim();
    if (fromConfig !== undefined && fromConfig.length > 0)
      return fromConfig.replace(/\/+$/, "");
    return this.cliSearxngUrl();
  }

  /** Whether `web_search` is currently usable and should be registered in agent sessions. */
  get searchable(): boolean {
    if (this.closed) return false;
    const mode = this.effectiveMode();
    if (mode === "off") return false;
    if (mode === "searxng") {
      return this.effectiveSearxngUrl() !== undefined || this.platformSupported;
    }
    return (
      this.config?.provider !== undefined &&
      this.config.apiKey !== undefined &&
      this.config.apiKey.trim().length > 0
    );
  }

  /** Whether a managed SearXNG child process is currently running or starting. */
  get hasManagedServer(): boolean {
    return (
      this.searxngServer !== undefined || this.searxngStarting !== undefined
    );
  }

  /** Apply updated `web.search` configuration, stopping any unneeded SearXNG child process. */
  setSearchConfig(config: WebSearchSecretConfig | undefined): void {
    const key = JSON.stringify(config ?? null);
    if (key === this.configKey) return;
    this.configKey = key;
    this.config = config;

    const usesManagedSearxng =
      !this.closed &&
      this.effectiveMode() === "searxng" &&
      this.effectiveSearxngUrl() === undefined &&
      this.platformSupported;

    if (!usesManagedSearxng) {
      void this.stopManagedSearxng();
    }

    if (
      this.effectiveMode() === "searxng" &&
      !this.searchable &&
      !this.warnedUnsupported
    ) {
      this.warnedUnsupported = true;
      const os = this.options.platform?.os ?? process.platform;
      const cpu = this.options.platform?.cpu ?? process.arch;
      this.options.warn(
        `[eta] web: no prebuilt SearXNG for ${os}-${cpu}; configure an external SearXNG URL or a third-party search provider in Settings -> Network`,
      );
    }
  }

  async search(
    request: WebSearchRequest,
    signal?: AbortSignal,
  ): Promise<WebSearchOutcome> {
    if (this.closed)
      throw new WebSearchError("INTERNAL_ERROR", "the host is stopping");
    const mode = this.effectiveMode();
    if (mode === "off")
      throw new WebSearchError(
        "SEARCH_DISABLED",
        "web_search is disabled in Settings -> Network",
      );
    if (!this.searchable)
      throw new WebSearchError(
        "SEARCH_BACKEND_UNAVAILABLE",
        mode === "provider"
          ? "web_search provider is missing an API key"
          : "this host has no SearXNG to search with",
      );

    if (mode === "searxng") {
      return await this.searchWithSearxng(request, signal);
    }
    return await this.searchWithProvider(request, signal);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.stopManagedSearxng();
  }

  private async searchWithSearxng(
    request: WebSearchRequest,
    signal?: AbortSignal,
  ): Promise<WebSearchOutcome> {
    const limit = request.limit ?? DEFAULT_RESULTS;
    const client = await this.getSearxngClient(signal);
    const categories = mapSearxngCategories(request.sources);
    const q = buildSearxngQuery(
      request.query,
      request.includeDomains,
      request.excludeDomains,
    );

    const requestOptions = signal === undefined ? undefined : { signal };
    const sources = request.sources ?? ["web"];
    const wantsNews = sources.includes("news");
    const wantsWeb = sources.includes("web");

    const dropped = { count: 0 };
    const web: WebSearchItem[] = [];
    const news: WebSearchItem[] = [];
    const warnings: string[] = [];

    try {
      if (wantsWeb) {
        const res = await client.search(
          {
            q,
            categories: categories.filter((c) => c !== "news"),
            ...(request.lang === undefined ? {} : { language: request.lang }),
            ...(request.timeRange === undefined
              ? {}
              : { timeRange: request.timeRange }),
          },
          requestOptions,
        );
        web.push(
          ...usable(
            res.results.map((r) => ({
              title: r.title,
              url: r.url ?? undefined,
              snippet: r.content,
              date: r.publishedDate ?? r.pubdate ?? undefined,
            })),
            limit,
            dropped,
          ),
        );
        if (res.unresponsive_engines.length > 0) {
          warnings.push(
            `Some engines failed: ${res.unresponsive_engines.map(([e]) => e).join(", ")}`,
          );
        }
      }

      if (wantsNews) {
        const res = await client.search(
          {
            q,
            categories: ["news"],
            ...(request.lang === undefined ? {} : { language: request.lang }),
            ...(request.timeRange === undefined
              ? {}
              : { timeRange: request.timeRange }),
          },
          requestOptions,
        );
        news.push(
          ...usable(
            res.results.map((r) => ({
              title: r.title,
              url: r.url ?? undefined,
              snippet: r.content,
              date: r.publishedDate ?? r.pubdate ?? undefined,
            })),
            limit,
            dropped,
          ),
        );
      }
    } catch (error) {
      if (error instanceof WebSearchError) throw error;
      if (error instanceof SearxngError) {
        throw new WebSearchError(
          "SEARCH_ERROR",
          `SearXNG returned HTTP ${error.status}`,
          { cause: error },
        );
      }
      if (signal?.aborted) {
        throw new WebSearchError("ABORTED", "search aborted", { cause: error });
      }
      throw new WebSearchError(
        "SEARCH_ERROR",
        error instanceof Error ? error.message : String(error),
        { cause: error },
      );
    }

    if (dropped.count > 0 && !this.warnedUnusable) {
      this.warnedUnusable = true;
      this.options.warn(
        `[eta] web: search: left out ${dropped.count} result(s) with no openable URL; said once per run`,
      );
    }

    return {
      web,
      news,
      ...(warnings.length > 0 ? { warning: warnings.join("; ") } : {}),
    };
  }

  private async searchWithProvider(
    request: WebSearchRequest,
    signal?: AbortSignal,
  ): Promise<WebSearchOutcome> {
    const providerId = this.config?.provider;
    const apiKey = this.config?.apiKey?.trim();
    if (providerId === undefined || apiKey === undefined || apiKey === "") {
      throw new WebSearchError(
        "SEARCH_BACKEND_UNAVAILABLE",
        "web_search provider is missing an API key",
      );
    }
    const factory = PROVIDER_FACTORIES[providerId];
    const adapter = factory({
      apiKey,
      ...(this.options.fetch === undefined
        ? {}
        : { fetch: this.options.fetch }),
    });
    const client = createSearch({
      provider: adapter,
      timeoutMs: this.timeoutMs,
    });
    const limit = request.limit ?? DEFAULT_RESULTS;
    try {
      const response = await client.web.search(
        {
          query: request.query,
          limit,
          ...(request.includeDomains === undefined
            ? {}
            : { includeDomains: request.includeDomains }),
          ...(request.excludeDomains === undefined
            ? {}
            : { excludeDomains: request.excludeDomains }),
        },
        signal === undefined ? undefined : { signal },
      );
      const dropped = { count: 0 };
      const web = usable(
        response.results.map((r) => ({
          title: r.title,
          url: r.url,
          snippet: r.snippet ?? r.highlights?.join(" "),
        })),
        limit,
        dropped,
      );
      return {
        web,
        news: [],
        ...(response.warnings.length > 0
          ? {
              warning: response.warnings
                .map((w) => `${w.code} (${w.provider})`)
                .join("; "),
            }
          : {}),
      };
    } catch (error) {
      if (error instanceof SearchError) {
        const statusPart =
          error.status === undefined ? "" : ` (HTTP ${error.status})`;
        throw new WebSearchError(
          error.code.toUpperCase(),
          `search failed with ${error.code}${statusPart}`,
          { cause: error },
        );
      }
      throw new WebSearchError(
        "SEARCH_ERROR",
        error instanceof Error ? error.message : String(error),
        { cause: error },
      );
    }
  }

  private async getSearxngClient(signal?: AbortSignal): Promise<SearxngClient> {
    const external = this.effectiveSearxngUrl();
    if (external !== undefined) {
      return createClient({
        baseUrl: external,
        timeoutMs: this.timeoutMs,
        ...(this.options.searxngFetch === undefined
          ? {}
          : { fetch: this.options.searxngFetch }),
      });
    }
    const server = await this.ensureManagedSearxng(signal);
    return server.client;
  }

  private async ensureManagedSearxng(
    signal?: AbortSignal,
  ): Promise<SearxngServer> {
    if (this.searxngStopping !== undefined) {
      await this.searxngStopping;
    }
    if (this.searxngServer !== undefined) return this.searxngServer;

    if (this.searxngStarting === undefined) {
      this.searxngStarting = this.startSearxngFn()
        .then((server) => {
          this.searxngServer = server;
          void server.exited.then(() => {
            if (this.searxngServer === server) {
              this.searxngServer = undefined;
            }
          });
          return server;
        })
        .catch((error: unknown) => {
          if (error instanceof StartServerError) {
            throw new WebSearchError(
              "SEARCH_BACKEND_UNAVAILABLE",
              error.message,
              { cause: error },
            );
          }
          throw error;
        })
        .finally(() => {
          this.searxngStarting = undefined;
        });
    }

    if (signal === undefined) return await this.searxngStarting;
    if (signal.aborted) {
      throw new WebSearchError(
        "ABORTED",
        "search aborted while starting SearXNG",
      );
    }
    return await new Promise<SearxngServer>((resolve, reject) => {
      const onAbort = () =>
        reject(
          new WebSearchError(
            "ABORTED",
            "search aborted while starting SearXNG",
          ),
        );
      signal.addEventListener("abort", onAbort, { once: true });
      this.searxngStarting!.then(
        (server) => {
          signal.removeEventListener("abort", onAbort);
          resolve(server);
        },
        (error: unknown) => {
          signal.removeEventListener("abort", onAbort);
          reject(error);
        },
      );
    });
  }

  private async stopManagedSearxng(): Promise<void> {
    if (this.searxngStopping !== undefined) {
      await this.searxngStopping;
      return;
    }
    const pending = this.searxngStarting;
    const running = this.searxngServer;
    if (pending === undefined && running === undefined) return;

    this.searxngStopping = (async () => {
      let target = running;
      if (target === undefined && pending !== undefined) {
        try {
          target = await pending;
        } catch {
          target = undefined;
        }
      }
      if (target !== undefined) {
        if (this.searxngServer === target) {
          this.searxngServer = undefined;
        }
        await target.stop();
      }
    })().finally(() => {
      this.searxngStopping = undefined;
    });
    await this.searxngStopping;
  }
}

function mapSearxngCategories(
  sources: readonly ("web" | "news")[] | undefined,
): Category[] {
  if (sources === undefined || sources.length === 0) return ["general"];
  const mapped: Category[] = [];
  for (const s of sources) {
    mapped.push(s === "news" ? "news" : "general");
  }
  return mapped;
}

function buildSearxngQuery(
  query: string,
  includeDomains: readonly string[] | undefined,
  excludeDomains: readonly string[] | undefined,
): string {
  const parts = [query];
  if (includeDomains && includeDomains.length > 0) {
    if (includeDomains.length === 1) {
      parts.push(`site:${includeDomains[0]}`);
    } else {
      parts.push(`(${includeDomains.map((d) => `site:${d}`).join(" OR ")})`);
    }
  }
  if (excludeDomains && excludeDomains.length > 0) {
    for (const d of excludeDomains) {
      parts.push(`-site:${d}`);
    }
  }
  return parts.join(" ");
}

function openableUrl(url: string | undefined): boolean {
  if (url === undefined || !/^https?:\/\/[^/?#\\\s]/i.test(url)) return false;
  try {
    const { hostname } = new URL(url);
    return hostname.includes(".") || hostname.startsWith("[");
  } catch {
    return false;
  }
}

function usable<T extends { url?: string | undefined }>(
  results: readonly T[],
  limit: number,
  dropped: { count: number },
): T[] {
  const kept = results.filter((result) => openableUrl(result.url));
  dropped.count += results.length - kept.length;
  return kept.slice(0, limit);
}
