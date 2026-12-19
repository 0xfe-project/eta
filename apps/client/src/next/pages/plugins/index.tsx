import type {
  MarketCatalog,
  PluginBundledAgentView,
  PluginToolkitView,
  PluginView,
} from "@eta/client-contracts";
import { cleanup, effect, signal, untracked, View, windowSize } from "nsh";
import { Input } from "nsh/base";
import { formatLocale, uiText, useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { registerBackHandler } from "../../../shared/back-handler";
import {
  clearClientMarketCache,
  getCachedMarketCatalog,
  onClientMarketCacheClear,
  setCachedMarketCatalog,
} from "../../../shared/market-cache";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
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
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, NextText, SegControl } from "../../ui";
import { AddPluginModal } from "./add-plugin-modal";
import { InstalledScene } from "./installed-scene";
import { MarketScene } from "./market-scene";
import { clearNextLogoCache } from "./plugin-logo";
import { NextSkillsScene } from "./skills-scene";

type PluginScene = "local" | "market" | "skills";

// design-value: #1152 flush 44px header, 28px x 280px debounced Market search
const headerHeight = 44;
const marketSearchWidth = 280;
const marketMaxWidth = 1120;
const SEARCH_DEBOUNCE_MS = 175;

export function PluginsPage(props: {
  mode?: PluginScene;
  onSettings: () => void;
  onOpenMarket?: () => void;
  onOpenInstalled?: (name: string) => void;
  initialScene?: PluginScene;
  initialPlugin?: string;
  /** Shown over the market only: the way back to the new-agent form that opened it. */
  onReturnToNewAgent?: () => void;
  onImportAgent?: (pluginName: string, agent: PluginBundledAgentView) => void;
}) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const type = textFaces();
  const isZh = () => formatLocale().startsWith("zh");
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;

  follow(() => "plugins");

  const internalScene = signal<PluginScene>(
    props.mode ?? props.initialScene ?? "local",
  );
  // Market stays its own full-width App Sidebar route; Plugins switches Installed / Skills inside the 312px rail.
  const scene = () => (props.mode === "market" ? "market" : internalScene());
  registerBackHandler({
    priority: "detail",
    enabled: () => scene() === "market" && Boolean(props.onReturnToNewAgent),
    onBack: () => {
      props.onReturnToNewAgent?.();
      return true;
    },
  });
  const selectedPlugin = signal(props.initialPlugin ?? "");
  const skillsCount = signal<number | undefined>(undefined);
  const deepLinkSkill = signal<
    { name: string; pluginName?: string } | undefined
  >(undefined);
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

  // 175ms debounced Market search with immediate clear
  const marketQueryInput = signal("");
  const marketQuery = signal("");
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(searchTimer));
  function setMarketSearch(next: string) {
    marketQueryInput.set(next);
    clearTimeout(searchTimer);
    if (next === "") {
      marketQuery.set("");
      return;
    }
    searchTimer = setTimeout(() => {
      marketQuery.set(next);
    }, SEARCH_DEBOUNCE_MS);
  }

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

  // Unified Installed count = local/git plugins + connected Composio toolkits
  const composioCount = () =>
    (host.section<PluginToolkitView[]>("plugins", "toolkits") ?? []).filter(
      (one) => one.provider === "composio",
    ).length;
  const installedCount = () =>
    host.list<PluginView>("plugins").length + composioCount();
  const pluginSkillCount = () =>
    host
      .list<PluginView>("plugins")
      .reduce((sum, pl) => sum + (pl.skills?.length ?? 0), 0);
  const displayedSkillCount = () => skillsCount() ?? pluginSkillCount();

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

  const sceneOptions = () =>
    [
      {
        value: "local" as const,
        label: uiText("skillInstalledTab"),
        meta: String(installedCount()),
      },
      {
        value: "skills" as const,
        label: uiText("skillsTab"),
        meta: String(displayedSkillCount()),
      },
    ] as const;

  const railSceneSeg = () => (
    <SegControl
      testID="next-plugins-scene-seg"
      value={scene() === "skills" ? "skills" : "local"}
      options={sceneOptions()}
      onChange={(next) => {
        if (next === "local") deepLinkSkill.set(undefined);
        internalScene.set(next);
      }}
    />
  );

  const railHeader = () => (
    <View
      style={{
        ...row,
        height: headerHeight,
        paddingHorizontal: space[12],
        justifyContent: "space-between",
        alignItems: "center",
        gap: space[8],
        flexShrink: 0,
      }}
    >
      <View style={{ ...row, minWidth: 0, flexShrink: 1 }}>
        {railSceneSeg()}
      </View>
      <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
        <View
          testID="next-plugins-add-git-btn"
          role="button"
          focusable
          accessibilityLabel={uiText("addFromGit")}
          onPress={() => addOpen.set(true)}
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
          <KubaiIcon name="plus" sm tone="muted" />
        </View>
        <View
          testID="next-plugins-refresh-btn"
          role="button"
          focusable
          accessibilityLabel={isZh() ? "重新检查插件" : "Recheck plugins"}
          onPress={() => void refreshInstalled()}
          hoverStyle={{ backgroundColor: c().selected }}
          focusVisibleStyle={focusRing(c())}
          style={{
            width: control.sm,
            height: control.sm,
            borderRadius: radius.md,
            alignItems: "center",
            justifyContent: "center",
            opacity: installedRefreshing() ? opacity.disabled : 1,
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="refresh" sm tone="muted" />
        </View>
      </View>
    </View>
  );

  return (
    <View
      testID={scene() === "market" ? "next-market-page" : "next-plugins-page"}
      style={{ ...grow, backgroundColor: c().canvas }}
    >
      {/* Flush 44px Market Header */}
      <If when={scene() === "market"}>
        <View
          style={{
            backgroundColor: c().canvas,
            borderBottomWidth: border.hair,
            borderColor: c().border,
            flexShrink: 0,
          }}
        >
          <View
            style={{
              width: "100%",
              maxWidth: marketMaxWidth,
              alignSelf: "center",
              paddingHorizontal: isPhone() ? space[12] : space[24],
              paddingBottom: isPhone() ? space[8] : 0,
              gap: isPhone() ? space[8] : 0,
            }}
          >
            <View
              style={{
                ...row,
                height: isPhone() ? control.touch : headerHeight,
                justifyContent: "space-between",
                gap: space[8],
              }}
            >
              <View style={{ ...row, gap: space[8], minWidth: 0 }}>
                <NextText
                  variant={isPhone() ? "title" : "body"}
                  weight={isPhone() ? weight.bold : weight.strong}
                  tracking="tight"
                >
                  {text("market")}
                </NextText>
                <If when={marketCount() > 0}>
                  <NextText variant="caption" tone="faint" mono tabular>
                    {String(marketCount())}
                  </NextText>
                </If>
              </View>

              <View style={{ ...row, gap: isPhone() ? space[4] : space[8] }}>
                <If when={props.onReturnToNewAgent}>
                  <View
                    testID="next-market-return-new-agent"
                    role="button"
                    focusable
                    accessibilityLabel={uiText("backToNewAgent")}
                    onPress={props.onReturnToNewAgent}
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
                    <KubaiIcon name="back" sm />
                    <NextText variant="caption" weight={weight.medium}>
                      {uiText("backToNewAgent")}
                    </NextText>
                  </View>
                </If>

                <If when={!isPhone()}>
                  <View
                    style={{
                      ...row,
                      width: marketSearchWidth,
                      height: control.md,
                      paddingHorizontal: space[8],
                      borderRadius: radius.lg,
                      ...nextElevation(c()).surfaceStyle,
                      gap: space[4],
                    }}
                  >
                    <KubaiIcon name="search" sm tone="muted" />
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
                      value={marketQueryInput()}
                      onChange={({ value }) => setMarketSearch(value)}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        ...textStyle(type("small")),
                        fontFamily: nextSansFont,
                        color: c().ink,
                        placeholderColor: c().faint,
                        caretColor: c().ink,
                      }}
                    />
                    <If when={marketQueryInput()}>
                      <View
                        testID="next-market-search-clear"
                        role="button"
                        focusable
                        accessibilityLabel={
                          isZh() ? "清空搜索" : "Clear search"
                        }
                        onPress={() => setMarketSearch("")}
                        style={{
                          paddingHorizontal: space[2],
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="caption" tone="muted">
                          ×
                        </NextText>
                      </View>
                    </If>
                  </View>
                </If>

                <If when={!isPhone() && props.onOpenInstalled}>
                  <View
                    testID="next-market-installed-jump"
                    role="button"
                    focusable
                    accessibilityLabel={
                      isZh() ? "查看已安装插件" : "Open installed plugins"
                    }
                    onPress={() => props.onOpenInstalled?.("")}
                    hoverStyle={{ backgroundColor: c().selectedSoft }}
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
                    <NextText
                      variant="caption"
                      tone="mutedInk"
                      weight={weight.medium}
                    >
                      {isZh() ? "已安装" : "Installed"}
                    </NextText>
                    <NextText variant="caption" tone="faint" mono tabular>
                      {String(installedCount())}
                    </NextText>
                  </View>
                </If>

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
                    width: isPhone() ? control.lg : undefined,
                    height: isPhone() ? control.lg : control.sm,
                    paddingHorizontal: isPhone() ? 0 : space[8],
                    borderRadius: radius.md,
                    alignItems: "center",
                    justifyContent: "center",
                    gap: space[4],
                    cursor: "pointer",
                  }}
                >
                  <KubaiIcon name="plus" sm />
                  <If when={!isPhone()}>
                    <NextText variant="caption" weight={weight.medium}>
                      {uiText("addFromGit")}
                    </NextText>
                  </If>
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
                    ...row,
                    width: isPhone() ? control.lg : undefined,
                    height: isPhone() ? control.lg : control.sm,
                    paddingHorizontal: isPhone() ? 0 : space[8],
                    borderRadius: radius.md,
                    alignItems: "center",
                    justifyContent: "center",
                    gap: space[4],
                    cursor: "pointer",
                  }}
                >
                  <KubaiIcon name="settings" sm />
                  <If when={!isPhone()}>
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.medium}
                    >
                      {isZh() ? "来源" : "Sources"}
                    </NextText>
                  </If>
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
                    width: isPhone() ? control.lg : control.sm,
                    height: isPhone() ? control.lg : control.sm,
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

            <If when={isPhone()}>
              <View
                style={{
                  ...row,
                  height: control.touch,
                  paddingHorizontal: space[12],
                  borderRadius: radius.lg,
                  borderCurve: "continuous",
                  ...nextElevation(c()).surfaceStyle,
                  gap: space[8],
                }}
              >
                <KubaiIcon name="search" sm tone="muted" />
                <Input
                  testID="next-market-search"
                  accessibilityLabel={
                    isZh()
                      ? "搜索名称、简介、作者或来源"
                      : "Search name, description, author, or source"
                  }
                  placeholder={
                    isZh()
                      ? "搜索插件、作者或来源…"
                      : "Search plugins, author, source…"
                  }
                  value={marketQueryInput()}
                  onChange={({ value }) => setMarketSearch(value)}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    ...textStyle(type("small")),
                    fontFamily: nextSansFont,
                    color: c().ink,
                    placeholderColor: c().faint,
                    caretColor: c().ink,
                  }}
                />
                <If when={marketQueryInput()}>
                  <View
                    role="button"
                    focusable
                    onPress={() => setMarketSearch("")}
                    style={{ paddingHorizontal: space[4], cursor: "pointer" }}
                  >
                    <NextText variant="small" tone="muted">
                      ×
                    </NextText>
                  </View>
                </If>
              </View>
            </If>
          </View>
        </View>
      </If>

      <If
        when={scene() !== "market"}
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
        <View style={grow}>
          {scene() === "skills" ? (
            <NextSkillsScene
              headerLeading={railSceneSeg()}
              initialSkill={deepLinkSkill()}
              onCountChange={skillsCount.set}
              onOpenPlugin={(pluginName) => {
                deepLinkSkill.set(undefined);
                selectedPlugin.set(pluginName);
                internalScene.set("local");
              }}
            />
          ) : (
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
              onOpenSkill={(pluginName, skillName) => {
                deepLinkSkill.set({ name: skillName, pluginName });
                internalScene.set("skills");
              }}
              onImportAgent={props.onImportAgent}
              railHeader={railHeader()}
            />
          )}
        </View>
      </If>

      <If when={addOpen()}>
        <AddPluginModal
          onClose={() => addOpen.set(false)}
          onInstalled={(name) => {
            selectedPlugin.set(name);
            if (scene() === "market" && props.onOpenInstalled) {
              props.onOpenInstalled(name);
            } else {
              internalScene.set("local");
            }
          }}
        />
      </If>
    </View>
  );
}
