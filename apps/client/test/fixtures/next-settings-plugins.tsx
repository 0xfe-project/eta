import type { MarketSettings } from "@eta/client-contracts";
import { mount, signal, Text, View } from "nsh";
import { Button } from "../../src/components";
import { PluginsSettingsSection } from "../../src/next/pages/settings/section-plugins";
import { createHost, Host } from "../../src/services/host";
import {
  getCachedMarketCatalog,
  onClientMarketCacheClear,
  setCachedMarketCatalog,
} from "../../src/shared/market-cache";
import { palette, Palette } from "../../src/shared/theme";

function Fixture() {
  let settings: MarketSettings = {
    sources: [
      {
        name: "Composio",
        url: "composio",
        enabled: false,
        kind: "composio",
      },
      {
        name: "Anthropic",
        url: "https://anthropic.test/marketplace.json",
        enabled: true,
      },
      {
        name: "",
        url: "https://plain.test/marketplace.json",
        enabled: true,
      },
    ],
    proxy: "",
  };
  let hasKey = false;

  const calls = signal<[string, Record<string, unknown>][]>([]);
  const cacheClears = signal(0);
  const navClicks = signal(0);

  const host = createHost();
  host.state.update((s) => ({
    ...s,
    status: "open",
    ops: ["plugins.marketClearCache"],
  }));

  const seedCatalog = () => {
    setCachedMarketCatalog(host, {
      sources: [],
      proxy: "",
    });
  };
  seedCatalog();

  const cachedPresent = signal(getCachedMarketCatalog(host) !== undefined);
  onClientMarketCacheClear((clearedHost) => {
    if (clearedHost === host) {
      cacheClears.update((n) => n + 1);
      cachedPresent.set(getCachedMarketCatalog(host) !== undefined);
    }
  });

  host.call = (async (
    _section: string,
    method: string,
    args: Record<string, unknown> = {},
  ) => {
    calls.update((prev) => [...prev, [method, args]]);
    if (method === "composioStatus") {
      return { hasKey, enabled: hasKey };
    }
    if (method === "composioSetKey") {
      hasKey = String(args.key ?? "").trim() !== "";
      settings = {
        ...settings,
        sources: settings.sources.map((s) =>
          s.kind === "composio" ? { ...s, enabled: hasKey } : s,
        ),
      };
      return { hasKey };
    }
    if (method === "composioClearKey") {
      hasKey = false;
      settings = {
        ...settings,
        sources: settings.sources.map((s) =>
          s.kind === "composio" ? { ...s, enabled: false } : s,
        ),
      };
      return { hasKey: false };
    }
    if (method === "marketAddSource") {
      settings = {
        ...settings,
        sources: [
          ...settings.sources,
          {
            url: String(args.url ?? ""),
            name: String(args.name ?? ""),
            enabled: true,
          },
        ],
      };
      return settings;
    }
    if (method === "marketRemoveSource") {
      settings = {
        ...settings,
        sources: settings.sources.filter((s) => s.url !== args.url),
      };
      return settings;
    }
    if (method === "marketSetSourceEnabled") {
      settings = {
        ...settings,
        sources: settings.sources.map((s) =>
          s.url === args.url ? { ...s, enabled: Boolean(args.enabled) } : s,
        ),
      };
      return settings;
    }
    if (method === "marketSetProxy") {
      const raw = String(args.proxy ?? "").trim();
      settings = {
        ...settings,
        proxy: raw ? raw.replace(/\/*$/, "/") : "",
      };
      return settings;
    }
    if (method === "marketClearCache") {
      return { cleared: 2, icons: 3 };
    }
    return settings;
  }) as typeof host.call;

  return (
    <Host.Provider value={host}>
      <Palette.Provider value={() => palette("light")}>
        <View style={{ flex: 1, padding: 16, gap: 12 }}>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Button
              label="seed market cache"
              onPress={() => {
                seedCatalog();
                cachedPresent.set(getCachedMarketCatalog(host) !== undefined);
              }}
            />
            <Button
              label="toggle clear cache cap"
              onPress={() => {
                host.state.update((s) => ({
                  ...s,
                  ops: s.ops.includes("plugins.marketClearCache")
                    ? []
                    : ["plugins.marketClearCache"],
                }));
              }}
            />
            <Text>{`cache-clears:${cacheClears()}`}</Text>
            <Text>{`cache-present:${cachedPresent()}`}</Text>
            <Text>{`nav-plugins:${navClicks()}`}</Text>
            <Text>{`calls:${JSON.stringify(calls())}`}</Text>
          </View>
          <PluginsSettingsSection
            onNavigatePlugins={() => navClicks.update((n) => n + 1)}
          />
        </View>
      </Palette.Provider>
    </Host.Provider>
  );
}

mount(() => <Fixture />);
