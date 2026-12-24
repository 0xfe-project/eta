import type {
  ComposioToolkit,
  MarketCatalog,
  MarketEntry,
  PluginResults,
  PluginView,
} from "@eta/client-contracts";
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
import { pluginsApi } from "../../../api/domains/plugins";
import { useRead } from "../../../api/use-read";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { openExternalLink } from "../../../shared/browsers";
import {
  NEXT_DESKTOP_WIDTH,
  NEXT_PHONE_WIDTH,
} from "../../../shared/next-responsive";
import { settled } from "../../../shared/pending";
import {
  buildMarketShelfItems,
  collectMarketCategories,
  collectMarketSourceNames,
  composioAddErrorText,
  filterMarketShelfItems,
  marketCatalogDiagnostics,
  messageOfError,
} from "../../../shared/plugins-logic";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  nextShadowFor,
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
import { chunkRows } from "../../../shared/usage-format";
import {
  KubaiIcon,
  Modal,
  NextCardSkeleton,
  NextChromeText,
  NextEmptyState,
  NextPopover,
  NextScroll,
  NextStatusBanner,
  NextText,
} from "../../ui";
import { MarketPreviewModal } from "./market-preview-modal";
import { NextPluginLogo, primeNextLogos } from "./plugin-logo";

// design-value: prototype v4 centered 3-column desktop / 2-column tablet / 1-column phone Market storefront grid
export const MARKET_MAX_WIDTH = 1080;
const desktopShelfColumns = 3;
const tabletShelfColumns = 2;
const phoneShelfColumns = 1;
const logoSize = 36;
const cardPad = 14; // design-value: prototype v4 14px storefront card inset
const ctaHeight = 26; // design-value: prototype v4 26px compact card CTA height
const filterPillHeight = 26; // design-value: 26px compact filter pill matching prototype v4
const descMinHeight = 36;
const authorMaxWidth = 96;
const initialLimit = 48;
const confirmModalWidth = 432;
const categoryPopoverMinWidth = 180; // design-value: compact category facet dropdown width
const popoverMaxHeight = 280; // design-value: scrollable popover list cap
const categoryScrollMaxHeight = 260; // design-value: inner scroll height for category popover
const POLL_MS = 3000;
const POLL_LIMIT = 60;

export function MarketScene(props: {
  catalog: MarketCatalog | undefined;
  loading: boolean;
  error?: unknown;
  query: string;
  onReload: () => Promise<void>;
  onOpenInstalled: (name: string) => void;
  onSettings: () => void;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const el = () => nextElevation(c());
  const isZh = () => formatLocale().startsWith("zh");
  const marketSettled = settled(() => !props.loading);
  const shadowSet = () => nextShadowFor(c());
  const hoveredKey = signal("");

  const sourceFilter = signal<string>("__all__");
  const categoryFilter = signal<string>("__all__");
  const categoryMenuOpen = signal(false);
  const limit = signal(initialLimit);
  const connected = signal<string[]>([]);
  const added = signal<string[]>([]);
  const previewTarget = signal<MarketPreviewTarget | undefined>(undefined);
  const actionError = signal("");
  const installedModalName = signal("");
  // One change at a time across the shelf, the preview and the disconnect question
  const changing = createSubmitLock();
  const changes = { errorPolicy: "inline", lock: changing } as const;
  const connect = useSubmit(pluginsApi.mutations.connectComposio, changes);
  const disconnect = useSubmit(
    pluginsApi.mutations.composioDisconnect,
    changes,
  );
  const add = useSubmit(pluginsApi.mutations.composioAdd, changes);
  const remove = useSubmit(pluginsApi.mutations.composioRemove, changes);
  const install = useSubmit(pluginsApi.mutations.marketInstall, changes);
  const disconnectingToolkit = signal<ComposioToolkit | undefined>(undefined);

  const installedPlugins = () => host.list<PluginView>("plugins");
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

  effect(() => {
    const target = previewTarget();
    untracked(() => {
      actionError.set("");
      installedModalName.set("");
      if (target?.kind === "composio") void refreshComposioState();
    });
  });

  const openEntry = () => {
    const target = previewTarget();
    return target?.kind === "git" && target.entry.unsupported === null
      ? target.entry
      : undefined;
  };
  const preview = useRead(pluginsApi.queries.marketPreview, {
    errorPolicy: "inline",
    vars: () => {
      const entry = openEntry();
      return entry && { name: entry.name, source: entry.source };
    },
  });
  const previewError = () => {
    const failure = preview.error();
    return failure ? messageOfError(failure) : "";
  };

  const fail = (failure: unknown) => actionError.set(messageOfError(failure));

  async function connectComposio(toolkit: ComposioToolkit) {
    if (changing.pending()) return;
    actionError.set("");
    await connect.run(
      { slug: toolkit.slug, open: openExternalLink },
      {
        onSuccess: () => {
          if (!isConnected(toolkit.slug)) startWaiting(toolkit.slug);
          void refreshComposioState();
        },
        onError: fail,
      },
    );
  }

  async function confirmDisconnectComposio(toolkit: ComposioToolkit) {
    if (changing.pending()) return;
    actionError.set("");
    await disconnect.run(
      { slug: toolkit.slug },
      {
        onSuccess: (done) => {
          if (done.status !== "ready") {
            actionError.set(uiText("composioDisconnectFailed"));
            return;
          }
          connected.update((all) => all.filter((s) => s !== toolkit.slug));
          disconnectingToolkit.set(undefined);
          previewTarget.set(undefined);
          void refreshComposioState();
        },
        onError: fail,
      },
    );
  }

  async function addComposio(toolkit: ComposioToolkit) {
    if (changing.pending()) return;
    actionError.set("");
    await add.run(
      { slug: toolkit.slug },
      {
        onSuccess: (done) => {
          if (done.status !== "ready") {
            actionError.set(composioAddErrorText(done.status));
            return;
          }
          added.update((all) =>
            all.includes(toolkit.slug) ? all : [...all, toolkit.slug],
          );
        },
        onError: fail,
      },
    );
  }

  async function removeComposio(toolkit: ComposioToolkit) {
    if (changing.pending()) return;
    actionError.set("");
    await remove.run(
      { slug: toolkit.slug },
      {
        onSuccess: () => {
          added.update((all) => all.filter((s) => s !== toolkit.slug));
          previewTarget.set(undefined);
        },
        onError: fail,
      },
    );
  }

  async function installGit(entry: MarketEntry) {
    if (changing.pending()) return;
    actionError.set("");
    await install.run(
      {
        name: entry.name,
        source: entry.source,
        shown: preview.data(),
        installed: props.onReload,
      },
      {
        onSuccess: ({ shown, result }) => {
          const addedName = result?.name || shown.manifestName || shown.name;
          const needsConfig =
            shown.fields.some((f) => f.required) ||
            shown.servers.some((s) => (s.missingEnv?.length ?? 0) > 0);
          if (needsConfig && addedName) {
            installedModalName.set(addedName);
          } else {
            previewTarget.set(undefined);
          }
        },
        onError: fail,
      },
    );
  }

  const sourceNames = () => collectMarketSourceNames(props.catalog);
  const categories = () => collectMarketCategories(props.catalog);
  const diagnostics = () => marketCatalogDiagnostics(props.catalog);

  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const isTablet = () => {
    const w = windowSize().width;
    return w >= NEXT_PHONE_WIDTH && w < NEXT_DESKTOP_WIDTH;
  };
  const activeColumns = () =>
    windowSize().width >= NEXT_DESKTOP_WIDTH
      ? desktopShelfColumns
      : windowSize().width >= NEXT_PHONE_WIDTH
        ? tabletShelfColumns
        : phoneShelfColumns;
  const horizontalPad = () =>
    isPhone() ? space[12] : isTablet() ? space[16] : space[24];
  const allItems = () => buildMarketShelfItems(props.catalog);
  const filteredItems = () =>
    filterMarketShelfItems(allItems(), sourceFilter(), props.query, {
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

  const hasActiveFacet = () =>
    sourceFilter() !== "__all__" || categoryFilter() !== "__all__";

  return (
    <View testID="next-plugins-market-scene" style={grow}>
      <NextScroll
        style={{ ...grow, backgroundColor: c().canvas }}
        scrollbar={false}
      >
        <View
          style={{
            width: "100%",
            maxWidth:
              MARKET_MAX_WIDTH +
              (isPhone() ? space[24] : isTablet() ? space[32] : space[48]),
            alignSelf: "center",
            paddingHorizontal: horizontalPad(),
            paddingTop: space[4],
            paddingBottom: space[40],
            gap: space[16],
          }}
        >
          {/* Single calm filter row: source pills + optional category popover */}
          <View
            style={{
              ...row,
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: space[8],
            }}
          >
            <View
              style={{
                ...row,
                flexWrap: "wrap",
                alignItems: "center",
                gap: space[4],
              }}
            >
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
                        height: filterPillHeight,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        backgroundColor: active()
                          ? c().selected
                          : "transparent",
                        justifyContent: "center",
                        cursor: "pointer",
                      }}
                    >
                      <NextChromeText>
                        <NextText
                          variant="caption"
                          tone={active() ? "ink" : "muted"}
                          weight={active() ? weight.strong : weight.medium}
                        >
                          {tab().label}
                        </NextText>
                      </NextChromeText>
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
                align="start"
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
                      height: filterPillHeight,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      backgroundColor:
                        categoryFilter() !== "__all__"
                          ? c().selected
                          : "transparent",
                      gap: space[4],
                      cursor: "pointer",
                    }}
                  >
                    <NextChromeText>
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
                    </NextChromeText>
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
                      <NextChromeText>
                        <NextText variant="caption" weight={weight.medium}>
                          {isZh() ? "全部分类" : "All categories"}
                        </NextText>
                      </NextChromeText>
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
                          <NextChromeText>
                            <NextText variant="caption" lines={1}>
                              {cat()}
                            </NextText>
                          </NextChromeText>
                        </View>
                      )}
                    </Each>
                  </View>
                </NextScroll>
              </NextPopover>
            </If>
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
                    <NextChromeText>
                      <NextText variant="caption" weight={weight.medium}>
                        {uiText("retry")}
                      </NextText>
                    </NextChromeText>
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
                  <NextChromeText>
                    <NextText variant="caption" weight={weight.medium}>
                      {uiText("openPluginSettings")}
                    </NextText>
                  </NextChromeText>
                </View>
              </View>
            )}
          </Each>

          {/* 3-Column Desktop / 2-Column Tablet / 1-Column Phone Storefront Product Cards */}
          <If
            when={visibleItems().length > 0}
            else={
              <NextEmptyState
                testID="next-market-empty"
                size="page"
                status={
                  !marketSettled() ? "loading" : props.error ? "error" : "empty"
                }
                loading={
                  <NextCardSkeleton
                    label={uiText("loadingPlugins")}
                    count={activeColumns()}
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
                      ? "尝试重置来源或分类筛选。"
                      : "Try clearing the active source or category filter."
                    : undefined,
                  actions: hasActiveFacet()
                    ? [
                        {
                          label: isZh() ? "重置筛选" : "Reset filters",
                          onPress: () => {
                            sourceFilter.set("__all__");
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
                        const isAlreadyInstalled = () =>
                          gitInstalled() || compConnected() || compAdded();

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

                        const exceptionBadge = () => {
                          if (unsupported())
                            return {
                              label: isZh() ? "格式不支持" : "Unsupported",
                              bg: "selected" as const,
                              fg: "mutedInk" as const,
                            };
                          if (gitNameTaken())
                            return {
                              label: isZh() ? "来源冲突" : "Name taken",
                              bg: "warningFill" as const,
                              fg: "warningInk" as const,
                            };
                          return undefined;
                        };

                        const ctaLabel = () => {
                          if (isAlreadyInstalled()) {
                            return uiText("marketInstalled");
                          }
                          if (isComp()) {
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
                          return uiText("marketInstall");
                        };

                        const isCardHovered = () => hoveredKey() === item().key;

                        const sourceLabel = () => {
                          const cur = item();
                          return cur.kind === "composio"
                            ? cur.toolkit.sourceName || "Composio"
                            : cur.entry.sourceName || "Git";
                        };

                        const authorLabel = () => {
                          const cur = item();
                          return cur.kind === "git"
                            ? cur.entry.author.trim()
                            : "";
                        };

                        const footerMeta = () => {
                          const cur = item();
                          if (cur.kind === "composio") {
                            const tk = cur.toolkit;
                            const authText =
                              tk.auth === "oauth"
                                ? "OAuth"
                                : tk.auth === "api_key"
                                  ? "API key"
                                  : tk.auth === "none"
                                    ? isZh()
                                      ? "免登录"
                                      : "No auth"
                                    : tk.authSchemes[0] || "Composio";
                            if (tk.toolsCount !== null && tk.toolsCount > 0) {
                              return `${authText} · ${tk.toolsCount} ${isZh() ? "工具" : tk.toolsCount === 1 ? "tool" : "tools"}`;
                            }
                            if (tk.categories.length > 0) {
                              return `${authText} · ${tk.categories[0]}`;
                            }
                            return authText;
                          }
                          const entry = cur.entry;
                          const matched =
                            entry.installed === "this"
                              ? installedPlugins().find(
                                  (p) => p.name === entry.name,
                                )
                              : undefined;
                          if (
                            matched &&
                            (matched.servers.length > 0 ||
                              matched.skills.length > 0)
                          ) {
                            const parts: string[] = [];
                            if (matched.servers.length > 0) {
                              parts.push(`${matched.servers.length} MCP`);
                            }
                            if (matched.skills.length > 0) {
                              parts.push(
                                `${matched.skills.length} ${isZh() ? "技能" : matched.skills.length === 1 ? "skill" : "skills"}`,
                              );
                            }
                            return parts.join(" · ");
                          }
                          const rawVer = entry.version.trim();
                          const ver = rawVer
                            ? rawVer.startsWith("v")
                              ? rawVer
                              : `v${rawVer}`
                            : "";
                          const origin =
                            entry.requires.length > 0
                              ? entry.requires.slice(0, 2).join("+")
                              : entry.rev
                                ? `@${entry.rev.slice(0, 7)}`
                                : "git";
                          return [ver, origin].filter(Boolean).join(" · ");
                        };

                        return (
                          <View
                            onMouseEnter={() => hoveredKey.set(item().key)}
                            onMouseLeave={() => {
                              if (hoveredKey() === item().key) {
                                hoveredKey.set("");
                              }
                            }}
                            style={{
                              flex: 1,
                              flexBasis: 0,
                              minWidth: 0,
                              ...el().cardStyle,
                              ...(isCardHovered()
                                ? el().isDark
                                  ? {
                                      backgroundColor: el().cardHover,
                                      borderColor: el().cardBorderHover,
                                    }
                                  : {
                                      backgroundColor: c().overlay,
                                    }
                                : {}),
                              borderRadius: radius.lg,
                              borderCurve: "continuous",
                              overflow: "hidden",
                              opacity: unsupported() ? opacity.muted : 1,
                            }}
                          >
                            {/* Sibling 1: Clickable upper storefront card (no nested buttons, no divider lines, no tinted wash) */}
                            <View
                              testID={`next-market-card:${name()}`}
                              role="button"
                              focusable
                              accessibilityLabel={name()}
                              onPress={openPreview}
                              focusVisibleStyle={focusRing(c(), "inset")}
                              style={{
                                flex: 1,
                                minWidth: 0,
                                cursor: "pointer",
                              }}
                            >
                              {/* Top row: 36x36 neutral recessed icon tile + quiet source or exception tag */}
                              <View
                                style={{
                                  ...row,
                                  justifyContent: "space-between",
                                  alignItems: "center",
                                  gap: space[8],
                                  paddingTop: cardPad,
                                  paddingHorizontal: cardPad,
                                }}
                              >
                                <NextPluginLogo
                                  name={name()}
                                  size={logoSize}
                                  tone="neutral"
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
                                <If
                                  when={exceptionBadge()}
                                  else={
                                    <View
                                      style={{
                                        paddingHorizontal: space[8],
                                        paddingVertical: space[4],
                                        borderRadius: radius.md,
                                        backgroundColor: el().card,
                                        borderWidth: border.hair,
                                        borderColor: c().border,
                                        flexShrink: 1,
                                        minWidth: 0,
                                      }}
                                    >
                                      <NextText
                                        variant="caption"
                                        tone="muted"
                                        weight={weight.medium}
                                        mono
                                        lines={1}
                                      >
                                        {sourceLabel()}
                                      </NextText>
                                    </View>
                                  }
                                >
                                  {(b) => (
                                    <View
                                      style={{
                                        paddingHorizontal: space[8],
                                        paddingVertical: space[4],
                                        borderRadius: radius.md,
                                        backgroundColor: c()[b().bg],
                                        flexShrink: 0,
                                      }}
                                    >
                                      <NextText
                                        variant="caption"
                                        tone={b().fg}
                                        weight={weight.medium}
                                        lines={1}
                                      >
                                        {b().label}
                                      </NextText>
                                    </View>
                                  )}
                                </If>
                              </View>

                              {/* Middle body: 14px semibold title + muted author, then 2-line description */}
                              <View
                                style={{
                                  paddingTop: space[12],
                                  paddingHorizontal: cardPad,
                                  paddingBottom: space[12],
                                  gap: space[4],
                                  flex: 1,
                                  minWidth: 0,
                                }}
                              >
                                <View
                                  style={{
                                    ...row,
                                    alignItems: "baseline",
                                    justifyContent: "space-between",
                                    gap: space[8],
                                    minWidth: 0,
                                  }}
                                >
                                  <NextText
                                    variant="body"
                                    weight={weight.strong}
                                    lines={1}
                                    style={{ flex: 1, minWidth: 0 }}
                                  >
                                    {name()}
                                  </NextText>
                                  <If when={authorLabel()}>
                                    {(auth) => (
                                      <NextText
                                        variant="caption"
                                        tone="faint"
                                        lines={1}
                                        style={{
                                          flexShrink: 0,
                                          maxWidth: authorMaxWidth,
                                        }}
                                      >
                                        {auth()}
                                      </NextText>
                                    )}
                                  </If>
                                </View>
                                <NextText
                                  variant="small"
                                  tone="muted"
                                  lines={2}
                                  style={{
                                    ...textStyle(type("small"), "prose"),
                                    minHeight: isPhone()
                                      ? space[40]
                                      : descMinHeight,
                                  }}
                                >
                                  {desc()}
                                </NextText>
                              </View>
                            </View>

                            {/* Sibling 2: Bottom footer separated purely by whitespace */}
                            <View
                              style={{
                                paddingTop: space[2],
                                paddingHorizontal: cardPad,
                                paddingBottom: cardPad,
                              }}
                            >
                              <View
                                style={{
                                  ...row,
                                  minHeight: ctaHeight,
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  gap: space[8],
                                }}
                              >
                                <View
                                  onPress={openPreview}
                                  style={{
                                    flex: 1,
                                    minWidth: 0,
                                    cursor: "pointer",
                                  }}
                                >
                                  <NextText
                                    variant="caption"
                                    tone="muted"
                                    mono
                                    tabular
                                    lines={1}
                                  >
                                    {footerMeta()}
                                  </NextText>
                                </View>
                                <If when={!unsupported() && !gitNameTaken()}>
                                  <View
                                    testID={`next-market-cta:${name()}`}
                                    role="button"
                                    focusable
                                    accessibilityLabel={`${ctaLabel()} ${name()}`}
                                    onPress={() => {
                                      if (isAlreadyInstalled()) {
                                        const cur = item();
                                        props.onOpenInstalled(
                                          cur.kind === "composio"
                                            ? `composio:${cur.toolkit.slug}`
                                            : cur.entry.name,
                                        );
                                      } else {
                                        openPreview();
                                      }
                                    }}
                                    focusVisibleStyle={focusRing(c())}
                                    style={
                                      isAlreadyInstalled()
                                        ? {
                                            ...row,
                                            height: ctaHeight,
                                            paddingHorizontal: space[8],
                                            borderRadius: radius.lg,
                                            backgroundColor: c().greenFill,
                                            borderWidth: border.hair,
                                            borderColor: "transparent",
                                            gap: space[4],
                                            flexShrink: 0,
                                            cursor: "pointer",
                                          }
                                        : {
                                            height: ctaHeight,
                                            paddingHorizontal: space[12],
                                            borderRadius: radius.lg,
                                            backgroundColor: isCardHovered()
                                              ? c().button
                                              : el().recessed,
                                            borderWidth: border.hair,
                                            borderColor: isCardHovered()
                                              ? c().button
                                              : c().border,
                                            justifyContent: "center",
                                            flexShrink: 0,
                                            cursor: "pointer",
                                          }
                                    }
                                  >
                                    <NextChromeText>
                                      <If when={isAlreadyInstalled()}>
                                        <KubaiIcon
                                          name="check"
                                          sm
                                          tone="green"
                                        />
                                      </If>
                                      <NextText
                                        variant="caption"
                                        tone={
                                          isAlreadyInstalled()
                                            ? "green"
                                            : isCardHovered()
                                              ? "buttonInk"
                                              : "ink"
                                        }
                                        weight={
                                          isCardHovered() &&
                                          !isAlreadyInstalled()
                                            ? weight.strong
                                            : weight.medium
                                        }
                                      >
                                        {ctaLabel()}
                                      </NextText>
                                    </NextChromeText>
                                  </View>
                                </If>
                              </View>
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
                    <NextChromeText>
                      <NextText variant="small" weight={weight.medium}>
                        {isZh()
                          ? `加载更多（剩余 ${filteredItems().length - limit()} 项）`
                          : `Show more (${filteredItems().length - limit()} remaining)`}
                      </NextText>
                    </NextChromeText>
                  </View>
                </View>
              </If>
            </View>
          </If>
        </View>
      </NextScroll>

      {/* Unified Preview Modal */}
      <If when={previewTarget()}>
        {(target) => (
          <MarketPreviewModal
            target={target()}
            preview={preview.data()}
            previewLoading={preview.loading()}
            previewError={previewError()}
            actionError={actionError()}
            busy={changing.pending()}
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
                  <NextChromeText>
                    <NextText variant="small" weight={weight.medium}>
                      {uiText("cancel")}
                    </NextText>
                  </NextChromeText>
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
                    opacity: changing.pending() ? opacity.disabled : 1,
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <NextChromeText>
                    <NextText
                      variant="small"
                      tone="buttonInk"
                      weight={weight.strong}
                    >
                      {uiText("composioDisconnect")}
                    </NextText>
                  </NextChromeText>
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
