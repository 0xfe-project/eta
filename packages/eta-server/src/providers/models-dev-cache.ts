/**
 * Local Host-side cache of `https://models.dev/api.json`.
 *
 * Persisted at `<dataDir>/cache/models-dev.json` with a 24-hour background refresh cycle using
 * `ETag` / `If-None-Match`. Startup is always non-blocking: reads serve the last persisted cache
 * immediately (falling back to an optional bundled snapshot when present), and network or HTTP
 * failures gracefully retain the last known data instead of breaking ACP, Providers, or Usage.
 */
import type {
  UsageModelPrice,
  UsageModelPricesResult,
} from "@eta/client-contracts";
import type { ModelCapabilities } from "./config-types";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { MODEL_THINKING_LEVELS } from "./config-types";
import {
  MODELS_DEV_URL,
  modelsDevProvider,
  parseModelsDevModel,
} from "./metadata";

/** Default refresh cadence for the cached catalog: 24 hours. */
export const MODELS_DEV_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;

export type ModelsDevPricing = UsageModelPrice;

export interface ModelsDevModelCapabilities {
  id: string;
  providerId: string;
  name?: string;
  reasoning?: boolean;
  reasoningEfforts?: ModelCapabilities["reasoningEfforts"];
  thinkingMode?: ModelCapabilities["thinkingMode"];
  contextWindow?: number;
  maxTokens?: number;
  input?: ModelCapabilities["input"];
  pricing?: ModelsDevPricing;
}

export interface PersistedModelsDevCache {
  version: 1;
  etag?: string;
  fetchedAt: number;
  payload: Record<string, unknown>;
}

export interface ModelsDevCacheOptions {
  cachePath: string;
  /** Optional bundled fallback snapshot (object, file path, or lazy loader). */
  bundledSnapshot?:
    | Record<string, unknown>
    | string
    | (() => Record<string, unknown> | undefined);
  refreshIntervalMs?: number;
  fetch?: typeof fetch;
  now?: () => number;
  warn?: (message: string) => void;
}

const MAKERS = [
  "anthropic",
  "openai",
  "google",
  "xai",
  "deepseek",
  "moonshotai",
  "zai",
  "zhipuai",
  "alibaba",
  "mistral",
  "minimax",
] as const;

const PRIMARY_PRICE_PROVIDERS = new Set([
  "anthropic",
  "openai",
  "google",
  "deepseek",
  "moonshotai",
  "xai",
  "mistral",
  "cohere",
  "alibaba",
  "minimax",
  "zhipuai",
]);

const PROVIDER_ALIASES: Readonly<Record<string, string>> = {
  claude: "anthropic",
  codex: "openai",
  gemini: "google",
  antigravity: "google",
  kimi: "moonshotai",
  qwen: "alibaba",
  grok: "xai",
};

const EFFORTS = MODEL_THINKING_LEVELS.filter((level) => level !== "off");
const DEFAULT_SNAPSHOT_FILE = join(
  dirname(fileURLToPath(import.meta.url)),
  "models-dev.snapshot.json",
);

interface IndexedListing {
  providerId: string;
  isMaker: boolean;
  capabilities: ModelsDevModelCapabilities;
}

interface PayloadIndex {
  providers: Set<string>;
  byProviderModel: Map<string, ModelsDevModelCapabilities>;
  byExactModel: Map<string, IndexedListing[]>;
  byLowerModel: Map<string, IndexedListing[]>;
}

const indexCache = new WeakMap<Record<string, unknown>, PayloadIndex>();

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function extractPricing(rawCost: unknown): ModelsDevPricing | undefined {
  if (!isPlainObject(rawCost)) return undefined;
  if (
    !isFiniteNonNegative(rawCost.input) ||
    !isFiniteNonNegative(rawCost.output)
  )
    return undefined;
  return {
    input: rawCost.input,
    output: rawCost.output,
    cacheRead: isFiniteNonNegative(rawCost.cache_read) ? rawCost.cache_read : 0,
    cacheWrite: isFiniteNonNegative(rawCost.cache_write)
      ? rawCost.cache_write
      : 0,
  };
}

function makerRank(providerId: string): number {
  const idx = (MAKERS as readonly string[]).indexOf(providerId);
  return idx === -1 ? MAKERS.length : idx;
}

function tolerantCapabilities(
  providerId: string,
  modelKey: string,
  rawModel: unknown,
  providerMeta: { npm?: string; api?: string },
): ModelsDevModelCapabilities | undefined {
  if (!isPlainObject(rawModel)) return undefined;
  const pricing = extractPricing(rawModel.cost);
  const rawId =
    typeof rawModel.id === "string" && rawModel.id.trim() !== ""
      ? rawModel.id.trim()
      : modelKey;
  try {
    const parsed = parseModelsDevModel(modelKey, rawModel, providerMeta);
    return {
      id: rawId,
      providerId,
      ...(parsed.name === undefined ? {} : { name: parsed.name }),
      ...(parsed.reasoning === undefined
        ? {}
        : { reasoning: parsed.reasoning }),
      ...(parsed.reasoningEfforts === undefined
        ? {}
        : { reasoningEfforts: parsed.reasoningEfforts }),
      ...(parsed.thinkingMode === undefined
        ? {}
        : { thinkingMode: parsed.thinkingMode }),
      ...(parsed.contextWindow === undefined
        ? {}
        : { contextWindow: parsed.contextWindow }),
      ...(parsed.maxTokens === undefined
        ? {}
        : { maxTokens: parsed.maxTokens }),
      ...(parsed.input === undefined ? {} : { input: parsed.input }),
      ...(pricing === undefined ? {} : { pricing }),
    };
  } catch {
    // Fall back to tolerant extraction for entries with fields outside strict discovery rules.
  }
  const out: ModelsDevModelCapabilities = { id: rawId, providerId };
  if (typeof rawModel.name === "string" && rawModel.name.trim() !== "")
    out.name = rawModel.name.trim();
  if (typeof rawModel.reasoning === "boolean") {
    out.reasoning = rawModel.reasoning;
    if (rawModel.reasoning && Array.isArray(rawModel.reasoning_options)) {
      const values = new Set<string>();
      for (const opt of rawModel.reasoning_options as unknown[]) {
        if (!isPlainObject(opt) || opt.type !== "effort") continue;
        if (Array.isArray(opt.values)) {
          for (const v of opt.values) {
            if (typeof v === "string") values.add(v);
          }
        }
      }
      if (values.size > 0) {
        out.reasoningEfforts = EFFORTS.filter((level) => values.has(level));
        if (values.has("none")) out.thinkingMode = "both";
      }
    }
  }
  const limit = isPlainObject(rawModel.limit) ? rawModel.limit : undefined;
  if (
    limit !== undefined &&
    typeof limit.context === "number" &&
    Number.isSafeInteger(limit.context) &&
    limit.context > 0
  ) {
    out.contextWindow = limit.context;
  }
  if (
    limit !== undefined &&
    typeof limit.output === "number" &&
    Number.isSafeInteger(limit.output) &&
    limit.output > 0 &&
    (out.contextWindow === undefined || limit.output <= out.contextWindow)
  ) {
    out.maxTokens = limit.output;
  }
  const modalities = isPlainObject(rawModel.modalities)
    ? rawModel.modalities
    : undefined;
  if (Array.isArray(modalities?.input)) {
    const input = modalities.input.filter(
      (value): value is "text" | "image" =>
        value === "text" || value === "image",
    );
    if (input.length > 0) out.input = input;
  }
  if (pricing !== undefined) out.pricing = pricing;
  return out;
}

function buildPayloadIndex(payload: Record<string, unknown>): PayloadIndex {
  const existing = indexCache.get(payload);
  if (existing !== undefined) return existing;

  const providers = new Set<string>();
  const byProviderModel = new Map<string, ModelsDevModelCapabilities>();
  const byExactModel = new Map<string, IndexedListing[]>();
  const byLowerModel = new Map<string, IndexedListing[]>();

  const providerIds = Object.keys(payload).sort((left, right) => {
    const diff = makerRank(left) - makerRank(right);
    return diff !== 0 ? diff : left.localeCompare(right);
  });

  const pushListing = (
    map: Map<string, IndexedListing[]>,
    key: string,
    listing: IndexedListing,
  ): void => {
    const list = map.get(key);
    if (list === undefined) map.set(key, [listing]);
    else list.push(listing);
  };

  for (const providerId of providerIds) {
    const rawProvider = payload[providerId];
    if (!isPlainObject(rawProvider) || !isPlainObject(rawProvider.models))
      continue;
    let providerMeta: { npm?: string; api?: string } = {};
    try {
      const parsed = modelsDevProvider(payload, providerId);
      if (parsed !== undefined) {
        providerMeta = {
          ...(parsed.npm === undefined ? {} : { npm: parsed.npm }),
          ...(parsed.api === undefined ? {} : { api: parsed.api }),
        };
      }
    } catch {
      // Keep tolerant indexing even when a provider header field is non-standard.
    }
    const providerKey = providerId.trim().toLowerCase();
    providers.add(providerKey);
    const isMaker = makerRank(providerId) < MAKERS.length;

    for (const [rawModelKey, rawModel] of Object.entries(rawProvider.models)) {
      const caps = tolerantCapabilities(
        providerId,
        rawModelKey,
        rawModel,
        providerMeta,
      );
      if (caps === undefined) continue;
      const keyTrimmed = rawModelKey.trim();
      const keyLower = keyTrimmed.toLowerCase();
      const idLower = caps.id.toLowerCase();
      const canonical =
        isPlainObject(rawModel) &&
        typeof rawModel.canonical_model_id === "string" &&
        rawModel.canonical_model_id.trim() !== ""
          ? rawModel.canonical_model_id.trim()
          : undefined;

      byProviderModel.set(`${providerKey}/${idLower}`, caps);
      if (keyLower !== idLower)
        byProviderModel.set(`${providerKey}/${keyLower}`, caps);
      if (canonical !== undefined) {
        const canonicalLower = canonical.toLowerCase();
        if (!byProviderModel.has(`${providerKey}/${canonicalLower}`))
          byProviderModel.set(`${providerKey}/${canonicalLower}`, caps);
      }

      const listing: IndexedListing = {
        providerId,
        isMaker,
        capabilities: caps,
      };
      pushListing(byExactModel, keyTrimmed, listing);
      if (caps.id !== keyTrimmed) pushListing(byExactModel, caps.id, listing);
      pushListing(byLowerModel, keyLower, listing);
      if (idLower !== keyLower) pushListing(byLowerModel, idLower, listing);
      if (canonical !== undefined) {
        const canonicalLower = canonical.toLowerCase();
        if (canonicalLower !== keyLower && canonicalLower !== idLower)
          pushListing(byLowerModel, canonicalLower, listing);
      }
    }
  }

  const index: PayloadIndex = {
    providers,
    byProviderModel,
    byExactModel,
    byLowerModel,
  };
  indexCache.set(payload, index);
  return index;
}

function resolveCrossProvider(
  listings: readonly IndexedListing[],
): ModelsDevModelCapabilities | undefined {
  if (listings.length === 0) return undefined;
  const winner = listings[0]!;
  if (winner.isMaker || winner.capabilities.reasoning !== false)
    return winner.capabilities;
  // Conservative safety: conflicting non-maker entries must not suppress ACP probing.
  const conflicts = listings.some(
    (entry) => entry.capabilities.reasoning === true,
  );
  if (!conflicts) return winner.capabilities;
  return { ...winner.capabilities, reasoning: true };
}

function stripVariant(modelId: string): string | undefined {
  const stripped = modelId.replace(
    /(?:@[^/]+|:(?:thinking|high|medium|low))$/i,
    "",
  );
  return stripped !== "" && stripped !== modelId ? stripped : undefined;
}

/**
 * Look up per-model capabilities (`reasoning`, context window, input modalities, pricing) in a
 * loaded `models.dev/api.json` payload. Uses a WeakMap index keyed by payload identity for O(1)
 * repeated lookups.
 */
export function lookupModelsDevModel(
  payload: Record<string, unknown> | undefined,
  modelId: string,
  providerHint?: string,
): ModelsDevModelCapabilities | undefined {
  if (payload === undefined) return undefined;
  const rawModel = modelId.trim();
  if (rawModel === "") return undefined;
  const index = buildPayloadIndex(payload);

  const candidates = [rawModel];
  const stripped = stripVariant(rawModel);
  if (stripped !== undefined) candidates.push(stripped);

  const rawHint = providerHint?.trim().toLowerCase();
  const mappedHint =
    rawHint === undefined ? undefined : (PROVIDER_ALIASES[rawHint] ?? rawHint);

  const checkProvider = (
    providerKey: string | undefined,
    candidate: string,
  ): ModelsDevModelCapabilities | undefined => {
    if (providerKey === undefined || !index.providers.has(providerKey))
      return undefined;
    const lower = candidate.toLowerCase();
    const direct = index.byProviderModel.get(`${providerKey}/${lower}`);
    if (direct !== undefined) return direct;
    if (
      lower.startsWith(`${providerKey}/`) ||
      lower.startsWith(`${providerKey}:`)
    ) {
      return index.byProviderModel.get(
        `${providerKey}/${lower.slice(providerKey.length + 1)}`,
      );
    }
    return undefined;
  };

  for (const candidate of candidates) {
    const byHint =
      checkProvider(rawHint, candidate) ?? checkProvider(mappedHint, candidate);
    if (byHint !== undefined) return byHint;
  }

  for (const candidate of candidates) {
    for (const sep of ["/", ":"] as const) {
      const idx = candidate.indexOf(sep);
      if (idx <= 0 || idx >= candidate.length - 1) continue;
      const prefix = candidate.slice(0, idx).toLowerCase();
      const rest = candidate.slice(idx + 1);
      const mappedPrefix = PROVIDER_ALIASES[prefix] ?? prefix;
      const found =
        checkProvider(prefix, rest) ?? checkProvider(mappedPrefix, rest);
      if (found !== undefined) return found;
    }
  }

  for (const candidate of candidates) {
    const exact = index.byExactModel.get(candidate);
    if (exact !== undefined) return resolveCrossProvider(exact);
    const lower = index.byLowerModel.get(candidate.toLowerCase());
    if (lower !== undefined) return resolveCrossProvider(lower);
    const slashIdx = candidate.lastIndexOf("/");
    if (slashIdx >= 0 && slashIdx < candidate.length - 1) {
      const tail = candidate.slice(slashIdx + 1);
      const tailExact = index.byExactModel.get(tail);
      if (tailExact !== undefined) return resolveCrossProvider(tailExact);
      const tailLower = index.byLowerModel.get(tail.toLowerCase());
      if (tailLower !== undefined) return resolveCrossProvider(tailLower);
    }
  }

  return undefined;
}

/** Parse per-1M-token USD pricing across a `models.dev/api.json` payload for Usage estimation. */
export function parseModelsDevPriceMap(
  payload: unknown,
): UsageModelPricesResult {
  if (!isPlainObject(payload)) {
    return { hasCatalog: false, byProviderModel: {}, byModel: {} };
  }
  const byProviderModel: Record<string, UsageModelPrice> = {};
  const byModel: Record<string, UsageModelPrice> = {};

  for (const [rawProviderId, providerEntry] of Object.entries(payload)) {
    if (!isPlainObject(providerEntry) || !isPlainObject(providerEntry.models))
      continue;
    const providerKey = rawProviderId.trim().toLowerCase();
    const isPrimary = PRIMARY_PRICE_PROVIDERS.has(providerKey);

    for (const [rawModelKey, modelEntry] of Object.entries(
      providerEntry.models,
    )) {
      if (!isPlainObject(modelEntry)) continue;
      const price = extractPricing(modelEntry.cost);
      if (price === undefined) continue;

      const keyLower = rawModelKey.trim().toLowerCase();
      const idLower =
        typeof modelEntry.id === "string" && modelEntry.id.trim() !== ""
          ? modelEntry.id.trim().toLowerCase()
          : keyLower;

      byProviderModel[`${providerKey}/${idLower}`] = price;
      if (keyLower !== "" && keyLower !== idLower)
        byProviderModel[`${providerKey}/${keyLower}`] = price;
      if (isPrimary || !Object.hasOwn(byModel, idLower))
        byModel[idLower] = price;

      if (
        typeof modelEntry.canonical_model_id === "string" &&
        modelEntry.canonical_model_id.trim() !== ""
      ) {
        const canonical = modelEntry.canonical_model_id.trim().toLowerCase();
        if (!Object.hasOwn(byProviderModel, `${providerKey}/${canonical}`))
          byProviderModel[`${providerKey}/${canonical}`] = price;
        if (isPrimary || !Object.hasOwn(byModel, canonical))
          byModel[canonical] = price;
      }
    }
  }

  return { hasCatalog: true, byProviderModel, byModel };
}

function loadBundledSnapshot(
  source: ModelsDevCacheOptions["bundledSnapshot"],
): Record<string, unknown> | undefined {
  if (source === undefined) {
    if (!existsSync(DEFAULT_SNAPSHOT_FILE)) return undefined;
    try {
      const parsed: unknown = JSON.parse(
        readFileSync(DEFAULT_SNAPSHOT_FILE, "utf8"),
      );
      return isPlainObject(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  if (typeof source === "function") {
    try {
      const value = source();
      return isPlainObject(value) ? value : undefined;
    } catch {
      return undefined;
    }
  }
  if (typeof source === "string") {
    if (!existsSync(source)) return undefined;
    try {
      const parsed: unknown = JSON.parse(readFileSync(source, "utf8"));
      return isPlainObject(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  return isPlainObject(source) ? source : undefined;
}

function parsePersistedFile(path: string):
  | {
      payload: Record<string, unknown>;
      etag?: string;
      fetchedAt: number;
    }
  | undefined {
  const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isPlainObject(raw)) return undefined;
  if (
    raw.version === 1 &&
    isPlainObject(raw.payload) &&
    typeof raw.fetchedAt === "number" &&
    Number.isFinite(raw.fetchedAt)
  ) {
    return {
      payload: raw.payload,
      ...(typeof raw.etag === "string" && raw.etag.trim() !== ""
        ? { etag: raw.etag.trim() }
        : {}),
      fetchedAt: raw.fetchedAt,
    };
  }
  // Support raw provider-map JSON dropped directly into the cache path.
  const mtime = statSync(path).mtimeMs;
  return { payload: raw, fetchedAt: Number.isFinite(mtime) ? mtime : 0 };
}

export class ModelsDevCache {
  readonly #cachePath: string;
  readonly #refreshIntervalMs: number;
  readonly #send: typeof fetch;
  readonly #now: () => number;
  readonly #warn: (message: string) => void;

  #payload: Record<string, unknown> | undefined;
  #etag: string | undefined;
  #fetchedAt = 0;
  #hasPersisted = false;
  #priceCache:
    | { payload: Record<string, unknown>; result: UsageModelPricesResult }
    | undefined;
  #inflight: Promise<Record<string, unknown>> | undefined;
  #startupTimer: ReturnType<typeof setTimeout> | undefined;
  #intervalTimer: ReturnType<typeof setInterval> | undefined;
  #bgController: AbortController | undefined;

  constructor(options: ModelsDevCacheOptions) {
    this.#cachePath = options.cachePath;
    this.#refreshIntervalMs =
      options.refreshIntervalMs ?? MODELS_DEV_REFRESH_INTERVAL_MS;
    this.#send = options.fetch ?? fetch;
    this.#now = options.now ?? (() => Date.now());
    this.#warn = options.warn ?? (() => undefined);

    if (existsSync(this.#cachePath)) {
      try {
        const loaded = parsePersistedFile(this.#cachePath);
        if (loaded !== undefined) {
          this.#payload = loaded.payload;
          this.#etag = loaded.etag;
          this.#fetchedAt = loaded.fetchedAt;
          this.#hasPersisted = true;
        }
      } catch (error) {
        this.#warn(
          `[eta-server] models.dev cache at ${this.#cachePath} could not be read: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    if (this.#payload === undefined) {
      const snapshot = loadBundledSnapshot(options.bundledSnapshot);
      if (snapshot !== undefined) {
        this.#payload = snapshot;
        this.#fetchedAt = 0;
        this.#hasPersisted = false;
      }
    }
  }

  /** Synchronous read of the currently loaded payload without triggering I/O. */
  peekPayload(): Record<string, unknown> | undefined {
    return this.#payload;
  }

  etag(): string | undefined {
    return this.#etag;
  }

  fetchedAt(): number | undefined {
    return this.#hasPersisted ? this.#fetchedAt : undefined;
  }

  isFresh(): boolean {
    return (
      this.#hasPersisted &&
      this.#payload !== undefined &&
      this.#now() - this.#fetchedAt < this.#refreshIntervalMs
    );
  }

  /** Read-only lookup of a model's capabilities from the local cache. */
  lookupModel(
    modelId: string,
    providerHint?: string,
  ): ModelsDevModelCapabilities | undefined {
    return lookupModelsDevModel(this.#payload, modelId, providerHint);
  }

  /** Read-only per-1M-token USD pricing table derived from the local cache. */
  priceMap(): UsageModelPricesResult {
    if (this.#payload === undefined)
      return { hasCatalog: false, byProviderModel: {}, byModel: {} };
    if (this.#priceCache?.payload === this.#payload)
      return this.#priceCache.result;
    const result = parseModelsDevPriceMap(this.#payload);
    this.#priceCache = { payload: this.#payload, result };
    return result;
  }

  /** Return a fresh local cache when available, otherwise revalidate via HTTP. */
  async read(options?: {
    signal?: AbortSignal | undefined;
  }): Promise<Record<string, unknown>> {
    if (this.isFresh()) return this.#payload!;
    return await this.refresh(options);
  }

  /**
   * Revalidate the cache against `https://models.dev/api.json` using `ETag` / `If-None-Match`.
   * On HTTP/network/parse errors, falls back to the last persisted cache (or bundled snapshot)
   * when one exists; throws only when no local catalog is available at all.
   */
  async refresh(options?: {
    signal?: AbortSignal | undefined;
  }): Promise<Record<string, unknown>> {
    const signal = options?.signal;
    if (signal?.aborted) {
      if (this.#payload !== undefined) return this.#payload;
      throw signal.reason ?? new Error("models.dev refresh aborted");
    }
    if (this.#inflight !== undefined) return await this.#inflight;
    const work = this.#fetchAndPersist(signal);
    const tracked = work.finally(() => {
      if (this.#inflight === tracked) this.#inflight = undefined;
    });
    this.#inflight = tracked;
    return await tracked;
  }

  /**
   * Start non-blocking periodic background refreshes (never awaits network on startup).
   * Calling `start()` again resets any prior timer.
   */
  start(): void {
    this.stop();
    const controller = new AbortController();
    this.#bgController = controller;
    const remaining =
      this.#hasPersisted && this.#payload !== undefined
        ? Math.max(0, this.#refreshIntervalMs - (this.#now() - this.#fetchedAt))
        : 0;
    const runRefresh = (): void => {
      if (controller.signal.aborted) return;
      void this.refresh({ signal: controller.signal }).catch(() => undefined);
    };
    const startInterval = (): void => {
      if (controller.signal.aborted) return;
      this.#intervalTimer = setInterval(runRefresh, this.#refreshIntervalMs);
      this.#intervalTimer.unref?.();
    };
    if (remaining === 0) {
      this.#startupTimer = setTimeout(() => {
        this.#startupTimer = undefined;
        runRefresh();
        startInterval();
      }, 0);
      this.#startupTimer.unref?.();
      return;
    }
    this.#startupTimer = setTimeout(() => {
      this.#startupTimer = undefined;
      runRefresh();
      startInterval();
    }, remaining);
    this.#startupTimer.unref?.();
  }

  stop(): void {
    if (this.#startupTimer !== undefined) {
      clearTimeout(this.#startupTimer);
      this.#startupTimer = undefined;
    }
    if (this.#intervalTimer !== undefined) {
      clearInterval(this.#intervalTimer);
      this.#intervalTimer = undefined;
    }
    this.#bgController?.abort();
    this.#bgController = undefined;
  }

  async #fetchAndPersist(
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const requestSignal = signal ?? AbortSignal.timeout(45_000);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (
      this.#hasPersisted &&
      this.#etag !== undefined &&
      this.#etag !== "" &&
      this.#payload !== undefined
    ) {
      headers["If-None-Match"] = this.#etag;
    }
    try {
      const response = await this.#send(MODELS_DEV_URL, {
        headers,
        credentials: "omit",
        redirect: "error",
        signal: requestSignal,
      });
      if (response.status === 304 && this.#payload !== undefined) {
        const nextEtag = response.headers.get("etag")?.trim() || this.#etag;
        const fetchedAt = this.#now();
        this.#etag = nextEtag;
        this.#fetchedAt = fetchedAt;
        this.#hasPersisted = true;
        this.#persist({
          version: 1,
          ...(nextEtag === undefined ? {} : { etag: nextEtag }),
          fetchedAt,
          payload: this.#payload,
        });
        return this.#payload;
      }
      if (!response.ok)
        throw new Error(`Public model metadata HTTP ${response.status}`);
      const body: unknown = await response.json();
      if (!isPlainObject(body))
        throw new Error(
          "Invalid public model metadata: expected a provider map",
        );
      const etag = response.headers.get("etag")?.trim() || undefined;
      const fetchedAt = this.#now();
      this.#payload = body;
      this.#etag = etag;
      this.#fetchedAt = fetchedAt;
      this.#hasPersisted = true;
      this.#priceCache = undefined;
      this.#persist({
        version: 1,
        ...(etag === undefined ? {} : { etag }),
        fetchedAt,
        payload: body,
      });
      return body;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.#warn(`[eta-server] models.dev refresh failed: ${message}`);
      if (this.#payload !== undefined) return this.#payload;
      throw error;
    }
  }

  #persist(entry: PersistedModelsDevCache): void {
    const dir = dirname(this.#cachePath);
    const tmp = `${this.#cachePath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(tmp, JSON.stringify(entry), "utf8");
      renameSync(tmp, this.#cachePath);
    } catch (error) {
      try {
        rmSync(tmp, { force: true });
      } catch {
        // Ignore cleanup failure on best-effort cache persist.
      }
      this.#warn(
        `[eta-server] could not persist models.dev cache: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
