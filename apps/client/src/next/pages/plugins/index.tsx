import type {
  MarketCatalog,
  PluginBundledAgentView,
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
  // The workspace pins market to its own page; the plugins page switches local/skills in place.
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
  const skillsCount = signal<number | undefined>(undefined);
  const deepLinkSkill = signal<
    { name: string; pluginName?: string } | undefined
  >(undefined);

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

  return (
    <View
      testID={scene() === "market" ? "next-market-page" : "next-plugins-page"}
      style={{ ...grow, backgroundColor: c().canvas }}
    >
      {/* Market Header — Apple App Store 2-row header on phone, unified 44px bar on desktop */}
      <If when={scene() === "market"}>
        <View
          style={{
            backgroundColor: c().canvas,
            flexShrink: 0,
            paddingHorizontal: isPhone() ? space[12] : space[16],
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
                  width: isPhone() ? control.lg : control.sm,
                  height: isPhone() ? control.lg : control.sm,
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
        <View style={{ ...grow }}>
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
              headerLeading={railSceneSeg()}
              selectedName={selectedPlugin()}
              onSelect={selectedPlugin.set}
              onOpenMarket={() => {
                if (props.onOpenMarket) props.onOpenMarket();
                else internalScene.set("market");
              }}
              onOpenSkill={(pluginName, skillName) => {
                deepLinkSkill.set({ name: skillName, pluginName });
                internalScene.set("skills");
              }}
              onAddGit={() => addOpen.set(true)}
              onRefresh={() => void refreshInstalled()}
              refreshing={installedRefreshing()}
              onImportAgent={props.onImportAgent}
            />
          )}
        </View>
      </If>

      <If when={addOpen()}>
        <AddPluginModal onClose={() => addOpen.set(false)} />
      </If>
    </View>
  );
}
