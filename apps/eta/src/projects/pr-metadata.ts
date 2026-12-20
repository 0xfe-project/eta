/**
 * Cached read-only GitHub pull request metadata lookup (`projects.prMetadata`).
 *
 * Reuses the `github_pr` probe adapter ({@link probeGithubPr}) with:
 * - In-memory TTL caching (60s for open PRs, 10m for merged/closed PRs, 15s negative cache on failure)
 * - In-flight request deduplication keyed by `repo#number`
 * - Graceful degradation (`null` instead of throwing) when offline or GitHub auth is absent
 */
import type { PullRequestMetadata } from "@eta/client-contracts";
import type {
  GithubPrInput,
  WatchAdapterDeps,
  WatchProbeResult,
} from "../watches/adapters";
import { probeGithubPr } from "../watches/adapters";

const REPO_PATTERN = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;

/** Default TTL for open pull requests (60s). */
export const PR_METADATA_OPEN_TTL_MS = 60_000;
/** Default TTL for merged or closed pull requests (10m). */
export const PR_METADATA_SETTLED_TTL_MS = 10 * 60_000;
/** Short negative-cache TTL when offline or auth is missing (15s). */
export const PR_METADATA_ERROR_TTL_MS = 15_000;
/** Maximum cached PR entries before oldest entries are evicted. */
const MAX_CACHE_ENTRIES = 256;

interface CacheEntry {
  value: PullRequestMetadata | null;
  expiresAt: number;
}

export interface PrMetadataLookupOptions {
  /** Custom probe implementation (defaults to {@link probeGithubPr}). */
  probe?: (input: GithubPrInput) => Promise<WatchProbeResult>;
  /** Adapter dependencies used when `probe` is not provided. */
  deps?: WatchAdapterDeps;
  now?: () => number;
  openTtlMs?: number;
  settledTtlMs?: number;
  errorTtlMs?: number;
  maxEntries?: number;
}

export type PrMetadataLookup = (
  input: GithubPrInput,
) => Promise<PullRequestMetadata | null>;

function toMetadata(result: WatchProbeResult): PullRequestMetadata | null {
  if (result.adapter !== "github_pr" || !result.ok || result.data === null) {
    return null;
  }
  const data = result.data;
  const failed = data.summary.fail + data.summary.cancel;
  return {
    repo: data.repo,
    number: data.number,
    url: data.url || `https://github.com/${data.repo}/pull/${data.number}`,
    title: data.title,
    state: data.state,
    draft: data.draft,
    mergeable: data.mergeable,
    mergeableState: data.mergeableState,
    author: data.author ?? null,
    headRef: data.headBranch ?? null,
    baseRef: data.baseBranch ?? null,
    checksSummary: {
      total: data.summary.total,
      passed: data.summary.pass,
      failed,
      pending: data.summary.pending,
      skipped: data.summary.skipping,
    },
  };
}

export function createPrMetadataLookup(
  options: PrMetadataLookupOptions,
): PrMetadataLookup {
  const now = options.now ?? Date.now;
  const openTtlMs = options.openTtlMs ?? PR_METADATA_OPEN_TTL_MS;
  const settledTtlMs = options.settledTtlMs ?? PR_METADATA_SETTLED_TTL_MS;
  const errorTtlMs = options.errorTtlMs ?? PR_METADATA_ERROR_TTL_MS;
  const maxEntries = options.maxEntries ?? MAX_CACHE_ENTRIES;
  const runProbe =
    options.probe ??
    ((input: GithubPrInput) => {
      if (options.deps === undefined) {
        return Promise.resolve({
          adapter: "github_pr" as const,
          via: "gh" as const,
          ok: false,
          truncated: false,
          elapsedMs: 0,
          data: null,
          error: "pr metadata probe not configured",
        });
      }
      return probeGithubPr(options.deps, input);
    });

  const cache = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Promise<PullRequestMetadata | null>>();

  const store = (key: string, value: PullRequestMetadata | null): void => {
    const ttl =
      value === null
        ? errorTtlMs
        : value.state === "open"
          ? openTtlMs
          : settledTtlMs;
    if (cache.has(key)) cache.delete(key);
    cache.set(key, { value, expiresAt: now() + ttl });
    while (cache.size > maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  };

  return async (input: GithubPrInput): Promise<PullRequestMetadata | null> => {
    const repo = input.repo.trim();
    const number = input.number;
    if (
      !REPO_PATTERN.test(repo) ||
      !Number.isSafeInteger(number) ||
      number < 1
    ) {
      return null;
    }
    const key = `${repo.toLowerCase()}#${number}`;
    const cached = cache.get(key);
    if (cached !== undefined && cached.expiresAt > now()) {
      return cached.value;
    }
    const existing = inFlight.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const pending = (async (): Promise<PullRequestMetadata | null> => {
      try {
        const result = await runProbe({ repo, number });
        const metadata = toMetadata(result);
        store(key, metadata);
        return metadata;
      } catch {
        store(key, null);
        return null;
      } finally {
        inFlight.delete(key);
      }
    })();
    inFlight.set(key, pending);
    return pending;
  };
}
