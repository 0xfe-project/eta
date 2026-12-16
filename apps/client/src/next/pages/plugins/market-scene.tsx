import type {
  ComposioToolkit,
  MarketCatalog,
  MarketEntry,
  MarketPreview,
  PluginResults,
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
import { formatLocale, uiText, useText } from "../../../i18n";
import { useHost } from "../../../services/host";
import { problemText } from "../../../services/problem-text";
import { openExternalLink } from "../../../shared/browsers";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import { settled } from "../../../shared/pending";
import {
  buildMarketShelfItems,
  collectMarketSourceNames,
  composioAddErrorText,
  composioAuthLabel,
  filterMarketShelfItems,
  linkAndOpenComposio,
  marketCatalogDiagnostics,
  messageOfError,
  oldestCatalogUpdate,
} from "../../../shared/plugins-logic";
import {
  colors,
  focusRing,
  grow,
  isDarkCanvas,
  nextElevation,
  row,
} from "../../../shared/theme";
import {
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { chunkRows } from "../../../shared/usage-format";
import {
  Modal,
  NextCardSkeleton,
  NextEmptyState,
  NextScroll,
  NextStatusBanner,
  NextText,
} from "../../ui";
import { MarketPreviewModal } from "./market-preview-modal";
import { NextPluginLogo, primeNextLogos } from "./plugin-logo";

// design-value: concept v73 .mkt-col max-width is 1120px, 4-column shelf, 32px monogram logo
const marketMaxWidth = 1120;
const shelfColumns = 4;
const tabletShelfBreakpoint = 960;
const tabletShelfColumns = 2;
const phoneShelfColumns = 1;
const logoSize = 32;
const initialLimit = 48;
// design-value: confirmation modal width
const confirmModalWidth = 432;
/** Poll Composio connection status after opening OAuth browser flow (about 3 minutes). */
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
  const text = useText();
  const isZh = () => formatLocale().startsWith("zh");
  const marketSettled = settled(() => !props.loading);
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const sourceFilter = signal<string>("__all__");
  const limit = signal(initialLimit);
  const connected = signal<string[]>([]);
  const added = signal<string[]>([]);
  const previewTarget = signal<MarketPreviewTarget | undefined>(undefined);
  const previewData = signal<MarketPreview | undefined>(undefined);
  const previewLoading = signal(false);
  const previewError = signal("");
  const actionError = signal("");
  const busy = signal(false);
  const disconnectingToolkit = signal<ComposioToolkit | undefined>(undefined);

  const isConnected = (slug: string) => connected().includes(slug);
  const isAdded = (slug: string) => added().includes(slug);

  // Reset pagination when search query changes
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
      await host.call("plugins", "marketInstall", {
        name: shown.name,
        source: entry.source,
        sha: shown.sha,
      });
      previewTarget.set(undefined);
      await props.onReload();
    } catch (err) {
      actionError.set(messageOfError(err));
    } finally {
      busy.set(false);
    }
  }

  const sourceNames = () => collectMarketSourceNames(props.catalog);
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
    filterMarketShelfItems(allItems(), sourceFilter(), props.query);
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
          {/* Source filter tabs + catalog timestamp + Clear cache */}
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: space[12],
            }}
          >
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
                        paddingVertical: space[4],
                        paddingHorizontal: space[8],
                        borderRadius: radius.lg,
                        backgroundColor: active()
                          ? c().selected
                          : "transparent",
                        cursor: "pointer",
                      }}
                    >
                      <NextText
                        variant="small"
                        tone={active() ? "ink" : "muted"}
                        weight={weight.medium}
                      >
                        {tab().label}
                      </NextText>
                    </View>
                  );
                }}
              </Each>
            </View>

            <View style={{ ...row, gap: space[8], alignItems: "center" }}>
              <NextText variant="caption" tone="faint" mono tabular>
                {updatedAt()
                  ? isZh()
                    ? `共 ${filteredItems().length} 项 · 目录更新于 ${updatedAt()}`
                    : `${filteredItems().length} items · Updated ${updatedAt()}`
                  : isZh()
                    ? `共 ${filteredItems().length} 项`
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
                    paddingVertical: space[2],
                    paddingHorizontal: space[8],
                    borderRadius: radius.md,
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
                      paddingVertical: space[4],
                      paddingHorizontal: space[12],
                      borderRadius: radius.md,
                      backgroundColor: c().canvas,
                      boxShadow: [...shadowSet().btn],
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
                    paddingVertical: space[4],
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().canvas,
                    boxShadow: [...shadowSet().btn],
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

          {/* 4-Column Product Shelf */}
          <If
            when={visibleItems().length > 0}
            else={
              <NextEmptyState
                testID="next-market-empty"
                size="page"
                status={
                  props.query.trim()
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
                    count={4}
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
                    ? uiText("marketNothingFound", {
                        query: props.query.trim(),
                      })
                    : text("nextNoMarketPlugins"),
                  actions: !props.query.trim()
                    ? [
                        {
                          label: uiText("openPluginSettings"),
                          onPress: props.onSettings,
                        },
                      ]
                    : undefined,
                }}
              />
            }
          >
            <View style={{ gap: space[12] }}>
              <Each of={rows()}>
                {(rowItems) => (
                  <View
                    style={{ ...row, alignItems: "stretch", gap: space[12] }}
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
                            : (item() as { kind: "git"; entry: MarketEntry })
                                .entry.name;
                        const srcName = () =>
                          item().kind === "composio"
                            ? (
                                item() as {
                                  kind: "composio";
                                  toolkit: ComposioToolkit;
                                }
                              ).toolkit.sourceName
                            : (item() as { kind: "git"; entry: MarketEntry })
                                .entry.sourceName;
                        const desc = () =>
                          item().kind === "composio"
                            ? (
                                item() as {
                                  kind: "composio";
                                  toolkit: ComposioToolkit;
                                }
                              ).toolkit.description
                            : (item() as { kind: "git"; entry: MarketEntry })
                                .entry.description;
                        const unsupported = () =>
                          item().kind === "git" &&
                          (item() as { kind: "git"; entry: MarketEntry }).entry
                            .unsupported !== null;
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
                        const gitInstalled = () =>
                          item().kind === "git" &&
                          (item() as { kind: "git"; entry: MarketEntry }).entry
                            .installed === "this";
                        const gitNameTaken = () =>
                          item().kind === "git" &&
                          (item() as { kind: "git"; entry: MarketEntry }).entry
                            .installed === "other";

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

                        const badge = () => {
                          if (unsupported())
                            return {
                              label: uiText("marketUnsupported"),
                              bg: "selected" as const,
                              fg: "mutedInk" as const,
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
                          if (gitNameTaken())
                            return {
                              label: uiText("marketNameTaken"),
                              bg: "warningFill" as const,
                              fg: "warningInk" as const,
                            };
                          return undefined;
                        };

                        const footMeta = () => {
                          const cur = item();
                          if (cur.kind === "composio") {
                            return composioAuthLabel(cur.toolkit.auth);
                          }
                          return cur.entry.author || cur.entry.sourceName;
                        };

                        return (
                          <View
                            testID={`next-market-card:${name()}`}
                            role="button"
                            focusable
                            accessibilityLabel={name()}
                            onPress={openPreview}
                            hoverStyle={{
                              ...nextElevation(c()).cardStyle,
                              backgroundColor: nextElevation(c()).isDark
                                ? nextElevation(c()).cardHover
                                : c().canvas,
                              ...(nextElevation(c()).isDark
                                ? {
                                    borderColor: nextElevation(c())
                                      .cardBorderHover,
                                  }
                                : {}),
                            }}
                            focusVisibleStyle={focusRing(c())}
                            style={{
                              flex: 1,
                              flexBasis: 0,
                              minWidth: 0,
                              ...nextElevation(c()).surfaceStyle,
                              borderRadius: radius.lg,
                              borderCurve: "continuous",
                              padding: space[16],
                              justifyContent: "space-between",
                              gap: space[12],
                              opacity: unsupported() ? opacity.muted : 1,
                              cursor: "pointer",
                            }}
                          >
                            <View style={{ gap: space[8] }}>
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

                            <View
                              style={{
                                ...row,
                                justifyContent: "space-between",
                                gap: space[8],
                                paddingTop: space[4],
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
                                  role="button"
                                  accessibilityLabel={
                                    isComp()
                                      ? compConnected() || compAdded()
                                        ? isZh()
                                          ? "管理"
                                          : "Manage"
                                        : (
                                              item() as {
                                                kind: "composio";
                                                toolkit: ComposioToolkit;
                                              }
                                            ).toolkit.auth === "none"
                                          ? uiText("composioAdd")
                                          : uiText("composioConnect")
                                      : gitInstalled()
                                        ? isZh()
                                          ? "打开"
                                          : "Open"
                                        : uiText("marketInstall")
                                  }
                                  onPress={() => {
                                    if (gitInstalled()) {
                                      props.onOpenInstalled(name());
                                    } else {
                                      openPreview();
                                    }
                                  }}
                                  hoverStyle={{
                                    backgroundColor: c().selectedSoft,
                                  }}
                                  style={{
                                    paddingVertical: isPhone()
                                      ? space[4]
                                      : space[2],
                                    paddingHorizontal: isPhone()
                                      ? space[12]
                                      : space[8],
                                    borderRadius: isPhone()
                                      ? radius.pill
                                      : radius.md,
                                    backgroundColor:
                                      compConnected() ||
                                      compAdded() ||
                                      gitInstalled()
                                        ? "transparent"
                                        : c().canvas,
                                    boxShadow:
                                      compConnected() ||
                                      compAdded() ||
                                      gitInstalled()
                                        ? undefined
                                        : [...shadowSet().btn],
                                    flexShrink: 0,
                                    cursor: "pointer",
                                  }}
                                >
                                  <NextText
                                    variant="caption"
                                    tone={
                                      compConnected() ||
                                      compAdded() ||
                                      gitInstalled()
                                        ? "muted"
                                        : "ink"
                                    }
                                    weight={weight.medium}
                                  >
                                    {isComp()
                                      ? compConnected() || compAdded()
                                        ? isZh()
                                          ? "管理"
                                          : "Manage"
                                        : (
                                              item() as {
                                                kind: "composio";
                                                toolkit: ComposioToolkit;
                                              }
                                            ).toolkit.auth === "none"
                                          ? uiText("composioAdd")
                                          : uiText("composioConnect")
                                      : gitInstalled()
                                        ? isZh()
                                          ? "打开"
                                          : "Open"
                                        : uiText("marketInstall")}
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

              <If when={filteredItems().length > visibleItems().length}>
                <View style={{ alignItems: "center", paddingTop: space[8] }}>
                  <View
                    role="button"
                    focusable
                    accessibilityLabel={uiText("marketShowMore")}
                    onPress={() => limit.update((n) => n + initialLimit)}
                    hoverStyle={{
                      backgroundColor: nextElevation(c()).cardHover,
                    }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      paddingVertical: space[4],
                      paddingHorizontal: space[16],
                      borderRadius: radius.md,
                      backgroundColor: c().canvas,
                      boxShadow: [...shadowSet().btn],
                      cursor: "pointer",
                    }}
                  >
                    <NextText variant="small" weight={weight.medium}>
                      {uiText("marketShowMore")}
                    </NextText>
                  </View>
                </View>
              </If>
            </View>
          </If>
        </View>
      </NextScroll>

      <If when={previewTarget()}>
        {(target) => (
          <MarketPreviewModal
            target={target()}
            preview={previewData()}
            previewLoading={previewLoading()}
            previewError={previewError()}
            actionError={actionError()}
            busy={busy()}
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

      {/* Disconnect Composio Confirmation Modal */}
      <If when={disconnectingToolkit()}>
        {(tk) => (
          <Modal
            testID="next-market-composio-disconnect-modal"
            title={uiText("composioDisconnectTitle", { name: tk().name })}
            width={confirmModalWidth}
            onClose={() => {
              if (!busy()) disconnectingToolkit.set(undefined);
            }}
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
                  onPress={() => {
                    if (!busy()) disconnectingToolkit.set(undefined);
                  }}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    paddingVertical: space[4],
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().canvas,
                    boxShadow: [...shadowSet().btn],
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
                  accessibilityLabel={uiText("composioDisconnectConfirm")}
                  onPress={() => void confirmDisconnectComposio(tk())}
                  hoverStyle={{ opacity: opacity.muted }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    paddingVertical: space[4],
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().red,
                    opacity: busy() ? opacity.disabled : 1,
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {uiText("composioDisconnectConfirm")}
                  </NextText>
                </View>
              </View>
            }
          >
            <NextText variant="small" tone="muted">
              {uiText("composioDisconnectBody", { name: tk().name })}
            </NextText>
          </Modal>
        )}
      </If>
    </View>
  );
}
