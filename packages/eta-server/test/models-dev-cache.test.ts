/**
 * Local Host-side `models.dev/api.json` cache (`models-dev-cache.ts`):
 * - Persists payload + ETag + fetchedAt to `<dir>/cache/models-dev.json`
 * - Uses `If-None-Match` after 24h expiry (`304 Not Modified` bumps timestamp without rewriting)
 * - Gracefully falls back to last persisted cache or bundled snapshot when offline/error
 * - Non-blocking `start()`/`stop()` periodic background refresh
 * - Read-only capability & pricing lookups (`reasoning`, `contextWindow`, `pricing`)
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  lookupModelsDevModel,
  MODELS_DEV_REFRESH_INTERVAL_MS,
  ModelsDevCache,
  parseModelsDevPriceMap,
} from "../src/providers/models-dev-cache";

const roots: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const dir of roots.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

function tempCachePath(): string {
  const dir = mkdtempSync(join(tmpdir(), "eta-models-dev-cache-"));
  roots.push(dir);
  return join(dir, "cache", "models-dev.json");
}

const SAMPLE_CATALOG = {
  openai: {
    id: "openai",
    models: {
      "gpt-4.1-mini": {
        id: "gpt-4.1-mini",
        name: "GPT-4.1 Mini",
        reasoning: false,
        limit: { context: 1_047_576, output: 32_768 },
        modalities: { input: ["text", "image"] },
        cost: { input: 0.4, output: 1.6, cache_read: 0.1 },
      },
      "o4-mini": {
        id: "o4-mini",
        name: "o4-mini",
        reasoning: true,
        reasoning_options: [
          { type: "effort", values: ["low", "medium", "high"] },
        ],
        limit: { context: 200_000, output: 100_000 },
        cost: { input: 1.1, output: 4.4 },
      },
    },
  },
  anthropic: {
    id: "anthropic",
    models: {
      "claude-sonnet-4-6": {
        id: "claude-sonnet-4-6",
        name: "Claude Sonnet 4.6",
        reasoning: true,
        limit: { context: 200_000, output: 64_000 },
        cost: { input: 3, output: 15, cache_read: 0.3, cache_write: 3.75 },
      },
    },
  },
  "reseller-a": {
    id: "reseller-a",
    models: {
      "shared-ambiguous": {
        id: "shared-ambiguous",
        reasoning: false,
      },
    },
  },
  "reseller-b": {
    id: "reseller-b",
    models: {
      "shared-ambiguous": {
        id: "shared-ambiguous",
        reasoning: true,
      },
    },
  },
};

describe("models.dev local cache", () => {
  it("persists payload + ETag, skips fetches within 24h, and revalidates with If-None-Match + 304", async () => {
    const cachePath = tempCachePath();
    let clock = 1_000_000;
    const requests: Headers[] = [];
    const send = vi
      .fn<typeof fetch>()
      .mockImplementation(async (_input, init) => {
        requests.push(new Headers(init?.headers));
        if (requests.length === 1) {
          return new Response(JSON.stringify(SAMPLE_CATALOG), {
            status: 200,
            headers: { "Content-Type": "application/json", ETag: '"v1"' },
          });
        }
        if (requests.length === 2) {
          return new Response(null, { status: 304, headers: { ETag: '"v1"' } });
        }
        return new Response(
          JSON.stringify({
            ...SAMPLE_CATALOG,
            deepseek: {
              id: "deepseek",
              models: {
                "deepseek-flash": {
                  id: "deepseek-flash",
                  reasoning: true,
                  cost: { input: 0.2, output: 0.8 },
                },
              },
            },
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json", ETag: '"v2"' },
          },
        );
      });

    const cache = new ModelsDevCache({
      cachePath,
      fetch: send,
      now: () => clock,
    });
    expect(cache.peekPayload()).toBeUndefined();
    expect(cache.isFresh()).toBe(false);

    await cache.read();
    expect(send).toHaveBeenCalledTimes(1);
    expect(requests[0]?.get("if-none-match")).toBeNull();
    expect(cache.etag()).toBe('"v1"');
    expect(cache.isFresh()).toBe(true);
    expect(existsSync(cachePath)).toBe(true);

    // Within 24h: zero network calls.
    clock += MODELS_DEV_REFRESH_INTERVAL_MS - 1;
    await cache.read();
    expect(send).toHaveBeenCalledTimes(1);

    // Reload from disk in a fresh instance: still fresh and serves lookups offline.
    const reloaded = new ModelsDevCache({
      cachePath,
      fetch: send,
      now: () => clock,
    });
    expect(reloaded.isFresh()).toBe(true);
    expect(reloaded.lookupModel("gpt-4.1-mini")).toMatchObject({
      reasoning: false,
      contextWindow: 1_047_576,
      pricing: { input: 0.4, output: 1.6, cacheRead: 0.1, cacheWrite: 0 },
    });

    // Past 24h: sends If-None-Match and accepts 304 without losing cached data.
    clock += 1;
    expect(reloaded.isFresh()).toBe(false);
    await reloaded.read();
    expect(send).toHaveBeenCalledTimes(2);
    expect(requests[1]?.get("if-none-match")).toBe('"v1"');
    expect(reloaded.isFresh()).toBe(true);
    expect(reloaded.fetchedAt()).toBe(clock);

    // Explicit refresh after another 24h fetches v2 and updates ETag on disk.
    clock += MODELS_DEV_REFRESH_INTERVAL_MS;
    await reloaded.read();
    expect(send).toHaveBeenCalledTimes(3);
    expect(requests[2]?.get("if-none-match")).toBe('"v1"');
    expect(reloaded.etag()).toBe('"v2"');
    expect(reloaded.lookupModel("deepseek-flash")?.reasoning).toBe(true);
    const persisted = JSON.parse(readFileSync(cachePath, "utf8")) as {
      etag: string;
      fetchedAt: number;
    };
    expect(persisted.etag).toBe('"v2"');
    expect(persisted.fetchedAt).toBe(clock);
  });

  it("falls back gracefully to persisted cache and bundled snapshot when offline or failing", async () => {
    const cachePath = tempCachePath();
    const warnings: string[] = [];
    const offlineFetch = vi.fn<typeof fetch>().mockImplementation(async () => {
      throw new Error("ENOTFOUND models.dev");
    });

    // Bundled snapshot fallback when no persisted file exists.
    const withSnapshot = new ModelsDevCache({
      cachePath,
      bundledSnapshot: SAMPLE_CATALOG,
      fetch: offlineFetch,
      warn: (msg) => warnings.push(msg),
    });
    expect(withSnapshot.isFresh()).toBe(false);
    const snap = await withSnapshot.read();
    expect(snap).toEqual(SAMPLE_CATALOG);
    expect(withSnapshot.lookupModel("gpt-4.1-mini")?.reasoning).toBe(false);
    expect(warnings.some((w) => w.includes("ENOTFOUND"))).toBe(true);

    // Persisted cache fallback on HTTP 503.
    const seeded = {
      version: 1,
      etag: '"saved"',
      fetchedAt: 1,
      payload: SAMPLE_CATALOG,
    };
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, JSON.stringify(seeded), "utf8");
    const http503 = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => new Response("down", { status: 503 }));
    const fromDisk = new ModelsDevCache({
      cachePath,
      fetch: http503,
      now: () => MODELS_DEV_REFRESH_INTERVAL_MS + 10_000,
      warn: (msg) => warnings.push(msg),
    });
    const fallback = await fromDisk.read();
    expect(fallback).toEqual(SAMPLE_CATALOG);
    expect(fromDisk.lookupModel("claude-sonnet-4-6", "claude")).toMatchObject({
      providerId: "anthropic",
      reasoning: true,
      pricing: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
    });
  });

  it("runs non-blocking periodic background refreshes on start() and cancels on stop()", async () => {
    vi.useFakeTimers();
    const cachePath = tempCachePath();
    const send = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(JSON.stringify(SAMPLE_CATALOG), {
          status: 200,
          headers: { "Content-Type": "application/json", ETag: '"t1"' },
        }),
    );
    const cache = new ModelsDevCache({
      cachePath,
      refreshIntervalMs: 60_000,
      fetch: send,
    });
    cache.start();
    expect(send).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(0);
    expect(send).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(send).toHaveBeenCalledTimes(2);

    cache.stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe("lookupModelsDevModel and parseModelsDevPriceMap", () => {
  it("resolves provider aliases, refuses to suppress reasoning on conflicting non-maker entries, and builds price maps", () => {
    expect(
      lookupModelsDevModel(SAMPLE_CATALOG, "claude-sonnet-4-6", "claude"),
    ).toMatchObject({
      providerId: "anthropic",
      reasoning: true,
      contextWindow: 200_000,
      maxTokens: 64_000,
    });
    expect(
      lookupModelsDevModel(SAMPLE_CATALOG, "openai/gpt-4.1-mini"),
    ).toMatchObject({
      providerId: "openai",
      reasoning: false,
    });
    // Conflicting non-maker listings stay conservative (`reasoning: true`).
    expect(
      lookupModelsDevModel(SAMPLE_CATALOG, "shared-ambiguous")?.reasoning,
    ).toBe(true);
    expect(
      lookupModelsDevModel(SAMPLE_CATALOG, "unknown-model"),
    ).toBeUndefined();

    const prices = parseModelsDevPriceMap(SAMPLE_CATALOG);
    expect(prices.hasCatalog).toBe(true);
    expect(prices.byProviderModel["anthropic/claude-sonnet-4-6"]).toEqual({
      input: 3,
      output: 15,
      cacheRead: 0.3,
      cacheWrite: 3.75,
    });
    expect(prices.byModel["gpt-4.1-mini"]).toEqual({
      input: 0.4,
      output: 1.6,
      cacheRead: 0.1,
      cacheWrite: 0,
    });
    expect(parseModelsDevPriceMap(undefined)).toEqual({
      hasCatalog: false,
      byProviderModel: {},
      byModel: {},
    });
  });
});
