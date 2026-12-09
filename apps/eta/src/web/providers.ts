/**
 * Commercial search providers. One adapter for now (Brave Search), behind an interface a later
 * provider can implement. A provider answers with results only; it never chooses the address the
 * key is sent to, and the key is not part of what it returns.
 */
export class ProviderSearchError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "ProviderSearchError";
  }
}

export interface ProviderSearchRequest {
  query: string;
  limit: number;
  signal?: AbortSignal | undefined;
}

export interface ProviderSearchResult {
  title: string | undefined;
  url: string;
  description: string | undefined;
}

export interface SearchProvider {
  readonly id: "brave";
  search: (
    request: ProviderSearchRequest,
    apiKey: string,
  ) => Promise<ProviderSearchResult[]>;
}

interface BraveAnswer {
  web?: {
    results?: {
      title?: unknown;
      url?: unknown;
      description?: unknown;
    }[];
  };
}

/** Brave's own address. A model cannot name another one. */
const BRAVE_SEARCH = "https://api.search.brave.com/res/v1/web/search";

export function braveSearchProvider(
  fetchImpl: (
    input: string | URL | Request,
    init?: RequestInit,
  ) => Promise<Response> = fetch,
): SearchProvider {
  return {
    id: "brave",
    async search(request, apiKey) {
      const url = new URL(BRAVE_SEARCH);
      url.searchParams.set("q", request.query);
      url.searchParams.set("count", String(request.limit));
      let response: Response;
      try {
        response = await fetchImpl(url, {
          headers: {
            Accept: "application/json",
            "X-Subscription-Token": apiKey,
          },
          redirect: "error",
          ...(request.signal === undefined ? {} : { signal: request.signal }),
        });
      } catch {
        if (request.signal?.aborted)
          throw new ProviderSearchError("TIMEOUT", "Request cancelled");
        throw new ProviderSearchError(
          "SEARCH_BACKEND_ERROR",
          "Brave Search could not be reached",
        );
      }
      if (!response.ok) {
        const code =
          response.status === 401 || response.status === 403
            ? "SEARCH_AUTH_FAILED"
            : "SEARCH_BACKEND_ERROR";
        throw new ProviderSearchError(
          code,
          `Brave Search returned HTTP ${response.status}`,
        );
      }
      let body: BraveAnswer;
      try {
        body = (await response.json()) as BraveAnswer;
      } catch {
        throw new ProviderSearchError(
          "SEARCH_BACKEND_ERROR",
          "Brave Search returned a response that is not JSON",
        );
      }
      // Also handle a key echoed as a percent-encoded URL component; never return such a URL.
      const escapedKey = encodeURIComponent(apiKey);
      const escapedPattern = escapedKey
        .split(/(%[0-9A-F]{2})/g)
        .map((part) => (part.startsWith("%") ? part.toLowerCase() : part))
        .join("");
      const secrets = [...new Set([apiKey, escapedKey, escapedPattern])];
      const redact = (value: string) =>
        secrets.reduce(
          (text, secret) => text.split(secret).join("[REDACTED]"),
          value,
        );
      return (body.web?.results ?? []).flatMap((result) => {
        const url = result.url;
        if (
          typeof url !== "string" ||
          secrets.some((secret) => url.includes(secret))
        )
          return [];
        return [
          {
            title:
              typeof result.title === "string"
                ? redact(result.title)
                : undefined,
            url,
            description:
              typeof result.description === "string"
                ? redact(result.description)
                : undefined,
          },
        ];
      });
    },
  };
}
