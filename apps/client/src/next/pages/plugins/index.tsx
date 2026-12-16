import type {
  MarketCatalog,
  PluginBundledAgentView,
} from "@eta/client-contracts";
import { cleanup, effect, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { formatLocale, uiText, useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import {
  clearClientMarketCache,
  getCachedMarketCatalog,
  onClientMarketCacheClear,
  setCachedMarketCatalog,
} from "../../../shared/market-cache";
import {
  mergeMarketCatalog,
  replaceMarketCatalogSource,
} from "../../../shared/plugins-logic";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextText } from "../../ui";
import { AddPluginModal } from "./add-plugin-modal";
import { InstalledScene } from "./installed-scene";
import { MarketScene } from "./market-scene";
import { clearNextLogoCache } from "./plugin-logo";

type PluginScene = "local" | "market";

// design-value: concept v73 .ln-header is 44px tall, market search input is 220x26
const headerHeight = 44;
const marketSearchWidth = 220;
const marketSearchHeight = 26; // design-value: concept v73 .ln-search is 26px tall

export function PluginsPage(props: {
  mode?: PluginScene;
  onSettings: () => void;
  onOpenMarket?: () => void;
  onOpenInstalled?: (name: string) => void;
  initialScene?: PluginScene;
  initialPlugin?: string;
  onImportAgent?: (pluginName: string, agent: PluginBundledAgentView) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const type = textFaces();
  const isZh = () => formatLocale().startsWith("zh");

  follow(() => "plugins");

  const internalScene = signal<PluginScene>(
    props.mode ?? props.initialScene ?? "local",
  );
  const scene = () => props.mode ?? internalScene();
  const selectedPlugin = signal(props.initialPlugin ?? "");
  let lastInitialScene = props.initialScene;
  let lastInitialPlugin = props.initialPlugin;
  effect(() => {
    if (
      !props.mode &&
      props.initialScene !== undefined &&
      props.initialScene !== lastInitialScene
    ) {
      lastInitialScene = props.initialScene;
      internalScene.set(props.initialScene);
    }
    if (
      props.initialPlugin !== undefined &&
      props.initialPlugin !== lastInitialPlugin
    ) {
      lastInitialPlugin = props.initialPlugin;
      selectedPlugin.set(props.initialPlugin);
    }
  });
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
    clearNextLogoCache(host);
    catalog.set(undefined);
    await loadCatalog({ preserveBefore: false });
  }

  effect(() => {
    host.subscriptionWire();
    if (scene() !== "market") return;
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

  return (
    <View
      testID={scene() === "market" ? "next-market-page" : "next-plugins-page"}
      style={{ ...grow, backgroundColor: c().canvas }}
    >
      {/* Full-width 44px Header — Market page only (Local Plugins puts its header in the left rail) */}
      <If when={scene() === "market"}>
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
          <View style={{ ...row, gap: space[8], minWidth: 0 }}>
            <NextText variant="body" weight={weight.strong} tracking="tight">
              {text("market")}
            </NextText>
            <If when={marketCount() > 0}>
              <NextText variant="caption" tone="faint" mono tabular>
                {String(marketCount())}
              </NextText>
            </If>
          </View>

          <View style={{ ...row, gap: space[8] }}>
            <View
              style={{
                ...row,
                width: marketSearchWidth,
                height: marketSearchHeight,
                paddingHorizontal: space[8],
                borderRadius: radius.lg,
                ...nextElevation(c()).surfaceStyle,
                gap: space[4],
              }}
            >
              <KubaiIcon name="search" sm />
              <Input
                testID="next-market-search"
                accessibilityLabel={
                  isZh()
                    ? "搜索名称、简介、作者或来源"
                    : "Search name, description, author, or source"
                }
                placeholder={
                  isZh()
                    ? "搜索名称、简介、作者或来源…"
                    : "Search name, author, source…"
                }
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

            <View
              testID="next-plugins-add-git-btn"
              role="button"
              focusable
              accessibilityLabel={uiText("addFromGit")}
              onPress={() => addOpen.set(true)}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                ...row,
                height: control.sm,
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                gap: space[4],
                cursor: "pointer",
              }}
            >
              <KubaiIcon name="plus" sm />
              <NextText variant="caption" weight={weight.medium}>
                {uiText("addFromGit")}
              </NextText>
            </View>

            <View
              testID="next-plugins-settings-btn"
              role="button"
              focusable
              accessibilityLabel={
                isZh()
                  ? "插件来源与 Composio 设置"
                  : uiText("openPluginSettings")
              }
              onPress={props.onSettings}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                width: control.sm,
                height: control.sm,
                borderRadius: radius.md,
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <KubaiIcon name="settings" sm />
            </View>

            <View
              testID="next-plugins-refresh-btn"
              role="button"
              focusable
              accessibilityLabel={isZh() ? "刷新目录" : "Refresh catalog"}
              onPress={() => void loadCatalog()}
              hoverStyle={{ backgroundColor: c().selected }}
              focusVisibleStyle={focusRing(c())}
              style={{
                width: control.sm,
                height: control.sm,
                borderRadius: radius.md,
                alignItems: "center",
                justifyContent: "center",
                opacity: marketLoading() ? opacity.disabled : 1,
                cursor: "pointer",
              }}
            >
              <KubaiIcon name="refresh" sm />
            </View>
          </View>
        </View>
      </If>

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
              if (props.onOpenInstalled) props.onOpenInstalled(name);
              else internalScene.set("local");
            }}
            onSettings={props.onSettings}
          />
        }
      >
        <InstalledScene
          selectedName={selectedPlugin()}
          onSelect={selectedPlugin.set}
          onOpenMarket={() => {
            if (props.onOpenMarket) props.onOpenMarket();
            else internalScene.set("market");
          }}
          onAddGit={() => addOpen.set(true)}
          onRefresh={() => void refreshInstalled()}
          refreshing={installedRefreshing()}
          onImportAgent={props.onImportAgent}
        />
      </If>

      <If when={addOpen()}>
        <AddPluginModal onClose={() => addOpen.set(false)} />
      </If>
    </View>
  );
}
