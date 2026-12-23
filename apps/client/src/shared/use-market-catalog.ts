import type { MarketCatalog, PluginArgs } from "@eta/client-contracts";
import { cleanup, signal } from "nsh";
import { pluginsApi } from "../api/domains/plugins";
import { useSubmit } from "../api/use-submit";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import {
  clearClientMarketCache,
  getCachedMarketCatalog,
  onClientMarketCacheClear,
  setCachedMarketCatalog,
} from "./market-cache";
import {
  mergeMarketCatalog,
  replaceMarketCatalogSource,
} from "./plugins-logic";

interface MarketSurface {
  /** `undefined` when a load starts; then why the page has no list to show, if so. */
  report: (failure: unknown) => void;
  /** Drops what the surface kept beside the catalog, after the host cleared its cache. */
  cleared: () => void;
}

/**
 * The market catalog of this host. `load` shows what the host kept, then reads each source on its
 * own; a refused read goes to the banner and the others go on.
 */
export function useMarketCatalog(surface?: MarketSurface) {
  const host = useHost();
  const catalog = signal<MarketCatalog | undefined>(
    getCachedMarketCatalog(host),
  );
  const loading = signal(false);
  const read = useSubmit(pluginsApi.mutations.marketCatalog, {
    errorPolicy: "banner",
    lock: "open",
  });
  const clear = useSubmit(pluginsApi.mutations.marketClearCache, {
    errorPolicy: "banner",
    lock: "open",
  });
  cleanup(
    onClientMarketCacheClear((clearedHost) => {
      if (clearedHost === host) catalog.set(undefined);
    }),
  );

  const show = (next: MarketCatalog) => {
    setCachedMarketCatalog(host, next);
    catalog.set(next);
  };

  async function ask(vars: PluginArgs["marketCatalog"]) {
    let answer: MarketCatalog | undefined;
    await read.run(vars, {
      onSuccess: (data) => {
        answer = data;
      },
    });
    return answer;
  }

  async function load(options?: { preserveBefore?: boolean }) {
    if (loading()) return;
    loading.set(true);
    surface?.report(undefined);
    try {
      await readAll(options);
    } catch (failure) {
      if (!surface) throw failure;
      surface.report(failure);
    }
    loading.set(false);
  }

  async function readAll(options?: { preserveBefore?: boolean }) {
    const kept = await ask({ mode: "cached" });
    if (kept) {
      // A list already on screen stays; a kept list is never hidden because it is old.
      const merged = mergeMarketCatalog(
        kept,
        catalog(),
        options?.preserveBefore,
      );
      if (
        merged.sources.some(
          (item) => item.entries !== null || item.toolkits != null,
        )
      ) {
        show(merged);
      } else catalog.set(merged);
    }
    const urls = (kept?.sources ?? []).map((item) => item.source.url);
    if (urls.length === 0) {
      const result = await ask({});
      if (result) show(result);
      else if (!catalog()) surface?.report(uiText("problemOffline"));
    } else {
      await Promise.all(
        urls.map(async (url) => {
          const result = await ask({ source: url });
          const now = catalog();
          if (result && now) show(replaceMarketCatalogSource(now, result, url));
        }),
      );
    }
  }

  async function clearCache() {
    await clear.run({});
    clearClientMarketCache(host);
    surface?.cleared();
    await load({ preserveBefore: false });
  }

  return { catalog, loading, load, clearCache };
}
