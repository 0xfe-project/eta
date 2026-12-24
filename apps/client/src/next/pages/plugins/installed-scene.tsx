import type {
  ComposioPluginView,
  FieldIssue,
  PluginAgentLevel,
  PluginAuditView,
  PluginBundledAgentView,
  PluginFieldView,
  PluginResults,
  PluginServerView,
  PluginToolkitView,
  PluginValue,
  PluginView,
} from "@eta/client-contracts";
import type { JSX } from "nsh";
import type { InstalledComposioItem } from "../../../shared/plugins-logic";
import type { ProgressHandle } from "../../../shared/progress-store";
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
import { pluginsApi } from "../../../api/domains/plugins";
import { createSubmitLock, useSubmit } from "../../../api/use-submit";
import { formatLocale, uiText } from "../../../i18n";
import { relativeTime, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import {
  NEXT_DESKTOP_WIDTH,
  NEXT_PHONE_WIDTH,
} from "../../../shared/next-responsive";
import {
  buildConfigurePayload,
  effectiveFieldValue,
  filterComposioItems,
  groupInstalledPlugins,
  hasPendingConfigChanges,
  installedPluginStateMeta,
  messageOfError,
  missingPluginEnvs,
  pluginAgentAccessInfo,
  pluginConfigText,
  pluginSourceExcerpt,
  pluginWarnings,
  resolveFieldError,
  serverNeedsLogin,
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
  NextChromeText,
  NextDetailSkeleton,
  NextEmptyState,
  NextListSkeleton,
  NextPopover,
  NextScroll,
  NextStatusBanner,
  NextText,
} from "../../ui";
import { PushStack } from "../../ui/push-stack";
import { SetToggle } from "../settings/settings-primitives";
import { NextPluginLogo } from "./plugin-logo";
import { PluginServersCard } from "./plugin-servers-card";

// design-value: prototype v2 268px recessed list rail, 640px editorial detail & tablet list column, 44px flush header
const desktopListWidth = 268;
const detailMaxWidth = 640;
const headerHeight = 44;
const disclosureTriggerHeight = 36; // design-value: prototype v2 36px progressive disclosure trigger row
const confirmModalWidth = 432;
const heroLogoSize = 42; // design-value: prototype v2 42px detail hero icon
const listLogoSize = 28; // design-value: prototype v2 28px desktop installed row icon
const tabletRowLogoSize = 34; // design-value: prototype v2 spacious tablet installed row icon
const statusDotSize = 6; // design-value: 6px status indicator dot in rail rows
const moreMenuMinWidth = 180; // design-value: overflow popover minimum width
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

function serverNeedsAttention(
  item: PluginView,
  server: PluginServerView,
): boolean {
  return (
    (server.missingEnv?.length ?? 0) > 0 ||
    Boolean(server.problem) ||
    serverNeedsLogin(server) ||
    (server.cursorServer === true && server.cursorSignedIn !== true) ||
    (item.headers ?? []).some(
      (h) => h.server === server.name && h.blocked === "plain-http",
    ) ||
    (server.plainHttp &&
      (item.headers ?? []).some((h) => h.server === server.name && !h.plainOk))
  );
}

export function InstalledScene(props: {
  selectedName: string;
  onSelect: (name: string) => void;
  onOpenMarket: () => void;
  onAddGit: () => void;
  onManageSources?: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  onOpenSkill?: (pluginName: string, skillName: string) => void;
  onImportAgent?: (pluginName: string, agent: PluginBundledAgentView) => void;
  railLeading?: JSX.Element;
  showAddLabel?: boolean;
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const isZh = () => formatLocale().startsWith("zh");
  const shadowSet = () => nextShadowFor(c());
  const el = () => nextElevation(c());

  const query = signal("");
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const isTablet = () => {
    const w = windowSize().width;
    return w >= NEXT_PHONE_WIDTH && w < NEXT_DESKTOP_WIDTH;
  };
  const isStacked = () => windowSize().width < NEXT_DESKTOP_WIDTH;

  const stackDetailOpen = signal(Boolean(props.selectedName));
  let lastSeenPropSelection = props.selectedName;
  effect(() => {
    const incoming = props.selectedName;
    if (incoming && incoming !== lastSeenPropSelection) {
      untracked(() => stackDetailOpen.set(true));
    }
    lastSeenPropSelection = incoming;
  });

  const selectPlugin = (name: string) => {
    props.onSelect(name);
    if (isStacked()) stackDetailOpen.set(true);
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
  const composioChange = createSubmitLock();
  const composioChanges = {
    errorPolicy: "inline",
    lock: composioChange,
  } as const;
  const reconnect = useSubmit(
    pluginsApi.mutations.connectComposio,
    composioChanges,
  );
  const disconnect = useSubmit(
    pluginsApi.mutations.composioDisconnect,
    composioChanges,
  );
  const removeAdded = useSubmit(
    pluginsApi.mutations.composioRemove,
    composioChanges,
  );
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
  const configChange = createSubmitLock();
  const configure = useSubmit(pluginsApi.mutations.configure, {
    errorPolicy: "banner",
    lock: configChange,
  });
  const setLevel = useSubmit(pluginsApi.mutations.setLevel, {
    errorPolicy: "banner",
    lock: configChange,
  });
  const configNote = signal("");
  const configError = signal("");
  const enable = useSubmit(pluginsApi.mutations.setEnabled, {
    errorPolicy: "banner",
    lock: "open",
  });
  const togglePending = signal("");
  const update = useSubmit(pluginsApi.mutations.update, {
    errorPolicy: "inline",
    key: (vars) => vars.name ?? "",
  });
  const updateEvery = useSubmit(pluginsApi.mutations.update, {
    errorPolicy: "inline",
  });
  const remove = useSubmit(pluginsApi.mutations.remove, {
    errorPolicy: "banner",
  });
  const removeTarget = signal<string | undefined>(undefined);
  const warningsExpanded = signal(false);
  const copiedSource = signal("");
  const copiedSkill = signal("");
  const listMoreOpen = signal(false);
  const moreMenuOpen = signal(false);
  const advOpen = signal(false);
  const diagOpen = signal(false);
  const testAllTick = signal(0);

  let lastDetailKey = "";
  effect(() => {
    const pl = selected();
    const key = pl?.name ?? "";
    const anyServerNeedsAttn = pl
      ? pl.servers.some((s) => serverNeedsAttention(pl, s))
      : false;
    if (key !== lastDetailKey) {
      lastDetailKey = key;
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
        advOpen.set(false);
        diagOpen.set(anyServerNeedsAttn);
        testAllTick.set(0);
      });
    } else if (anyServerNeedsAttn && !untracked(diagOpen)) {
      untracked(() => diagOpen.set(true));
    }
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

  async function flip(plugin: { name: string; enabled: boolean }) {
    await enable.run({ name: plugin.name, enabled: !plugin.enabled });
  }

  async function toggleEnabled(item: PluginView) {
    if (togglePending() === item.name) return;
    togglePending.set(item.name);
    await flip(item);
    if (togglePending() === item.name) togglePending.set("");
  }

  async function toggleComposioEnabled(view: ComposioPluginView) {
    if (togglePending() === view.name) return;
    togglePending.set(view.name);
    composioError.set("");
    await flip(view);
    await refreshComposioPlugins();
    if (togglePending() === view.name) togglePending.set("");
  }

  const failComposio = (failure: unknown) =>
    composioError.set(messageOfError(failure));

  async function reconnectComposio(slug: string) {
    if (composioChange.pending()) return;
    composioError.set("");
    await reconnect.run({ slug, open: openUrl }, { onError: failComposio });
  }

  async function confirmDisconnectComposio(item: InstalledComposioItem) {
    if (composioChange.pending()) return;
    composioError.set("");
    await disconnect.run(
      { slug: item.slug },
      {
        onSuccess: (done) => {
          if (done.status !== "ready") {
            composioError.set(uiText("composioDisconnectFailed"));
            return;
          }
          composioItems.update((all) =>
            all.filter((o) => o.slug !== item.slug),
          );
          disconnectingComposio.set(undefined);
          if (props.selectedName === composioKey(item.slug)) {
            props.onSelect("");
            stackDetailOpen.set(false);
          }
          void refreshComposioConnected();
          void refreshComposioPlugins();
        },
        onError: failComposio,
      },
    );
  }

  async function removeAddedComposio(slug: string) {
    if (composioChange.pending()) return;
    composioError.set("");
    await removeAdded.run(
      { slug },
      {
        onSuccess: () => {
          composioItems.update((all) => all.filter((o) => o.slug !== slug));
          if (props.selectedName === composioKey(slug)) {
            props.onSelect("");
            stackDetailOpen.set(false);
          }
          void refreshComposioPlugins();
        },
        onError: failComposio,
      },
    );
  }

  async function setFieldLevel(
    pluginName: string,
    field: PluginFieldView,
    level: PluginAgentLevel,
  ) {
    if (configChange.pending() || !field.levels.includes(level)) return;
    openAccessField.set("");
    await setLevel.run({ name: pluginName, field: field.name, level });
  }

  async function saveConfig(item: PluginView) {
    if (configChange.pending()) return;
    const hasNumericIssue = item.fields.some(
      (f) =>
        Object.hasOwn(numberInputs(), f.name) &&
        validateNumericFieldInput(f, numberInputs()[f.name]) !== "",
    );
    if (hasNumericIssue) return;
    if (!hasPendingConfigChanges(item.fields, fieldDrafts(), numberInputs()))
      return;

    configNote.set("");
    configError.set("");
    const values = buildConfigurePayload(
      item.fields,
      fieldDrafts(),
      numberInputs(),
    );
    await configure.run(
      { name: item.name, values },
      {
        onSuccess: (result) => {
          fieldIssues.set(result.issues);
          if (result.issues.length > 0) return;
          fieldDrafts.set({});
          numberInputs.set({});
          const missingEnvs =
            result.state === "ready" ? [] : missingPluginEnvs(item);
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
        },
      },
    );
  }

  const reporting = (
    progress: ProgressHandle,
    titles: { done: string; failed: string },
    onRetry?: () => void,
  ) => ({
    onSuccess: () =>
      progress.complete({ title: titles.done, detail: uiText("completed") }),
    onError: (failure: unknown) => {
      const message = messageOfError(failure);
      host.error.set(message);
      progress.fail({ title: titles.failed, detail: message, onRetry });
    },
  });

  function updateGitPlugin(name: string) {
    if (update.pending()) return;
    const progress = startProgress({
      id: `plugin-update-${name}`,
      icon: "plugins",
      title: uiText("updating"),
      detail: name,
    });
    void update.run(
      { name },
      reporting(progress, { done: name, failed: name }, () =>
        updateGitPlugin(name),
      ),
    );
  }

  function updateAllGitPlugins() {
    if (updateEvery.pending() || gitPlugins().length === 0) return;
    const progress = startProgress({
      id: "plugin-update-all",
      icon: "plugins",
      title: isZh() ? "正在更新全部插件" : "Updating all plugins",
      detail: `${gitPlugins().length}`,
    });
    void updateEvery.run(
      {},
      reporting(progress, {
        done: isZh() ? "插件已更新" : "Plugins updated",
        failed: isZh() ? "更新失败" : "Update failed",
      }),
    );
  }

  async function confirmRemovePlugin() {
    const name = removeTarget();
    if (!name) return;
    await remove.run(
      { name },
      {
        onSettled: () => {
          removeTarget.set(undefined);
          if (props.selectedName === name) {
            props.onSelect("");
            stackDetailOpen.set(false);
          }
        },
      },
    );
  }

  const auditFor = (pluginName: string) =>
    (host.section<PluginAuditView[]>("plugins", "audit") ?? []).filter(
      (a) => a.plugin === pluginName,
    );

  // Classify fields from persisted state only so typing never shifts a field mid-keystroke.
  const isUrgentField = (field: PluginFieldView) =>
    (field.required &&
      !field.set &&
      field.value === null &&
      field.default === undefined) ||
    Boolean(field.issue) ||
    fieldIssues().some((i) => i.field === field.name);

  const renderConfigField = (
    pl: () => PluginView,
    field: () => PluginFieldView,
    divider: boolean,
  ) => {
    const val = () => effectiveFieldValue(field(), fieldDrafts());
    const err = () =>
      resolveFieldError(field(), fieldDrafts(), numberInputs(), fieldIssues());
    const accessInfo = () => pluginAgentAccessInfo(field().level);
    const isRevealed = () => revealedFields()[field().name] === true;
    const draftValStr = () =>
      field().type === "number" && Object.hasOwn(numberInputs(), field().name)
        ? (numberInputs()[field().name] ?? "")
        : val() === null || val() === undefined
          ? ""
          : String(val());
    const canReveal = () => field().secret && draftValStr().length > 0;
    const isSavedSecret = () =>
      field().secret &&
      field().set &&
      !Object.hasOwn(fieldDrafts(), field().name);

    return (
      <View
        style={{
          gap: space[4],
          paddingTop: divider ? space[12] : 0,
          borderTopWidth: divider ? border.hair : 0,
          borderColor: c().border,
        }}
      >
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            gap: space[8],
            flexWrap: "wrap",
          }}
        >
          <View style={{ ...row, gap: space[4], flex: 1, minWidth: 0 }}>
            <NextText variant="small" weight={weight.medium}>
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
                tone={field().required ? "warningInk" : "faint"}
              >
                {field().required
                  ? isZh()
                    ? "必填"
                    : "Required"
                  : pluginConfigText("optional")}
              </NextText>
            </View>
          </View>

          <If when={field().levels.length > 1}>
            <NextPopover
              open={openAccessField() === field().name}
              onOpenChange={(open) =>
                openAccessField.set(open ? field().name : "")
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
                      openAccessField() === field().name ? "" : field().name,
                    )
                  }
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
                  <NextChromeText>
                    <NextText variant="caption" tone="muted">
                      {`${isZh() ? "访问" : "Access"}: ${accessInfo().short}`}
                    </NextText>
                    <KubaiIcon name="down" sm tone="muted" />
                  </NextChromeText>
                </View>
              }
            >
              <View style={{ gap: space[2] }}>
                <Each of={field().levels} key={(lvl) => lvl}>
                  {(lvl) => {
                    const info = () => pluginAgentAccessInfo(lvl());
                    const active = () => field().level === lvl();
                    return (
                      <View
                        testID={`next-plugin-level:${field().name}:${lvl()}`}
                        role="button"
                        focusable
                        onPress={() =>
                          void setFieldLevel(pl().name, field(), lvl())
                        }
                        hoverStyle={{ backgroundColor: c().selectedSoft }}
                        style={{
                          paddingHorizontal: space[8],
                          paddingVertical: space[4],
                          borderRadius: radius.sm,
                          backgroundColor: active()
                            ? c().selected
                            : "transparent",
                          gap: space[2],
                          cursor: "pointer",
                        }}
                      >
                        <NextChromeText>
                          <NextText variant="caption" weight={weight.strong}>
                            {info().title}
                          </NextText>
                          <NextText variant="caption" tone="muted">
                            {info().description}
                          </NextText>
                        </NextChromeText>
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

        <If
          when={field().type === "boolean"}
          else={
            <If
              when={field().type === "select"}
              else={
                <View style={{ ...row, gap: space[8], alignItems: "center" }}>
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
                      accessibilityLabel={field().title}
                      placeholder={
                        isSavedSecret()
                          ? isZh()
                            ? "•••• 已保存 · 输入以替换"
                            : "•••• Saved · type to replace"
                          : field().name
                      }
                      masked={field().secret && !isRevealed()}
                      value={draftValStr()}
                      onChange={({ value }) => {
                        if (field().type === "number") {
                          numberInputs.update((prev) => ({
                            ...prev,
                            [field().name]: value,
                          }));
                          fieldIssues.update((prev) =>
                            prev.filter((i) => i.field !== field().name),
                          );
                          configNote.set("");
                          configError.set("");
                        } else if (field().secret && value === "") {
                          clearDraft(field().name);
                        } else {
                          setDraft(field().name, value === "" ? null : value);
                        }
                      }}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        ...textStyle(type("small")),
                        fontFamily: nextMonoFont,
                        color: c().ink,
                        placeholderColor: c().faint,
                        caretColor: c().ink,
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
                            revealedFields.update((prev) => ({
                              ...prev,
                              [field().name]: !isRevealed(),
                            }))
                          }
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          style={{
                            width: control.sm,
                            height: control.sm,
                            borderRadius: radius.sm,
                            alignItems: "center",
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <NextChromeText>
                            <NextText variant="caption" tone="muted" mono>
                              {isRevealed() ? "×" : "◉"}
                            </NextText>
                          </NextChromeText>
                        </View>
                      </If>
                    </View>
                  </View>

                  <If when={isSavedSecret()}>
                    <View
                      testID={`next-plugin-field-clear:${field().name}`}
                      role="button"
                      focusable
                      onPress={() => setDraft(field().name, null)}
                      hoverStyle={{ backgroundColor: c().redFill }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        height: control.md,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        justifyContent: "center",
                        cursor: "pointer",
                      }}
                    >
                      <NextChromeText>
                        <NextText variant="caption" tone="muted">
                          {isZh() ? "清除" : "Clear"}
                        </NextText>
                      </NextChromeText>
                    </View>
                  </If>
                </View>
              }
            >
              {() => {
                const spec = () =>
                  field() as Extract<PluginFieldView, { type: "select" }>;
                const selectedValues = (): string[] => {
                  const v = val();
                  if (Array.isArray(v)) return v.map(String);
                  return typeof v === "string" && v ? [v] : [];
                };
                return (
                  <View style={{ ...row, flexWrap: "wrap", gap: space[4] }}>
                    <Each of={spec().options} key={(opt) => opt.value}>
                      {(opt) => {
                        const picked = () =>
                          selectedValues().includes(opt().value);
                        return (
                          <View
                            testID={`next-plugin-select:${field().name}:${opt().value}`}
                            role="button"
                            focusable
                            accessibilityLabel={opt().label}
                            accessibilityState={{ selected: picked() }}
                            onPress={() => {
                              if (spec().multiple) {
                                const cur = selectedValues();
                                setDraft(
                                  spec().name,
                                  cur.includes(opt().value)
                                    ? cur.filter((x) => x !== opt().value)
                                    : [...cur, opt().value],
                                );
                              } else {
                                setDraft(spec().name, opt().value);
                              }
                            }}
                            hoverStyle={{ backgroundColor: c().selectedSoft }}
                            focusVisibleStyle={focusRing(c())}
                            style={{
                              height: control.sm,
                              paddingHorizontal: space[8],
                              borderRadius: radius.md,
                              backgroundColor: picked()
                                ? c().selected
                                : c().canvas,
                              borderWidth: border.hair,
                              borderColor: picked() ? c().strong : c().border,
                              justifyContent: "center",
                              cursor: "pointer",
                            }}
                          >
                            <NextChromeText>
                              <NextText
                                variant="caption"
                                tone={picked() ? "ink" : "muted"}
                                weight={
                                  picked() ? weight.strong : weight.medium
                                }
                              >
                                {opt().label}
                              </NextText>
                            </NextChromeText>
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
              onChange={(nextBool) => setDraft(field().name, nextBool)}
            />
            <NextText variant="caption" tone="muted">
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
  };

  const renderSaveFooter = (pl: () => PluginView) => {
    const isDirty = () =>
      hasPendingConfigChanges(pl().fields, fieldDrafts(), numberInputs());
    return (
      <View style={{ gap: space[8] }}>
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
        <View style={{ ...row, justifyContent: "flex-end", gap: space[8] }}>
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
              hoverStyle={{ backgroundColor: c().selectedSoft }}
              style={{
                height: control.md,
                paddingHorizontal: space[12],
                borderRadius: radius.md,
                justifyContent: "center",
                cursor: "pointer",
              }}
            >
              <NextChromeText>
                <NextText variant="small" tone="muted">
                  {isZh() ? "放弃" : "Discard"}
                </NextText>
              </NextChromeText>
            </View>
          </If>
          <View
            testID={`next-plugin-save-config:${pl().name}`}
            role="button"
            focusable={isDirty() && !configure.pending()}
            accessibilityLabel={isZh() ? "保存配置" : "Save changes"}
            accessibilityState={{
              disabled: !isDirty() || configure.pending(),
            }}
            onPress={() => void saveConfig(pl())}
            hoverStyle={
              isDirty() && !configure.pending()
                ? { opacity: opacity.muted }
                : undefined
            }
            focusVisibleStyle={focusRing(c())}
            style={{
              height: control.md,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().button,
              opacity: !isDirty() || configure.pending() ? opacity.disabled : 1,
              justifyContent: "center",
              cursor: !isDirty() || configure.pending() ? "default" : "pointer",
            }}
          >
            <NextChromeText>
              <NextText variant="small" tone="buttonInk" weight={weight.strong}>
                {configure.pending()
                  ? isZh()
                    ? "保存中…"
                    : "Saving…"
                  : isZh()
                    ? "保存"
                    : "Save"}
              </NextText>
            </NextChromeText>
          </View>
        </View>
      </View>
    );
  };

  const renderLeftRail = () => {
    const tabletCard = () => isTablet();
    const listInnerStyle = () =>
      isTablet()
        ? {
            width: "100%" as const,
            maxWidth: detailMaxWidth + space[48],
            alignSelf: "center" as const,
            paddingHorizontal: space[24],
          }
        : {
            paddingHorizontal: space[12],
          };

    return (
      <View
        style={{
          width: isStacked() ? "100%" : desktopListWidth,
          flex: isStacked() ? 1 : undefined,
          flexShrink: 0,
          backgroundColor: isTablet() ? c().canvas : el().recessed,
          borderRightWidth: isStacked() ? 0 : el().isDark ? border.hair : 0,
          borderColor: el().railBorder,
        }}
      >
        {/* Flush 44px Header: Installed | Skills + subtle "+" + "⋯" secondary menu */}
        <View
          style={{
            ...row,
            ...listInnerStyle(),
            height: headerHeight,
            justifyContent: "space-between",
            alignItems: "center",
            gap: space[8],
            flexShrink: 0,
          }}
        >
          <View style={{ ...row, minWidth: 0, flexShrink: 1 }}>
            {props.railLeading}
          </View>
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
                height: control.sm,
                width: props.showAddLabel ? undefined : control.sm,
                paddingHorizontal: props.showAddLabel ? space[8] : 0,
                borderRadius: radius.md,
                backgroundColor: props.showAddLabel
                  ? el().recessed
                  : "transparent",
                alignItems: "center",
                justifyContent: "center",
                gap: space[4],
                cursor: "pointer",
              }}
            >
              <NextChromeText>
                <KubaiIcon name="plus" sm tone="muted" />
                <If when={props.showAddLabel}>
                  <NextText variant="caption" weight={weight.medium}>
                    {uiText("addFromGit")}
                  </NextText>
                </If>
              </NextChromeText>
            </View>

            <NextPopover
              open={listMoreOpen()}
              onOpenChange={listMoreOpen.set}
              placement="bottom"
              align="end"
              popupStyle={{
                minWidth: moreMenuMinWidth,
                padding: space[4],
              }}
              trigger={
                <View
                  testID="next-plugins-list-more-btn"
                  role="button"
                  focusable
                  accessibilityLabel={isZh() ? "更多操作" : "More actions"}
                  accessibilityState={{ expanded: listMoreOpen() }}
                  onPress={() => listMoreOpen.update((v) => !v)}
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
                  <KubaiIcon name="more" sm tone="muted" />
                </View>
              }
            >
              <View style={{ gap: space[2] }}>
                <If when={gitPlugins().length > 0}>
                  <View
                    testID="next-plugins-update-all-btn"
                    role="button"
                    focusable
                    accessibilityLabel={
                      isZh() ? "更新全部 Git 插件" : "Update all git plugins"
                    }
                    onPress={() => {
                      listMoreOpen.set(false);
                      updateAllGitPlugins();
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
                      opacity: updateEvery.pending() ? opacity.disabled : 1,
                      cursor: "pointer",
                    }}
                  >
                    <NextChromeText>
                      <NextText variant="small">
                        {updateEvery.pending()
                          ? isZh()
                            ? "更新中…"
                            : "Updating…"
                          : isZh()
                            ? "全部更新"
                            : "Update all"}
                      </NextText>
                      <NextText variant="caption" tone="faint" mono tabular>
                        {String(gitPlugins().length)}
                      </NextText>
                    </NextChromeText>
                  </View>
                </If>

                <If when={props.onRefresh}>
                  <View
                    testID="next-plugins-refresh-btn"
                    role="button"
                    focusable
                    accessibilityLabel={
                      isZh() ? "重新检查插件" : "Recheck plugins"
                    }
                    onPress={() => {
                      listMoreOpen.set(false);
                      props.onRefresh?.();
                    }}
                    hoverStyle={{ backgroundColor: c().selected }}
                    focusVisibleStyle={focusRing(c(), "inset")}
                    style={{
                      ...row,
                      height: control.md,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      gap: space[8],
                      opacity: props.refreshing ? opacity.disabled : 1,
                      cursor: "pointer",
                    }}
                  >
                    <NextChromeText>
                      <KubaiIcon name="refresh" sm tone="muted" />
                      <NextText variant="small">
                        {isZh() ? "重新检查插件" : "Recheck plugins"}
                      </NextText>
                    </NextChromeText>
                  </View>
                </If>

                <View
                  testID="next-plugins-browse-market-btn"
                  role="button"
                  focusable
                  accessibilityLabel={isZh() ? "浏览商城" : "Browse Market"}
                  onPress={() => {
                    listMoreOpen.set(false);
                    props.onOpenMarket();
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
                    <KubaiIcon name="globe" sm tone="muted" />
                    <NextText variant="small">
                      {isZh() ? "浏览商城" : "Browse Market"}
                    </NextText>
                  </NextChromeText>
                </View>

                <If when={props.onManageSources}>
                  <View
                    style={{
                      height: border.hair,
                      backgroundColor: c().border,
                      marginVertical: space[2],
                    }}
                  />
                  <View
                    testID="next-plugins-manage-sources-btn"
                    role="button"
                    focusable
                    accessibilityLabel={
                      isZh() ? "管理插件来源" : "Manage sources"
                    }
                    onPress={() => {
                      listMoreOpen.set(false);
                      props.onManageSources?.();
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
                        {isZh() ? "来源设置" : "Manage sources"}
                      </NextText>
                    </NextChromeText>
                  </View>
                </If>
              </View>
            </NextPopover>
          </View>
        </View>

        {/* Clean search input */}
        <View
          style={{
            ...listInnerStyle(),
            paddingTop: space[8],
            paddingBottom: space[8],
          }}
        >
          <View
            style={{
              ...row,
              height: control.md,
              paddingHorizontal: space[8],
              borderRadius: radius.lg,
              backgroundColor: isTablet() ? el().recessed : c().canvas,
              ...(el().isDark
                ? { borderWidth: border.hair, borderColor: el().cardBorder }
                : { boxShadow: [...shadowSet().btn] }),
              gap: space[4],
            }}
          >
            <KubaiIcon name="search" sm tone="muted" />
            <Input
              testID="next-plugins-installed-search"
              accessibilityLabel={
                isZh() ? "筛选已安装插件" : "Filter installed plugins"
              }
              placeholder={isZh() ? "搜索已安装…" : "Search installed…"}
              value={query()}
              onChange={({ value }) => query.set(value)}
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
            <If when={query().trim()}>
              <View
                role="button"
                focusable
                accessibilityLabel={isZh() ? "清空搜索" : "Clear filter"}
                onPress={() => query.set("")}
                style={{ cursor: "pointer", paddingHorizontal: space[2] }}
              >
                <NextChromeText>
                  <NextText variant="caption" tone="muted">
                    ×
                  </NextText>
                </NextChromeText>
              </View>
            </If>
          </View>
        </View>

        {/* WAI-ARIA Listbox Rail / Tablet Card List */}
        <NextScroll style={grow} scrollbar={false}>
          <View
            role="listbox"
            accessibilityLabel={isZh() ? "已安装插件列表" : "Installed plugins"}
            onKeyDown={(e) => handleListboxKey(e.key)}
            style={{
              ...listInnerStyle(),
              paddingBottom: space[24],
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
                        ? "从商城安装工具与技能，或通过 Git 添加。"
                        : "Browse Market to install plugins or add one from Git.",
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
                    <View style={{ gap: tabletCard() ? space[8] : space[2] }}>
                      <Each of={group().items} key={(p) => p.name}>
                        {(pl) => {
                          const meta = () => installedPluginStateMeta(pl());
                          const isActive = () =>
                            !isStacked() && activeKey() === pl().name;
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
                                  : {
                                      backgroundColor: tabletCard()
                                        ? el().cardHover
                                        : c().selectedSoft,
                                    }
                              }
                              focusVisibleStyle={focusRing(c(), "inset")}
                              style={{
                                ...row,
                                gap: tabletCard() ? space[12] : space[8],
                                paddingVertical: tabletCard()
                                  ? space[12]
                                  : space[8],
                                paddingHorizontal: tabletCard()
                                  ? space[16]
                                  : space[8],
                                borderRadius: tabletCard()
                                  ? radius.lg
                                  : radius.md,
                                ...(tabletCard()
                                  ? el().cardStyle
                                  : isActive()
                                    ? { backgroundColor: c().selected }
                                    : { backgroundColor: "transparent" }),
                                cursor: "pointer",
                              }}
                            >
                              <NextChromeText>
                                <NextPluginLogo
                                  name={pl().name}
                                  installed
                                  size={
                                    tabletCard()
                                      ? tabletRowLogoSize
                                      : listLogoSize
                                  }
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
                                      gap: space[4],
                                      minWidth: 0,
                                    }}
                                  >
                                    <NextText
                                      variant="small"
                                      weight={
                                        isActive()
                                          ? weight.strong
                                          : weight.medium
                                      }
                                      lines={1}
                                      style={{ flexShrink: 1, minWidth: 0 }}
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
                                <If when={isStacked()}>
                                  <KubaiIcon name="right" sm tone="faint" />
                                </If>
                              </NextChromeText>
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
                  <View style={{ gap: tabletCard() ? space[8] : space[2] }}>
                    <Each of={filteredComposio()} key={(t) => t.slug}>
                      {(tk) => {
                        const key = () => composioKey(tk().slug);
                        const isActive = () =>
                          !isStacked() && activeKey() === key();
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
                                : {
                                    backgroundColor: tabletCard()
                                      ? el().cardHover
                                      : c().selectedSoft,
                                  }
                            }
                            focusVisibleStyle={focusRing(c(), "inset")}
                            style={{
                              ...row,
                              gap: tabletCard() ? space[12] : space[8],
                              paddingVertical: tabletCard()
                                ? space[12]
                                : space[8],
                              paddingHorizontal: tabletCard()
                                ? space[16]
                                : space[8],
                              borderRadius: tabletCard()
                                ? radius.lg
                                : radius.md,
                              ...(tabletCard()
                                ? el().cardStyle
                                : isActive()
                                  ? { backgroundColor: c().selected }
                                  : { backgroundColor: "transparent" }),
                              cursor: "pointer",
                            }}
                          >
                            <NextChromeText>
                              <NextPluginLogo
                                name={tk().name}
                                composio={tk().slug}
                                size={
                                  tabletCard()
                                    ? tabletRowLogoSize
                                    : listLogoSize
                                }
                              />
                              <View
                                style={{ flex: 1, minWidth: 0, gap: space[2] }}
                              >
                                <View
                                  style={{
                                    ...row,
                                    gap: space[4],
                                    minWidth: 0,
                                  }}
                                >
                                  <NextText
                                    variant="small"
                                    weight={
                                      isActive() ? weight.strong : weight.medium
                                    }
                                    lines={1}
                                    style={{ flexShrink: 1, minWidth: 0 }}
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
                              <If when={isStacked()}>
                                <KubaiIcon name="right" sm tone="faint" />
                              </If>
                            </NextChromeText>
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
    );
  };

  const renderStackBack = () => (
    <If when={isStacked()}>
      <View
        testID="next-plugins-stack-back"
        role="button"
        focusable
        accessibilityLabel={isZh() ? "返回插件列表" : "Back to plugins"}
        onPress={() => stackDetailOpen.set(false)}
        hoverStyle={{ backgroundColor: c().selectedSoft }}
        focusVisibleStyle={focusRing(c())}
        style={{
          ...row,
          alignSelf: "flex-start",
          height: control.sm,
          paddingHorizontal: space[4],
          marginLeft: -space[4],
          borderRadius: radius.md,
          gap: space[4],
          cursor: "pointer",
        }}
      >
        <NextChromeText>
          <KubaiIcon name="back" sm tone="muted" />
          <NextText variant="small" tone="muted" weight={weight.medium}>
            {isZh() ? "返回插件列表" : "Installed plugins"}
          </NextText>
        </NextChromeText>
      </View>
    </If>
  );

  const renderDetailCanvas = () => (
    <View style={{ ...grow, backgroundColor: c().canvas }}>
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
                        ? "查看运行状态、必填凭据与按需展开的技术诊断。"
                        : "Inspect status, credentials, and progressive diagnostics.",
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
              const statusPillTone = () =>
                view()?.state === "error"
                  ? { bg: "redFill" as const, fg: "red" as const, dot: c().red }
                  : view()?.enabled === false
                    ? {
                        bg: "selected" as const,
                        fg: "muted" as const,
                        dot: c().faint,
                      }
                    : {
                        bg: "greenFill" as const,
                        fg: "green" as const,
                        dot: c().green,
                      };
              return (
                <NextScroll
                  testID={`next-composio-detail:${tk().slug}`}
                  style={grow}
                  scrollbar={false}
                >
                  <View
                    style={{
                      width: "100%",
                      maxWidth: detailMaxWidth + space[48],
                      alignSelf: "center",
                      paddingHorizontal: isPhone() ? space[16] : space[24],
                      paddingTop: isStacked() ? space[16] : space[24],
                      paddingBottom: space[48],
                      gap: space[20],
                    }}
                  >
                    {renderStackBack()}

                    <View
                      style={{
                        ...row,
                        gap: space[12],
                        alignItems: "flex-start",
                        flexWrap: isPhone() ? "wrap" : "nowrap",
                      }}
                    >
                      <NextPluginLogo
                        name={tk().name}
                        composio={tk().slug}
                        size={heroLogoSize}
                      />
                      <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                        <NextText variant="subtitle" weight={weight.strong}>
                          {tk().name}
                        </NextText>
                        <If when={tk().description}>
                          <NextText variant="small" tone="muted">
                            {tk().description}
                          </NextText>
                        </If>
                      </View>
                      <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                        <If when={!tk().added && composioManage()}>
                          <View
                            role="button"
                            focusable
                            onPress={() => void reconnectComposio(tk().slug)}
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
                              <NextText
                                variant="caption"
                                weight={weight.medium}
                              >
                                {uiText("composioReconnect")}
                              </NextText>
                            </NextChromeText>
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
                            if (tk().added) void removeAddedComposio(tk().slug);
                            else disconnectingComposio.set(tk());
                          }}
                          hoverStyle={{ backgroundColor: c().redFill }}
                          focusVisibleStyle={focusRing(c())}
                          style={{
                            height: control.md,
                            paddingHorizontal: space[8],
                            borderRadius: radius.md,
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <NextChromeText>
                            <NextText
                              variant="caption"
                              tone="red"
                              weight={weight.medium}
                            >
                              {tk().added
                                ? uiText("composioRemove")
                                : uiText("composioDisconnect")}
                            </NextText>
                          </NextChromeText>
                        </View>
                      </View>
                    </View>

                    {/* Calm tonal capability summary bar */}
                    <View
                      style={{
                        ...row,
                        flexWrap: "wrap",
                        gap: space[12],
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        borderRadius: radius.lg,
                        backgroundColor: el().recessed,
                      }}
                    >
                      <NextText variant="caption" tone="muted" mono>
                        {`Composio · @composio/${tk().slug}`}
                      </NextText>
                      <View
                        style={{
                          ...row,
                          marginLeft: "auto",
                          gap: space[4],
                          paddingHorizontal: space[8],
                          paddingVertical: space[2],
                          borderRadius: radius.sm,
                          backgroundColor: c()[statusPillTone().bg],
                        }}
                      >
                        <View
                          style={{
                            width: statusDotSize,
                            height: statusDotSize,
                            borderRadius: radius.pill,
                            backgroundColor: statusPillTone().dot,
                          }}
                        />
                        <NextText
                          variant="caption"
                          tone={statusPillTone().fg}
                          weight={weight.medium}
                          mono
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

                    <If when={composioError()}>
                      <NextStatusBanner
                        tone="danger"
                        role="alert"
                        compact
                        message={composioError()}
                      />
                    </If>

                    <NextText variant="caption" tone="muted">
                      {tk().added
                        ? isZh()
                          ? "免登录套件（由 Composio 托管）。"
                          : "No sign-in required (managed by Composio)."
                        : isZh()
                          ? "已通过 Composio OAuth 连接。"
                          : "Connected via Composio OAuth."}
                    </NextText>
                  </View>
                </NextScroll>
              );
            }}
          </If>
        }
      >
        {(pl) => {
          const meta = () => installedPluginStateMeta(pl());
          const srcInfo = () => pluginSourceExcerpt(pl().source);
          const warnings = () => pluginWarnings(pl());
          const urgentFields = () => pl().fields.filter(isUrgentField);
          const advancedFields = () =>
            pl().fields.filter((f) => !isUrgentField(f));
          const auditEntries = () => auditFor(pl().name);
          const hasNonFieldBlocking = () =>
            Boolean(pl().problem) ||
            (meta().group === "attention" && urgentFields().length === 0);
          const showAdvancedDisclosure = () =>
            advancedFields().length > 0 ||
            pl().agents.length > 0 ||
            auditEntries().length > 0;
          const showDiagDisclosure = () =>
            pl().servers.length > 0 ||
            pl().requires.length > 0 ||
            warnings().length > 0 ||
            Boolean(srcInfo().label);
          const serverHint = () => {
            if (pl().servers.length === 0) return srcInfo().label;
            const missing = pl().servers.some(
              (s) => (s.missingEnv?.length ?? 0) > 0,
            );
            if (missing) return isZh() ? "缺少环境变量" : "Missing env";
            if (!pl().enabled) return isZh() ? "已停用" : "Disabled";
            return isZh()
              ? `${pl().servers.length} 个服务`
              : `${pl().servers.length} server${pl().servers.length === 1 ? "" : "s"}`;
          };
          const pillTone = () =>
            meta().tone === "red"
              ? { bg: "redFill" as const, fg: "red" as const, dot: c().red }
              : meta().tone === "warning"
                ? {
                    bg: "warningFill" as const,
                    fg: "warningInk" as const,
                    dot: c().warning,
                  }
                : meta().tone === "green"
                  ? {
                      bg: "greenFill" as const,
                      fg: "green" as const,
                      dot: c().green,
                    }
                  : {
                      bg: "selected" as const,
                      fg: "muted" as const,
                      dot: c().faint,
                    };

          return (
            <NextScroll
              testID={`next-plugin-detail:${pl().name}`}
              style={grow}
              scrollbar={false}
            >
              <View
                style={{
                  width: "100%",
                  maxWidth: detailMaxWidth + space[48],
                  alignSelf: "center",
                  paddingHorizontal: isPhone() ? space[16] : space[24],
                  paddingTop: isStacked() ? space[16] : space[24],
                  paddingBottom: space[48],
                  gap: space[20],
                }}
              >
                {renderStackBack()}

                {/* 1. Frameless Hero + Primary Actions */}
                <View
                  style={{
                    ...row,
                    gap: space[12],
                    alignItems: "flex-start",
                    flexWrap: isPhone() ? "wrap" : "nowrap",
                  }}
                >
                  <NextPluginLogo
                    name={pl().name}
                    installed
                    size={heroLogoSize}
                  />
                  <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                    <NextText variant="subtitle" weight={weight.strong}>
                      {pl().name}
                    </NextText>
                    <If when={pl().description}>
                      <NextText variant="small" tone="muted">
                        {pl().description}
                      </NextText>
                    </If>
                  </View>

                  <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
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
                          height: control.md,
                          paddingHorizontal: space[12],
                          borderRadius: radius.md,
                          backgroundColor: c().canvas,
                          boxShadow: [...shadowSet().btn],
                          opacity: update.pending(pl().name)
                            ? opacity.disabled
                            : 1,
                          justifyContent: "center",
                          cursor: "pointer",
                        }}
                      >
                        <NextChromeText>
                          <NextText variant="caption" weight={weight.medium}>
                            {update.pending(pl().name)
                              ? uiText("updating")
                              : uiText("update")}
                          </NextText>
                        </NextChromeText>
                      </View>
                    </If>

                    <SetToggle
                      testID={`next-plugin-toggle:${pl().name}`}
                      checked={pl().enabled}
                      label={
                        isZh() ? `启用 ${pl().name}` : `Enable ${pl().name}`
                      }
                      disabled={togglePending() === pl().name}
                      onChange={() => void toggleEnabled(pl())}
                    />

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
                            width: control.md,
                            height: control.md,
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
                        <If when={pl().servers.length > 0}>
                          <View
                            testID={`next-plugin-test-all:${pl().name}`}
                            role="button"
                            focusable
                            onPress={() => {
                              moreMenuOpen.set(false);
                              diagOpen.set(true);
                              testAllTick.update((n) => n + 1);
                            }}
                            hoverStyle={{ backgroundColor: c().selected }}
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
                              <KubaiIcon name="play" sm tone="muted" />
                              <NextText variant="small">
                                {isZh() ? "测试连接" : "Test connection"}
                              </NextText>
                            </NextChromeText>
                          </View>
                        </If>
                        <View
                          testID={`next-plugin-copy-source:${pl().name}`}
                          role="button"
                          focusable
                          onPress={() => {
                            Clipboard.writeText(srcInfo().clipboard);
                            copiedSource.set(pl().name);
                            moreMenuOpen.set(false);
                            setTimeout(() => {
                              if (copiedSource() === pl().name)
                                copiedSource.set("");
                            }, 1600);
                          }}
                          hoverStyle={{ backgroundColor: c().selected }}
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
                            <KubaiIcon name="copy" sm tone="muted" />
                            <NextText variant="small">
                              {copiedSource() === pl().name
                                ? isZh()
                                  ? "已复制来源"
                                  : "Copied source"
                                : isZh()
                                  ? "复制来源地址"
                                  : "Copy source"}
                            </NextText>
                          </NextChromeText>
                        </View>
                        <If when={props.onRefresh}>
                          <View
                            role="button"
                            focusable
                            onPress={() => {
                              moreMenuOpen.set(false);
                              props.onRefresh?.();
                            }}
                            hoverStyle={{ backgroundColor: c().selected }}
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
                              <KubaiIcon name="refresh" sm tone="muted" />
                              <NextText variant="small">
                                {isZh() ? "重新检查环境" : "Recheck machines"}
                              </NextText>
                            </NextChromeText>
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
                              borderRadius: radius.md,
                              gap: space[8],
                              cursor: "pointer",
                            }}
                          >
                            <NextChromeText>
                              <NextText
                                variant="small"
                                tone="red"
                                weight={weight.medium}
                              >
                                {isZh() ? "移除插件…" : "Remove plugin…"}
                              </NextText>
                            </NextChromeText>
                          </View>
                        </If>
                      </View>
                    </NextPopover>
                  </View>
                </View>

                {/* 2. Calm Tonal Capability & Status Summary Bar */}
                <View
                  style={{
                    ...row,
                    flexWrap: "wrap",
                    gap: space[12],
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    borderRadius: radius.lg,
                    backgroundColor: el().recessed,
                  }}
                >
                  <NextText variant="caption" tone="muted" tabular>
                    {`${pl().servers.length} MCP`}
                  </NextText>
                  <NextText variant="caption" tone="muted" tabular>
                    {isZh()
                      ? `${pl().skills.length} 个技能`
                      : `${pl().skills.length} skill${pl().skills.length === 1 ? "" : "s"}`}
                  </NextText>
                  <If when={(pl().bundledAgents?.length ?? 0) > 0}>
                    <NextText variant="caption" tone="muted" tabular>
                      {isZh()
                        ? `${pl().bundledAgents!.length} 个智能体`
                        : `${pl().bundledAgents!.length} agent${pl().bundledAgents!.length === 1 ? "" : "s"}`}
                    </NextText>
                  </If>
                  <If when={pl().version}>
                    <NextText variant="caption" tone="faint" mono>
                      {`v${pl().version!.replace(/^v/, "")}`}
                    </NextText>
                  </If>
                  <View
                    style={{
                      ...row,
                      marginLeft: "auto",
                      gap: space[4],
                      paddingHorizontal: space[8],
                      paddingVertical: space[2],
                      borderRadius: radius.sm,
                      backgroundColor: c()[pillTone().bg],
                    }}
                  >
                    <View
                      style={{
                        width: statusDotSize,
                        height: statusDotSize,
                        borderRadius: radius.pill,
                        backgroundColor: pillTone().dot,
                      }}
                    />
                    <NextText
                      variant="caption"
                      tone={pillTone().fg}
                      weight={weight.medium}
                      mono
                    >
                      {meta().label}
                    </NextText>
                  </View>
                </View>

                {/* 3. Up-Front Actionable Attention Banner & Missing Required Credentials */}
                <If when={hasNonFieldBlocking()}>
                  <NextStatusBanner
                    testID={`next-plugin-status-banner:${pl().name}`}
                    tone={pluginBannerTone(meta().tone)}
                    title={`${meta().label} · ${meta().reason}`}
                  />
                </If>

                <If when={urgentFields().length > 0}>
                  <View
                    testID={`next-plugin-req-box:${pl().name}`}
                    style={{
                      padding: space[16],
                      borderRadius: radius.lg,
                      backgroundColor: el().recessed,
                      gap: space[12],
                    }}
                  >
                    <View style={{ ...row, gap: space[8] }}>
                      <KubaiIcon name="lock" sm tone="warningInk" />
                      <NextText
                        variant="small"
                        tone="warningInk"
                        weight={weight.strong}
                      >
                        {isZh()
                          ? "需要填写必填凭据后才能启用"
                          : "Required credentials needed before enabling"}
                      </NextText>
                    </View>
                    <View style={{ gap: space[12] }}>
                      <Each of={urgentFields()} key={(f) => f.name}>
                        {(field, idx) =>
                          renderConfigField(pl, field, idx() > 0)
                        }
                      </Each>
                    </View>
                    {renderSaveFooter(pl)}
                  </View>
                </If>

                {/* 4. User-Facing Bundled Skills & Agents */}
                <If when={pl().skills.length > 0}>
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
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
                              flexWrap: isPhone() ? "wrap" : "nowrap",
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
                                <NextChromeText>
                                  <NextText variant="caption" tone="muted">
                                    {copiedSkill() === skill().name
                                      ? isZh()
                                        ? "已复制"
                                        : "Copied"
                                      : isZh()
                                        ? "复制"
                                        : "Copy"}
                                  </NextText>
                                </NextChromeText>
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
                                    props.onOpenSkill?.(pl().name, skill().name)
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
                                  <NextChromeText>
                                    <NextText
                                      variant="caption"
                                      weight={weight.medium}
                                    >
                                      {isZh()
                                        ? "查看技能 →"
                                        : "Open in Skills →"}
                                    </NextText>
                                  </NextChromeText>
                                </View>
                              </If>
                            </View>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </If>

                <If when={(pl().bundledAgents?.length ?? 0) > 0}>
                  <View style={{ gap: space[8] }}>
                    <NextText
                      variant="caption"
                      tone="muted"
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
                      <Each of={pl().bundledAgents ?? []} key={(a) => a.id}>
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
                              <NextText variant="small" weight={weight.strong}>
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
                                <NextChromeText>
                                  <NextText
                                    variant="caption"
                                    weight={weight.medium}
                                  >
                                    {uiText("pluginImportAgent")}
                                  </NextText>
                                </NextChromeText>
                              </View>
                            </If>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </If>

                {/* 5. Progressive Disclosure Accordions (matching prototype v2) */}
                <If when={showAdvancedDisclosure() || showDiagDisclosure()}>
                  <View style={{ gap: space[4] }}>
                    {/* Disclosure A: Advanced Configuration */}
                    <If when={showAdvancedDisclosure()}>
                      <View
                        style={{
                          borderRadius: radius.lg,
                          backgroundColor: advOpen()
                            ? el().recessed
                            : "transparent",
                          overflow: "hidden",
                        }}
                      >
                        <View
                          testID={`next-plugin-disc-advanced:${pl().name}`}
                          role="button"
                          focusable
                          accessibilityLabel={
                            isZh() ? "高级配置" : "Advanced configuration"
                          }
                          accessibilityState={{ expanded: advOpen() }}
                          onPress={() => advOpen.update((v) => !v)}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          focusVisibleStyle={focusRing(c(), "inset")}
                          style={{
                            ...row,
                            height: disclosureTriggerHeight,
                            paddingHorizontal: space[8],
                            borderRadius: radius.lg,
                            gap: space[8],
                            cursor: "pointer",
                          }}
                        >
                          <NextChromeText>
                            <KubaiIcon
                              name={advOpen() ? "down" : "right"}
                              sm
                              tone="muted"
                            />
                            <NextText variant="small" weight={weight.medium}>
                              {isZh() ? "高级配置" : "Advanced configuration"}
                            </NextText>
                            <NextText
                              variant="caption"
                              tone="faint"
                              mono
                              lines={1}
                              style={{
                                marginLeft: "auto",
                                flexShrink: 1,
                                minWidth: 0,
                              }}
                            >
                              {isZh()
                                ? "配置项 · 权限范围"
                                : "Fields · Access scope"}
                            </NextText>
                          </NextChromeText>
                        </View>

                        <If when={advOpen()}>
                          <View
                            style={{
                              paddingHorizontal: space[12],
                              paddingBottom: space[12],
                              gap: space[16],
                            }}
                          >
                            <If when={advancedFields().length > 0}>
                              <View style={{ gap: space[12] }}>
                                <Each of={advancedFields()} key={(f) => f.name}>
                                  {(field, idx) =>
                                    renderConfigField(pl, field, idx() > 0)
                                  }
                                </Each>
                                <If when={urgentFields().length === 0}>
                                  {renderSaveFooter(pl)}
                                </If>
                              </View>
                            </If>

                            <View
                              style={{
                                ...row,
                                justifyContent: "space-between",
                                alignItems: "flex-start",
                                gap: space[12],
                                paddingTop: space[8],
                                borderTopWidth: border.hair,
                                borderColor: c().border,
                              }}
                            >
                              <NextText variant="caption" tone="muted" mono>
                                {isZh() ? "已启用智能体" : "Enabled on agents"}
                              </NextText>
                              <If
                                when={pl().agents.length > 0}
                                else={
                                  <NextText variant="caption" tone="faint">
                                    {isZh()
                                      ? "尚未分配给智能体"
                                      : "No agents enabled"}
                                  </NextText>
                                }
                              >
                                <View
                                  style={{
                                    ...row,
                                    flexWrap: "wrap",
                                    justifyContent: "flex-end",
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

                            <If when={auditEntries().length > 0}>
                              <View style={{ gap: space[4] }}>
                                <NextText
                                  variant="caption"
                                  tone="muted"
                                  weight={weight.strong}
                                >
                                  {isZh()
                                    ? "密钥读取记录"
                                    : "Secret access audit"}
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
                        </If>
                      </View>
                    </If>

                    {/* Disclosure B: MCP Servers & Diagnostics */}
                    <If when={showDiagDisclosure()}>
                      <View
                        style={{
                          borderRadius: radius.lg,
                          backgroundColor: diagOpen()
                            ? el().recessed
                            : "transparent",
                          overflow: "hidden",
                        }}
                      >
                        <View
                          testID={`next-plugin-disc-diagnostics:${pl().name}`}
                          role="button"
                          focusable
                          accessibilityLabel={
                            isZh()
                              ? "MCP 服务诊断"
                              : "MCP servers & diagnostics"
                          }
                          accessibilityState={{ expanded: diagOpen() }}
                          onPress={() => {
                            const next = !diagOpen();
                            diagOpen.set(next);
                            if (!next) testAllTick.set(0);
                          }}
                          hoverStyle={{ backgroundColor: c().selectedSoft }}
                          focusVisibleStyle={focusRing(c(), "inset")}
                          style={{
                            ...row,
                            height: disclosureTriggerHeight,
                            paddingHorizontal: space[8],
                            borderRadius: radius.lg,
                            gap: space[8],
                            cursor: "pointer",
                          }}
                        >
                          <NextChromeText>
                            <KubaiIcon
                              name={diagOpen() ? "down" : "right"}
                              sm
                              tone="muted"
                            />
                            <NextText variant="small" weight={weight.medium}>
                              {isZh()
                                ? "MCP 服务诊断"
                                : "MCP servers & diagnostics"}
                            </NextText>
                            <NextText
                              variant="caption"
                              tone="faint"
                              mono
                              lines={1}
                              style={{
                                marginLeft: "auto",
                                flexShrink: 1,
                                minWidth: 0,
                              }}
                            >
                              {serverHint()}
                            </NextText>
                          </NextChromeText>
                        </View>

                        <If when={diagOpen()}>
                          <View
                            style={{
                              paddingHorizontal: space[12],
                              paddingBottom: space[12],
                              gap: space[12],
                            }}
                          >
                            <If when={pl().servers.length > 0}>
                              <PluginServersCard
                                item={pl()}
                                testAllTick={testAllTick()}
                              />
                            </If>

                            <View
                              style={{
                                borderTopWidth: border.hair,
                                borderColor: c().border,
                                paddingTop: space[8],
                                gap: space[8],
                              }}
                            >
                              <View
                                style={{
                                  ...row,
                                  justifyContent: "space-between",
                                  alignItems: "flex-start",
                                  gap: space[12],
                                }}
                              >
                                <NextText
                                  variant="caption"
                                  tone="muted"
                                  mono
                                  style={{ flexShrink: 0 }}
                                >
                                  {isZh() ? "来源" : "Source"}
                                </NextText>
                                <NextText
                                  variant="caption"
                                  tone="ink"
                                  mono
                                  lines={2}
                                  style={{
                                    flex: 1,
                                    minWidth: 0,
                                    textAlign: "right",
                                  }}
                                >
                                  {srcInfo().label}
                                </NextText>
                              </View>

                              <If when={pl().requires.length > 0}>
                                <View
                                  style={{
                                    ...row,
                                    justifyContent: "space-between",
                                    alignItems: "center",
                                    gap: space[12],
                                    flexWrap: "wrap",
                                  }}
                                >
                                  <NextText variant="caption" tone="muted" mono>
                                    {isZh()
                                      ? "机器依赖命令"
                                      : "Machine binaries"}
                                  </NextText>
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
                                              backgroundColor:
                                                missingSomewhere()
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
                              </If>

                              <If when={warnings().length > 0}>
                                <View style={{ gap: space[4] }}>
                                  <View
                                    role="button"
                                    focusable
                                    onPress={() =>
                                      warningsExpanded.update((v) => !v)
                                    }
                                    style={{
                                      ...row,
                                      gap: space[4],
                                      alignSelf: "flex-start",
                                      cursor: "pointer",
                                    }}
                                  >
                                    <NextChromeText>
                                      <NextText
                                        variant="caption"
                                        tone="warningInk"
                                      >
                                        {warningsExpanded()
                                          ? isZh()
                                            ? `收起诊断提示 (${warnings().length})`
                                            : `Hide warnings (${warnings().length})`
                                          : isZh()
                                            ? `查看诊断提示 (${warnings().length})`
                                            : `View warnings (${warnings().length})`}
                                      </NextText>
                                    </NextChromeText>
                                  </View>
                                  <If when={warningsExpanded()}>
                                    <View style={{ gap: space[4] }}>
                                      <Each of={warnings()} key={(w) => w.text}>
                                        {(w) => (
                                          <NextText
                                            variant="caption"
                                            tone={
                                              w().blocking
                                                ? "warningInk"
                                                : "muted"
                                            }
                                          >
                                            {`• ${w().text}`}
                                          </NextText>
                                        )}
                                      </Each>
                                    </View>
                                  </If>
                                </View>
                              </If>
                            </View>
                          </View>
                        </If>
                      </View>
                    </If>
                  </View>
                </If>
              </View>
            </NextScroll>
          );
        }}
      </If>
    </View>
  );

  return (
    <View
      testID="next-plugins-installed-scene"
      style={{ ...row, ...grow, alignItems: "stretch" }}
    >
      <If when={isStacked()}>
        <PushStack
          testID="next-plugins-installed-stack"
          open={stackDetailOpen()}
          animated
          onBack={() => stackDetailOpen.set(false)}
          backPriority="detail"
          base={renderLeftRail}
          pushed={renderDetailCanvas}
        />
      </If>

      <If when={!isStacked()}>
        {renderLeftRail()}
        {renderDetailCanvas()}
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
                  <NextChromeText>
                    <NextText variant="small" weight={weight.medium}>
                      {uiText("cancel")}
                    </NextText>
                  </NextChromeText>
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
                    opacity: remove.pending() ? opacity.disabled : 1,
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
                      {uiText("remove")}
                    </NextText>
                  </NextChromeText>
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
                  <NextChromeText>
                    <NextText variant="small" weight={weight.medium}>
                      {uiText("cancel")}
                    </NextText>
                  </NextChromeText>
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
                    opacity: composioChange.pending() ? opacity.disabled : 1,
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
