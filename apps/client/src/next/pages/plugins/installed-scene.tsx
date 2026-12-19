import type {
  ComposioPluginView,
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
import { formatLocale, localizedText, uiText } from "../../../i18n";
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
  NextScroll,
  NextStatusBanner,
  NextText,
  TonalCard,
} from "../../ui";
import { NextPluginLogo } from "./plugin-logo";
import { PluginServersCard } from "./plugin-servers-card";

// design-value: concept v73 .tonal-list width is 312px, .detail-col max-width is 680px
const listWidth = 312;
const detailMaxWidth = 680;
// design-value: concept v73 .toggle is 30x17 with 13px knob
const toggleWidth = 30; // design-value: concept v73 .toggle is 30x17
const toggleHeight = 17; // design-value: concept v73 .toggle is 30x17
const toggleKnobSize = 13; // design-value: concept v73 .toggle-knob is 13px
// design-value: confirmation dialog width
const confirmModalWidth = 432;
// design-value: editorial plugin detail hero icon size
const heroLogoSize = 56;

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
  headerLeading?: JSX.Element;
  onOpenSkill?: (pluginName: string, skillName: string) => void;
  onImportAgent?: (pluginName: string, agent: PluginBundledAgentView) => void;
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

  // Connected / added Composio toolkits
  const expandedSkill = signal("");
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

  const selectedComposio = (): InstalledComposioItem | undefined => {
    if (!props.selectedName.startsWith(COMPOSIO_PREFIX)) return undefined;
    const slug = props.selectedName.slice(COMPOSIO_PREFIX.length);
    return composioItems().find((one) => one.slug === slug);
  };

  const selectedPlugin = (): PluginView | undefined => {
    if (selectedComposio()) return undefined;
    const all = plugins();
    if (all.length === 0) return undefined;
    return all.find((p) => p.name === props.selectedName) ?? all[0];
  };

  effect(() => {
    if (selectedComposio()) return;
    const current = selectedPlugin();
    if (current && current.name !== props.selectedName) {
      untracked(() => props.onSelect(current.name));
    } else if (!current && composioItems().length > 0 && !props.selectedName) {
      untracked(() => props.onSelect(composioKey(composioItems()[0]!.slug)));
    }
  });

  // Inline config drafts reset whenever selected plugin changes
  const fieldDrafts = signal<Record<string, PluginValue | null>>({});
  const numberInputs = signal<Record<string, string>>({});
  const fieldIssues = signal<PluginResults["configure"]["issues"]>([]);
  const configSaving = signal(false);
  const accessBusy = signal(false);
  const configNote = signal("");
  const configError = signal("");
  const warningsExpanded = signal(false);
  const togglePending = signal<string>("");
  /** The git plugin an update is running on; empty when none. */
  const updating = signal("");
  const removeTarget = signal<string>("");
  const removing = signal(false);
  const copiedSource = signal("");

  effect(() => {
    const name = selectedPlugin()?.name ?? "";
    void name;
    untracked(() => {
      fieldDrafts.set({});
      numberInputs.set({});
      fieldIssues.set([]);
      configNote.set("");
      configError.set("");
      warningsExpanded.set(false);
      copiedSource.set("");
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

  /** One git update: a progress card while it runs, a failed card with Retry when it does not. */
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

  async function confirmRemovePlugin() {
    const name = removeTarget();
    if (!name || removing()) return;
    removing.set(true);
    try {
      await host.action(() => host.call("plugins", "remove", { name }));
      if (props.selectedName === name) props.onSelect("");
      removeTarget.set("");
    } finally {
      removing.set(false);
    }
  }

  const auditReadsFor = (pluginName: string) =>
    host
      .list<PluginAuditView>("plugins", "audit")
      .filter((entry) => entry.plugin === pluginName)
      .slice()
      .sort((a, b) => b.at - a.at)
      .slice(0, 10);

  const renderToggle = (opts: {
    testID?: string;
    label: string;
    checked: boolean;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <View
      testID={opts.testID}
      role="switch"
      focusable
      accessibilityLabel={opts.label}
      accessibilityState={{ checked: opts.checked }}
      onPress={opts.onPress}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        width: toggleWidth,
        height: toggleHeight,
        borderRadius: radius.pill,
        padding: space[2],
        backgroundColor: opts.checked ? c().button : c().strong,
        justifyContent: opts.checked ? "flex-end" : "flex-start",
        opacity: opts.disabled ? opacity.disabled : 1,
        cursor: "pointer",
        flexShrink: 0,
      }}
    >
      <View
        style={{
          width: toggleKnobSize,
          height: toggleKnobSize,
          borderRadius: radius.pill,
          backgroundColor: c().canvas,
        }}
      />
    </View>
  );

  const hasAnyListItems = () =>
    groups().length > 0 || filteredComposio().length > 0;

  return (
    <View
      testID="next-plugins-installed-scene"
      style={{ ...row, ...grow, alignItems: "stretch" }}
    >
      {/* Left 312px Full-Height Tonal Rail (full-width push root on phone) */}
      <If when={!isPhone() || !phoneDetailOpen()}>
        <View
          style={{
            width: isPhone() ? undefined : listWidth,
            flex: isPhone() ? 1 : undefined,
            flexShrink: isPhone() ? undefined : 0,
            backgroundColor: isPhone()
              ? c().canvas
              : nextElevation(c()).recessed,
            borderRightWidth: isPhone() ? 0 : 1,
            borderColor: nextElevation(c()).isDark
              ? nextElevation(c()).railBorder
              : c().border,
            paddingHorizontal: space[12],
            paddingBottom: space[12],
            gap: space[8],
          }}
        >
          <View
            style={{
              ...row,
              height: control.touch,
              justifyContent: "space-between",
              alignItems: "center",
              gap: space[8],
              paddingHorizontal: props.headerLeading ? 0 : space[4],
              flexShrink: 0,
            }}
          >
            <If
              when={props.headerLeading}
              else={
                <View style={{ ...row, gap: space[8], minWidth: 0 }}>
                  <NextText
                    variant="body"
                    weight={weight.strong}
                    tracking="tight"
                  >
                    {uiText("plugins")}
                  </NextText>
                  <If when={plugins().length + composioItems().length > 0}>
                    <NextText variant="caption" tone="faint" mono tabular>
                      {String(plugins().length + composioItems().length)}
                    </NextText>
                  </If>
                </View>
              }
            >
              {(leading) => (
                <View style={{ ...row, minWidth: 0, flexShrink: 1 }}>
                  {leading()}
                </View>
              )}
            </If>
            <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
              <View
                testID="next-plugins-add-git-btn"
                role="button"
                focusable
                accessibilityLabel={uiText("addFromGit")}
                onPress={props.onAddGit}
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  width: props.headerLeading ? control.sm : undefined,
                  height: control.sm,
                  paddingHorizontal: props.headerLeading ? 0 : space[8],
                  borderRadius: radius.md,
                  alignItems: "center",
                  justifyContent: "center",
                  gap: space[4],
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name="plus" sm tone="muted" />
                <If when={!props.headerLeading}>
                  <NextText variant="caption" weight={weight.medium}>
                    {uiText("addFromGit")}
                  </NextText>
                </If>
              </View>
              <If when={props.onRefresh}>
                <View
                  testID="next-plugins-refresh-btn"
                  role="button"
                  focusable
                  accessibilityLabel={uiText("refreshPlugins")}
                  onPress={props.onRefresh}
                  hoverStyle={{ backgroundColor: c().selected }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    width: control.sm,
                    height: control.sm,
                    borderRadius: radius.md,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: props.refreshing ? opacity.disabled : 1,
                    cursor: "pointer",
                  }}
                >
                  <KubaiIcon name="refresh" sm tone="muted" />
                </View>
              </If>
            </View>
          </View>
          <View
            style={{
              ...row,
              height: isPhone() ? control.touch : control.md,
              paddingHorizontal: isPhone() ? space[12] : space[8],
              borderRadius: radius.lg,
              borderCurve: "continuous",
              ...nextElevation(c()).cardStyle,
              gap: space[8],
            }}
          >
            <KubaiIcon name="search" sm />
            <Input
              testID="next-plugins-installed-search"
              accessibilityLabel={
                isZh() ? "搜索已安装插件或技能" : "Search installed plugins"
              }
              placeholder={
                isZh() ? "搜索已安装插件或技能…" : "Search installed plugins…"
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
          </View>

          <NextScroll
            style={{ ...grow, marginHorizontal: -space[12] }}
            scrollbar={false}
          >
            <View
              style={{
                gap: space[4],
                paddingHorizontal: space[12],
                paddingTop: space[2],
                paddingBottom: space[12],
              }}
            >
              <If
                when={hasAnyListItems()}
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
                      title: query().trim()
                        ? isZh()
                          ? "未找到匹配的插件"
                          : "No matching plugins"
                        : uiText("noPluginsYet"),
                      actions:
                        isPhone() && !query().trim()
                          ? [
                              {
                                label: uiText("browseMarket"),
                                onPress: props.onOpenMarket,
                              },
                              {
                                label: uiText("addFromGit"),
                                onPress: props.onAddGit,
                              },
                            ]
                          : undefined,
                    }}
                  />
                }
              >
                <Each of={groups()} key={(grp) => grp.key}>
                  {(grp) => (
                    <View style={{ gap: space[4], marginBottom: space[8] }}>
                      <NextText
                        variant="caption"
                        tone="faint"
                        weight={weight.strong}
                        style={{
                          paddingHorizontal: space[8],
                          paddingTop: space[4],
                        }}
                      >
                        {grp().label}
                      </NextText>
                      <Each of={grp().items} key={(pl) => pl.name}>
                        {(pl) => {
                          const meta = () => installedPluginStateMeta(pl());
                          const active = () =>
                            selectedPlugin()?.name === pl().name;
                          const dotColor = () =>
                            meta().tone === "green"
                              ? c().green
                              : meta().tone === "red"
                                ? c().red
                                : meta().tone === "warning"
                                  ? c().warningInk
                                  : c().faint;
                          return (
                            <View
                              testID={`next-plugin-item:${pl().name}`}
                              role="button"
                              focusable
                              accessibilityLabel={pl().name}
                              accessibilityState={{ selected: active() }}
                              onPress={() => selectPlugin(pl().name)}
                              hoverStyle={
                                active()
                                  ? undefined
                                  : { backgroundColor: c().selectedSoft }
                              }
                              focusVisibleStyle={focusRing(c(), "inset")}
                              style={{
                                ...row,
                                gap: isPhone() ? space[12] : space[8],
                                paddingVertical: isPhone()
                                  ? space[12]
                                  : space[8],
                                paddingHorizontal: isPhone()
                                  ? space[12]
                                  : space[8],
                                borderRadius: radius.lg,
                                borderCurve: "continuous",
                                backgroundColor:
                                  !isPhone() && active()
                                    ? c().canvas
                                    : isPhone()
                                      ? c().surface
                                      : "transparent",
                                boxShadow:
                                  !isPhone() && active()
                                    ? [...shadowSet().btn]
                                    : undefined,
                                cursor: "pointer",
                              }}
                            >
                              <NextPluginLogo
                                name={pl().name}
                                installed
                                size={control.md}
                              />
                              <View
                                style={{ flex: 1, minWidth: 0, gap: space[2] }}
                              >
                                <View
                                  style={{
                                    ...row,
                                    justifyContent: "space-between",
                                    gap: space[8],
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
                                      width: space[4] + space[2],
                                      height: space[4] + space[2],
                                      borderRadius: radius.pill,
                                      backgroundColor: dotColor(),
                                      flexShrink: 0,
                                    }}
                                  />
                                </View>
                                <NextText
                                  variant="caption"
                                  tone="muted"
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
                  )}
                </Each>

                {/* Connected / Added Composio Toolkits */}
                <If when={filteredComposio().length > 0}>
                  <View
                    testID="next-composio-installed-group"
                    style={{ gap: space[4], marginBottom: space[8] }}
                  >
                    <NextText
                      variant="caption"
                      tone="faint"
                      weight={weight.strong}
                      style={{
                        paddingHorizontal: space[8],
                        paddingTop: space[4],
                      }}
                    >
                      {uiText("composioGroup", {
                        count: filteredComposio().length,
                      })}
                    </NextText>
                    <Each of={filteredComposio()} key={(item) => item.slug}>
                      {(item) => {
                        const active = () =>
                          selectedComposio()?.slug === item().slug;
                        const view = () => composioViewOf(item().slug);
                        const failed = () => view()?.state === "error";
                        const disabled = () => view()?.enabled === false;
                        const dotColor = () =>
                          failed()
                            ? c().red
                            : disabled()
                              ? c().faint
                              : c().green;
                        return (
                          <View
                            testID={`next-composio-item:${item().slug}`}
                            role="button"
                            focusable
                            accessibilityLabel={item().name}
                            accessibilityState={{ selected: active() }}
                            onPress={() =>
                              selectPlugin(composioKey(item().slug))
                            }
                            hoverStyle={
                              active()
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
                              backgroundColor: active()
                                ? c().canvas
                                : "transparent",
                              boxShadow: active()
                                ? [...shadowSet().btn]
                                : undefined,
                              cursor: "pointer",
                            }}
                          >
                            <NextPluginLogo
                              name={item().name}
                              composio={item().slug}
                              size={control.md}
                            />
                            <View
                              style={{ flex: 1, minWidth: 0, gap: space[2] }}
                            >
                              <View
                                style={{
                                  ...row,
                                  justifyContent: "space-between",
                                  gap: space[8],
                                }}
                              >
                                <NextText
                                  variant="small"
                                  weight={weight.strong}
                                  lines={1}
                                  style={{ flex: 1, minWidth: 0 }}
                                >
                                  {item().name}
                                </NextText>
                                <View
                                  style={{
                                    width: space[4] + space[2],
                                    height: space[4] + space[2],
                                    borderRadius: radius.pill,
                                    backgroundColor: dotColor(),
                                    flexShrink: 0,
                                  }}
                                />
                              </View>
                              <NextText
                                variant="caption"
                                tone="muted"
                                lines={1}
                              >
                                {item().description ||
                                  `Composio · ${item().slug}`}
                              </NextText>
                            </View>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </If>
              </If>
            </View>
          </NextScroll>
        </View>
      </If>

      {/* Right Canvas Detail Pane (pushed full-width on phone) */}
      <If when={!isPhone() || phoneDetailOpen()}>
        <View style={{ ...grow, backgroundColor: c().canvas }}>
          <If when={isPhone()}>
            <View
              testID="next-plugins-phone-back-bar"
              style={{
                ...row,
                height: control.touch,
                paddingHorizontal: space[8],
                backgroundColor: c().canvas,
                flexShrink: 0,
              }}
            >
              <View
                role="button"
                focusable
                accessibilityLabel={uiText("back")}
                onPress={() => phoneDetailOpen.set(false)}
                hoverStyle={{ backgroundColor: c().selectedSoft }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  height: control.touch,
                  paddingHorizontal: space[8],
                  gap: space[4],
                  borderRadius: radius.md,
                  cursor: "pointer",
                }}
              >
                <KubaiIcon name="back" sm />
                <NextText variant="small" weight={weight.medium}>
                  {uiText("plugins")}
                </NextText>
              </View>
            </View>
          </If>
          <NextScroll
            style={{ ...grow, backgroundColor: c().canvas }}
            scrollbar={false}
          >
            <If
              when={selectedComposio()}
              else={
                <If
                  when={selectedPlugin()}
                  else={
                    <NextEmptyState
                      testID="next-plugins-detail-empty"
                      size="page"
                      load={pluginsLoad}
                      status={
                        plugins().length > 0 || composioItems().length > 0
                          ? "empty"
                          : pluginsLoad.shown()
                      }
                      loading={
                        <NextDetailSkeleton label={uiText("loadingPlugins")} />
                      }
                      empty={{
                        icon: "plugins",
                        title:
                          plugins().length > 0 || composioItems().length > 0
                            ? isZh()
                              ? "选择一个已安装插件查看详情"
                              : "Select a plugin"
                            : uiText("noPluginsYet"),
                        actions:
                          plugins().length === 0 && composioItems().length === 0
                            ? [
                                {
                                  label: uiText("browseMarket"),
                                  onPress: props.onOpenMarket,
                                },
                                {
                                  label: uiText("addFromGit"),
                                  onPress: props.onAddGit,
                                },
                              ]
                            : undefined,
                      }}
                    />
                  }
                >
                  {(pl) => {
                    const meta = () => installedPluginStateMeta(pl());
                    const warnings = () => pluginWarnings(pl());
                    const sourceInfo = () => pluginSourceExcerpt(pl().source);
                    const reads = () => auditReadsFor(pl().name);
                    const canSave = () =>
                      !configSaving() &&
                      !accessBusy() &&
                      !pl().fields.some(
                        (f) =>
                          Object.hasOwn(numberInputs(), f.name) &&
                          validateNumericFieldInput(
                            f,
                            numberInputs()[f.name],
                          ) !== "",
                      ) &&
                      hasPendingConfigChanges(
                        pl().fields,
                        fieldDrafts(),
                        numberInputs(),
                      );

                    return (
                      <View
                        testID={`next-plugin-detail:${pl().name}`}
                        style={{
                          alignSelf: "center",
                          paddingVertical: isPhone() ? space[16] : space[32],
                          paddingHorizontal: isPhone() ? space[16] : space[32],
                          maxWidth: detailMaxWidth,
                          width: "100%",
                          gap: space[24],
                        }}
                      >
                        {/* Editorial Canvas Hero — no card wrapper, no pill-box soup */}
                        <View
                          style={{
                            ...row,
                            alignItems: "flex-start",
                            gap: space[16],
                          }}
                        >
                          <NextPluginLogo
                            name={pl().name}
                            installed
                            size={heroLogoSize}
                          />

                          <View style={{ flex: 1, minWidth: 0, gap: space[8] }}>
                            <View
                              style={{
                                ...row,
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: space[16],
                              }}
                            >
                              <NextText
                                variant="title"
                                weight={weight.bold}
                                tracking="tight"
                                lines={1}
                                style={{ flex: 1, minWidth: 0 }}
                              >
                                {pl().name}
                              </NextText>

                              <If when={!pl().problem}>
                                {renderToggle({
                                  testID: `next-plugin-toggle:${pl().name}`,
                                  label: uiText("pluginSwitchFor", {
                                    name: pl().name,
                                  }),
                                  checked: pl().enabled,
                                  disabled: togglePending() === pl().name,
                                  onPress: () => void toggleEnabled(pl()),
                                })}
                              </If>
                            </View>

                            <If when={pl().description}>
                              <NextText variant="body" tone="mutedInk">
                                {pl().description}
                              </NextText>
                            </If>

                            <View
                              style={{
                                ...row,
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: space[12],
                                flexWrap: "wrap",
                                paddingTop: space[2],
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
                                <If when={pl().version}>
                                  {(ver) => (
                                    <NextText
                                      variant="caption"
                                      tone="faint"
                                      mono
                                      style={{ flexShrink: 0 }}
                                    >
                                      {`v${ver()}`}
                                    </NextText>
                                  )}
                                </If>
                                <View
                                  testID={`next-plugin-copy-source:${pl().name}`}
                                  role="button"
                                  focusable
                                  accessibilityLabel={
                                    copiedSource() === sourceInfo().clipboard
                                      ? isZh()
                                        ? "已复制来源"
                                        : "Source copied"
                                      : isZh()
                                        ? "复制来源"
                                        : "Copy source"
                                  }
                                  onPress={() => {
                                    const value = sourceInfo().clipboard;
                                    void host.action(async () => {
                                      await Clipboard.writeText(value);
                                      copiedSource.set(value);
                                    });
                                  }}
                                  hoverStyle={{ opacity: 1 }}
                                  focusVisibleStyle={focusRing(c())}
                                  style={{
                                    ...row,
                                    gap: space[4],
                                    flexShrink: 1,
                                    minWidth: 0,
                                    borderRadius: radius.sm,
                                    cursor: "pointer",
                                  }}
                                >
                                  <NextText
                                    variant="caption"
                                    tone="faint"
                                    mono
                                    lines={1}
                                    style={{ flexShrink: 1, minWidth: 0 }}
                                  >
                                    {sourceInfo().label}
                                  </NextText>
                                  <KubaiIcon
                                    name={
                                      copiedSource() === sourceInfo().clipboard
                                        ? "check"
                                        : "link"
                                    }
                                    sm
                                    tone="muted"
                                  />
                                </View>
                              </View>

                              <If when={pl().source.kind === "git"}>
                                <View
                                  style={{
                                    ...row,
                                    gap: space[4],
                                    flexShrink: 0,
                                  }}
                                >
                                  <View
                                    testID={`next-plugin-update:${pl().name}`}
                                    role="button"
                                    focusable
                                    accessibilityLabel={uiText("update")}
                                    onPress={() => updateGitPlugin(pl().name)}
                                    hoverStyle={{
                                      backgroundColor: c().selectedSoft,
                                    }}
                                    focusVisibleStyle={focusRing(c())}
                                    style={{
                                      paddingVertical: space[2],
                                      paddingHorizontal: space[8],
                                      borderRadius: radius.md,
                                      opacity:
                                        updating() === pl().name
                                          ? opacity.disabled
                                          : 1,
                                      cursor: "pointer",
                                    }}
                                  >
                                    <NextText
                                      variant="caption"
                                      tone="muted"
                                      weight={weight.medium}
                                    >
                                      {updating() === pl().name
                                        ? uiText("updating")
                                        : uiText("update")}
                                    </NextText>
                                  </View>
                                  <View
                                    testID={`next-plugin-remove:${pl().name}`}
                                    role="button"
                                    focusable
                                    accessibilityLabel={uiText("remove2")}
                                    onPress={() => removeTarget.set(pl().name)}
                                    hoverStyle={{
                                      backgroundColor: c().redFill,
                                    }}
                                    focusVisibleStyle={focusRing(c())}
                                    style={{
                                      paddingVertical: space[2],
                                      paddingHorizontal: space[8],
                                      borderRadius: radius.md,
                                      opacity: removing()
                                        ? opacity.disabled
                                        : 1,
                                      cursor: "pointer",
                                    }}
                                  >
                                    <NextText
                                      variant="caption"
                                      tone="red"
                                      weight={weight.medium}
                                    >
                                      {uiText("remove2")}
                                    </NextText>
                                  </View>
                                </View>
                              </If>
                            </View>
                          </View>
                        </View>

                        {/* Status Banner — only shown when disabled, error, or warnings exist */}
                        <If
                          when={
                            meta().tone !== "green" || warnings().length > 0
                          }
                        >
                          <NextStatusBanner
                            testID={`next-plugin-status-banner:${pl().name}`}
                            tone={pluginBannerTone(meta().tone)}
                            indicator="dot"
                            lead={meta().label}
                            leadNeutral={
                              meta().tone === "green" || meta().tone === "muted"
                            }
                            message={meta().reason}
                            trailing={
                              warnings().length > 0 ? (
                                <View
                                  role="button"
                                  focusable
                                  accessibilityLabel={
                                    isZh() ? "查看警告详情" : "View warnings"
                                  }
                                  onPress={() =>
                                    warningsExpanded.set(!warningsExpanded())
                                  }
                                  hoverStyle={{
                                    backgroundColor: nextElevation(c())
                                      .cardHover,
                                  }}
                                  focusVisibleStyle={focusRing(c())}
                                  style={{
                                    paddingVertical: space[2],
                                    paddingHorizontal: space[8],
                                    borderRadius: radius.md,
                                    ...nextElevation(c()).cardStyle,
                                    flexShrink: 0,
                                    cursor: "pointer",
                                  }}
                                >
                                  <NextText
                                    variant="caption"
                                    weight={weight.medium}
                                  >
                                    {warningsExpanded()
                                      ? isZh()
                                        ? "收起日志"
                                        : "Hide"
                                      : isZh()
                                        ? "查看错误日志"
                                        : "Details"}
                                  </NextText>
                                </View>
                              ) : undefined
                            }
                          />
                        </If>

                        <If when={warningsExpanded() && warnings().length > 0}>
                          <TonalCard
                            variant="surface"
                            style={{ padding: space[12], gap: space[4] }}
                          >
                            <Each of={warnings()} key={(w) => w.text}>
                              {(w) => (
                                <NextText
                                  variant="caption"
                                  tone={w().blocking ? "red" : "mutedInk"}
                                  mono
                                >
                                  {w().text}
                                </NextText>
                              )}
                            </Each>
                          </TonalCard>
                        </If>

                        {/* Typed Inline Configuration Fields */}
                        <If when={pl().fields.length > 0}>
                          <TonalCard
                            testID={`next-plugin-config-card:${pl().name}`}
                            variant="surface"
                            style={{ padding: space[12], gap: space[12] }}
                          >
                            <View
                              style={{
                                ...row,
                                justifyContent: "space-between",
                                gap: space[8],
                              }}
                            >
                              <NextText variant="small" weight={weight.strong}>
                                {isZh() ? "连接配置" : "Configuration"}
                              </NextText>
                              <If when={configNote()}>
                                <NextText variant="caption" tone="green">
                                  {configNote()}
                                </NextText>
                              </If>
                            </View>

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
                                return (
                                  <View style={{ gap: space[4] }}>
                                    {/* Boolean field renders inline title + switch */}
                                    <If
                                      when={field().type === "boolean"}
                                      else={
                                        <>
                                          <View
                                            style={{ ...row, gap: space[4] }}
                                          >
                                            <NextText
                                              variant="caption"
                                              tone="mutedInk"
                                              weight={weight.medium}
                                            >
                                              {field().title}
                                            </NextText>
                                            <NextText
                                              variant="caption"
                                              tone={
                                                field().required
                                                  ? "red"
                                                  : "faint"
                                              }
                                            >
                                              {field().required
                                                ? "*"
                                                : pluginConfigText("optional")}
                                            </NextText>
                                          </View>
                                          <If when={field().description}>
                                            <NextText
                                              variant="caption"
                                              tone="muted"
                                            >
                                              {field().description}
                                            </NextText>
                                          </If>

                                          {/* Select field (single or multi) */}
                                          <If
                                            when={field().type === "select"}
                                            else={
                                              /* String / Secret / Number input */
                                              <View
                                                style={{
                                                  height: control.md,
                                                  paddingHorizontal: space[8],
                                                  borderRadius: radius.md,
                                                  backgroundColor: c().canvas,
                                                  boxShadow: [
                                                    ...shadowSet().btn,
                                                  ],
                                                  justifyContent: "center",
                                                }}
                                              >
                                                <Input
                                                  testID={`next-plugin-field:${field().name}`}
                                                  accessibilityLabel={
                                                    field().title
                                                  }
                                                  placeholder={
                                                    field().secret &&
                                                    field().set &&
                                                    !Object.hasOwn(
                                                      fieldDrafts(),
                                                      field().name,
                                                    )
                                                      ? uiText("valueSaved")
                                                      : field().name
                                                  }
                                                  masked={field().secret}
                                                  value={
                                                    field().type === "number" &&
                                                    Object.hasOwn(
                                                      numberInputs(),
                                                      field().name,
                                                    )
                                                      ? (numberInputs()[
                                                          field().name
                                                        ] ?? "")
                                                      : val() === null ||
                                                          val() === undefined
                                                        ? ""
                                                        : String(val())
                                                  }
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
                                                      // Backspacing a secret keeps the saved secret intact.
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
                                                    ...textStyle(type("small")),
                                                    fontFamily: nextMonoFont,
                                                    color: c().ink,
                                                    placeholderColor: c().faint,
                                                  }}
                                                />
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
                                                  return typeof v ===
                                                    "string" && v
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
                                                            if (
                                                              spec().multiple
                                                            ) {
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
                                                                      opt()
                                                                        .value,
                                                                    ],
                                                              );
                                                            } else {
                                                              setDraft(
                                                                spec().name,
                                                                opt().value,
                                                              );
                                                            }
                                                          }}
                                                          hoverStyle={
                                                            picked()
                                                              ? undefined
                                                              : {
                                                                  backgroundColor:
                                                                    c()
                                                                      .selected,
                                                                }
                                                          }
                                                          focusVisibleStyle={focusRing(
                                                            c(),
                                                          )}
                                                          style={{
                                                            paddingVertical:
                                                              space[4],
                                                            paddingHorizontal:
                                                              space[8],
                                                            borderRadius:
                                                              radius.md,
                                                            backgroundColor:
                                                              picked()
                                                                ? c().button
                                                                : c().canvas,
                                                            boxShadow: picked()
                                                              ? undefined
                                                              : [
                                                                  ...shadowSet()
                                                                    .btn,
                                                                ],
                                                            cursor: "pointer",
                                                          }}
                                                        >
                                                          <NextText
                                                            variant="caption"
                                                            tone={
                                                              picked()
                                                                ? "buttonInk"
                                                                : "ink"
                                                            }
                                                            weight={
                                                              weight.medium
                                                            }
                                                          >
                                                            {opt().label}
                                                          </NextText>
                                                        </View>
                                                      );
                                                    }}
                                                  </Each>
                                                  <If
                                                    when={
                                                      !field().required &&
                                                      selectedValues().length >
                                                        0
                                                    }
                                                  >
                                                    <View
                                                      role="button"
                                                      focusable
                                                      accessibilityLabel={uiText(
                                                        "clear",
                                                      )}
                                                      onPress={() =>
                                                        setDraft(
                                                          field().name,
                                                          null,
                                                        )
                                                      }
                                                      style={{
                                                        paddingVertical:
                                                          space[4],
                                                        paddingHorizontal:
                                                          space[8],
                                                        cursor: "pointer",
                                                      }}
                                                    >
                                                      <NextText
                                                        variant="caption"
                                                        tone="muted"
                                                      >
                                                        {uiText("clear")}
                                                      </NextText>
                                                    </View>
                                                  </If>
                                                </View>
                                              );
                                            }}
                                          </If>
                                        </>
                                      }
                                    >
                                      <View
                                        style={{
                                          ...row,
                                          justifyContent: "space-between",
                                          gap: space[12],
                                          paddingVertical: space[2],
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
                                            variant="caption"
                                            tone="mutedInk"
                                            weight={weight.medium}
                                          >
                                            {field().title}
                                          </NextText>
                                          <If when={field().description}>
                                            <NextText
                                              variant="caption"
                                              tone="muted"
                                            >
                                              {field().description}
                                            </NextText>
                                          </If>
                                        </View>
                                        {renderToggle({
                                          testID: `next-plugin-bool:${field().name}`,
                                          label: field().title,
                                          checked: val() === true,
                                          disabled: configSaving(),
                                          onPress: () =>
                                            setDraft(
                                              field().name,
                                              val() !== true,
                                            ),
                                        })}
                                      </View>
                                    </If>

                                    {/* Secret agent access level & Clear saved */}
                                    <If when={field().secret}>
                                      <View
                                        style={{
                                          ...row,
                                          gap: space[8],
                                          flexWrap: "wrap",
                                          alignItems: "center",
                                        }}
                                      >
                                        <NextText
                                          variant="caption"
                                          tone="muted"
                                        >
                                          {pluginConfigText("access")}
                                        </NextText>
                                        <If
                                          when={
                                            field().levels.length > 1 &&
                                            host.can("plugins.setLevel")
                                          }
                                          else={
                                            <NextText
                                              variant="caption"
                                              tone="faint"
                                            >
                                              {pluginConfigText(field().level)}
                                            </NextText>
                                          }
                                        >
                                          <View
                                            style={{
                                              ...row,
                                              gap: space[4],
                                              flexWrap: "wrap",
                                            }}
                                          >
                                            <Each
                                              of={field().levels}
                                              key={(lvl) => lvl}
                                            >
                                              {(lvl) => {
                                                const activeLvl = () =>
                                                  field().level === lvl();
                                                return (
                                                  <View
                                                    testID={`next-plugin-level:${field().name}:${lvl()}`}
                                                    role="button"
                                                    focusable
                                                    accessibilityLabel={pluginConfigText(
                                                      lvl(),
                                                    )}
                                                    accessibilityState={{
                                                      selected: activeLvl(),
                                                    }}
                                                    onPress={() =>
                                                      void setFieldLevel(
                                                        pl().name,
                                                        field(),
                                                        lvl(),
                                                      )
                                                    }
                                                    style={{
                                                      paddingVertical: space[1],
                                                      paddingHorizontal:
                                                        space[8],
                                                      borderRadius: radius.sm,
                                                      backgroundColor:
                                                        activeLvl()
                                                          ? c().selected
                                                          : c().canvas,
                                                      opacity: accessBusy()
                                                        ? opacity.disabled
                                                        : 1,
                                                      cursor: "pointer",
                                                    }}
                                                  >
                                                    <NextText
                                                      variant="caption"
                                                      tone={
                                                        activeLvl()
                                                          ? "ink"
                                                          : "muted"
                                                      }
                                                      weight={weight.medium}
                                                    >
                                                      {pluginConfigText(lvl())}
                                                    </NextText>
                                                  </View>
                                                );
                                              }}
                                            </Each>
                                          </View>
                                        </If>

                                        <If
                                          when={
                                            !field().required &&
                                            field().set &&
                                            !Object.hasOwn(
                                              fieldDrafts(),
                                              field().name,
                                            )
                                          }
                                        >
                                          <View
                                            testID={`next-plugin-clear-secret:${field().name}`}
                                            role="button"
                                            focusable
                                            accessibilityLabel={uiText(
                                              "clearSaved",
                                              { title: field().title },
                                            )}
                                            onPress={() =>
                                              setDraft(field().name, null)
                                            }
                                            style={{ cursor: "pointer" }}
                                          >
                                            <NextText
                                              variant="caption"
                                              tone="red"
                                            >
                                              {uiText("clearSaved", {
                                                title: field().title,
                                              })}
                                            </NextText>
                                          </View>
                                        </If>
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

                            <If when={configError()}>
                              <NextText variant="caption" tone="red">
                                {configError()}
                              </NextText>
                            </If>

                            <View
                              style={{
                                ...row,
                                justifyContent: "space-between",
                                alignItems: "center",
                                gap: space[12],
                              }}
                            >
                              <NextText
                                variant="caption"
                                tone="faint"
                                style={{ flex: 1, minWidth: 0 }}
                              >
                                {pluginConfigText("encrypted")}
                              </NextText>
                              <View
                                testID={`next-plugin-save-config:${pl().name}`}
                                role="button"
                                focusable
                                accessibilityLabel={
                                  isZh() ? "保存配置" : "Save"
                                }
                                onPress={() => void saveConfig(pl())}
                                hoverStyle={
                                  canSave()
                                    ? { opacity: opacity.muted }
                                    : undefined
                                }
                                focusVisibleStyle={focusRing(c())}
                                style={{
                                  paddingVertical: space[4],
                                  paddingHorizontal: space[12],
                                  borderRadius: radius.md,
                                  backgroundColor: c().button,
                                  opacity: canSave() ? 1 : opacity.disabled,
                                  cursor: canSave() ? "pointer" : "default",
                                  flexShrink: 0,
                                }}
                              >
                                <NextText
                                  variant="small"
                                  tone="buttonInk"
                                  weight={weight.strong}
                                >
                                  {isZh() ? "保存配置" : "Save"}
                                </NextText>
                              </View>
                            </View>
                          </TonalCard>
                        </If>

                        {/* MCP Servers Inspection, Test Connection, OAuth & Missing Env */}
                        <PluginServersCard item={pl()} />

                        {/* Bundled Skills — flattened single-layer expandable cards */}
                        <If when={pl().skills.length > 0}>
                          <View style={{ gap: space[8] }}>
                            <View
                              style={{
                                ...row,
                                gap: space[8],
                                paddingHorizontal: space[2],
                              }}
                            >
                              <NextText
                                variant="small"
                                tone="mutedInk"
                                weight={weight.strong}
                              >
                                {uiText("pluginSkillsHeading")}
                              </NextText>
                              <NextText
                                variant="caption"
                                tone="faint"
                                mono
                                tabular
                              >
                                {pl().skills.length}
                              </NextText>
                            </View>
                            <View style={{ gap: space[8] }}>
                              <Each of={pl().skills} key={(s) => s.name}>
                                {(skill) => {
                                  const skillKey = () =>
                                    `${pl().name}:${skill().name}`;
                                  const open = () =>
                                    expandedSkill() === skillKey();
                                  return (
                                    <TonalCard
                                      testID={`next-plugin-skill-card:${pl().name}:${skill().name}`}
                                      variant="elevated"
                                      onPress={() => {
                                        if (props.onOpenSkill) {
                                          props.onOpenSkill(
                                            pl().name,
                                            skill().name,
                                          );
                                        } else {
                                          expandedSkill.set(
                                            open() ? "" : skillKey(),
                                          );
                                        }
                                      }}
                                      accessibilityLabel={skill().name}
                                      accessibilityState={
                                        props.onOpenSkill
                                          ? undefined
                                          : { expanded: open() }
                                      }
                                      style={{
                                        paddingVertical: space[12],
                                        paddingHorizontal: space[16],
                                        gap: space[4],
                                      }}
                                    >
                                      <View
                                        style={{
                                          ...row,
                                          justifyContent: "space-between",
                                          gap: space[8],
                                        }}
                                      >
                                        <NextText
                                          variant="small"
                                          weight={weight.strong}
                                          mono
                                        >
                                          {skill().name}
                                        </NextText>
                                        <If
                                          when={props.onOpenSkill}
                                          else={
                                            <If when={skill().description}>
                                              <KubaiIcon
                                                name={open() ? "down" : "right"}
                                                sm
                                                tone="muted"
                                              />
                                            </If>
                                          }
                                        >
                                          <View
                                            style={{
                                              ...row,
                                              gap: space[4],
                                              alignItems: "center",
                                            }}
                                          >
                                            <NextText
                                              variant="caption"
                                              tone="faint"
                                            >
                                              {uiText("skillOpenInSkills")}
                                            </NextText>
                                            <KubaiIcon
                                              name="right"
                                              sm
                                              tone="muted"
                                            />
                                          </View>
                                        </If>
                                      </View>
                                      <If when={skill().description}>
                                        <NextText
                                          variant="caption"
                                          tone="mutedInk"
                                          lines={open() ? undefined : 2}
                                        >
                                          {skill().description}
                                        </NextText>
                                      </If>
                                    </TonalCard>
                                  );
                                }}
                              </Each>
                            </View>
                          </View>
                        </If>

                        {/* Bundled Agents — flattened single-layer cards */}
                        <If when={(pl().bundledAgents?.length ?? 0) > 0}>
                          <View style={{ gap: space[8] }}>
                            <NextText
                              variant="small"
                              tone="mutedInk"
                              weight={weight.strong}
                            >
                              {uiText("pluginBundledAgents")}
                            </NextText>
                            <View style={{ gap: space[8] }}>
                              <Each
                                of={pl().bundledAgents ?? []}
                                key={(a) => a.id}
                              >
                                {(agent) => (
                                  <TonalCard
                                    variant="elevated"
                                    style={{
                                      ...row,
                                      justifyContent: "space-between",
                                      gap: space[12],
                                      paddingVertical: space[12],
                                      paddingHorizontal: space[16],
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
                                        {agent().name}
                                      </NextText>
                                      <If when={agent().description}>
                                        <NextText
                                          variant="caption"
                                          tone="muted"
                                        >
                                          {agent().description}
                                        </NextText>
                                      </If>
                                    </View>
                                    <If when={props.onImportAgent}>
                                      {(onImport) => (
                                        <View
                                          testID={`next-plugin-agent-import-${agent().id}`}
                                          role="button"
                                          accessibilityLabel={localizedText(
                                            "Import",
                                            "导入",
                                          )}
                                          onPress={() =>
                                            onImport()(pl().name, agent())
                                          }
                                          hoverStyle={{
                                            backgroundColor: nextElevation(c())
                                              .cardHover,
                                          }}
                                          focusVisibleStyle={focusRing(c())}
                                          style={{
                                            ...row,
                                            gap: space[4],
                                            height: control.sm,
                                            paddingHorizontal: space[8],
                                            borderRadius: radius.md,
                                            ...nextElevation(c()).surfaceStyle,
                                            flexShrink: 0,
                                            cursor: "pointer",
                                          }}
                                        >
                                          <KubaiIcon name="plus" sm />
                                          <NextText
                                            variant="caption"
                                            weight={weight.medium}
                                          >
                                            {localizedText("Import", "导入")}
                                          </NextText>
                                        </View>
                                      )}
                                    </If>
                                  </TonalCard>
                                )}
                              </Each>
                            </View>
                          </View>
                        </If>

                        {/* Recent Audit Reads */}
                        <If when={reads().length > 0}>
                          <View style={{ gap: space[8] }}>
                            <NextText
                              variant="small"
                              tone="mutedInk"
                              weight={weight.strong}
                            >
                              {isZh() ? "最近读取记录" : "Recent reads"}
                            </NextText>
                            <TonalCard
                              variant="surface"
                              style={{ padding: space[8], gap: space[4] }}
                            >
                              <Each of={reads()} key={(entry) => entry.id}>
                                {(entry) => (
                                  <View
                                    style={{
                                      ...row,
                                      justifyContent: "space-between",
                                      gap: space[8],
                                      paddingVertical: space[4],
                                      paddingHorizontal: space[8],
                                      borderRadius: radius.md,
                                      backgroundColor: c().canvas,
                                    }}
                                  >
                                    <NextText
                                      variant="caption"
                                      tone="mutedInk"
                                      lines={1}
                                      style={{ flex: 1, minWidth: 0 }}
                                    >
                                      {`${entry().agentName ?? (isZh() ? "已删除智能体" : "Deleted agent")} · ${entry().field}`}
                                    </NextText>
                                    <NextText
                                      variant="caption"
                                      tone="faint"
                                      mono
                                    >
                                      {relativeTime(entry().at)}
                                    </NextText>
                                  </View>
                                )}
                              </Each>
                            </TonalCard>
                          </View>
                        </If>
                      </View>
                    );
                  }}
                </If>
              }
            >
              {(comp) => {
                const view = () => composioViewOf(comp().slug);
                const failed = () => view()?.state === "error";
                return (
                  <View
                    testID={`next-composio-detail:${comp().slug}`}
                    style={{
                      paddingVertical: space[24],
                      paddingHorizontal: space[32],
                      maxWidth: detailMaxWidth,
                      width: "100%",
                      gap: space[16],
                    }}
                  >
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[12],
                      }}
                    >
                      <View
                        style={{ ...row, gap: space[12], flex: 1, minWidth: 0 }}
                      >
                        <NextPluginLogo
                          name={comp().name}
                          composio={comp().slug}
                          size={control.touch}
                        />
                        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                          <NextText
                            variant="title"
                            weight={weight.bold}
                            lines={1}
                          >
                            {comp().name}
                          </NextText>
                          <NextText variant="caption" tone="faint" mono>
                            {`Composio · @composio/${comp().slug}`}
                          </NextText>
                        </View>
                      </View>
                      <If when={view()?.state === "ready"}>
                        {() =>
                          renderToggle({
                            testID: `next-composio-toggle:${comp().slug}`,
                            label: uiText("composioPluginSwitch", {
                              name: view()!.name,
                            }),
                            checked: view()!.enabled,
                            disabled: togglePending() === view()!.name,
                            onPress: () => void toggleComposioEnabled(view()!),
                          })
                        }
                      </If>
                    </View>

                    <If when={failed()}>
                      <NextStatusBanner
                        testID={`next-composio-status-banner:${comp().slug}`}
                        tone="danger"
                        indicator="dot"
                        lead={uiText("composioUnavailable")}
                        message={uiText("composioPluginError")}
                      />
                    </If>

                    <If when={comp().description}>
                      <NextText variant="small" tone="mutedInk">
                        {comp().description}
                      </NextText>
                    </If>

                    <If when={composioError()}>
                      <NextStatusBanner
                        tone="danger"
                        message={composioError()}
                      />
                    </If>

                    <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                      <If
                        when={comp().added === true}
                        else={
                          <If when={composioManage()}>
                            <View
                              testID={`next-composio-reconnect:${comp().slug}`}
                              role="button"
                              focusable
                              accessibilityLabel={uiText("composioReconnect")}
                              onPress={() =>
                                void reconnectComposio(comp().slug)
                              }
                              hoverStyle={{ backgroundColor: c().selected }}
                              focusVisibleStyle={focusRing(c())}
                              style={{
                                paddingVertical: space[4],
                                paddingHorizontal: space[12],
                                borderRadius: radius.md,
                                ...nextElevation(c()).cardStyle,
                                opacity: composioBusy() ? opacity.disabled : 1,
                                cursor: "pointer",
                              }}
                            >
                              <NextText variant="small" weight={weight.medium}>
                                {uiText("composioReconnect")}
                              </NextText>
                            </View>
                            <View
                              testID={`next-composio-disconnect:${comp().slug}`}
                              role="button"
                              focusable
                              accessibilityLabel={uiText("composioDisconnect")}
                              onPress={() => disconnectingComposio.set(comp())}
                              hoverStyle={{ backgroundColor: c().redFill }}
                              focusVisibleStyle={focusRing(c())}
                              style={{
                                paddingVertical: space[4],
                                paddingHorizontal: space[12],
                                borderRadius: radius.md,
                                opacity: composioBusy() ? opacity.disabled : 1,
                                cursor: "pointer",
                              }}
                            >
                              <NextText variant="small" tone="red">
                                {uiText("composioDisconnect")}
                              </NextText>
                            </View>
                          </If>
                        }
                      >
                        <View
                          testID={`next-composio-remove:${comp().slug}`}
                          role="button"
                          focusable
                          accessibilityLabel={uiText("composioRemove")}
                          onPress={() => void removeAddedComposio(comp().slug)}
                          hoverStyle={{ backgroundColor: c().redFill }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            paddingVertical: space[4],
                            paddingHorizontal: space[12],
                            borderRadius: radius.md,
                            opacity: composioBusy() ? opacity.disabled : 1,
                            cursor: "pointer",
                          }}
                        >
                          <NextText variant="small" tone="red">
                            {uiText("composioRemove")}
                          </NextText>
                        </View>
                      </If>
                    </View>
                  </View>
                );
              }}
            </If>
          </NextScroll>
        </View>
      </If>

      {/* Remove Git Plugin Confirmation Modal */}
      <If when={removeTarget()}>
        {(name) => (
          <Modal
            testID="next-plugin-remove-modal"
            title={uiText("removePluginTitle", { name: name() })}
            width={confirmModalWidth}
            onClose={() => {
              if (!removing()) removeTarget.set("");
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
                    if (!removing()) removeTarget.set("");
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
                  testID="next-plugin-remove-confirm"
                  role="button"
                  focusable
                  accessibilityLabel={uiText("remove2")}
                  onPress={() => void confirmRemovePlugin()}
                  hoverStyle={{ opacity: opacity.muted }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    paddingVertical: space[4],
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().red,
                    opacity: removing() ? opacity.disabled : 1,
                    cursor: "pointer",
                  }}
                >
                  <NextText
                    variant="small"
                    tone="buttonInk"
                    weight={weight.strong}
                  >
                    {uiText("remove2")}
                  </NextText>
                </View>
              </View>
            }
          >
            <NextText variant="small" tone="muted">
              {uiText("removePluginDescription")}
            </NextText>
          </Modal>
        )}
      </If>

      {/* Disconnect Composio Confirmation Modal */}
      <If when={disconnectingComposio()}>
        {(item) => (
          <Modal
            testID="next-composio-disconnect-modal"
            title={uiText("composioDisconnectTitle", { name: item().name })}
            width={confirmModalWidth}
            onClose={() => {
              if (!composioBusy()) disconnectingComposio.set(undefined);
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
                    if (!composioBusy()) disconnectingComposio.set(undefined);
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
                  testID="next-composio-disconnect-confirm"
                  role="button"
                  focusable
                  accessibilityLabel={uiText("composioDisconnectConfirm")}
                  onPress={() => void confirmDisconnectComposio(item())}
                  hoverStyle={{ opacity: opacity.muted }}
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    paddingVertical: space[4],
                    paddingHorizontal: space[12],
                    borderRadius: radius.md,
                    backgroundColor: c().red,
                    opacity: composioBusy() ? opacity.disabled : 1,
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
              {uiText("composioDisconnectBody", { name: item().name })}
            </NextText>
          </Modal>
        )}
      </If>
    </View>
  );
}
