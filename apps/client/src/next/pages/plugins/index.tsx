import type {
  PluginBundledAgentView,
  PluginToolkitView,
  PluginView,
} from "@eta/client-contracts";
import { cleanup, effect, signal, untracked, View, windowSize } from "nsh";
import { Input } from "nsh/base";
import { pluginsApi } from "../../../api/domains/plugins";
import { useSubmit } from "../../../api/use-submit";
import { formatLocale, uiText, useText } from "../../../i18n";
import { follow, useHost } from "../../../services/host";
import { registerBackHandler } from "../../../shared/back-handler";
import {
  NEXT_DESKTOP_WIDTH,
  NEXT_PHONE_WIDTH,
} from "../../../shared/next-responsive";
import {
  buildMarketShelfItems,
  marketCatalogDiagnostics,
  oldestCatalogUpdate,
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
import { useMarketCatalog } from "../../../shared/use-market-catalog";
import {
  KubaiIcon,
  Modal,
  NextChromeText,
  NextPopover,
  NextScroll,
  NextText,
  SegControl,
} from "../../ui";
import { AddPluginModal } from "./add-plugin-modal";
import { InstalledScene } from "./installed-scene";
import { MARKET_MAX_WIDTH, MarketScene } from "./market-scene";
import { clearNextLogoCache } from "./plugin-logo";
import { NextSkillsScene } from "./skills-scene";

type PluginScene = "local" | "market" | "skills";

// design-value: prototype v4 flush 44px header and 240px/180px Market search width
const headerHeight = 44;
const marketSearchWidth = 240;
const tabletSearchWidth = 180;
const moreMenuMinWidth = 180; // design-value: compact overflow popover width
const skippedModalWidth = 480; // design-value: skipped catalog entries dialog width
const skippedScrollMaxHeight = 320; // design-value: inner scroll height for skipped entries list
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
  const isTablet = () => {
    const w = windowSize().width;
    return w >= NEXT_PHONE_WIDTH && w < NEXT_DESKTOP_WIDTH;
  };

  follow(() => "plugins");

  const internalScene = signal<PluginScene>(
    props.mode ?? props.initialScene ?? "local",
  );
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

  const marketError = signal<unknown>(undefined);
  const market = useMarketCatalog({
    report: marketError.set,
    cleared: () => clearNextLogoCache(host),
  });
  const rechecking = useSubmit(pluginsApi.mutations.recheck, {
    errorPolicy: "banner",
  });
  const addOpen = signal(false);
  const marketMoreOpen = signal(false);
  const skippedModalOpen = signal(false);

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

  const diagnostics = () => marketCatalogDiagnostics(market.catalog());
  const updatedAt = () => oldestCatalogUpdate(market.catalog());
  const marketTotalCount = () => buildMarketShelfItems(market.catalog()).length;

  effect(() => {
    host.subscriptionWire();
    if (scene() !== "market") return;
    untracked(() => void market.load());
  });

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

  const marketSearchBox = (fullWidth: boolean) => (
    <View
      style={{
        ...row,
        width: fullWidth
          ? "100%"
          : isTablet()
            ? tabletSearchWidth
            : marketSearchWidth,
        height: fullWidth ? control.touch : control.md,
        paddingHorizontal: fullWidth ? space[12] : space[8],
        borderRadius: radius.lg,
        ...nextElevation(c()).surfaceStyle,
        gap: fullWidth ? space[8] : space[4],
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
        placeholder={isZh() ? "搜索插件…" : "Search plugins…"}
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
          accessibilityLabel={isZh() ? "清空搜索" : "Clear search"}
          onPress={() => setMarketSearch("")}
          style={{
            paddingHorizontal: fullWidth ? space[4] : space[2],
            cursor: "pointer",
          }}
        >
          <NextChromeText>
            <NextText variant={fullWidth ? "small" : "caption"} tone="muted">
              ×
            </NextText>
          </NextChromeText>
        </View>
      </If>
    </View>
  );

  return (
    <View
      testID={scene() === "market" ? "next-market-page" : "next-plugins-page"}
      style={{ ...grow, backgroundColor: c().canvas }}
    >
      {/* Flush 44px Market Header: title + search + ⋯ menu (secondary actions tucked cleanly) */}
      <If when={scene() === "market"}>
        <View
          style={{
            backgroundColor: c().canvas,
            flexShrink: 0,
          }}
        >
          <View
            style={{
              width: "100%",
              maxWidth:
                MARKET_MAX_WIDTH +
                (isPhone() ? space[24] : isTablet() ? space[32] : space[48]),
              alignSelf: "center",
              paddingHorizontal: isPhone()
                ? space[12]
                : isTablet()
                  ? space[16]
                  : space[24],
              paddingBottom: isPhone() ? space[8] : 0,
              gap: isPhone() ? space[8] : 0,
            }}
          >
            <View
              style={{
                ...row,
                height: isPhone() ? control.touch : headerHeight,
                justifyContent: "space-between",
                gap: space[12],
              }}
            >
              <View style={{ ...row, gap: space[8], minWidth: 0 }}>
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
                    <NextChromeText>
                      <KubaiIcon name="back" sm />
                      <NextText variant="caption" weight={weight.medium}>
                        {uiText("backToNewAgent")}
                      </NextText>
                    </NextChromeText>
                  </View>
                </If>
                <NextText
                  variant={isPhone() ? "title" : "body"}
                  weight={isPhone() ? weight.bold : weight.strong}
                  tracking="tight"
                >
                  {text("market")}
                </NextText>
                <If when={marketTotalCount() > 0}>
                  <View
                    style={{
                      paddingHorizontal: space[8],
                      paddingVertical: space[2],
                      borderRadius: radius.md,
                      backgroundColor: nextElevation(c()).recessed,
                      borderWidth: border.hair,
                      borderColor: c().border,
                    }}
                  >
                    <NextText
                      variant="caption"
                      tone="muted"
                      weight={weight.medium}
                      mono
                      tabular
                    >
                      {String(marketTotalCount())}
                    </NextText>
                  </View>
                </If>
              </View>

              <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                <If when={!isPhone()}>{marketSearchBox(false)}</If>

                <NextPopover
                  open={marketMoreOpen()}
                  onOpenChange={marketMoreOpen.set}
                  placement="bottom"
                  align="end"
                  popupStyle={{
                    minWidth: moreMenuMinWidth,
                    padding: space[4],
                  }}
                  trigger={
                    <View
                      testID="next-market-more-btn"
                      role="button"
                      focusable
                      accessibilityLabel={isZh() ? "更多操作" : "More actions"}
                      accessibilityState={{ expanded: marketMoreOpen() }}
                      onPress={() => marketMoreOpen.update((v) => !v)}
                      hoverStyle={{ backgroundColor: c().selectedSoft }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        width: isPhone() ? control.lg : control.md,
                        height: isPhone() ? control.lg : control.md,
                        borderRadius: radius.md,
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                      }}
                    >
                      <KubaiIcon name="more" sm />
                    </View>
                  }
                >
                  <View style={{ gap: space[2] }}>
                    <View
                      testID="next-plugins-refresh-btn"
                      role="button"
                      focusable
                      accessibilityLabel={
                        isZh() ? "刷新目录" : "Refresh catalog"
                      }
                      onPress={() => {
                        marketMoreOpen.set(false);
                        void market.load();
                      }}
                      hoverStyle={{ backgroundColor: c().selected }}
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        ...row,
                        height: control.md,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        gap: space[8],
                        opacity: market.loading() ? opacity.disabled : 1,
                        cursor: "pointer",
                      }}
                    >
                      <NextChromeText>
                        <KubaiIcon name="refresh" sm tone="muted" />
                        <NextText variant="small">
                          {isZh() ? "刷新目录" : "Refresh catalog"}
                        </NextText>
                      </NextChromeText>
                    </View>

                    <If when={diagnostics().skipped.length > 0}>
                      <View
                        testID="next-market-skipped-btn"
                        role="button"
                        focusable
                        accessibilityLabel={
                          isZh()
                            ? "查看已跳过项"
                            : "View skipped catalog entries"
                        }
                        onPress={() => {
                          marketMoreOpen.set(false);
                          skippedModalOpen.set(true);
                        }}
                        hoverStyle={{ backgroundColor: c().selected }}
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          ...row,
                          height: control.md,
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          justifyContent: "space-between",
                          gap: space[8],
                          cursor: "pointer",
                        }}
                      >
                        <NextChromeText>
                          <View style={{ ...row, gap: space[8] }}>
                            <KubaiIcon name="sliders" sm tone="muted" />
                            <NextText variant="small">
                              {isZh() ? "已跳过项" : "Skipped entries"}
                            </NextText>
                          </View>
                          <NextText variant="caption" tone="faint" mono tabular>
                            {String(diagnostics().skipped.length)}
                          </NextText>
                        </NextChromeText>
                      </View>
                    </If>

                    <If when={updatedAt()}>
                      <View
                        testID="next-market-clear-cache"
                        role="button"
                        focusable
                        accessibilityLabel={uiText("marketClearCache")}
                        onPress={() => {
                          marketMoreOpen.set(false);
                          void market.clearCache();
                        }}
                        hoverStyle={{ backgroundColor: c().selected }}
                        focusVisibleStyle={focusRing(c(), "inset")}
                        style={{
                          ...row,
                          height: control.md,
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          gap: space[8],
                          cursor: "pointer",
                        }}
                      >
                        <NextChromeText>
                          <KubaiIcon name="archive" sm tone="muted" />
                          <NextText variant="small">
                            {uiText("marketClearCache")}
                          </NextText>
                        </NextChromeText>
                      </View>
                    </If>

                    <View
                      style={{
                        height: border.hair,
                        backgroundColor: c().border,
                        marginVertical: space[2],
                      }}
                    />

                    <View
                      testID="next-plugins-settings-btn"
                      role="button"
                      focusable
                      accessibilityLabel={uiText("openPluginSettings")}
                      onPress={() => {
                        marketMoreOpen.set(false);
                        props.onSettings();
                      }}
                      hoverStyle={{ backgroundColor: c().selected }}
                      focusVisibleStyle={focusRing(c(), "inset")}
                      style={{
                        ...row,
                        height: control.md,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        gap: space[8],
                        cursor: "pointer",
                      }}
                    >
                      <NextChromeText>
                        <KubaiIcon name="settings" sm tone="muted" />
                        <NextText variant="small">
                          {isZh() ? "来源设置" : "Source settings"}
                        </NextText>
                      </NextChromeText>
                    </View>
                  </View>
                </NextPopover>
              </View>
            </View>

            <If when={isPhone()}>{marketSearchBox(true)}</If>
          </View>
        </View>
      </If>

      <If
        when={scene() !== "market"}
        else={
          <MarketScene
            catalog={market.catalog()}
            loading={market.loading()}
            error={marketError()}
            query={marketQuery()}
            onReload={market.load}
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
              onManageSources={props.onSettings}
              onRefresh={() => void rechecking.run({})}
              refreshing={rechecking.pending()}
              onOpenSkill={(pluginName, skillName) => {
                deepLinkSkill.set({ name: skillName, pluginName });
                internalScene.set("skills");
              }}
              onImportAgent={props.onImportAgent}
              railLeading={railSceneSeg()}
              showAddLabel={isTablet()}
            />
          )}
        </View>
      </If>

      <If when={skippedModalOpen()}>
        <Modal
          testID="next-market-skipped-modal"
          title={isZh() ? "已跳过的目录条目" : "Skipped catalog entries"}
          subtitle={
            updatedAt()
              ? isZh()
                ? `目录更新于 ${updatedAt()}`
                : `Catalog updated ${updatedAt()}`
              : undefined
          }
          subtitleMono
          width={skippedModalWidth}
          onClose={() => skippedModalOpen.set(false)}
          footer={
            <View
              style={{
                ...row,
                flex: 1,
                justifyContent: "flex-end",
              }}
            >
              <View
                role="button"
                focusable
                accessibilityLabel={uiText("close")}
                onPress={() => skippedModalOpen.set(false)}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  height: control.md,
                  paddingHorizontal: space[12],
                  borderRadius: radius.md,
                  ...nextElevation(c()).surfaceStyle,
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <NextChromeText>
                  <NextText variant="small" weight={weight.medium}>
                    {uiText("close")}
                  </NextText>
                </NextChromeText>
              </View>
            </View>
          }
        >
          <NextScroll
            style={{ maxHeight: skippedScrollMaxHeight }}
            scrollbar={false}
          >
            <View style={{ gap: space[8] }}>
              <Each
                of={diagnostics().skipped}
                key={(s) => `${s.from}:${s.index}`}
              >
                {(item, idx) => (
                  <View
                    style={{
                      paddingTop: idx() > 0 ? space[8] : 0,
                      borderTopWidth: idx() > 0 ? border.hair : 0,
                      borderColor: c().border,
                      gap: space[2],
                    }}
                  >
                    <NextText variant="caption" weight={weight.strong} mono>
                      {`${item().name ?? `#${item().index}`} · ${item().from}`}
                    </NextText>
                    <NextText variant="caption" tone="muted">
                      {item().reason}
                    </NextText>
                  </View>
                )}
              </Each>
            </View>
          </NextScroll>
        </Modal>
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
