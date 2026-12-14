import type { MarketCatalog } from "@eta/client-contracts";

/** Last market catalog shown per host, shared across Legacy and Next Market views. */
const cachedCatalogs = new WeakMap<object, MarketCatalog>();
const clearListeners = new Set<(host: object) => void>();

/** Returns the cached market catalog for `host`, if one has been stored. */
export function getCachedMarketCatalog(
  host: object,
): MarketCatalog | undefined {
  return cachedCatalogs.get(host);
}

/** Stores the latest market catalog for `host`. */
export function setCachedMarketCatalog(
  host: object,
  catalog: MarketCatalog,
): void {
  cachedCatalogs.set(host, catalog);
}

/** Subscribes to per-host market cache invalidations; returns an unsubscribe function. */
export function onClientMarketCacheClear(
  listener: (host: object) => void,
): () => void {
  clearListeners.add(listener);
  return () => {
    clearListeners.delete(listener);
  };
}

/** Drops the cached market catalog for `host` and notifies any mounted listeners. */
export function clearClientMarketCache(host: object): void {
  cachedCatalogs.delete(host);
  for (const listener of [...clearListeners]) {
    listener(host);
  }
}
