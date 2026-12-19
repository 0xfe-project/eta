import type {
  ComposioToolkit,
  MarketCatalog,
  MarketEntry,
  MarketPreview,
  PluginResults,
  PluginView,
} from "@eta/client-contracts";
import type { MarketStatusFilter } from "../../../shared/plugins-logic";
import type { MarketPreviewTarget } from "./market-preview-modal";
import type { NextLogoAsk } from "./plugin-logo";
import {
  cleanup,
  effect,
  lifecycle,
  signal,
  untracked,
  View,
  windowSize,
} from "nsh";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { openExternalLink } from "../../../shared/browsers";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { settled } from "../../../shared/pending";
import {
  buildMarketShelfItems,
  collectMarketCategories,
  collectMarketSourceNames,
  composioAddErrorText,
  composioAuthLabel,
  filterMarketShelfItems,
  installedPluginStateMeta,
  linkAndOpenComposio,
  marketCatalogDiagnostics,
  messageOfError,
  oldestCatalogUpdate,
} from "../../../shared/plugins-logic";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  nextShadowFor,
  row,
} from "../../../shared/theme";
import {
  border,
  control,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { chunkRows } from "../../../shared/usage-format";
import {
  KubaiIcon,
  Modal,
  NextCardSkeleton,
  NextEmptyState,
  NextPopover,
  NextScroll,
  NextStatusBanner,
  NextText,
} from "../../ui";
import { MarketPreviewModal } from "./market-preview-modal";
import { NextPluginLogo, primeNextLogos } from "./plugin-logo";

// design-value: #1152 Market shelf is 1120px max-width with 3-column calm el.cardStyle tiles
const marketMaxWidth = 1120;
const shelfColumns = 3;
const tabletShelfBreakpoint = 960;
const tabletShelfColumns = 2;
const phoneShelfColumns = 1;
const logoSize = 32;
const initialLimit = 48;
const confirmModalWidth = 432;
const categoryPopoverMinWidth = 180; // design-value: compact category facet dropdown width
const popoverMaxHeight = 280; // design-value: scrollable popover list cap
const categoryScrollMaxHeight = 260; // design-value: inner scroll height for category popover
const skippedPopoverWidth = 340; // design-value: skipped diagnostics popover width
const skippedScrollMaxHeight = 240; // design-value: inner scroll height for skipped popover
const POLL_MS = 3000;
const POLL_LIMIT = 60;

export function MarketScene(props: {
  catalog: MarketCatalog | undefined;
  loading: boolean;
  error?: unknown;
  query: string;
  onReload: () => Promise<void>;
  onClearCache: () => Promise<void>;
  onOpenInstalled: (name: string) => void;
  onSettings: () => void;
}) {
  const host = useHost();
  const c = colors();
  const isZh = () => formatLocale().startsWith("zh");
  const marketSettled = settled(() => !props.loading);
  const shadowSet = () => nextShadowFor(c());

  const sourceFilter = signal<string>("__all__");
  const statusFilter = signal<MarketStatusFilter>("all");
  const categoryFilter = signal<string>("__all__");
  const categoryMenuOpen = signal(false);
  const skippedMenuOpen = signal(false);
  const limit = signal(initialLimit);
  const connected = signal<string[]>([]);
  const added = signal<string[]>([]);
  const previewTarget = signal<MarketPreviewTarget | undefined>(undefined);
  const previewData = signal<MarketPreview | undefined>(undefined);
  const previewLoading = signal(false);
  const previewError = signal("");
  const actionError = signal("");
  const installedModalName = signal("");
  const busy = signal(false);
  const disconnectingToolkit = signal<ComposioToolkit | undefined>(undefined);

  const installedPlugins = () => host.list<PluginView>("plugins");
  const installedByName = (name: string) =>
    installedPlugins().find((p) => p.name === name);
  const isConnected = (slug: string) => connected().includes(slug);
  const isAdded = (slug: string) => added().includes(slug);

  effect(() => {
    void props.query;
    untracked(() => limit.set(initialLimit));
  });

  async function refreshComposioState() {
    const [conn, add] = await Promise.all([
      host
        .call<PluginResults["composioConnected"]>(
          "plugins",
          "composioConnected",
          {},
          { silent: true },
        )
        .catch(() => undefined),
      host
        .call<PluginResults["composioAdded"]>(
          "plugins",
          "composioAdded",
          {},
          { silent: true },
        )
        .catch(() => undefined),
    ]);
    if (conn && Array.isArray(conn.slugs)) {
      if (conn.status === "ready") connected.set(conn.slugs);
      else if (conn.status !== "error") connected.set([]);
    }
    if (add && Array.isArray(add.slugs)) added.set(add.slugs);
  }

  // OAuth browser return polling for Composio
  const waitingSlug = signal("");
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let polling = false;
  function stopWaiting() {
    clearInterval(pollTimer);
    pollTimer = undefined;
    waitingSlug.set("");
  }
  async function checkWaiting() {
    const slug = waitingSlug();
    if (!slug || polling) return;
    polling = true;
    try {
      await refreshComposioState();
    } finally {
      polling = false;
    }
    if (waitingSlug() === slug && isConnected(slug)) stopWaiting();
  }
  function startWaiting(slug: string) {
    stopWaiting();
    waitingSlug.set(slug);
    let attempts = 0;
    pollTimer = setInterval(() => {
      if (++attempts > POLL_LIMIT) stopWaiting();
      else void checkWaiting();
    }, POLL_MS);
  }
  cleanup(() => clearInterval(pollTimer));

  effect(() => {
    if (lifecycle() !== "active" || waitingSlug() === "") return;
    untracked(() => void checkWaiting());
  });

  let askedComposio = false;
  effect(() => {
    const hasToolkits = (props.catalog?.sources ?? []).some(
      (s) => (s.toolkits?.length ?? 0) > 0,
    );
    if (hasToolkits && !askedComposio) {
      askedComposio = true;
      untracked(() => void refreshComposioState());
    }
  });

  // Load MarketPreview when a Git MarketEntry is opened; refresh Composio state when a toolkit is opened
  effect(() => {
    const target = previewTarget();
    untracked(() => {
      previewData.set(undefined);
      previewError.set("");
      actionError.set("");
      installedModalName.set("");
      if (!target) {
        previewLoading.set(false);
        return;
      }
      if (target.kind === "composio") {
        previewLoading.set(false);
        void refreshComposioState();
        return;
      }
      if (target.entry.unsupported !== null) {
        previewLoading.set(false);
        return;
      }
      const entry = target.entry;
      previewLoading.set(true);
      void host
        .call<MarketPreview>("plugins", "marketPreview", {
          name: entry.name,
          source: entry.source,
        })
        .then((res) => {
          if (
            previewTarget()?.kind === "git" &&
            (previewTarget() as { kind: "git"; entry: MarketEntry }).entry
              .name === entry.name
          ) {
            previewData.set(res);
          }
        })
        .catch((err: unknown) => {
          previewError.set(messageOfError(err));
        })
        .finally(() => {
          previewLoading.set(false);
        });
    });
  });

  async function connectComposio(toolkit: ComposioToolkit) {
    if (busy()) return;
    busy.set(true);
    actionError.set("");
    try {
      await linkAndOpenComposio(host, openExternalLink, toolkit.slug);
      if (!isConnected(toolkit.slug)) startWaiting(toolkit.slug);
      void refreshComposioState();
    } catch (err) {
      actionError.set(messageOfError(err));
    } finally {
      busy.set(false);
    }
  }

  async function confirmDisconnectComposio(toolkit: ComposioToolkit) {
    if (busy()) return;
    busy.set(true);
    actionError.set("");
    try {
      const done = await host.call<PluginResults["composioDisconnect"]>(
        "plugins",
        "composioDisconnect",
        { slug: toolkit.slug },
      );
      if (done.status === "ready") {
        connected.update((all) => all.filter((s) => s !== toolkit.slug));
        disconnectingToolkit.set(undefined);
        previewTarget.set(undefined);
        void refreshComposioState();
      } else {
        actionError.set(uiText("composioDisconnectFailed"));
      }
    } catch (err) {
      actionError.set(messageOfError(err));
    } finally {
      busy.set(false);
    }
  }

  async function addComposio(toolkit: ComposioToolkit) {
    if (busy()) return;
    busy.set(true);
    actionError.set("");
    try {
      const done = await host.call<PluginResults["composioAdd"]>(
        "plugins",
        "composioAdd",
        { slug: toolkit.slug },
      );
      if (done.status === "ready") {
        added.update((all) =>
          all.includes(toolkit.slug) ? all : [...all, toolkit.slug],
        );
      } else {
        actionError.set(composioAddErrorText(done.status));
      }
    } catch (err) {
      actionError.set(messageOfError(err));
    } finally {
      busy.set(false);
    }
  }

  async function removeComposio(toolkit: ComposioToolkit) {
    if (busy()) return;
    busy.set(true);
    actionError.set("");
    try {
      await host.call<PluginResults["composioRemove"]>(
        "plugins",
        "composioRemove",
        { slug: toolkit.slug },
      );
      added.update((all) => all.filter((s) => s !== toolkit.slug));
      previewTarget.set(undefined);
    } catch (err) {
      actionError.set(messageOfError(err));
    } finally {
      busy.set(false);
    }
  }

  async function installGit(entry: MarketEntry) {
    if (busy()) return;
    busy.set(true);
    actionError.set("");
    try {
      const shown =
        previewData() ??
        (await host.call<MarketPreview>("plugins", "marketPreview", {
          name: entry.name,
          source: entry.source,
        }));
      const res = await host.call<{ name?: string }>(
        "plugins",
        "marketInstall",
        {
          name: shown.name,
          source: entry.source,
          sha: shown.sha,
        },
      );
      const addedName = res?.name || shown.manifestName || shown.name;
      const needsConfig =
        shown.fields.some((f) => f.required) ||
        shown.servers.some((s) => (s.missingEnv?.length ?? 0) > 0);
      await props.onReload();
      if (needsConfig && addedName) {
        installedModalName.set(addedName);
      } else {
        previewTarget.set(undefined);
      }
    } catch (err) {
      actionError.set(messageOfError(err));
    } finally {
      busy.set(false);
    }
  }

  const sourceNames = () => collectMarketSourceNames(props.catalog);
  const categories = () => collectMarketCategories(props.catalog);
  const updatedAt = () => oldestCatalogUpdate(props.catalog);
  const diagnostics = () => marketCatalogDiagnostics(props.catalog);

  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const activeColumns = () =>
    windowSize().width < NEXT_PHONE_WIDTH
      ? phoneShelfColumns
      : windowSize().width < tabletShelfBreakpoint
        ? tabletShelfColumns
        : shelfColumns;
  const allItems = () => buildMarketShelfItems(props.catalog);
  const filteredItems = () =>
    filterMarketShelfItems(allItems(), sourceFilter(), props.query, {
      statusFilter: statusFilter(),
      categoryFilter: categoryFilter(),
      installedPlugins: installedPlugins(),
      composioConnected: connected(),
      composioAdded: added(),
    });
  const visibleItems = () => filteredItems().slice(0, limit());
  const rows = () => chunkRows(visibleItems(), activeColumns());

  effect(() => {
    const items = visibleItems();
    const asks: NextLogoAsk[] = [];
    for (const cur of items) {
      if (cur.kind === "composio") {
        asks.push({ composio: cur.toolkit.slug });
      } else if (cur.entry.repo !== "" && cur.entry.unsupported === null) {
        asks.push({
          repo: cur.entry.repo,
          ref: cur.entry.rev ?? "HEAD",
          path: cur.entry.path,
          homepage: cur.entry.homepage ?? null,
        });
      }
    }
    if (asks.length > 0) untracked(() => void primeNextLogos(host, asks));
  });

  const filterTabs = () => [
    { value: "__all__", label: isZh() ? "全部" : "All" },
    ...sourceNames().map((name) => ({ value: name, label: name })),
  ];

  const statusTabs: () => { value: MarketStatusFilter; label: string }[] =
    () => [
      { value: "all", label: isZh() ? "全部状态" : "All" },
      { value: "installed", label: isZh() ? "已安装" : "Installed" },
      { value: "attention", label: isZh() ? "需处理" : "Attention" },
    ];

  const hasActiveFacet = () =>
    sourceFilter() !== "__all__" ||
    statusFilter() !== "all" ||
    categoryFilter() !== "__all__";

  return (
    <View testID="next-plugins-market-scene" style={grow}>
      <NextScroll
        style={{ ...grow, backgroundColor: c().canvas }}
        scrollbar={false}
      >
        <View
          style={{
            width: "100%",
            maxWidth: marketMaxWidth,
            alignSelf: "center",
            paddingHorizontal: isPhone() ? space[12] : space[24],
            paddingTop: space[12],
            paddingBottom: space[40],
            gap: space[16],
          }}
        >
          {/* Two-tier filter bar: Sources left; Status + Category + Updated/Skipped right */}
          <View
            style={{
              ...row,
              minHeight: control.md,
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: space[8],
            }}
          >
            {/* Left: Source pills */}
            <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
              <Each of={filterTabs()} key={(t) => t.value}>
                {(tab) => {
                  const active = () => sourceFilter() === tab().value;
                  return (
                    <View
                      testID={`next-market-source:${tab().value}`}
                      role="button"
                      focusable
                      accessibilityLabel={tab().label}
                      accessibilityState={{ selected: active() }}
                      onPress={() => {
                        sourceFilter.set(tab().value);
                        limit.set(initialLimit);
                      }}
                      hoverStyle={
                        active()
                          ? undefined
                          : { backgroundColor: c().selectedSoft }
                      }
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        height: control.sm,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        ...nextElevation(c()).cardGhostStyle,
                        backgroundColor: active()
                          ? c().selected
                          : "transparent",
                        justifyContent: "center",
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone={active() ? "ink" : "muted"}
                        weight={active() ? weight.strong : weight.medium}
                      >
                        {tab().label}
                      </NextText>
                    </View>
                  );
                }}
              </Each>
            </View>

            {/* Right: Status facets, Category popover, Updated & Skipped */}
            <View
              style={{
                ...row,
                flexWrap: "wrap",
                gap: space[8],
                alignItems: "center",
              }}
            >
              <View style={{ ...row, gap: space[2] }}>
                <Each of={statusTabs()} key={(t) => t.value}>
                  {(tab) => {
                    const active = () => statusFilter() === tab().value;
                    return (
                      <View
                        testID={`next-market-status:${tab().value}`}
                        role="button"
                        focusable
                        accessibilityLabel={tab().label}
                        accessibilityState={{ selected: active() }}
                        onPress={() => {
                          statusFilter.set(tab().value);
                          limit.set(initialLimit);
                        }}
                        hoverStyle={
                          active()
                            ? undefined
                            : { backgroundColor: c().selectedSoft }
                        }
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          height: control.sm,
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          backgroundColor: active()
                            ? c().selected
                            : "transparent",
                          justifyContent: "center",
                          cursor: "pointer",
                        }}
                      >
                        <NextText
                          variant="caption"
                          tone={active() ? "ink" : "muted"}
                          weight={active() ? weight.strong : weight.medium}
                        >
                          {tab().label}
                        </NextText>
                      </View>
                    );
                  }}
                </Each>
              </View>

              <If when={categories().length > 0}>
                <NextPopover
                  open={categoryMenuOpen()}
                  onOpenChange={categoryMenuOpen.set}
                  placement="bottom"
                  align="end"
                  popupStyle={{
                    minWidth: categoryPopoverMinWidth,
                    maxHeight: popoverMaxHeight,
                    padding: space[4],
                  }}
                  trigger={
                    <View
                      testID="next-market-category-btn"
                      role="button"
                      focusable
                      accessibilityLabel={
                        isZh() ? "按分类筛选" : "Filter by category"
                      }
                      accessibilityState={{ expanded: categoryMenuOpen() }}
                      onPress={() => categoryMenuOpen.update((v) => !v)}
                      hoverStyle={{ backgroundColor: c().selectedSoft }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        height: control.sm,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        backgroundColor:
                          categoryFilter() !== "__all__"
                            ? c().selected
                            : "transparent",
                        borderWidth: border.hair,
                        borderColor: c().border,
                        gap: space[4],
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone={categoryFilter() !== "__all__" ? "ink" : "muted"}
                        weight={weight.medium}
                      >
                        {categoryFilter() === "__all__"
                          ? isZh()
                            ? "分类"
                            : "Category"
                          : categoryFilter()}
                      </NextText>
                      <KubaiIcon name="down" sm tone="muted" />
                    </View>
                  }
                >
                  <NextScroll
                    style={{ maxHeight: categoryScrollMaxHeight }}
                    scrollbar={false}
                  >
                    <View style={{ gap: space[2] }}>
                      <View
                        role="button"
                        focusable
                        onPress={() => {
                          categoryFilter.set("__all__");
                          categoryMenuOpen.set(false);
                          limit.set(initialLimit);
                        }}
                        hoverStyle={{ backgroundColor: c().selectedSoft }}
                        style={{
                          ...row,
                          height: control.sm,
                          paddingHorizontal: space[8],
                          borderRadius: radius.sm,
                          backgroundColor:
                            categoryFilter() === "__all__"
                              ? c().selected
                              : "transparent",
                          justifyContent: "space-between",
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="caption" weight={weight.medium}>
                          {isZh() ? "全部分类" : "All categories"}
                        </NextText>
                      </View>
                      <Each of={categories()} key={(cat) => cat}>
                        {(cat) => (
                          <View
                            role="button"
                            focusable
                            onPress={() => {
                              categoryFilter.set(cat());
                              categoryMenuOpen.set(false);
                              limit.set(initialLimit);
                            }}
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            style={{
                              ...row,
                              height: control.sm,
                              paddingHorizontal: space[8],
                              borderRadius: radius.sm,
                              backgroundColor:
                                categoryFilter() === cat()
                                  ? c().selected
                                  : "transparent",
                              justifyContent: "space-between",
                              cursor: "pointer",
                            }}
                          >
                            <NextText variant="caption" lines={1}>
                              {cat()}
                            </NextText>
                          </View>
                        )}
                      </Each>
                    </View>
                  </NextScroll>
                </NextPopover>
              </If>

              <If when={diagnostics().skipped.length > 0}>
                <NextPopover
                  open={skippedMenuOpen()}
                  onOpenChange={skippedMenuOpen.set}
                  placement="bottom"
                  align="end"
                  popupStyle={{
                    width: skippedPopoverWidth,
                    maxHeight: popoverMaxHeight,
                    padding: space[12],
                  }}
                  trigger={
                    <View
                      testID="next-market-skipped-btn"
                      role="button"
                      focusable
                      accessibilityLabel={
                        isZh()
                          ? "查看已忽略条目"
                          : "View skipped catalog entries"
                      }
                      accessibilityState={{ expanded: skippedMenuOpen() }}
                      onPress={() => skippedMenuOpen.update((v) => !v)}
                      hoverStyle={{ backgroundColor: c().warningFill }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        height: control.sm,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        backgroundColor: c().warningFill,
                        gap: space[4],
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="warningInk"
                        mono
                        tabular
                      >
                        {isZh()
                          ? `${diagnostics().skipped.length} 项已忽略`
                          : `${diagnostics().skipped.length} skipped`}
                      </NextText>
                    </View>
                  }
                >
                  <NextScroll
                    style={{ maxHeight: skippedScrollMaxHeight }}
                    scrollbar={false}
                  >
                    <View style={{ gap: space[8] }}>
                      <NextText variant="caption" weight={weight.strong}>
                        {isZh()
                          ? "目录中未通过校验的条目"
                          : "Skipped catalog entries"}
                      </NextText>
                      <Each
                        of={diagnostics().skipped}
                        key={(s) => `${s.from}:${s.index}`}
                      >
                        {(item) => (
                          <View
                            style={{
                              paddingTop: space[4],
                              borderTopWidth: border.hair,
                              borderColor: c().border,
                              gap: space[2],
                            }}
                          >
                            <NextText
                              variant="caption"
                              weight={weight.medium}
                              mono
                            >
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
                </NextPopover>
              </If>

              <NextText variant="caption" tone="faint" mono tabular>
                {updatedAt()
                  ? isZh()
                    ? `${filteredItems().length} 项 · 更新于 ${updatedAt()}`
                    : `${filteredItems().length} items · Updated ${updatedAt()}`
                  : isZh()
                    ? `${filteredItems().length} 项`
                    : `${filteredItems().length} items`}
              </NextText>

              <If when={updatedAt()}>
                <View
                  testID="next-market-clear-cache"
                  role="button"
                  focusable
                  accessibilityLabel={uiText("marketClearCache")}
                  onPress={() => void props.onClearCache()}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    height: control.sm,
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="caption" tone="muted">
                    {uiText("marketClearCache")}
                  </NextText>
                </View>
              </If>
            </View>
          </View>

          {/* Market Source Diagnostics: Failed / Stale / Composio Key Notes */}
          <Each of={diagnostics().failed} key={(s) => s.source.url}>
            {(src) => (
              <NextStatusBanner
                testID="next-market-source-error"
                tone="danger"
                surface="canvas"
                role="alert"
                title={uiText("marketSourceDidNotLoad", {
                  name: src().source.name || src().source.url,
                })}
                detail={
                  src().error ? problemText(src().error ?? "") : undefined
                }
                trailing={
                  <View
                    role="button"
                    focusable
                    accessibilityLabel={uiText("retry")}
                    onPress={() => void props.onReload()}
                    hoverStyle={{
                      backgroundColor: nextElevation(c()).cardHover,
                    }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      height: control.sm,
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      backgroundColor: c().canvas,
                      boxShadow: [...shadowSet().btn],
                      justifyContent: "center",
                      flexShrink: 0,
                      cursor: "pointer",
                    }}
                  >
                    <NextText variant="caption" weight={weight.medium}>
                      {uiText("retry")}
                    </NextText>
                  </View>
                }
              />
            )}
          </Each>

          <Each of={diagnostics().stale} key={(s) => s.source.url}>
            {(src) => (
              <NextText variant="caption" tone="muted">
                {uiText("marketKeptCopy", {
                  name: src().source.name || src().source.url,
                  time: new Date(src().updatedAt ?? 0).toLocaleString(
                    formatLocale(),
                  ),
                  reason: problemText(src().stale ?? ""),
                })}
              </NextText>
            )}
          </Each>

          <Each of={diagnostics().composioNotes} key={(s) => s.source.url}>
            {(src) => (
              <View
                testID="next-market-composio-note"
                style={{
                  ...row,
                  justifyContent: "space-between",
                  gap: space[12],
                  paddingVertical: space[8],
                  paddingHorizontal: space[12],
                  borderRadius: radius.lg,
                  ...nextElevation(c()).surfaceStyle,
                }}
              >
                <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                  <NextText variant="small" weight={weight.strong}>
                    {src().status === "needs_key"
                      ? uiText("composioNeedsKey")
                      : uiText("composioKeyRejected")}
                  </NextText>
                  <NextText variant="caption" tone="muted">
                    {src().status === "needs_key"
                      ? uiText("composioNeedsKeyHint")
                      : uiText("composioKeyRejectedHint")}
                  </NextText>
                </View>
                <View
                  role="button"
                  focusable
                  accessibilityLabel={uiText("openPluginSettings")}
                  onPress={props.onSettings}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    height: control.sm,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().canvas,
                    boxShadow: [...shadowSet().btn],
                    justifyContent: "center",
                    flexShrink: 0,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="caption" weight={weight.medium}>
                    {uiText("openPluginSettings")}
                  </NextText>
                </View>
              </View>
            )}
          </Each>

          {/* 3-Column Calm Card Shelf */}
          <If
            when={visibleItems().length > 0}
            else={
              <NextEmptyState
                testID="next-market-empty"
                size="page"
                status={
                  props.query.trim() || hasActiveFacet()
                    ? "empty"
                    : !marketSettled()
                      ? "loading"
                      : props.error
                        ? "error"
                        : "empty"
                }
                loading={
                  <NextCardSkeleton
                    label={uiText("loadingPlugins")}
                    count={3}
                  />
                }
                error={{
                  title: uiText("marketSourceDidNotLoad", {
                    name: isZh() ? "插件商城" : "Market",
                  }),
                  description: props.error
                    ? problemText(props.error)
                    : undefined,
                  retry: () => void props.onReload(),
                  retrying: props.loading,
                }}
                empty={{
                  icon: "plugins",
                  title: props.query.trim()
                    ? isZh()
                      ? `未找到匹配“${props.query.trim()}”的插件`
                      : `No plugins matching “${props.query.trim()}”`
                    : hasActiveFacet()
                      ? isZh()
                        ? "当前筛选条件下没有插件"
                        : "No plugins match the active filters"
                      : uiText("marketEmpty"),
                  description: hasActiveFacet()
                    ? isZh()
                      ? "尝试重置来源、状态或分类筛选。"
                      : "Try clearing the active source, status, or category filter."
                    : undefined,
                  actions: hasActiveFacet()
                    ? [
                        {
                          label: isZh() ? "重置筛选" : "Reset filters",
                          onPress: () => {
                            sourceFilter.set("__all__");
                            statusFilter.set("all");
                            categoryFilter.set("__all__");
                          },
                        },
                      ]
                    : undefined,
                }}
                announce={Boolean(props.query.trim())}
              />
            }
          >
            <View style={{ gap: space[12] }}>
              <Each
                of={rows()}
                key={(r) => r.map((item) => item.key).join("|")}
              >
                {(rowItems) => (
                  <View
                    style={{
                      ...row,
                      alignItems: "stretch",
                      gap: space[12],
                    }}
                  >
                    <Each of={rowItems()} key={(item) => item.key}>
                      {(item) => {
                        const isComp = () => item().kind === "composio";
                        const name = () =>
                          item().kind === "composio"
                            ? (
                                item() as {
                                  kind: "composio";
                                  toolkit: ComposioToolkit;
                                }
                              ).toolkit.name
                            : (
                                item() as {
                                  kind: "git";
                                  entry: MarketEntry;
                                }
                              ).entry.name;
                        const srcName = () =>
                          item().kind === "composio"
                            ? (
                                item() as {
                                  kind: "composio";
                                  toolkit: ComposioToolkit;
                                }
                              ).toolkit.sourceName
                            : (
                                item() as {
                                  kind: "git";
                                  entry: MarketEntry;
                                }
                              ).entry.sourceName;
                        const desc = () =>
                          item().kind === "composio"
                            ? (
                                item() as {
                                  kind: "composio";
                                  toolkit: ComposioToolkit;
                                }
                              ).toolkit.description
                            : (
                                item() as {
                                  kind: "git";
                                  entry: MarketEntry;
                                }
                              ).entry.description;
                        const unsupported = () =>
                          item().kind === "git" &&
                          (item() as { kind: "git"; entry: MarketEntry }).entry
                            .unsupported !== null;
                        const gitInstalled = () =>
                          item().kind === "git" &&
                          (item() as { kind: "git"; entry: MarketEntry }).entry
                            .installed === "this";
                        const gitNameTaken = () =>
                          item().kind === "git" &&
                          (item() as { kind: "git"; entry: MarketEntry }).entry
                            .installed === "other";
                        const localMatch = () =>
                          gitInstalled() ? installedByName(name()) : undefined;
                        const localNeedsConfig = () => {
                          const match = localMatch();
                          return (
                            match !== undefined &&
                            installedPluginStateMeta(match).group ===
                              "attention"
                          );
                        };
                        const compConnected = () =>
                          item().kind === "composio" &&
                          isConnected(
                            (
                              item() as {
                                kind: "composio";
                                toolkit: ComposioToolkit;
                              }
                            ).toolkit.slug,
                          );
                        const compAdded = () =>
                          item().kind === "composio" &&
                          isAdded(
                            (
                              item() as {
                                kind: "composio";
                                toolkit: ComposioToolkit;
                              }
                            ).toolkit.slug,
                          );

                        const openPreview = () => {
                          const cur = item();
                          if (cur.kind === "composio") {
                            previewTarget.set({
                              kind: "composio",
                              toolkit: cur.toolkit,
                            });
                          } else {
                            previewTarget.set({
                              kind: "git",
                              entry: cur.entry,
                            });
                          }
                        };

                        // Exception-only status chip (zero badges on uninstalled healthy entries)
                        const badge = () => {
                          if (unsupported())
                            return {
                              label: uiText("marketUnsupported"),
                              bg: "selected" as const,
                              fg: "mutedInk" as const,
                            };
                          if (localNeedsConfig())
                            return {
                              label: isZh() ? "需配置" : "Needs config",
                              bg: "warningFill" as const,
                              fg: "warningInk" as const,
                            };
                          if (gitNameTaken())
                            return {
                              label: uiText("marketNameTaken"),
                              bg: "warningFill" as const,
                              fg: "warningInk" as const,
                            };
                          if (compConnected())
                            return {
                              label: uiText("composioConnected"),
                              bg: "greenFill" as const,
                              fg: "green" as const,
                            };
                          if (compAdded())
                            return {
                              label: uiText("composioAdded"),
                              bg: "greenFill" as const,
                              fg: "green" as const,
                            };
                          if (gitInstalled())
                            return {
                              label: uiText("marketInstalled"),
                              bg: "greenFill" as const,
                              fg: "green" as const,
                            };
                          return undefined;
                        };

                        // Concrete capability footer — never duplicates sourceName
                        const footMeta = () => {
                          const cur = item();
                          if (cur.kind === "composio") {
                            const parts: string[] = [];
                            if (cur.toolkit.toolsCount != null) {
                              parts.push(
                                isZh()
                                  ? `${cur.toolkit.toolsCount} 工具`
                                  : `${cur.toolkit.toolsCount} tools`,
                              );
                            }
                            parts.push(composioAuthLabel(cur.toolkit.auth));
                            return parts.join(" · ");
                          }
                          const match = localMatch();
                          if (match) {
                            const parts: string[] = [];
                            if (match.servers.length > 0) {
                              parts.push(`${match.servers.length} MCP`);
                            }
                            if (match.skills.length > 0) {
                              parts.push(
                                isZh()
                                  ? `${match.skills.length} 技能`
                                  : `${match.skills.length} skill${match.skills.length === 1 ? "" : "s"}`,
                              );
                            }
                            if (parts.length > 0) return parts.join(" · ");
                          }
                          const parts: string[] = [];
                          if (
                            cur.entry.author &&
                            cur.entry.author !== cur.entry.sourceName
                          ) {
                            parts.push(cur.entry.author);
                          }
                          if (cur.entry.requires.length > 0) {
                            parts.push(
                              cur.entry.requires.slice(0, 2).join(", "),
                            );
                          } else if (cur.entry.version) {
                            parts.push(
                              `v${cur.entry.version.replace(/^v/, "")}`,
                            );
                          }
                          return parts.join(" · ");
                        };

                        const ctaLabel = () => {
                          if (isComp()) {
                            if (compConnected() || compAdded()) {
                              return isZh() ? "管理" : "Manage";
                            }
                            const tk = (
                              item() as {
                                kind: "composio";
                                toolkit: ComposioToolkit;
                              }
                            ).toolkit;
                            return tk.auth === "none"
                              ? uiText("composioAdd")
                              : uiText("composioConnect");
                          }
                          if (gitInstalled()) {
                            return localNeedsConfig()
                              ? isZh()
                                ? "去配置"
                                : "Configure"
                              : isZh()
                                ? "打开"
                                : "Open";
                          }
                          return isZh() ? "查看" : "Inspect";
                        };

                        const isQuietAction = () =>
                          (compConnected() || compAdded() || gitInstalled()) &&
                          !localNeedsConfig();

                        return (
                          <View
                            style={{
                              flex: 1,
                              flexBasis: 0,
                              minWidth: 0,
                              ...nextElevation(c()).cardStyle,
                              borderRadius: radius.lg,
                              borderCurve: "continuous",
                              overflow: "hidden",
                              justifyContent: "space-between",
                              opacity: unsupported() ? opacity.muted : 1,
                            }}
                          >
                            {/* Sibling 1: Clickable card body (no nested buttons inside!) */}
                            <View
                              testID={`next-market-card:${name()}`}
                              role="button"
                              focusable
                              accessibilityLabel={name()}
                              onPress={openPreview}
                              hoverStyle={{
                                backgroundColor: c().selectedSoft,
                              }}
                              focusVisibleStyle={focusRing(c(), "inset")}
                              style={{
                                flex: 1,
                                paddingHorizontal: space[16],
                                paddingTop: space[16],
                                paddingBottom: space[12],
                                gap: space[8],
                                cursor: "pointer",
                              }}
                            >
                              <View
                                style={{
                                  ...row,
                                  justifyContent: "space-between",
                                  gap: space[8],
                                }}
                              >
                                <View
                                  style={{
                                    ...row,
                                    gap: space[8],
                                    flex: 1,
                                    minWidth: 0,
                                  }}
                                >
                                  <NextPluginLogo
                                    name={name()}
                                    size={logoSize}
                                    composio={
                                      item().kind === "composio"
                                        ? (
                                            item() as {
                                              kind: "composio";
                                              toolkit: ComposioToolkit;
                                            }
                                          ).toolkit.slug
                                        : null
                                    }
                                    homepage={
                                      item().kind === "git"
                                        ? (
                                            item() as {
                                              kind: "git";
                                              entry: MarketEntry;
                                            }
                                          ).entry.homepage
                                        : null
                                    }
                                    repo={
                                      item().kind === "git" &&
                                      (
                                        item() as {
                                          kind: "git";
                                          entry: MarketEntry;
                                        }
                                      ).entry.repo !== "" &&
                                      (
                                        item() as {
                                          kind: "git";
                                          entry: MarketEntry;
                                        }
                                      ).entry.unsupported === null
                                        ? {
                                            repo: (
                                              item() as {
                                                kind: "git";
                                                entry: MarketEntry;
                                              }
                                            ).entry.repo,
                                            ref:
                                              (
                                                item() as {
                                                  kind: "git";
                                                  entry: MarketEntry;
                                                }
                                              ).entry.rev ?? "HEAD",
                                            path: (
                                              item() as {
                                                kind: "git";
                                                entry: MarketEntry;
                                              }
                                            ).entry.path,
                                          }
                                        : null
                                    }
                                  />
                                  <View style={{ flex: 1, minWidth: 0 }}>
                                    <NextText
                                      variant="small"
                                      weight={weight.strong}
                                      lines={1}
                                    >
                                      {name()}
                                    </NextText>
                                    <NextText
                                      variant="caption"
                                      tone="faint"
                                      mono
                                      lines={1}
                                    >
                                      {srcName()}
                                    </NextText>
                                  </View>
                                </View>
                                <If when={badge()}>
                                  {(b) => (
                                    <View
                                      style={{
                                        paddingHorizontal: space[4],
                                        paddingVertical: space[1],
                                        borderRadius: radius.sm,
                                        backgroundColor: c()[b().bg],
                                        flexShrink: 0,
                                      }}
                                    >
                                      <NextText
                                        variant="caption"
                                        tone={b().fg}
                                        weight={weight.strong}
                                        mono
                                      >
                                        {b().label}
                                      </NextText>
                                    </View>
                                  )}
                                </If>
                              </View>
                              <NextText
                                variant="small"
                                tone="mutedInk"
                                lines={2}
                              >
                                {desc()}
                              </NextText>
                            </View>

                            {/* Sibling 2: Footer row with capability summary + honest action CTA */}
                            <View
                              style={{
                                ...row,
                                justifyContent: "space-between",
                                gap: space[8],
                                paddingHorizontal: space[16],
                                paddingVertical: space[8],
                                borderTopWidth: border.hair,
                                borderColor: c().border,
                              }}
                            >
                              <NextText
                                variant="caption"
                                tone="muted"
                                mono
                                lines={1}
                                style={{ flex: 1, minWidth: 0 }}
                              >
                                {footMeta()}
                              </NextText>
                              <If when={!unsupported() && !gitNameTaken()}>
                                <View
                                  testID={`next-market-cta:${name()}`}
                                  role="button"
                                  focusable
                                  accessibilityLabel={`${ctaLabel()} ${name()}`}
                                  onPress={() => {
                                    if (gitInstalled()) {
                                      props.onOpenInstalled(name());
                                    } else {
                                      openPreview();
                                    }
                                  }}
                                  hoverStyle={{
                                    backgroundColor: localNeedsConfig()
                                      ? c().warningFill
                                      : c().selectedSoft,
                                  }}
                                  focusVisibleStyle={focusRing(c())}
                                  style={{
                                    height: control.sm,
                                    paddingHorizontal: space[8],
                                    borderRadius: radius.md,
                                    backgroundColor: localNeedsConfig()
                                      ? c().warningFill
                                      : isQuietAction()
                                        ? "transparent"
                                        : c().canvas,
                                    boxShadow:
                                      isQuietAction() || localNeedsConfig()
                                        ? undefined
                                        : [...shadowSet().btn],
                                    justifyContent: "center",
                                    flexShrink: 0,
                                    cursor: "pointer",
                                  }}
                                >
                                  <NextText
                                    variant="caption"
                                    tone={
                                      localNeedsConfig()
                                        ? "warningInk"
                                        : isQuietAction()
                                          ? "muted"
                                          : "ink"
                                    }
                                    weight={weight.medium}
                                  >
                                    {ctaLabel()}
                                  </NextText>
                                </View>
                              </If>
                            </View>
                          </View>
                        );
                      }}
                    </Each>
                    <Each
                      of={Array.from(
                        {
                          length: Math.max(
                            0,
                            activeColumns() - rowItems().length,
                          ),
                        },
                        (_, i) => i,
                      )}
                      key={(i) => `filler:${i}`}
                    >
                      {() => (
                        <View style={{ flex: 1, flexBasis: 0, minWidth: 0 }} />
                      )}
                    </Each>
                  </View>
                )}
              </Each>

              <If when={filteredItems().length > limit()}>
                <View style={{ alignItems: "center", paddingTop: space[8] }}>
                  <View
                    testID="next-market-show-more"
                    role="button"
                    focusable
                    accessibilityLabel={isZh() ? "加载更多" : "Show more"}
                    onPress={() => limit.update((n) => n + initialLimit)}
                    hoverStyle={{ backgroundColor: c().selectedSoft }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      height: control.md,
                      paddingHorizontal: space[16],
                      borderRadius: radius.md,
                      backgroundColor: c().canvas,
                      boxShadow: [...shadowSet().btn],
                      justifyContent: "center",
                      cursor: "pointer",
                    }}
                  >
                    <NextText variant="small" weight={weight.medium}>
                      {isZh()
                        ? `加载更多（剩余 ${filteredItems().length - limit()} 项）`
                        : `Show more (${filteredItems().length - limit()} remaining)`}
                    </NextText>
                  </View>
                </View>
              </If>
            </View>
          </If>
        </View>
      </NextScroll>

      {/* Unified Trust Preview Modal */}
      <If when={previewTarget()}>
        {(target) => (
          <MarketPreviewModal
            target={target()}
            preview={previewData()}
            previewLoading={previewLoading()}
            previewError={previewError()}
            actionError={actionError()}
            busy={busy()}
            installedName={installedModalName() || undefined}
            composioConnected={
              target().kind === "composio" &&
              isConnected(
                (target() as { kind: "composio"; toolkit: ComposioToolkit })
                  .toolkit.slug,
              )
            }
            composioAdded={
              target().kind === "composio" &&
              isAdded(
                (target() as { kind: "composio"; toolkit: ComposioToolkit })
                  .toolkit.slug,
              )
            }
            onClose={() => previewTarget.set(undefined)}
            onConnectComposio={(tk) => void connectComposio(tk)}
            onDisconnectComposio={(tk) => disconnectingToolkit.set(tk)}
            onAddComposio={(tk) => void addComposio(tk)}
            onRemoveComposio={(tk) => void removeComposio(tk)}
            onInstallGit={(entry) => void installGit(entry)}
            onOpenInstalled={(name) => {
              previewTarget.set(undefined);
              props.onOpenInstalled(name);
            }}
          />
        )}
      </If>

      {/* Composio Disconnect Confirmation Modal */}
      <If when={disconnectingToolkit()}>
        {(tk) => (
          <Modal
            testID="next-market-composio-disconnect-modal"
            title={uiText("composioDisconnectTitle", { name: tk().name })}
            width={confirmModalWidth}
            onClose={() => disconnectingToolkit.set(undefined)}
            footer={
              <View
                style={{
                  ...row,
                  flex: 1,
                  justifyContent: "flex-end",
                  gap: space[8],
                }}
              >
                <View
                  role="button"
                  focusable
                  accessibilityLabel={uiText("cancel")}
                  onPress={() => disconnectingToolkit.set(undefined)}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().canvas,
                    boxShadow: [...shadowSet().btn],
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="small" weight={weight.medium}>
                    {uiText("cancel")}
                  </NextText>
                </View>
                <View
                  testID="next-market-composio-disconnect-confirm"
                  role="button"
                  focusable
                  accessibilityLabel={uiText("composioDisconnect")}
                  onPress={() => void confirmDisconnectComposio(tk())}
                  hoverStyle={{ opacity: opacity.muted }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().red,
                    opacity: busy() ? opacity.disabled : 1,
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {uiText("composioDisconnect")}
                  </NextText>
                </View>
              </View>
            }
          >
            <NextText variant="small" tone="mutedInk">
              {uiText("composioDisconnectBody", { name: tk().name })}
            </NextText>
          </Modal>
        )}
      </If>
    </View>
  );
}
