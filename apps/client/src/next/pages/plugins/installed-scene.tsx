import type {
  ComposioPluginView,
  FieldIssue,
  PluginAgentLevel,
  PluginAuditView,
  PluginBundledAgentView,
  PluginFieldView,
  PluginResults,
  PluginToolkitView,
  PluginValue,
  PluginView,
} from "@eta/client-contracts";
import type { JSX } from "nsh";
import type { InstalledComposioItem } from "../../../shared/plugins-logic";
import type { NextStatusBannerTone } from "../../ui";
import {
  Clipboard,
  effect,
  openUrl,
  signal,
  untracked,
  View,
  windowSize,
} from "nsh";
import { Input } from "nsh/base";
import { formatLocale, uiText } from "../../../i18n";
import { relativeTime, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { registerBackHandler } from "../../../shared/back-handler";
import { NEXT_PHONE_WIDTH } from "../../../shared/next-responsive";
import {
  buildConfigurePayload,
  effectiveFieldValue,
  filterComposioItems,
  groupInstalledPlugins,
  hasPendingConfigChanges,
  installedPluginStateMeta,
  linkAndOpenComposio,
  messageOfError,
  missingPluginEnvs,
  pluginAgentAccessInfo,
  pluginConfigText,
  pluginSourceExcerpt,
  pluginWarnings,
  resolveFieldError,
  validateNumericFieldInput,
} from "../../../shared/plugins-logic";
import { startProgress } from "../../../shared/progress-store";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  nextMonoFont,
  nextSansFont,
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
import {
  KubaiIcon,
  Modal,
  NextDetailSkeleton,
  NextEmptyState,
  NextListSkeleton,
  NextPopover,
  NextScroll,
  NextStatusBanner,
  NextText,
} from "../../ui";
import { SetToggle } from "../settings/settings-primitives";
import { NextPluginLogo } from "./plugin-logo";
import { PluginServersCard } from "./plugin-servers-card";

// design-value: #1152 unified 312px rail + 44px toolbar + 680px centered editorial canvas
const listWidth = 312;
const detailMaxWidth = 680;
const toolbarHeight = 44;
const confirmModalWidth = 432;
const heroLogoSize = 48;
const factLabelWidth = 128;
const statusDotSize = 6; // design-value: 6px status indicator dot in rail rows
const moreMenuMinWidth = 180; // design-value: detail overflow popover minimum width
const accessPopoverWidth = 264; // design-value: agent access explanation popover width

const COMPOSIO_PREFIX = "composio:";
const composioKey = (slug: string) => `${COMPOSIO_PREFIX}${slug}`;

function pluginBannerTone(
  tone: "red" | "warning" | "green" | "muted",
): NextStatusBannerTone {
  switch (tone) {
    case "green":
      return "success";
    case "warning":
      return "warning";
    case "red":
      return "danger";
    default:
      return "neutral";
  }
}

export function InstalledScene(props: {
  selectedName: string;
  onSelect: (name: string) => void;
  onOpenMarket: () => void;
  onAddGit: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  onOpenSkill?: (pluginName: string, skillName: string) => void;
  onImportAgent?: (pluginName: string, agent: PluginBundledAgentView) => void;
  railHeader?: JSX.Element;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const isZh = () => formatLocale().startsWith("zh");
  const shadowSet = () => nextShadowFor(c());

  const query = signal("");
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const phoneDetailOpen = signal(Boolean(props.selectedName));
  registerBackHandler({
    priority: "detail",
    enabled: () => isPhone() && phoneDetailOpen(),
    onBack: () => {
      phoneDetailOpen.set(false);
      return true;
    },
  });
  const selectPlugin = (name: string) => {
    props.onSelect(name);
    if (isPhone()) phoneDetailOpen.set(true);
  };
  const pluginsLoad = useLoadState({ targets: () => ["plugins"] });
  const plugins = () => host.list<PluginView>("plugins");
  const groups = () => groupInstalledPlugins(plugins(), query());
  const gitPlugins = () => plugins().filter((p) => p.source.kind === "git");

  // Connected / added Composio toolkits
  const composioItems = signal<InstalledComposioItem[]>([]);
  const composioManage = signal(false);
  const composioPlugins = signal<ComposioPluginView[]>([]);
  const composioError = signal("");
  const composioBusy = signal(false);
  const disconnectingComposio = signal<InstalledComposioItem | undefined>(
    undefined,
  );

  const filteredComposio = () => filterComposioItems(composioItems(), query());
  const composioViewOf = (slug: string) =>
    composioPlugins().find((one) => one.slug === slug);

  async function refreshComposioPlugins() {
    const answer = await host
      .call<PluginResults["composioPlugins"]>(
        "plugins",
        "composioPlugins",
        {},
        { silent: true },
      )
      .catch(() => undefined);
    if (Array.isArray(answer?.plugins)) composioPlugins.set(answer.plugins);
  }

  async function refreshComposioConnected() {
    const [connAnswer, addedAnswer] = await Promise.all([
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
    const connected =
      connAnswer === undefined || connAnswer.status === "error"
        ? composioItems()
            .filter((one) => one.added !== true)
            .map((one) => one.slug)
        : connAnswer.status === "ready" && Array.isArray(connAnswer.slugs)
          ? connAnswer.slugs
          : [];
    const added = (
      Array.isArray(addedAnswer?.slugs)
        ? addedAnswer.slugs
        : composioItems()
            .filter((one) => one.added === true)
            .map((one) => one.slug)
    ).filter((slug) => !connected.includes(slug));

    if (connected.length + added.length === 0) {
      composioItems.set([]);
      return;
    }

    const [status, kept] = await Promise.all([
      host
        .call<PluginResults["composioStatus"]>(
          "plugins",
          "composioStatus",
          {},
          { silent: true },
        )
        .catch(() => undefined),
      host
        .call<PluginResults["composioToolkits"]>(
          "plugins",
          "composioToolkits",
          { slugs: [...connected, ...added] },
          { silent: true },
        )
        .catch(() => undefined),
    ]);
    if (status) composioManage.set(status.enabled === true);
    const known = new Map(
      (Array.isArray(kept?.toolkits) ? kept.toolkits : []).map((t) => [
        t.slug,
        t,
      ]),
    );
    const previous = new Map(composioItems().map((one) => [one.slug, one]));
    composioItems.set(
      [...connected, ...added].map((slug) => ({
        slug,
        name: known.get(slug)?.name ?? previous.get(slug)?.name ?? slug,
        description:
          known.get(slug)?.description ?? previous.get(slug)?.description ?? "",
        ...(added.includes(slug) ? { added: true } : {}),
      })),
    );
  }

  effect(() => {
    host.subscriptionWire();
    untracked(() => {
      void refreshComposioConnected();
      void refreshComposioPlugins();
    });
  });

  effect(() => {
    const pushed = host.section<PluginToolkitView[]>("plugins", "toolkits");
    if (Array.isArray(pushed)) {
      composioPlugins.set(pushed.filter((one) => one.provider === "composio"));
    }
  });

  // Flat ordered key list for WAI-ARIA listbox ↑/↓/Home/End navigation
  const orderedKeys = () => {
    const keys: string[] = [];
    for (const g of groups()) {
      for (const p of g.items) keys.push(p.name);
    }
    for (const tk of filteredComposio()) keys.push(composioKey(tk.slug));
    return keys;
  };

  // Active selection
  const selectedComposio = () => {
    if (!props.selectedName.startsWith(COMPOSIO_PREFIX)) return undefined;
    const slug = props.selectedName.slice(COMPOSIO_PREFIX.length);
    return composioItems().find((item) => item.slug === slug);
  };

  const selected = (): PluginView | undefined => {
    if (props.selectedName.startsWith(COMPOSIO_PREFIX)) return undefined;
    const all = plugins();
    if (all.length === 0) return undefined;
    const match = all.find((p) => p.name === props.selectedName);
    if (match) return match;
    const firstGrouped = groups()[0]?.items[0];
    return firstGrouped ?? all[0];
  };

  const activeKey = () =>
    selectedComposio()
      ? composioKey(selectedComposio()!.slug)
      : (selected()?.name ?? "");

  function handleListboxKey(key: string) {
    const keys = orderedKeys();
    if (keys.length === 0) return;
    const currentIdx = keys.indexOf(activeKey());
    if (key === "ArrowDown") {
      const nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % keys.length;
      selectPlugin(keys[nextIdx]!);
    } else if (key === "ArrowUp") {
      const nextIdx =
        currentIdx <= 0 ? keys.length - 1 : (currentIdx - 1) % keys.length;
      selectPlugin(keys[nextIdx]!);
    } else if (key === "Home") {
      selectPlugin(keys[0]!);
    } else if (key === "End") {
      selectPlugin(keys[keys.length - 1]!);
    }
  }

  // Config drafts & field states
  const fieldDrafts = signal<Record<string, PluginValue | null>>({});
  const numberInputs = signal<Record<string, string>>({});
  const revealedFields = signal<Record<string, boolean>>({});
  const openAccessField = signal("");
  const fieldIssues = signal<FieldIssue[]>([]);
  const configSaving = signal(false);
  const accessBusy = signal(false);
  const configNote = signal("");
  const configError = signal("");
  const togglePending = signal("");
  const updating = signal("");
  const updatingAll = signal(false);
  const removing = signal(false);
  const removeTarget = signal<string | undefined>(undefined);
  const warningsExpanded = signal(false);
  const copiedSource = signal("");
  const copiedSkill = signal("");
  const moreMenuOpen = signal(false);
  const testAllTick = signal(0);

  effect(() => {
    void selected()?.name;
    untracked(() => {
      fieldDrafts.set({});
      numberInputs.set({});
      revealedFields.set({});
      openAccessField.set("");
      fieldIssues.set([]);
      configNote.set("");
      configError.set("");
      warningsExpanded.set(false);
      copiedSource.set("");
      moreMenuOpen.set(false);
    });
  });

  const setDraft = (key: string, value: PluginValue | null) => {
    fieldDrafts.update((prev) => ({ ...prev, [key]: value }));
    fieldIssues.update((prev) => prev.filter((i) => i.field !== key));
    configNote.set("");
    configError.set("");
  };

  const clearDraft = (key: string) => {
    fieldDrafts.update((prev) => {
      if (!Object.hasOwn(prev, key)) return prev;
      const { [key]: _, ...rest } = prev;
      return rest;
    });
    fieldIssues.update((prev) => prev.filter((i) => i.field !== key));
    configNote.set("");
    configError.set("");
  };

  async function toggleEnabled(item: PluginView) {
    if (togglePending() === item.name) return;
    togglePending.set(item.name);
    try {
      await host.action(() =>
        host.call("plugins", "setEnabled", {
          name: item.name,
          enabled: !item.enabled,
        }),
      );
    } finally {
      if (togglePending() === item.name) togglePending.set("");
    }
  }

  async function toggleComposioEnabled(view: ComposioPluginView) {
    if (togglePending() === view.name) return;
    togglePending.set(view.name);
    composioError.set("");
    try {
      await host.action(() =>
        host.call("plugins", "setEnabled", {
          name: view.name,
          enabled: !view.enabled,
        }),
      );
      await refreshComposioPlugins();
    } finally {
      if (togglePending() === view.name) togglePending.set("");
    }
  }

  async function reconnectComposio(slug: string) {
    if (composioBusy()) return;
    composioBusy.set(true);
    composioError.set("");
    try {
      await linkAndOpenComposio(host, openUrl, slug);
    } catch (err) {
      composioError.set(messageOfError(err));
    } finally {
      composioBusy.set(false);
    }
  }

  async function confirmDisconnectComposio(item: InstalledComposioItem) {
    if (composioBusy()) return;
    composioBusy.set(true);
    composioError.set("");
    try {
      const done = await host.call<PluginResults["composioDisconnect"]>(
        "plugins",
        "composioDisconnect",
        { slug: item.slug },
      );
      if (done.status === "ready") {
        composioItems.update((all) => all.filter((o) => o.slug !== item.slug));
        disconnectingComposio.set(undefined);
        if (props.selectedName === composioKey(item.slug)) props.onSelect("");
        void refreshComposioConnected();
        void refreshComposioPlugins();
      } else {
        composioError.set(uiText("composioDisconnectFailed"));
      }
    } catch (err) {
      composioError.set(messageOfError(err));
    } finally {
      composioBusy.set(false);
    }
  }

  async function removeAddedComposio(slug: string) {
    if (composioBusy()) return;
    composioBusy.set(true);
    composioError.set("");
    try {
      await host.call<PluginResults["composioRemove"]>(
        "plugins",
        "composioRemove",
        { slug },
      );
      composioItems.update((all) => all.filter((o) => o.slug !== slug));
      if (props.selectedName === composioKey(slug)) props.onSelect("");
      void refreshComposioPlugins();
    } catch (err) {
      composioError.set(messageOfError(err));
    } finally {
      composioBusy.set(false);
    }
  }

  async function setFieldLevel(
    pluginName: string,
    field: PluginFieldView,
    level: PluginAgentLevel,
  ) {
    if (configSaving() || accessBusy() || !field.levels.includes(level)) return;
    accessBusy.set(true);
    openAccessField.set("");
    try {
      await host.action(() =>
        host.call("plugins", "setLevel", {
          name: pluginName,
          field: field.name,
          level,
        }),
      );
    } finally {
      accessBusy.set(false);
    }
  }

  async function saveConfig(item: PluginView) {
    if (configSaving() || accessBusy()) return;
    const hasNumericIssue = item.fields.some(
      (f) =>
        Object.hasOwn(numberInputs(), f.name) &&
        validateNumericFieldInput(f, numberInputs()[f.name]) !== "",
    );
    if (hasNumericIssue) return;
    if (!hasPendingConfigChanges(item.fields, fieldDrafts(), numberInputs()))
      return;

    configSaving.set(true);
    configNote.set("");
    configError.set("");
    try {
      const payload = buildConfigurePayload(
        item.fields,
        fieldDrafts(),
        numberInputs(),
      );
      const result = await host.action(() =>
        host.call<PluginResults["configure"]>("plugins", "configure", {
          name: item.name,
          values: payload,
        }),
      );
      if (result) {
        fieldIssues.set(result.issues);
        if (result.issues.length === 0) {
          fieldDrafts.set({});
          numberInputs.set({});
          if (result.state === "ready") {
            configNote.set(isZh() ? "已保存" : "Saved");
          } else {
            const missingEnvs = missingPluginEnvs(item);
            if (missingEnvs.length > 0) {
              const names = missingEnvs
                .map((e) =>
                  item.servers.length > 1 ? `${e.server}: ${e.name}` : e.name,
                )
                .join(", ");
              configError.set(uiText("configureMissingEnv", { names }));
            } else {
              configNote.set(isZh() ? "已保存" : "Saved");
            }
          }
        }
      }
    } finally {
      configSaving.set(false);
    }
  }

  function updateGitPlugin(name: string) {
    if (updating()) return;
    updating.set(name);
    const progress = startProgress({
      id: `plugin-update-${name}`,
      icon: "plugins",
      title: uiText("updating"),
      detail: name,
    });
    void (async () => {
      try {
        await host.call("plugins", "update", { name });
        progress.complete({ title: name, detail: uiText("completed") });
      } catch (cause) {
        const message = messageOfError(cause);
        host.error.set(message);
        progress.fail({
          title: name,
          detail: message,
          onRetry: () => updateGitPlugin(name),
        });
      } finally {
        if (updating() === name) updating.set("");
      }
    })();
  }

  function updateAllGitPlugins() {
    if (updatingAll() || gitPlugins().length === 0) return;
    updatingAll.set(true);
    const progress = startProgress({
      id: "plugin-update-all",
      icon: "plugins",
      title: isZh() ? "正在更新全部插件" : "Updating all plugins",
      detail: `${gitPlugins().length}`,
    });
    void (async () => {
      try {
        await host.call("plugins", "update", {});
        progress.complete({
          title: isZh() ? "插件已更新" : "Plugins updated",
          detail: uiText("completed"),
        });
      } catch (cause) {
        const message = messageOfError(cause);
        host.error.set(message);
        progress.fail({
          title: isZh() ? "更新失败" : "Update failed",
          detail: message,
        });
      } finally {
        updatingAll.set(false);
      }
    })();
  }

  async function confirmRemovePlugin() {
    const name = removeTarget();
    if (!name || removing()) return;
    removing.set(true);
    try {
      await host.action(() => host.call("plugins", "remove", { name }));
      removeTarget.set(undefined);
      if (props.selectedName === name) props.onSelect("");
    } finally {
      removing.set(false);
    }
  }

  const auditFor = (pluginName: string) =>
    (host.section<PluginAuditView[]>("plugins", "audit") ?? []).filter(
      (a) => a.plugin === pluginName,
    );

  const el = () => nextElevation(c());

  return (
    <View
      testID="next-plugins-installed-scene"
      style={{ ...row, ...grow, alignItems: "stretch" }}
    >
      {/* Left 312px Full-Bleed Recessed Rail */}
      <If when={!isPhone() || !phoneDetailOpen()}>
        <View
          style={{
            width: isPhone() ? "100%" : listWidth,
            flex: isPhone() ? 1 : undefined,
            flexShrink: 0,
            backgroundColor: el().recessed,
            borderRightWidth: isPhone() ? 0 : border.hair,
            borderColor: el().isDark ? el().railBorder : c().border,
          }}
        >
          {/* Unified 44px Rail Header (Installed · N | Skills) */}
          <If when={props.railHeader}>{props.railHeader}</If>

          {/* Search + Browse Market / Update all bar */}
          <View
            style={{
              paddingHorizontal: space[12],
              paddingTop: space[8],
              paddingBottom: space[8],
              gap: space[8],
            }}
          >
            <View
              style={{
                ...row,
                height: control.md,
                paddingHorizontal: space[8],
                borderRadius: radius.lg,
                ...el().cardStyle,
                gap: space[4],
              }}
            >
              <KubaiIcon name="search" sm tone="muted" />
              <Input
                testID="next-plugins-installed-search"
                accessibilityLabel={
                  isZh() ? "筛选已安装插件" : "Filter installed plugins"
                }
                placeholder={
                  isZh() ? "搜索插件、技能或服务…" : "Filter plugins, skills…"
                }
                value={query()}
                onChange={({ value }) => query.set(value)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  ...textStyle(type("small")),
                  fontFamily: nextSansFont,
                  color: c().ink,
                  placeholderColor: c().faint,
                }}
              />
              <If when={query().trim()}>
                <View
                  role="button"
                  focusable
                  accessibilityLabel={isZh() ? "清空搜索" : "Clear filter"}
                  onPress={() => query.set("")}
                  style={{ cursor: "pointer", paddingHorizontal: space[2] }}
                >
                  <NextText variant="caption" tone="muted">
                    ×
                  </NextText>
                </View>
              </If>
            </View>

            <View
              style={{
                ...row,
                height: control.sm,
                justifyContent: "space-between",
                gap: space[8],
              }}
            >
              <View
                testID="next-plugins-browse-market-btn"
                role="button"
                focusable
                accessibilityLabel={isZh() ? "浏览商城" : "Browse Market"}
                onPress={props.onOpenMarket}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  height: control.sm,
                  paddingHorizontal: space[4],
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
                  {isZh() ? "浏览商城 →" : "Browse Market →"}
                </NextText>
              </View>

              <If when={gitPlugins().length > 0}>
                <View
                  testID="next-plugins-update-all-btn"
                  role="button"
                  focusable
                  accessibilityLabel={
                    isZh() ? "更新全部 Git 插件" : "Update all git plugins"
                  }
                  onPress={updateAllGitPlugins}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.sm,
                    paddingHorizontal: space[4],
                    borderRadius: radius.md,
                    opacity: updatingAll() ? opacity.disabled : 1,
                    cursor: "pointer",
                  }}
                >
                  <NextText variant="caption" tone="muted" mono tabular>
                    {updatingAll()
                      ? isZh()
                        ? "更新中…"
                        : "Updating…"
                      : isZh()
                        ? `全部更新 · ${gitPlugins().length}`
                        : `Update all · ${gitPlugins().length}`}
                  </NextText>
                </View>
              </If>
            </View>
          </View>

          {/* WAI-ARIA Listbox Rail */}
          <NextScroll style={grow} scrollbar={false}>
            <View
              role="listbox"
              accessibilityLabel={
                isZh() ? "已安装插件列表" : "Installed plugins"
              }
              onKeyDown={(e) => handleListboxKey(e.key)}
              style={{
                paddingHorizontal: space[12],
                paddingBottom: space[16],
                gap: space[12],
              }}
            >
              <If
                when={groups().length > 0 || filteredComposio().length > 0}
                else={
                  <NextEmptyState
                    testID="next-plugins-installed-empty"
                    size="page"
                    load={pluginsLoad}
                    status={
                      query().trim() &&
                      (plugins().length > 0 || composioItems().length > 0)
                        ? "empty"
                        : pluginsLoad.shown()
                    }
                    loading={
                      <NextListSkeleton
                        label={uiText("loadingPlugins")}
                        compact
                        rows={5}
                      />
                    }
                    empty={{
                      icon: "plugins",
                      title: query().trim()
                        ? isZh()
                          ? "无匹配插件"
                          : "No matching plugins"
                        : isZh()
                          ? "尚未安装插件"
                          : "No plugins installed",
                      description: query().trim()
                        ? undefined
                        : isZh()
                          ? "从插件商城浏览并安装，或通过 Git 仓库添加。"
                          : "Browse Market to discover plugins or add one from Git.",
                      actions: query().trim()
                        ? [
                            {
                              label: uiText("clearSearch"),
                              onPress: () => query.set(""),
                            },
                          ]
                        : [
                            {
                              label: isZh() ? "浏览商城" : "Browse Market",
                              onPress: props.onOpenMarket,
                            },
                          ],
                    }}
                  />
                }
              >
                <Each of={groups()} key={(g) => g.key}>
                  {(group) => (
                    <View style={{ gap: space[4] }}>
                      <View
                        style={{
                          ...row,
                          justifyContent: "space-between",
                          paddingHorizontal: space[4],
                        }}
                      >
                        <NextText
                          variant="caption"
                          tone="faint"
                          weight={weight.strong}
                        >
                          {group().label}
                        </NextText>
                        <NextText variant="caption" tone="faint" mono tabular>
                          {String(group().items.length)}
                        </NextText>
                      </View>
                      <View style={{ gap: space[2] }}>
                        <Each of={group().items} key={(p) => p.name}>
                          {(pl) => {
                            const meta = () => installedPluginStateMeta(pl());
                            const isActive = () => activeKey() === pl().name;
                            const dotBg = () =>
                              meta().tone === "red"
                                ? c().red
                                : meta().tone === "warning"
                                  ? c().warning
                                  : meta().tone === "green"
                                    ? c().green
                                    : c().faint;
                            return (
                              <View
                                testID={`next-plugin-item:${pl().name}`}
                                role="option"
                                focusable
                                accessibilityLabel={pl().name}
                                accessibilityState={{ selected: isActive() }}
                                onPress={() => selectPlugin(pl().name)}
                                hoverStyle={
                                  isActive()
                                    ? undefined
                                    : { backgroundColor: c().selectedSoft }
                                }
                                focusVisibleStyle={focusRing(c(), "inset")}
                                style={{
                                  ...row,
                                  gap: space[8],
                                  paddingVertical: space[8],
                                  paddingHorizontal: space[8],
                                  borderRadius: radius.lg,
                                  ...(isActive()
                                    ? el().cardStyle
                                    : el().cardGhostStyle),
                                  cursor: "pointer",
                                }}
                              >
                                <NextPluginLogo
                                  name={pl().name}
                                  installed
                                  size={control.md}
                                />
                                <View
                                  style={{
                                    flex: 1,
                                    minWidth: 0,
                                    gap: space[2],
                                  }}
                                >
                                  <View
                                    style={{
                                      ...row,
                                      justifyContent: "space-between",
                                      gap: space[4],
                                    }}
                                  >
                                    <NextText
                                      variant="small"
                                      weight={weight.strong}
                                      lines={1}
                                      style={{ flex: 1, minWidth: 0 }}
                                    >
                                      {pl().name}
                                    </NextText>
                                    <View
                                      style={{
                                        width: statusDotSize,
                                        height: statusDotSize,
                                        borderRadius: radius.pill,
                                        backgroundColor: dotBg(),
                                        flexShrink: 0,
                                      }}
                                    />
                                  </View>
                                  <NextText
                                    variant="caption"
                                    tone={
                                      meta().tone === "red"
                                        ? "red"
                                        : meta().tone === "warning"
                                          ? "warningInk"
                                          : "muted"
                                    }
                                    lines={1}
                                  >
                                    {meta().reason}
                                  </NextText>
                                </View>
                              </View>
                            );
                          }}
                        </Each>
                      </View>
                    </View>
                  )}
                </Each>

                {/* Connected / Added Composio Toolkits */}
                <If when={filteredComposio().length > 0}>
                  <View style={{ gap: space[4] }}>
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        paddingHorizontal: space[4],
                      }}
                    >
                      <NextText
                        variant="caption"
                        tone="faint"
                        weight={weight.strong}
                      >
                        Composio
                      </NextText>
                      <NextText variant="caption" tone="faint" mono tabular>
                        {String(filteredComposio().length)}
                      </NextText>
                    </View>
                    <View style={{ gap: space[2] }}>
                      <Each of={filteredComposio()} key={(t) => t.slug}>
                        {(tk) => {
                          const key = () => composioKey(tk().slug);
                          const isActive = () => activeKey() === key();
                          const view = () => composioViewOf(tk().slug);
                          const dotBg = () =>
                            view()?.state === "error"
                              ? c().red
                              : view()?.enabled === false
                                ? c().faint
                                : c().green;
                          return (
                            <View
                              testID={`next-composio-item:${tk().slug}`}
                              role="option"
                              focusable
                              accessibilityLabel={tk().name}
                              accessibilityState={{ selected: isActive() }}
                              onPress={() => selectPlugin(key())}
                              hoverStyle={
                                isActive()
                                  ? undefined
                                  : { backgroundColor: c().selectedSoft }
                              }
                              focusVisibleStyle={focusRing(c(), "inset")}
                              style={{
                                ...row,
                                gap: space[8],
                                paddingVertical: space[8],
                                paddingHorizontal: space[8],
                                borderRadius: radius.lg,
                                ...(isActive()
                                  ? el().cardStyle
                                  : el().cardGhostStyle),
                                cursor: "pointer",
                              }}
                            >
                              <NextPluginLogo
                                name={tk().name}
                                composio={tk().slug}
                                size={control.md}
                              />
                              <View
                                style={{ flex: 1, minWidth: 0, gap: space[2] }}
                              >
                                <View
                                  style={{
                                    ...row,
                                    justifyContent: "space-between",
                                    gap: space[4],
                                  }}
                                >
                                  <NextText
                                    variant="small"
                                    weight={weight.strong}
                                    lines={1}
                                    style={{ flex: 1, minWidth: 0 }}
                                  >
                                    {tk().name}
                                  </NextText>
                                  <View
                                    style={{
                                      width: statusDotSize,
                                      height: statusDotSize,
                                      borderRadius: radius.pill,
                                      backgroundColor: dotBg(),
                                      flexShrink: 0,
                                    }}
                                  />
                                </View>
                                <NextText
                                  variant="caption"
                                  tone="muted"
                                  mono
                                  lines={1}
                                >
                                  {`@composio/${tk().slug}`}
                                </NextText>
                              </View>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </View>
                </If>
              </If>
            </View>
          </NextScroll>
        </View>
      </If>

      {/* Right Detail Canvas */}
      <If when={!isPhone() || phoneDetailOpen()}>
        <View style={{ ...grow, backgroundColor: c().canvas }}>
          {/* Phone back bar */}
          <If when={isPhone()}>
            <View
              testID="next-plugins-phone-back-bar"
              style={{
                ...row,
                height: toolbarHeight,
                paddingHorizontal: space[12],
                borderBottomWidth: border.hair,
                borderColor: c().border,
                gap: space[8],
                flexShrink: 0,
              }}
            >
              <View
                role="button"
                focusable
                onPress={() => phoneDetailOpen.set(false)}
                style={{ ...row, gap: space[4], cursor: "pointer" }}
              >
                <KubaiIcon name="back" sm />
                <NextText variant="small" weight={weight.medium}>
                  {isZh() ? "已安装" : "Installed"}
                </NextText>
              </View>
            </View>
          </If>

          {/* Local / Git Plugin Detail */}
          <If
            when={selected()}
            else={
              <If
                when={selectedComposio()}
                else={
                  <If
                    when={pluginsLoad.status() === "loading"}
                    else={
                      <NextEmptyState
                        testID="next-plugins-detail-empty"
                        size="page"
                        status="empty"
                        loading={null}
                        empty={{
                          icon: "plugins",
                          title: isZh() ? "选择一个插件" : "Select a plugin",
                          description: isZh()
                            ? "查看连接状态、凭据配置、MCP 服务与内置技能。"
                            : "Inspect health, credentials, MCP servers, and bundled skills.",
                        }}
                      />
                    }
                  >
                    <NextDetailSkeleton label={uiText("loadingPlugins")} />
                  </If>
                }
              >
                {(tk) => {
                  const view = () => composioViewOf(tk().slug);
                  return (
                    <View
                      testID={`next-composio-detail:${tk().slug}`}
                      style={grow}
                    >
                      {/* Flush 44px Toolbar for Composio */}
                      <View
                        style={{
                          ...row,
                          height: toolbarHeight,
                          paddingHorizontal: space[16],
                          borderBottomWidth: border.hair,
                          borderColor: c().border,
                          justifyContent: "space-between",
                          gap: space[8],
                          flexShrink: 0,
                        }}
                      >
                        <NextText variant="caption" tone="muted" mono lines={1}>
                          {`Composio · @composio/${tk().slug}`}
                        </NextText>
                        <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                          <If when={!tk().added && composioManage()}>
                            <View
                              role="button"
                              focusable
                              onPress={() => void reconnectComposio(tk().slug)}
                              hoverStyle={{ backgroundColor: c().selectedSoft }}
                              focusVisibleStyle={focusRing(c())}
                              style={{
                                height: control.sm,
                                paddingHorizontal: space[8],
                                borderRadius: radius.md,
                                backgroundColor: c().canvas,
                                boxShadow: [...shadowSet().btn],
                                justifyContent: "center",
                                cursor: "pointer",
                              }}
                            >
                              <NextText
                                variant="caption"
                                weight={weight.medium}
                              >
                                {uiText("composioReconnect")}
                              </NextText>
                            </View>
                          </If>
                          <If when={view()}>
                            {(v) => (
                              <SetToggle
                                testID={`next-composio-toggle:${tk().slug}`}
                                checked={v().enabled}
                                label={tk().name}
                                disabled={togglePending() === v().name}
                                onChange={() => void toggleComposioEnabled(v())}
                              />
                            )}
                          </If>
                          <View
                            testID={`next-composio-remove:${tk().slug}`}
                            role="button"
                            focusable
                            onPress={() => {
                              if (tk().added)
                                void removeAddedComposio(tk().slug);
                              else disconnectingComposio.set(tk());
                            }}
                            hoverStyle={{ backgroundColor: c().redFill }}
                            focusVisibleStyle={focusRing(c())}
                            style={{
                              height: control.sm,
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              justifyContent: "center",
                              cursor: "pointer",
                            }}
                          >
                            <NextText
                              variant="caption"
                              tone="red"
                              weight={weight.medium}
                            >
                              {tk().added
                                ? uiText("composioRemove")
                                : uiText("composioDisconnect")}
                            </NextText>
                          </View>
                        </View>
                      </View>

                      {/* Centered 680px Composio Detail Canvas */}
                      <NextScroll style={grow} scrollbar={false}>
                        <View
                          style={{
                            width: "100%",
                            maxWidth: detailMaxWidth,
                            alignSelf: "center",
                            paddingHorizontal: space[24],
                            paddingVertical: space[24],
                            gap: space[20],
                          }}
                        >
                          <View
                            style={{
                              ...row,
                              gap: space[12],
                              alignItems: "flex-start",
                            }}
                          >
                            <NextPluginLogo
                              name={tk().name}
                              composio={tk().slug}
                              size={heroLogoSize}
                            />
                            <View
                              style={{ flex: 1, minWidth: 0, gap: space[4] }}
                            >
                              <NextText variant="title" weight={weight.bold}>
                                {tk().name}
                              </NextText>
                              <If when={tk().description}>
                                <NextText variant="body" tone="mutedInk">
                                  {tk().description}
                                </NextText>
                              </If>
                            </View>
                          </View>

                          <If when={composioError()}>
                            <NextStatusBanner
                              tone="danger"
                              role="alert"
                              compact
                              message={composioError()}
                            />
                          </If>

                          <View
                            style={{
                              borderTopWidth: border.hair,
                              borderBottomWidth: border.hair,
                              borderColor: c().border,
                            }}
                          >
                            <View
                              style={{
                                ...row,
                                gap: space[12],
                                paddingVertical: space[8],
                              }}
                            >
                              <NextText
                                variant="caption"
                                tone="muted"
                                style={{ width: factLabelWidth, flexShrink: 0 }}
                              >
                                {isZh() ? "套件标识" : "Package"}
                              </NextText>
                              <NextText variant="caption" mono>
                                {`@composio/${tk().slug}`}
                              </NextText>
                            </View>
                            <View
                              style={{
                                ...row,
                                gap: space[12],
                                paddingVertical: space[8],
                                borderTopWidth: border.hair,
                                borderColor: c().border,
                              }}
                            >
                              <NextText
                                variant="caption"
                                tone="muted"
                                style={{ width: factLabelWidth, flexShrink: 0 }}
                              >
                                {isZh() ? "连接方式" : "Authentication"}
                              </NextText>
                              <NextText variant="caption">
                                {tk().added
                                  ? isZh()
                                    ? "免登录（Composio 托管）"
                                    : "No sign-in required (Composio)"
                                  : isZh()
                                    ? "Composio OAuth 已连接"
                                    : "Connected via Composio OAuth"}
                              </NextText>
                            </View>
                            <View
                              style={{
                                ...row,
                                gap: space[12],
                                paddingVertical: space[8],
                                borderTopWidth: border.hair,
                                borderColor: c().border,
                              }}
                            >
                              <NextText
                                variant="caption"
                                tone="muted"
                                style={{ width: factLabelWidth, flexShrink: 0 }}
                              >
                                {isZh() ? "状态" : "Status"}
                              </NextText>
                              <NextText
                                variant="caption"
                                tone={
                                  view()?.state === "error"
                                    ? "red"
                                    : view()?.enabled === false
                                      ? "muted"
                                      : "green"
                                }
                              >
                                {view()?.state === "error"
                                  ? isZh()
                                    ? "连接异常"
                                    : "Error"
                                  : view()?.enabled === false
                                    ? isZh()
                                      ? "已停用"
                                      : "Disabled"
                                    : isZh()
                                      ? "运行中"
                                      : "Active"}
                              </NextText>
                            </View>
                          </View>
                        </View>
                      </NextScroll>
                    </View>
                  );
                }}
              </If>
            }
          >
            {(pl) => {
              const meta = () => installedPluginStateMeta(pl());
              const srcInfo = () => pluginSourceExcerpt(pl().source);
              const warnings = () => pluginWarnings(pl());
              const isDirty = () =>
                hasPendingConfigChanges(
                  pl().fields,
                  fieldDrafts(),
                  numberInputs(),
                );
              const auditEntries = () => auditFor(pl().name);
              const providesSummary = () => {
                const parts: string[] = [];
                if (pl().servers.length > 0) {
                  parts.push(`${pl().servers.length} MCP`);
                }
                if (pl().skills.length > 0) {
                  parts.push(
                    isZh()
                      ? `${pl().skills.length} 技能`
                      : `${pl().skills.length} skill${pl().skills.length === 1 ? "" : "s"}`,
                  );
                }
                if ((pl().bundledAgents?.length ?? 0) > 0) {
                  parts.push(
                    isZh()
                      ? `${pl().bundledAgents!.length} 智能体`
                      : `${pl().bundledAgents!.length} agent${pl().bundledAgents!.length === 1 ? "" : "s"}`,
                  );
                }
                return parts.length > 0 ? parts.join(" · ") : "—";
              };

              return (
                <View testID={`next-plugin-detail:${pl().name}`} style={grow}>
                  {/* Flush 44px Detail Toolbar */}
                  <View
                    style={{
                      ...row,
                      height: toolbarHeight,
                      paddingHorizontal: space[16],
                      borderBottomWidth: border.hair,
                      borderColor: c().border,
                      justifyContent: "space-between",
                      gap: space[8],
                      flexShrink: 0,
                    }}
                  >
                    {/* Left: source @ sha copy chip + version */}
                    <View
                      style={{
                        ...row,
                        gap: space[8],
                        flex: 1,
                        minWidth: 0,
                      }}
                    >
                      <View
                        testID={`next-plugin-copy-source:${pl().name}`}
                        role="button"
                        focusable
                        accessibilityLabel={
                          isZh() ? "复制来源地址" : "Copy source"
                        }
                        onPress={() => {
                          Clipboard.writeText(srcInfo().clipboard);
                          copiedSource.set(pl().name);
                          setTimeout(() => {
                            if (copiedSource() === pl().name)
                              copiedSource.set("");
                          }, 1600);
                        }}
                        hoverStyle={{ backgroundColor: c().selectedSoft }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          gap: space[4],
                          paddingHorizontal: space[4],
                          height: control.sm,
                          borderRadius: radius.sm,
                          minWidth: 0,
                          flexShrink: 1,
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="caption" tone="muted" mono lines={1}>
                          {copiedSource() === pl().name
                            ? isZh()
                              ? "已复制来源"
                              : "Copied source"
                            : srcInfo().label}
                        </NextText>
                        <KubaiIcon name="copy" sm tone="muted" />
                      </View>
                      <If when={pl().version}>
                        <NextText
                          variant="caption"
                          tone="faint"
                          mono
                          style={{ flexShrink: 0 }}
                        >
                          {`v${pl().version!.replace(/^v/, "")}`}
                        </NextText>
                      </If>
                    </View>

                    {/* Right: Test servers, Update, always-reachable SetToggle, and ⋯ menu (with Remove) */}
                    <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                      <If when={pl().servers.length > 0}>
                        <View
                          testID={`next-plugin-test-all:${pl().name}`}
                          role="button"
                          focusable
                          accessibilityLabel={
                            isZh() ? "测试全部服务" : "Test servers"
                          }
                          onPress={() => testAllTick.update((n) => n + 1)}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            height: control.sm,
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor: c().canvas,
                            boxShadow: [...shadowSet().btn],
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <NextText variant="caption" weight={weight.medium}>
                            {isZh() ? "测试服务" : "Test servers"}
                          </NextText>
                        </View>
                      </If>

                      <If when={pl().source.kind === "git"}>
                        <View
                          testID={`next-plugin-update:${pl().name}`}
                          role="button"
                          focusable
                          accessibilityLabel={uiText("update")}
                          onPress={() => updateGitPlugin(pl().name)}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            height: control.sm,
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            backgroundColor: c().canvas,
                            boxShadow: [...shadowSet().btn],
                            opacity:
                              updating() === pl().name ? opacity.disabled : 1,
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <NextText variant="caption" weight={weight.medium}>
                            {updating() === pl().name
                              ? uiText("updating")
                              : uiText("update")}
                          </NextText>
                        </View>
                      </If>

                      {/* Always-reachable 34x20 SetToggle even when pl().problem !== null */}
                      <SetToggle
                        testID={`next-plugin-toggle:${pl().name}`}
                        checked={pl().enabled}
                        label={
                          isZh() ? `启用 ${pl().name}` : `Enable ${pl().name}`
                        }
                        disabled={togglePending() === pl().name}
                        onChange={() => void toggleEnabled(pl())}
                      />

                      {/* ⋯ Overflow Menu separating destructive Remove from Update */}
                      <NextPopover
                        open={moreMenuOpen()}
                        onOpenChange={moreMenuOpen.set}
                        placement="bottom"
                        align="end"
                        popupStyle={{
                          minWidth: moreMenuMinWidth,
                          padding: space[4],
                        }}
                        trigger={
                          <View
                            testID={`next-plugin-more:${pl().name}`}
                            role="button"
                            focusable
                            accessibilityLabel={
                              isZh() ? "更多操作" : "More actions"
                            }
                            accessibilityState={{ expanded: moreMenuOpen() }}
                            onPress={() => moreMenuOpen.update((v) => !v)}
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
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
                            <KubaiIcon name="more" sm />
                          </View>
                        }
                      >
                        <View style={{ gap: space[2] }}>
                          <View
                            role="button"
                            focusable
                            onPress={() => {
                              Clipboard.writeText(srcInfo().clipboard);
                              copiedSource.set(pl().name);
                              moreMenuOpen.set(false);
                            }}
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            style={{
                              ...row,
                              height: control.md,
                              paddingHorizontal: space[8],
                              borderRadius: radius.sm,
                              gap: space[8],
                              cursor: "pointer",
                            }}
                          >
                            <KubaiIcon name="copy" sm tone="muted" />
                            <NextText variant="small">
                              {isZh() ? "复制来源地址" : "Copy source"}
                            </NextText>
                          </View>
                          <If when={props.onRefresh}>
                            <View
                              role="button"
                              focusable
                              onPress={() => {
                                moreMenuOpen.set(false);
                                props.onRefresh?.();
                              }}
                              hoverStyle={{ backgroundColor: c().selectedSoft }}
                              style={{
                                ...row,
                                height: control.md,
                                paddingHorizontal: space[8],
                                borderRadius: radius.sm,
                                gap: space[8],
                                cursor: "pointer",
                              }}
                            >
                              <KubaiIcon name="refresh" sm tone="muted" />
                              <NextText variant="small">
                                {isZh() ? "重新检查环境" : "Recheck machines"}
                              </NextText>
                            </View>
                          </If>
                          <If when={pl().source.kind === "git"}>
                            <View
                              style={{
                                height: border.hair,
                                backgroundColor: c().border,
                                marginVertical: space[2],
                              }}
                            />
                            <View
                              testID={`next-plugin-remove:${pl().name}`}
                              role="button"
                              focusable
                              onPress={() => {
                                moreMenuOpen.set(false);
                                removeTarget.set(pl().name);
                              }}
                              hoverStyle={{ backgroundColor: c().redFill }}
                              style={{
                                ...row,
                                height: control.md,
                                paddingHorizontal: space[8],
                                borderRadius: radius.sm,
                                gap: space[8],
                                cursor: "pointer",
                              }}
                            >
                              <NextText
                                variant="small"
                                tone="red"
                                weight={weight.medium}
                              >
                                {isZh() ? "移除插件…" : "Remove plugin…"}
                              </NextText>
                            </View>
                          </If>
                        </View>
                      </NextPopover>
                    </View>
                  </View>

                  {/* Centered 680px Editorial Canvas */}
                  <NextScroll style={grow} scrollbar={false}>
                    <View
                      style={{
                        width: "100%",
                        maxWidth: detailMaxWidth,
                        alignSelf: "center",
                        paddingHorizontal: isPhone() ? space[16] : space[24],
                        paddingVertical: space[24],
                        gap: space[24],
                      }}
                    >
                      {/* Hero */}
                      <View
                        style={{
                          ...row,
                          gap: space[12],
                          alignItems: "flex-start",
                        }}
                      >
                        <NextPluginLogo
                          name={pl().name}
                          installed
                          size={heroLogoSize}
                        />
                        <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                          <View
                            style={{
                              ...row,
                              gap: space[8],
                              flexWrap: "wrap",
                            }}
                          >
                            <NextText variant="title" weight={weight.bold}>
                              {pl().name}
                            </NextText>
                            <If when={meta().group !== "active"}>
                              <View
                                style={{
                                  paddingHorizontal: space[4],
                                  paddingVertical: space[2],
                                  borderRadius: radius.sm,
                                  backgroundColor:
                                    meta().tone === "red"
                                      ? c().redFill
                                      : meta().tone === "warning"
                                        ? c().warningFill
                                        : c().selected,
                                }}
                              >
                                <NextText
                                  variant="caption"
                                  tone={
                                    meta().tone === "red"
                                      ? "red"
                                      : meta().tone === "warning"
                                        ? "warningInk"
                                        : "muted"
                                  }
                                  weight={weight.strong}
                                >
                                  {meta().label}
                                </NextText>
                              </View>
                            </If>
                          </View>
                          <If when={pl().description}>
                            <NextText variant="body" tone="mutedInk">
                              {pl().description}
                            </NextText>
                          </If>
                        </View>
                      </View>

                      {/* Conditional Status Banner (only on Failed, Needs config, or warnings) */}
                      <If
                        when={
                          meta().group === "attention" || warnings().length > 0
                        }
                      >
                        <View style={{ gap: space[8] }}>
                          <NextStatusBanner
                            testID={`next-plugin-status-banner:${pl().name}`}
                            tone={pluginBannerTone(
                              meta().group === "attention"
                                ? meta().tone
                                : "warning",
                            )}
                            title={
                              meta().group === "attention"
                                ? `${meta().label} · ${meta().reason}`
                                : warnings()[0]?.text
                            }
                            trailing={
                              warnings().length > 1 ? (
                                <View
                                  role="button"
                                  focusable
                                  onPress={() =>
                                    warningsExpanded.update((v) => !v)
                                  }
                                  style={{ cursor: "pointer" }}
                                >
                                  <NextText variant="caption" tone="mutedInk">
                                    {warningsExpanded()
                                      ? isZh()
                                        ? "收起详情"
                                        : "Hide details"
                                      : isZh()
                                        ? `详情 (${warnings().length})`
                                        : `Details (${warnings().length})`}
                                  </NextText>
                                </View>
                              ) : undefined
                            }
                          />
                          <If
                            when={warningsExpanded() && warnings().length > 0}
                          >
                            <View
                              style={{
                                paddingHorizontal: space[12],
                                gap: space[4],
                              }}
                            >
                              <Each of={warnings()} key={(w) => w.text}>
                                {(w) => (
                                  <NextText
                                    variant="caption"
                                    tone={w().blocking ? "warningInk" : "muted"}
                                  >
                                    {`• ${w().text}`}
                                  </NextText>
                                )}
                              </Each>
                            </View>
                          </If>
                        </View>
                      </If>

                      {/* Hairline <dl> Facts Strip */}
                      <View
                        style={{
                          borderTopWidth: border.hair,
                          borderBottomWidth: border.hair,
                          borderColor: c().border,
                        }}
                      >
                        <View
                          style={{
                            ...row,
                            alignItems: "flex-start",
                            gap: space[12],
                            paddingVertical: space[8],
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone="muted"
                            style={{ width: factLabelWidth, flexShrink: 0 }}
                          >
                            {isZh() ? "来源" : "Source"}
                          </NextText>
                          <NextText
                            variant="caption"
                            tone="ink"
                            mono
                            style={{ flex: 1, minWidth: 0 }}
                          >
                            {srcInfo().label}
                          </NextText>
                        </View>

                        <View
                          style={{
                            ...row,
                            alignItems: "flex-start",
                            gap: space[12],
                            paddingVertical: space[8],
                            borderTopWidth: border.hair,
                            borderColor: c().border,
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone="muted"
                            style={{ width: factLabelWidth, flexShrink: 0 }}
                          >
                            {isZh() ? "提供能力" : "Provides"}
                          </NextText>
                          <NextText variant="caption" tone="ink" mono>
                            {providesSummary()}
                          </NextText>
                        </View>

                        <View
                          style={{
                            ...row,
                            alignItems: "flex-start",
                            gap: space[12],
                            paddingVertical: space[8],
                            borderTopWidth: border.hair,
                            borderColor: c().border,
                          }}
                        >
                          <NextText
                            variant="caption"
                            tone="muted"
                            style={{ width: factLabelWidth, flexShrink: 0 }}
                          >
                            {isZh() ? "已启用智能体" : "Enabled on agents"}
                          </NextText>
                          <If
                            when={pl().agents.length > 0}
                            else={
                              <NextText variant="caption" tone="faint">
                                {isZh()
                                  ? "尚未分配给智能体"
                                  : "Not enabled on any agent yet"}
                              </NextText>
                            }
                          >
                            <View
                              style={{
                                ...row,
                                flex: 1,
                                flexWrap: "wrap",
                                gap: space[4],
                              }}
                            >
                              <Each of={pl().agents} key={(a) => a.id}>
                                {(ag) => (
                                  <View
                                    style={{
                                      paddingHorizontal: space[4],
                                      paddingVertical: space[1],
                                      borderRadius: radius.sm,
                                      backgroundColor: c().selected,
                                    }}
                                  >
                                    <NextText variant="caption" tone="ink">
                                      {ag().name}
                                    </NextText>
                                  </View>
                                )}
                              </Each>
                            </View>
                          </If>
                        </View>

                        <If when={pl().requires.length > 0}>
                          <View
                            style={{
                              ...row,
                              alignItems: "flex-start",
                              gap: space[12],
                              paddingVertical: space[8],
                              borderTopWidth: border.hair,
                              borderColor: c().border,
                            }}
                          >
                            <NextText
                              variant="caption"
                              tone="muted"
                              style={{ width: factLabelWidth, flexShrink: 0 }}
                            >
                              {isZh() ? "机器依赖命令" : "Machine binaries"}
                            </NextText>
                            <View
                              style={{
                                flex: 1,
                                minWidth: 0,
                                gap: space[4],
                              }}
                            >
                              <View
                                style={{
                                  ...row,
                                  flexWrap: "wrap",
                                  gap: space[4],
                                }}
                              >
                                <Each of={pl().requires} key={(bin) => bin}>
                                  {(bin) => {
                                    const missingSomewhere = () =>
                                      pl().machines.some(
                                        (m) =>
                                          m.checked &&
                                          m.missing.includes(bin()),
                                      );
                                    return (
                                      <View
                                        style={{
                                          paddingHorizontal: space[4],
                                          paddingVertical: space[1],
                                          borderRadius: radius.sm,
                                          backgroundColor: missingSomewhere()
                                            ? c().warningFill
                                            : c().greenFill,
                                        }}
                                      >
                                        <NextText
                                          variant="caption"
                                          tone={
                                            missingSomewhere()
                                              ? "warningInk"
                                              : "green"
                                          }
                                          mono
                                        >
                                          {`${bin()} ${missingSomewhere() ? "!" : "✓"}`}
                                        </NextText>
                                      </View>
                                    );
                                  }}
                                </Each>
                              </View>
                            </View>
                          </View>
                        </If>
                      </View>

                      {/* Configuration Fields (Unified 28px Grammar + Agent access ▾ popover) */}
                      <If when={pl().fields.length > 0}>
                        <View style={{ gap: space[12] }}>
                          <NextText
                            variant="small"
                            tone="mutedInk"
                            weight={weight.strong}
                          >
                            {isZh() ? "凭据与配置" : "Configuration"}
                          </NextText>

                          <View style={{ gap: space[12] }}>
                            <Each of={pl().fields} key={(f) => f.name}>
                              {(field) => {
                                const val = () =>
                                  effectiveFieldValue(field(), fieldDrafts());
                                const err = () =>
                                  resolveFieldError(
                                    field(),
                                    fieldDrafts(),
                                    numberInputs(),
                                    fieldIssues(),
                                  );
                                const accessInfo = () =>
                                  pluginAgentAccessInfo(field().level);
                                const isRevealed = () =>
                                  revealedFields()[field().name] === true;
                                const draftValStr = () =>
                                  field().type === "number" &&
                                  Object.hasOwn(numberInputs(), field().name)
                                    ? (numberInputs()[field().name] ?? "")
                                    : val() === null || val() === undefined
                                      ? ""
                                      : String(val());
                                const canReveal = () =>
                                  field().secret && draftValStr().length > 0;
                                const isSavedSecret = () =>
                                  field().secret &&
                                  field().set &&
                                  !Object.hasOwn(fieldDrafts(), field().name);

                                return (
                                  <View
                                    style={{
                                      gap: space[4],
                                      paddingBottom: space[12],
                                      borderBottomWidth: border.hair,
                                      borderColor: c().border,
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
                                          gap: space[4],
                                          flex: 1,
                                          minWidth: 0,
                                        }}
                                      >
                                        <NextText
                                          variant="small"
                                          weight={weight.medium}
                                        >
                                          {field().title}
                                        </NextText>
                                        <View
                                          style={{
                                            paddingHorizontal: space[4],
                                            paddingVertical: space[1],
                                            borderRadius: radius.sm,
                                            backgroundColor: field().required
                                              ? c().warningFill
                                              : c().selected,
                                          }}
                                        >
                                          <NextText
                                            variant="caption"
                                            tone={
                                              field().required
                                                ? "warningInk"
                                                : "faint"
                                            }
                                          >
                                            {field().required
                                              ? isZh()
                                                ? "必填"
                                                : "Required"
                                              : pluginConfigText("optional")}
                                          </NextText>
                                        </View>
                                      </View>

                                      {/* Agent access ▾ popover */}
                                      <If when={field().levels.length > 1}>
                                        <NextPopover
                                          open={
                                            openAccessField() === field().name
                                          }
                                          onOpenChange={(open) =>
                                            openAccessField.set(
                                              open ? field().name : "",
                                            )
                                          }
                                          placement="bottom"
                                          align="end"
                                          popupStyle={{
                                            width: accessPopoverWidth,
                                            padding: space[4],
                                          }}
                                          trigger={
                                            <View
                                              testID={`next-plugin-access:${field().name}`}
                                              role="button"
                                              focusable
                                              accessibilityLabel={`${isZh() ? "智能体访问权限" : "Agent access"}: ${accessInfo().short}`}
                                              onPress={() =>
                                                openAccessField.set(
                                                  openAccessField() ===
                                                    field().name
                                                    ? ""
                                                    : field().name,
                                                )
                                              }
                                              hoverStyle={{
                                                backgroundColor:
                                                  c().selectedSoft,
                                              }}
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
                                                tone="muted"
                                              >
                                                {`${isZh() ? "访问" : "Access"}: ${accessInfo().short}`}
                                              </NextText>
                                              <KubaiIcon
                                                name="down"
                                                sm
                                                tone="muted"
                                              />
                                            </View>
                                          }
                                        >
                                          <View style={{ gap: space[2] }}>
                                            <Each
                                              of={field().levels}
                                              key={(lvl) => lvl}
                                            >
                                              {(lvl) => {
                                                const info = () =>
                                                  pluginAgentAccessInfo(lvl());
                                                const active = () =>
                                                  field().level === lvl();
                                                return (
                                                  <View
                                                    testID={`next-plugin-level:${field().name}:${lvl()}`}
                                                    role="button"
                                                    focusable
                                                    onPress={() =>
                                                      void setFieldLevel(
                                                        pl().name,
                                                        field(),
                                                        lvl(),
                                                      )
                                                    }
                                                    hoverStyle={{
                                                      backgroundColor:
                                                        c().selectedSoft,
                                                    }}
                                                    style={{
                                                      paddingHorizontal:
                                                        space[8],
                                                      paddingVertical: space[4],
                                                      borderRadius: radius.sm,
                                                      backgroundColor: active()
                                                        ? c().selected
                                                        : "transparent",
                                                      gap: space[2],
                                                      cursor: "pointer",
                                                    }}
                                                  >
                                                    <NextText
                                                      variant="caption"
                                                      weight={weight.strong}
                                                    >
                                                      {info().title}
                                                    </NextText>
                                                    <NextText
                                                      variant="caption"
                                                      tone="muted"
                                                    >
                                                      {info().description}
                                                    </NextText>
                                                  </View>
                                                );
                                              }}
                                            </Each>
                                          </View>
                                        </NextPopover>
                                      </If>
                                    </View>

                                    <If when={field().description}>
                                      <NextText variant="caption" tone="muted">
                                        {field().description}
                                      </NextText>
                                    </If>

                                    {/* Boolean field */}
                                    <If
                                      when={field().type === "boolean"}
                                      else={
                                        <If
                                          when={field().type === "select"}
                                          else={
                                            /* Unified 28px Mono Input + Reserved 24px Reveal + Clear */
                                            <View
                                              style={{
                                                ...row,
                                                gap: space[8],
                                                alignItems: "center",
                                              }}
                                            >
                                              <View
                                                style={{
                                                  ...row,
                                                  flex: 1,
                                                  minWidth: 0,
                                                  height: control.md,
                                                  paddingLeft: space[8],
                                                  paddingRight: space[2],
                                                  borderRadius: radius.md,
                                                  backgroundColor: el().input,
                                                  borderWidth: border.hair,
                                                  borderColor: err()
                                                    ? c().red
                                                    : el().isDark
                                                      ? el().cardBorder
                                                      : c().border,
                                                  gap: space[4],
                                                }}
                                              >
                                                <Input
                                                  testID={`next-plugin-field:${field().name}`}
                                                  accessibilityLabel={
                                                    field().title
                                                  }
                                                  placeholder={
                                                    isSavedSecret()
                                                      ? isZh()
                                                        ? "•••• 已保存 · 输入以替换"
                                                        : "•••• Saved · type to replace"
                                                      : field().name
                                                  }
                                                  masked={
                                                    field().secret &&
                                                    !isRevealed()
                                                  }
                                                  value={draftValStr()}
                                                  onChange={({ value }) => {
                                                    if (
                                                      field().type === "number"
                                                    ) {
                                                      numberInputs.update(
                                                        (prev) => ({
                                                          ...prev,
                                                          [field().name]: value,
                                                        }),
                                                      );
                                                      fieldIssues.update(
                                                        (prev) =>
                                                          prev.filter(
                                                            (i) =>
                                                              i.field !==
                                                              field().name,
                                                          ),
                                                      );
                                                      configNote.set("");
                                                      configError.set("");
                                                    } else if (
                                                      field().secret &&
                                                      value === ""
                                                    ) {
                                                      clearDraft(field().name);
                                                    } else {
                                                      setDraft(
                                                        field().name,
                                                        value === ""
                                                          ? null
                                                          : value,
                                                      );
                                                    }
                                                  }}
                                                  style={{
                                                    flex: 1,
                                                    minWidth: 0,
                                                    ...textStyle(type("small")),
                                                    fontFamily: nextMonoFont,
                                                    color: c().ink,
                                                    placeholderColor: c().faint,
                                                  }}
                                                />
                                                <View
                                                  style={{
                                                    width: control.sm,
                                                    height: control.sm,
                                                    alignItems: "center",
                                                    justifyContent: "center",
                                                    flexShrink: 0,
                                                  }}
                                                >
                                                  <If when={canReveal()}>
                                                    <View
                                                      role="button"
                                                      focusable
                                                      accessibilityLabel={
                                                        isRevealed()
                                                          ? isZh()
                                                            ? "隐藏"
                                                            : "Hide"
                                                          : isZh()
                                                            ? "显示"
                                                            : "Reveal"
                                                      }
                                                      onPress={() =>
                                                        revealedFields.update(
                                                          (prev) => ({
                                                            ...prev,
                                                            [field().name]:
                                                              !isRevealed(),
                                                          }),
                                                        )
                                                      }
                                                      hoverStyle={{
                                                        backgroundColor:
                                                          c().selectedSoft,
                                                      }}
                                                      style={{
                                                        width: control.sm,
                                                        height: control.sm,
                                                        borderRadius: radius.sm,
                                                        alignItems: "center",
                                                        justifyContent:
                                                          "center",
                                                        cursor: "pointer",
                                                      }}
                                                    >
                                                      <NextText
                                                        variant="caption"
                                                        tone="muted"
                                                        mono
                                                      >
                                                        {isRevealed()
                                                          ? "×"
                                                          : "◉"}
                                                      </NextText>
                                                    </View>
                                                  </If>
                                                </View>
                                              </View>

                                              <If when={isSavedSecret()}>
                                                <View
                                                  testID={`next-plugin-field-clear:${field().name}`}
                                                  role="button"
                                                  focusable
                                                  onPress={() =>
                                                    setDraft(field().name, null)
                                                  }
                                                  hoverStyle={{
                                                    backgroundColor:
                                                      c().redFill,
                                                  }}
                                                  focusVisibleStyle={focusRing(
                                                    c(),
                                                  )}
                                                  style={{
                                                    height: control.md,
                                                    paddingHorizontal: space[8],
                                                    borderRadius: radius.md,
                                                    justifyContent: "center",
                                                    cursor: "pointer",
                                                  }}
                                                >
                                                  <NextText
                                                    variant="caption"
                                                    tone="muted"
                                                  >
                                                    {isZh() ? "清除" : "Clear"}
                                                  </NextText>
                                                </View>
                                              </If>
                                            </View>
                                          }
                                        >
                                          {() => {
                                            const spec = () =>
                                              field() as Extract<
                                                PluginFieldView,
                                                { type: "select" }
                                              >;
                                            const selectedValues =
                                              (): string[] => {
                                                const v = val();
                                                if (Array.isArray(v))
                                                  return v.map(String);
                                                return typeof v === "string" &&
                                                  v
                                                  ? [v]
                                                  : [];
                                              };
                                            return (
                                              <View
                                                style={{
                                                  ...row,
                                                  flexWrap: "wrap",
                                                  gap: space[4],
                                                }}
                                              >
                                                <Each
                                                  of={spec().options}
                                                  key={(opt) => opt.value}
                                                >
                                                  {(opt) => {
                                                    const picked = () =>
                                                      selectedValues().includes(
                                                        opt().value,
                                                      );
                                                    return (
                                                      <View
                                                        testID={`next-plugin-select:${field().name}:${opt().value}`}
                                                        role="button"
                                                        focusable
                                                        accessibilityLabel={
                                                          opt().label
                                                        }
                                                        accessibilityState={{
                                                          selected: picked(),
                                                        }}
                                                        onPress={() => {
                                                          if (spec().multiple) {
                                                            const cur =
                                                              selectedValues();
                                                            setDraft(
                                                              spec().name,
                                                              cur.includes(
                                                                opt().value,
                                                              )
                                                                ? cur.filter(
                                                                    (x) =>
                                                                      x !==
                                                                      opt()
                                                                        .value,
                                                                  )
                                                                : [
                                                                    ...cur,
                                                                    opt().value,
                                                                  ],
                                                            );
                                                          } else {
                                                            setDraft(
                                                              spec().name,
                                                              opt().value,
                                                            );
                                                          }
                                                        }}
                                                        hoverStyle={{
                                                          backgroundColor:
                                                            c().selectedSoft,
                                                        }}
                                                        focusVisibleStyle={focusRing(
                                                          c(),
                                                        )}
                                                        style={{
                                                          height: control.sm,
                                                          paddingHorizontal:
                                                            space[8],
                                                          borderRadius:
                                                            radius.md,
                                                          backgroundColor:
                                                            picked()
                                                              ? c().selected
                                                              : c().canvas,
                                                          borderWidth:
                                                            border.hair,
                                                          borderColor: picked()
                                                            ? c().strong
                                                            : c().border,
                                                          justifyContent:
                                                            "center",
                                                          cursor: "pointer",
                                                        }}
                                                      >
                                                        <NextText
                                                          variant="caption"
                                                          tone={
                                                            picked()
                                                              ? "ink"
                                                              : "muted"
                                                          }
                                                          weight={
                                                            picked()
                                                              ? weight.strong
                                                              : weight.medium
                                                          }
                                                        >
                                                          {opt().label}
                                                        </NextText>
                                                      </View>
                                                    );
                                                  }}
                                                </Each>
                                              </View>
                                            );
                                          }}
                                        </If>
                                      }
                                    >
                                      <View style={{ ...row, gap: space[8] }}>
                                        <SetToggle
                                          testID={`next-plugin-bool:${field().name}`}
                                          checked={val() === true}
                                          label={field().title}
                                          onChange={(nextBool) =>
                                            setDraft(field().name, nextBool)
                                          }
                                        />
                                        <NextText
                                          variant="caption"
                                          tone="muted"
                                        >
                                          {val() === true
                                            ? isZh()
                                              ? "已开启"
                                              : "On"
                                            : isZh()
                                              ? "已关闭"
                                              : "Off"}
                                        </NextText>
                                      </View>
                                    </If>

                                    <If when={err()}>
                                      <NextText variant="caption" tone="red">
                                        {err()}
                                      </NextText>
                                    </If>
                                  </View>
                                );
                              }}
                            </Each>
                          </View>

                          <If when={configError()}>
                            <NextText variant="caption" tone="red">
                              {configError()}
                            </NextText>
                          </If>
                          <If when={configNote()}>
                            <NextText variant="caption" tone="green">
                              {configNote()}
                            </NextText>
                          </If>

                          <View
                            style={{
                              ...row,
                              justifyContent: "flex-end",
                              gap: space[8],
                            }}
                          >
                            <If when={isDirty()}>
                              <View
                                role="button"
                                focusable
                                onPress={() => {
                                  fieldDrafts.set({});
                                  numberInputs.set({});
                                  configError.set("");
                                  configNote.set("");
                                }}
                                hoverStyle={{
                                  backgroundColor: c().selectedSoft,
                                }}
                                style={{
                                  height: control.md,
                                  paddingHorizontal: space[12],
                                  borderRadius: radius.md,
                                  justifyContent: "center",
                                  cursor: "pointer",
                                }}
                              >
                                <NextText variant="small" tone="muted">
                                  {isZh() ? "放弃" : "Discard"}
                                </NextText>
                              </View>
                            </If>

                            <View
                              testID={`next-plugin-save-config:${pl().name}`}
                              role="button"
                              focusable={isDirty() && !configSaving()}
                              accessibilityLabel={
                                isZh() ? "保存配置" : "Save changes"
                              }
                              accessibilityState={{
                                disabled: !isDirty() || configSaving(),
                              }}
                              onPress={() => void saveConfig(pl())}
                              hoverStyle={
                                isDirty() && !configSaving()
                                  ? { opacity: opacity.muted }
                                  : undefined
                              }
                              focusVisibleStyle={focusRing(c())}
                              style={{
                                height: control.md,
                                paddingHorizontal: space[12],
                                borderRadius: radius.md,
                                backgroundColor: c().button,
                                opacity:
                                  !isDirty() || configSaving()
                                    ? opacity.disabled
                                    : 1,
                                justifyContent: "center",
                                cursor:
                                  !isDirty() || configSaving()
                                    ? "default"
                                    : "pointer",
                              }}
                            >
                              <NextText
                                variant="small"
                                tone="buttonInk"
                                weight={weight.strong}
                              >
                                {configSaving()
                                  ? isZh()
                                    ? "保存中…"
                                    : "Saving…"
                                  : isZh()
                                    ? "保存配置"
                                    : "Save changes"}
                              </NextText>
                            </View>
                          </View>
                        </View>
                      </If>

                      {/* MCP Servers */}
                      <If when={pl().servers.length > 0}>
                        <View style={{ gap: space[8] }}>
                          <NextText
                            variant="small"
                            tone="mutedInk"
                            weight={weight.strong}
                          >
                            {isZh()
                              ? `MCP 服务器 (${pl().servers.length})`
                              : `MCP Servers (${pl().servers.length})`}
                          </NextText>
                          <PluginServersCard
                            item={pl()}
                            testAllTick={testAllTick()}
                          />
                        </View>
                      </If>

                      {/* Bundled Skills — deep-link into Skills reader */}
                      <If when={pl().skills.length > 0}>
                        <View style={{ gap: space[8] }}>
                          <NextText
                            variant="small"
                            tone="mutedInk"
                            weight={weight.strong}
                          >
                            {isZh()
                              ? `包含技能 (${pl().skills.length})`
                              : `Bundled Skills (${pl().skills.length})`}
                          </NextText>
                          <View
                            style={{
                              borderTopWidth: border.hair,
                              borderColor: c().border,
                            }}
                          >
                            <Each of={pl().skills} key={(s) => s.name}>
                              {(skill) => (
                                <View
                                  style={{
                                    ...row,
                                    justifyContent: "space-between",
                                    gap: space[12],
                                    paddingVertical: space[8],
                                    borderBottomWidth: border.hair,
                                    borderColor: c().border,
                                  }}
                                >
                                  <View
                                    style={{
                                      flex: 1,
                                      minWidth: 0,
                                      gap: space[2],
                                    }}
                                  >
                                    <NextText
                                      variant="small"
                                      weight={weight.strong}
                                      mono
                                    >
                                      {`/${skill().name}`}
                                    </NextText>
                                    <If when={skill().description}>
                                      <NextText
                                        variant="caption"
                                        tone="muted"
                                        lines={2}
                                      >
                                        {skill().description}
                                      </NextText>
                                    </If>
                                  </View>
                                  <View
                                    style={{
                                      ...row,
                                      gap: space[4],
                                      flexShrink: 0,
                                    }}
                                  >
                                    <View
                                      role="button"
                                      focusable
                                      accessibilityLabel={
                                        isZh() ? "复制技能命令" : "Copy command"
                                      }
                                      onPress={() => {
                                        Clipboard.writeText(`/${skill().name}`);
                                        copiedSkill.set(skill().name);
                                        setTimeout(() => {
                                          if (copiedSkill() === skill().name)
                                            copiedSkill.set("");
                                        }, 1500);
                                      }}
                                      hoverStyle={{
                                        backgroundColor: c().selectedSoft,
                                      }}
                                      style={{
                                        height: control.sm,
                                        paddingHorizontal: space[4],
                                        borderRadius: radius.sm,
                                        justifyContent: "center",
                                        cursor: "pointer",
                                      }}
                                    >
                                      <NextText variant="caption" tone="muted">
                                        {copiedSkill() === skill().name
                                          ? isZh()
                                            ? "已复制"
                                            : "Copied"
                                          : isZh()
                                            ? "复制"
                                            : "Copy"}
                                      </NextText>
                                    </View>
                                    <If when={props.onOpenSkill}>
                                      <View
                                        testID={`next-plugin-open-skill:${skill().name}`}
                                        role="button"
                                        focusable
                                        accessibilityLabel={
                                          isZh()
                                            ? "在技能阅读器中打开"
                                            : "Open in Skills"
                                        }
                                        onPress={() =>
                                          props.onOpenSkill?.(
                                            pl().name,
                                            skill().name,
                                          )
                                        }
                                        hoverStyle={{
                                          backgroundColor: c().selectedSoft,
                                        }}
                                        focusVisibleStyle={focusRing(c())}
                                        style={{
                                          height: control.sm,
                                          paddingHorizontal: space[8],
                                          borderRadius: radius.md,
                                          backgroundColor: c().canvas,
                                          boxShadow: [...shadowSet().btn],
                                          justifyContent: "center",
                                          cursor: "pointer",
                                        }}
                                      >
                                        <NextText
                                          variant="caption"
                                          weight={weight.medium}
                                        >
                                          {isZh()
                                            ? "查看技能 →"
                                            : "Open in Skills →"}
                                        </NextText>
                                      </View>
                                    </If>
                                  </View>
                                </View>
                              )}
                            </Each>
                          </View>
                        </View>
                      </If>

                      {/* Bundled Agents */}
                      <If when={(pl().bundledAgents?.length ?? 0) > 0}>
                        <View style={{ gap: space[8] }}>
                          <NextText
                            variant="small"
                            tone="mutedInk"
                            weight={weight.strong}
                          >
                            {uiText("pluginBundledAgents")}
                          </NextText>
                          <View
                            style={{
                              borderTopWidth: border.hair,
                              borderColor: c().border,
                            }}
                          >
                            <Each
                              of={pl().bundledAgents ?? []}
                              key={(a) => a.id}
                            >
                              {(ag) => (
                                <View
                                  style={{
                                    ...row,
                                    justifyContent: "space-between",
                                    gap: space[12],
                                    paddingVertical: space[8],
                                    borderBottomWidth: border.hair,
                                    borderColor: c().border,
                                  }}
                                >
                                  <View
                                    style={{
                                      flex: 1,
                                      minWidth: 0,
                                      gap: space[2],
                                    }}
                                  >
                                    <NextText
                                      variant="small"
                                      weight={weight.strong}
                                    >
                                      {ag().name}
                                    </NextText>
                                    <If when={ag().description}>
                                      <NextText
                                        variant="caption"
                                        tone="muted"
                                        lines={2}
                                      >
                                        {ag().description}
                                      </NextText>
                                    </If>
                                  </View>
                                  <If when={props.onImportAgent}>
                                    <View
                                      testID={`next-plugin-agent-import-${ag().id}`}
                                      role="button"
                                      focusable
                                      onPress={() =>
                                        props.onImportAgent?.(pl().name, ag())
                                      }
                                      hoverStyle={{
                                        backgroundColor: c().selectedSoft,
                                      }}
                                      focusVisibleStyle={focusRing(c())}
                                      style={{
                                        height: control.sm,
                                        paddingHorizontal: space[8],
                                        borderRadius: radius.md,
                                        backgroundColor: c().canvas,
                                        boxShadow: [...shadowSet().btn],
                                        justifyContent: "center",
                                        flexShrink: 0,
                                        cursor: "pointer",
                                      }}
                                    >
                                      <NextText
                                        variant="caption"
                                        weight={weight.medium}
                                      >
                                        {uiText("pluginImportAgent")}
                                      </NextText>
                                    </View>
                                  </If>
                                </View>
                              )}
                            </Each>
                          </View>
                        </View>
                      </If>

                      {/* Secret Access Audit Log */}
                      <If when={auditEntries().length > 0}>
                        <View style={{ gap: space[8] }}>
                          <NextText
                            variant="small"
                            tone="mutedInk"
                            weight={weight.strong}
                          >
                            {isZh() ? "密钥读取记录" : "Secret access audit"}
                          </NextText>
                          <View
                            style={{
                              borderTopWidth: border.hair,
                              borderColor: c().border,
                            }}
                          >
                            <Each
                              of={auditEntries().slice(0, 10)}
                              key={(a) => a.id}
                            >
                              {(entry) => (
                                <View
                                  style={{
                                    ...row,
                                    justifyContent: "space-between",
                                    gap: space[8],
                                    paddingVertical: space[4],
                                    borderBottomWidth: border.hair,
                                    borderColor: c().border,
                                  }}
                                >
                                  <NextText variant="caption" mono>
                                    {`${entry().agentName ?? entry().agentId ?? "Agent"} · ${entry().field} (${entry().level})`}
                                  </NextText>
                                  <NextText
                                    variant="caption"
                                    tone="faint"
                                    mono
                                    tabular
                                  >
                                    {relativeTime(entry().at)}
                                  </NextText>
                                </View>
                              )}
                            </Each>
                          </View>
                        </View>
                      </If>
                    </View>
                  </NextScroll>
                </View>
              );
            }}
          </If>
        </View>
      </If>

      {/* Remove Git Plugin Confirmation Modal */}
      <If when={removeTarget()}>
        {(target) => (
          <Modal
            testID="next-plugin-remove-modal"
            title={isZh() ? `移除插件 ${target()}？` : `Remove ${target()}?`}
            width={confirmModalWidth}
            onClose={() => removeTarget.set(undefined)}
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
                  onPress={() => removeTarget.set(undefined)}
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
                  testID="next-plugin-remove-confirm"
                  role="button"
                  focusable
                  accessibilityLabel={uiText("remove")}
                  onPress={() => void confirmRemovePlugin()}
                  hoverStyle={{ opacity: opacity.muted }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().red,
                    opacity: removing() ? opacity.disabled : 1,
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {uiText("remove")}
                  </NextText>
                </View>
              </View>
            }
          >
            <NextText variant="small" tone="mutedInk">
              {isZh()
                ? "此操作会移除该 Git 插件来源并释放其保存的登录状态，已配置给智能体的选项会在重新安装后恢复。"
                : "This removes the Git plugin source and releases its saved server sign-ins."}
            </NextText>
          </Modal>
        )}
      </If>

      {/* Disconnect Composio Confirmation Modal */}
      <If when={disconnectingComposio()}>
        {(tk) => (
          <Modal
            testID="next-installed-composio-disconnect-modal"
            title={uiText("composioDisconnectTitle", { name: tk().name })}
            width={confirmModalWidth}
            onClose={() => disconnectingComposio.set(undefined)}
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
                  onPress={() => disconnectingComposio.set(undefined)}
                  hoverStyle={{ backgroundColor: c().selectedSoft }}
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
                  testID="next-installed-composio-disconnect-confirm"
                  role="button"
                  focusable
                  onPress={() => void confirmDisconnectComposio(tk())}
                  hoverStyle={{ opacity: opacity.muted }}
                  style={{
                    height: control.md,
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().red,
                    opacity: composioBusy() ? opacity.disabled : 1,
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
