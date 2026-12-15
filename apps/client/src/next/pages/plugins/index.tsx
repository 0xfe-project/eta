import type { MarketCatalog, PluginView } from "@eta/client-contracts";
import { cleanup, effect, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { uiText, useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import {
  clearClientMarketCache,
  getCachedMarketCatalog,
  onClientMarketCacheClear,
  setCachedMarketCatalog,
} from "../../../shared/market-cache";
import { nextTransition } from "../../../shared/motion";
import {
  mergeMarketCatalog,
  replaceMarketCatalogSource,
} from "../../../shared/plugins-logic";
import {
  colors,
  grow,
  nextElevation,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import { radius, space, weight } from "../../../shared/tokens";
import {
  KubaiIcon,
  NextButton,
  NextIconButton,
  NextText,
  SegControl,
} from "../../ui";
import { AddPluginModal } from "./add-plugin-modal";
import { InstalledScene } from "./installed-scene";
import { MarketScene } from "./market-scene";

type PluginScene = "local" | "market";

// design-value: concept v73 .ln-header is 44px tall, market search input is 220x26
const headerHeight = 44;
const marketSearchWidth = 220;
const marketSearchHeight = 26; // design-value: concept v73 .ln-search is 26px tall

export function PluginsPage(props: { onSettings: () => void }) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const type = textFaces();

  follow(() => "plugins");

  const scene = signal<PluginScene>("local");
  const selectedPlugin = signal("");
  const marketQuery = signal("");
  const catalog = signal<MarketCatalog | undefined>(
    getCachedMarketCatalog(host),
  );
  const marketLoading = signal(false);
  const marketError = signal<unknown>(undefined);
  const installedRefreshing = signal(false);
  const addOpen = signal(false);

  const showCatalog = (next: MarketCatalog) => {
    setCachedMarketCatalog(host, next);
    catalog.set(next);
  };

  cleanup(
    onClientMarketCacheClear((clearedHost) => {
      if (clearedHost === host) catalog.set(undefined);
    }),
  );

  const installedCount = () => host.list<PluginView>("plugins").length;
  const marketCount = () =>
    (catalog()?.sources ?? []).reduce(
      (sum, s) => sum + (s.entries?.length ?? 0) + (s.toolkits?.length ?? 0),
      0,
    );

  async function loadCatalog(options?: { preserveBefore?: boolean }) {
    if (marketLoading()) return;
    const preserveBefore = options?.preserveBefore !== false;
    marketLoading.set(true);
    marketError.set(undefined);
    try {
      const kept = await host.action(() =>
        host.call<MarketCatalog>("plugins", "marketCatalog", {
          mode: "cached",
        }),
      );
      if (kept) {
        const merged = mergeMarketCatalog(kept, catalog(), preserveBefore);
        if (
          merged.sources.some((s) => s.entries !== null || s.toolkits != null)
        ) {
          showCatalog(merged);
        } else {
          catalog.set(merged);
        }
      }
      const urls = (kept?.sources ?? []).map((s) => s.source.url);
      if (urls.length === 0) {
        const result = await host.action(() =>
          host.call<MarketCatalog>("plugins", "marketCatalog", {}),
        );
        if (result) showCatalog(result);
        else if (!catalog()) marketError.set(uiText("problemOffline"));
      } else {
        await Promise.all(
          urls.map(async (url) => {
            const result = await host.action(() =>
              host.call<MarketCatalog>("plugins", "marketCatalog", {
                source: url,
              }),
            );
            const now = catalog();
            if (!result || !now) return;
            showCatalog(replaceMarketCatalogSource(now, result, url));
          }),
        );
      }
    } catch (cause) {
      marketError.set(cause);
    } finally {
      marketLoading.set(false);
    }
  }

  async function clearMarketCache() {
    await host.action(() => host.call("plugins", "marketClearCache", {}));
    clearClientMarketCache(host);
    catalog.set(undefined);
    await loadCatalog({ preserveBefore: false });
  }

  effect(() => {
    host.subscriptionWire();
    untracked(() => void loadCatalog());
  });

  async function refreshInstalled() {
    if (installedRefreshing()) return;
    installedRefreshing.set(true);
    try {
      await host.action(() => host.call("plugins", "recheck", {}));
    } finally {
      installedRefreshing.set(false);
    }
  }

  const sceneOptions = () =>
    [
      {
        value: "local" as const,
        label: uiText("nextPluginsInstalledTab"),
        meta: String(installedCount()),
      },
      {
        value: "market" as const,
        label: uiText("nextPluginsMarketTab"),
        meta: String(marketCount()),
      },
    ] as const;

  return (
    <View
      testID="next-plugins-page"
      style={{ ...grow, backgroundColor: c().canvas }}
    >
      {/* Unified 44px Header with SegControl Scene Switcher */}
      <View
        style={{
          ...row,
          height: headerHeight,
          paddingHorizontal: space[16],
          justifyContent: "space-between",
          gap: space[12],
          flexShrink: 0,
          backgroundColor: c().canvas,
        }}
      >
        <View style={{ ...row, gap: space[12], minWidth: 0 }}>
          <NextText variant="body" weight={weight.strong} tracking="tight">
            {text("plugins")}
          </NextText>
          <SegControl
            testID="next-plugins-scene-seg"
            value={scene()}
            options={sceneOptions()}
            onChange={scene.set}
          />
        </View>

        <View style={{ ...row, gap: space[8] }}>
          <If when={scene() === "local"}>
            <NextButton
              testID="next-plugins-add-git-btn"
              size="xs"
              tone="quiet"
              icon="plus"
              label={uiText("addFromGit")}
              onPress={() => addOpen.set(true)}
            />
          </If>

          <If when={scene() === "market"}>
            <View
              style={{
                ...row,
                width: marketSearchWidth,
                height: marketSearchHeight,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                ...nextElevation(c()).surfaceStyle,
                ...nextTransition("control"),
                gap: space[4],
              }}
            >
              <KubaiIcon name="search" sm />
              <Input
                testID="next-market-search"
                accessibilityLabel={uiText("nextMarketSearchAccessibility")}
                placeholder={uiText("nextMarketSearchPlaceholder")}
                value={marketQuery()}
                onChange={({ value }) => marketQuery.set(value)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  ...textStyle(type("small")),
                  fontFamily: nextSansFont,
                  color: c().ink,
                  placeholderColor: c().faint,
                }}
              />
            </View>
          </If>

          <NextIconButton
            testID="next-plugins-settings-btn"
            size="xs"
            tone="quiet"
            icon="settings"
            accessibilityLabel={uiText("nextPluginsSettingsTooltip")}
            onPress={props.onSettings}
          />

          <NextIconButton
            testID="next-plugins-refresh-btn"
            size="xs"
            tone="quiet"
            icon="refresh"
            disabled={
              scene() === "market" ? marketLoading() : installedRefreshing()
            }
            accessibilityLabel={
              scene() === "market"
                ? uiText("nextMarketRefreshCatalog")
                : uiText("refreshPlugins")
            }
            onPress={() => {
              if (scene() === "market") void loadCatalog();
              else void refreshInstalled();
            }}
          />
        </View>
      </View>

      <If
        when={scene() === "local"}
        else={
          <MarketScene
            catalog={catalog()}
            loading={marketLoading()}
            error={marketError()}
            query={marketQuery()}
            onReload={loadCatalog}
            onClearCache={clearMarketCache}
            onOpenInstalled={(name) => {
              selectedPlugin.set(name);
              scene.set("local");
            }}
            onSettings={props.onSettings}
          />
        }
      >
        <InstalledScene
          selectedName={selectedPlugin()}
          onSelect={selectedPlugin.set}
          onOpenMarket={() => scene.set("market")}
          onAddGit={() => addOpen.set(true)}
        />
      </If>

      <If when={addOpen()}>
        <AddPluginModal onClose={() => addOpen.set(false)} />
      </If>
    </View>
  );
}
