import type {
  ComposioPluginView,
  PluginAgentLevel,
  PluginAuditView,
  PluginFieldView,
  PluginResults,
  PluginToolkitView,
  PluginValue,
  PluginView,
} from "@eta/client-contracts";
import type { InstalledComposioItem } from "../../../shared/plugins-logic";
import { Clipboard, effect, openUrl, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { uiText } from "../../../i18n";
import { relativeTime, useHost } from "../../../services/host";
import { useLoadState } from "../../../services/load-status";
import { foldNext, nextTransition } from "../../../shared/motion";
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
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  nextMonoFont,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  avatar,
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
  NextButton,
  NextCollapsible,
  NextDetailSkeleton,
  NextEmptyState,
  NextIconButton,
  NextListSkeleton,
  NextScroll,
  NextText,
  NextToggle,
  WinkfoldAvatar,
} from "../../ui";
import { PluginServersCard } from "./plugin-servers-card";

// design-value: concept v73 .tonal-list width is 312px, .detail-col max-width is 680px
const listWidth = 312;
const detailMaxWidth = 680;
// design-value: confirmation dialog width
const confirmModalWidth = 432;

const COMPOSIO_PREFIX = "composio:";
const composioKey = (slug: string) => `${COMPOSIO_PREFIX}${slug}`;

const pillPalette = {
  red: { bg: "redFill", fg: "red" },
  warning: { bg: "warningFill", fg: "warning" },
  green: { bg: "greenFill", fg: "green" },
  muted: { bg: "selected", fg: "mutedInk" },
} as const;

export function InstalledScene(props: {
  selectedName: string;
  onSelect: (name: string) => void;
  onOpenMarket: () => void;
  onAddGit: () => void;
}) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const type = textFaces();

  const query = signal("");
  const pluginsLoad = useLoadState({ targets: () => ["plugins"] });
  const plugins = () => host.list<PluginView>("plugins");
  const groups = () => groupInstalledPlugins(plugins(), query());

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
  const agentPending = signal<string>("");
  const updating = signal(false);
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
            configNote.set(uiText("nextPluginsSavedNote"));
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
              configNote.set(uiText("nextPluginsSavedNote"));
            }
          }
        }
      }
    } finally {
      configSaving.set(false);
    }
  }

  async function toggleAgentPlugin(agentId: string, pluginName: string) {
    const agent = host.agent(agentId);
    if (!agent || agentPending() === agentId) return;
    agentPending.set(agentId);
    try {
      const current = agent.plugins ?? [];
      const has = current.includes(pluginName);
      const next = has
        ? current.filter((p) => p !== pluginName)
        : [...current, pluginName];
      await host.action(() =>
        host.call("agents", "update", { agentId, plugins: next }),
      );
    } finally {
      if (agentPending() === agentId) agentPending.set("");
    }
  }

  async function updateGitPlugin(name: string) {
    if (updating()) return;
    updating.set(true);
    try {
      await host.action(() => host.call("plugins", "update", { name }));
    } finally {
      updating.set(false);
    }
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

  const memberAgents = () => host.agents().filter((agent) => !agent.systemRole);

  const auditReadsFor = (pluginName: string) =>
    host
      .list<PluginAuditView>("plugins", "audit")
      .filter((entry) => entry.plugin === pluginName)
      .slice()
      .sort((a, b) => b.at - a.at)
      .slice(0, 10);

  const hasAnyListItems = () =>
    groups().length > 0 || filteredComposio().length > 0;

  return (
    <View
      testID="next-plugins-installed-scene"
      style={{ ...row, ...grow, alignItems: "stretch" }}
    >
      {/* Left 312px Tonal List */}
      <View
        style={{
          width: listWidth,
          flexShrink: 0,
          backgroundColor: el().recessed,
          borderRightWidth: border.hair,
          borderColor: el().railBorder,
          padding: space[12],
          gap: space[8],
        }}
      >
        <View
          style={{
            ...row,
            height: control.md,
            paddingHorizontal: space[8],
            borderRadius: radius.lg,
            ...nextElevation(c()).cardStyle,
            gap: space[8],
          }}
        >
          <KubaiIcon name="search" sm />
          <Input
            testID="next-plugins-installed-search"
            accessibilityLabel={uiText("nextPluginsSearchLabel")}
            placeholder={uiText("nextPluginsSearchPlaceholder")}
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
                  size="card"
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
                      ? uiText("nextPluginsNoMatch")
                      : uiText("noPluginsYet"),
                    actions: !query().trim()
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
                        const pillTone = () => pillPalette[meta().tone];
                        return (
                          <View
                            testID={`next-plugin-item:${pl().name}`}
                            role="button"
                            focusable
                            accessibilityLabel={pl().name}
                            accessibilityState={{ selected: active() }}
                            onPress={() => props.onSelect(pl().name)}
                            hoverStyle={
                              active()
                                ? undefined
                                : { backgroundColor: el().cardHover }
                            }
                            focusVisibleStyle={focusRing(c(), "inset")}
                            style={{
                              paddingVertical: space[8],
                              paddingHorizontal: space[12],
                              borderRadius: radius.md,
                              ...(active()
                                ? el().cardStyle
                                : el().cardGhostStyle),
                              ...nextTransition("hover"),
                              gap: space[4],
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
                                  paddingHorizontal: space[4],
                                  paddingVertical: space[1],
                                  borderRadius: radius.sm,
                                  backgroundColor: c()[pillTone().bg],
                                  flexShrink: 0,
                                }}
                              >
                                <NextText
                                  variant="caption"
                                  tone={pillTone().fg}
                                  weight={weight.strong}
                                  mono
                                >
                                  {meta().label}
                                </NextText>
                              </View>
                            </View>
                            <NextText variant="caption" tone="muted" lines={1}>
                              {meta().reason}
                            </NextText>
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
                      const pill = () =>
                        failed()
                          ? {
                              label: uiText("composioUnavailable"),
                              ...pillPalette.red,
                            }
                          : disabled()
                            ? {
                                label: uiText("nextComposioDisabled"),
                                ...pillPalette.muted,
                              }
                            : item().added === true
                              ? {
                                  label: uiText("composioAdded"),
                                  ...pillPalette.green,
                                }
                              : {
                                  label: uiText("composioConnected"),
                                  ...pillPalette.green,
                                };
                      return (
                        <View
                          testID={`next-composio-item:${item().slug}`}
                          role="button"
                          focusable
                          accessibilityLabel={item().name}
                          accessibilityState={{ selected: active() }}
                          onPress={() =>
                            props.onSelect(composioKey(item().slug))
                          }
                          hoverStyle={
                            active()
                              ? undefined
                              : { backgroundColor: el().cardHover }
                          }
                          focusVisibleStyle={focusRing(c(), "inset")}
                          style={{
                            paddingVertical: space[8],
                            paddingHorizontal: space[12],
                            borderRadius: radius.md,
                            ...(active()
                              ? el().cardStyle
                              : el().cardGhostStyle),
                            ...nextTransition("hover"),
                            gap: space[4],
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
                                paddingHorizontal: space[4],
                                paddingVertical: space[1],
                                borderRadius: radius.sm,
                                backgroundColor: c()[pill().bg],
                                flexShrink: 0,
                              }}
                            >
                              <NextText
                                variant="caption"
                                tone={pill().fg}
                                weight={weight.strong}
                                mono
                              >
                                {pill().label}
                              </NextText>
                            </View>
                          </View>
                          <NextText variant="caption" tone="muted" lines={1}>
                            {item().description || `Composio · ${item().slug}`}
                          </NextText>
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

      {/* Right Canvas Detail Pane */}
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
                        ? uiText("nextPluginsSelectPrompt")
                        : uiText("noPluginsYet"),
                  }}
                />
              }
            >
              {(pl) => {
                const meta = () => installedPluginStateMeta(pl());
                const warnings = () => pluginWarnings(pl());
                const sourceInfo = () => pluginSourceExcerpt(pl().source);
                const bannerColors = () => pillPalette[meta().tone];
                const reads = () => auditReadsFor(pl().name);
                const canSave = () =>
                  !configSaving() &&
                  !accessBusy() &&
                  !pl().fields.some(
                    (f) =>
                      Object.hasOwn(numberInputs(), f.name) &&
                      validateNumericFieldInput(f, numberInputs()[f.name]) !==
                        "",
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
                      paddingVertical: space[24],
                      paddingHorizontal: space[32],
                      maxWidth: detailMaxWidth,
                      width: "100%",
                      gap: space[16],
                    }}
                  >
                    {/* Title + Source Copy + Git Actions + Enable Switch */}
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[12],
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                        <View style={{ ...row, gap: space[8] }}>
                          <NextText
                            variant="title"
                            weight={weight.bold}
                            lines={1}
                          >
                            {pl().name}
                          </NextText>
                          <If when={pl().version}>
                            {(ver) => (
                              <NextText variant="caption" tone="faint" mono>
                                {`v${ver()}`}
                              </NextText>
                            )}
                          </If>
                        </View>
                        <View style={{ ...row, gap: space[4], minWidth: 0 }}>
                          <NextText
                            variant="caption"
                            tone="faint"
                            mono
                            lines={1}
                            style={{ flexShrink: 1, minWidth: 0 }}
                          >
                            {sourceInfo().label}
                          </NextText>
                          <NextIconButton
                            testID={`next-plugin-copy-source:${pl().name}`}
                            size="xs"
                            tone="quiet"
                            icon={
                              copiedSource() === sourceInfo().clipboard
                                ? "check"
                                : "link"
                            }
                            accessibilityLabel={
                              copiedSource() === sourceInfo().clipboard
                                ? uiText("nextPluginsSourceCopied")
                                : uiText("nextPluginsCopySource")
                            }
                            onPress={() => {
                              const value = sourceInfo().clipboard;
                              void host.action(async () => {
                                await Clipboard.writeText(value);
                                copiedSource.set(value);
                              });
                            }}
                          />
                        </View>
                      </View>

                      <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                        <If when={pl().source.kind === "git"}>
                          <NextButton
                            testID={`next-plugin-update:${pl().name}`}
                            size="xs"
                            tone="quiet"
                            label={
                              updating() ? uiText("updating") : uiText("update")
                            }
                            accessibilityLabel={uiText("update")}
                            disabled={updating()}
                            onPress={() => void updateGitPlugin(pl().name)}
                          />
                          <NextButton
                            testID={`next-plugin-remove:${pl().name}`}
                            size="xs"
                            tone="danger"
                            label={uiText("remove2")}
                            disabled={removing()}
                            onPress={() => removeTarget.set(pl().name)}
                          />
                        </If>

                        <If when={!pl().problem}>
                          <NextToggle
                            testID={`next-plugin-toggle:${pl().name}`}
                            size="sm"
                            accessibilityLabel={uiText("pluginSwitchFor", {
                              name: pl().name,
                            })}
                            checked={pl().enabled}
                            disabled={togglePending() === pl().name}
                            onChange={() => void toggleEnabled(pl())}
                          />
                        </If>
                      </View>
                    </View>

                    {/* Status Banner */}
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        gap: space[12],
                        paddingVertical: space[8],
                        paddingHorizontal: space[12],
                        borderRadius: radius.lg,
                        backgroundColor: c()[bannerColors().bg],
                      }}
                    >
                      <NextText
                        variant="small"
                        tone={bannerColors().fg}
                        style={{ flex: 1, minWidth: 0 }}
                      >
                        {`${meta().label} · ${meta().reason}`}
                      </NextText>
                      <If when={warnings().length > 0}>
                        <NextButton
                          size="xs"
                          tone="secondary"
                          accessibilityLabel={uiText("nextPluginsViewWarnings")}
                          label={
                            warningsExpanded()
                              ? uiText("nextPluginsHideWarnings")
                              : uiText("nextPluginsShowWarnings")
                          }
                          onPress={() => {
                            foldNext();
                            warningsExpanded.set(!warningsExpanded());
                          }}
                        />
                      </If>
                    </View>

                    <NextCollapsible
                      open={Boolean(
                        warningsExpanded() && warnings().length > 0,
                      )}
                    >
                      <View
                        style={{
                          ...el().surfaceStyle,
                          borderRadius: radius.lg,
                          padding: space[12],
                          gap: space[4],
                        }}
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
                      </View>
                    </NextCollapsible>

                    {/* Description */}
                    <If when={pl().description}>
                      <NextText variant="small" tone="mutedInk">
                        {pl().description}
                      </NextText>
                    </If>

                    {/* Typed Inline Configuration Fields */}
                    <If when={pl().fields.length > 0}>
                      <View style={{ gap: space[8] }}>
                        <View
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            gap: space[8],
                          }}
                        >
                          <NextText
                            variant="small"
                            tone="mutedInk"
                            weight={weight.strong}
                          >
                            {uiText("nextPluginsConfiguration")}
                          </NextText>
                          <If when={configNote()}>
                            <NextText variant="caption" tone="green">
                              {configNote()}
                            </NextText>
                          </If>
                        </View>

                        <View
                          testID={`next-plugin-config-card:${pl().name}`}
                          style={{
                            ...el().surfaceStyle,
                            borderRadius: radius.lg,
                            overflow: "hidden",
                          }}
                        >
                          <Each of={pl().fields} key={(f) => f.name}>
                            {(field, idx) => {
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
                                <View
                                  style={{
                                    padding: space[12],
                                    gap: space[4],
                                    ...(idx() > 0
                                      ? {
                                          borderTopWidth: border.hair,
                                          borderColor: el().railBorder,
                                        }
                                      : {}),
                                  }}
                                >
                                  {/* Boolean field renders inline title + switch */}
                                  <If
                                    when={field().type === "boolean"}
                                    else={
                                      <>
                                        <View style={{ ...row, gap: space[4] }}>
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
                                              field().required ? "red" : "faint"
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
                                                backgroundColor: el().isDark
                                                  ? el().input
                                                  : el().canvas,
                                                ...(el().isDark
                                                  ? {
                                                      borderWidth: border.hair,
                                                      borderColor:
                                                        el().cardBorder,
                                                    }
                                                  : {
                                                      boxShadow: [
                                                        ...el().shadow.btn,
                                                      ],
                                                    }),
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
                                                    fieldIssues.update((prev) =>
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
                                                        hoverStyle={
                                                          picked()
                                                            ? undefined
                                                            : {
                                                                backgroundColor:
                                                                  el()
                                                                    .cardHover,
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
                                                          ...(picked()
                                                            ? {
                                                                backgroundColor:
                                                                  c().button,
                                                                ...(el().isDark
                                                                  ? {
                                                                      borderWidth:
                                                                        border.hair,
                                                                      borderColor:
                                                                        c()
                                                                          .button,
                                                                    }
                                                                  : {}),
                                                              }
                                                            : el().cardStyle),
                                                          ...nextTransition(
                                                            "control",
                                                          ),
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
                                                          weight={weight.medium}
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
                                                    selectedValues().length > 0
                                                  }
                                                >
                                                  <NextButton
                                                    size="xs"
                                                    tone="quiet"
                                                    label={uiText("clear")}
                                                    onPress={() =>
                                                      setDraft(
                                                        field().name,
                                                        null,
                                                      )
                                                    }
                                                  />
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
                                      <NextToggle
                                        testID={`next-plugin-bool:${field().name}`}
                                        size="sm"
                                        accessibilityLabel={field().title}
                                        checked={val() === true}
                                        disabled={configSaving()}
                                        onChange={() =>
                                          setDraft(field().name, val() !== true)
                                        }
                                      />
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
                                      <NextText variant="caption" tone="muted">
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
                                                  hoverStyle={{
                                                    backgroundColor:
                                                      el().cardHover,
                                                  }}
                                                  focusVisibleStyle={focusRing(
                                                    c(),
                                                  )}
                                                  style={{
                                                    paddingVertical: space[2],
                                                    paddingHorizontal: space[8],
                                                    borderRadius: radius.sm,
                                                    ...(activeLvl()
                                                      ? el().cardStyle
                                                      : el().cardGhostStyle),
                                                    ...nextTransition(
                                                      "control",
                                                    ),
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
                            <View
                              style={{
                                paddingHorizontal: space[12],
                                paddingBottom: space[8],
                              }}
                            >
                              <NextText variant="caption" tone="red">
                                {configError()}
                              </NextText>
                            </View>
                          </If>

                          <View
                            style={{
                              ...row,
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: space[12],
                              padding: space[12],
                              borderTopWidth: border.hair,
                              borderColor: el().railBorder,
                            }}
                          >
                            <NextText
                              variant="caption"
                              tone="faint"
                              style={{ flex: 1, minWidth: 0 }}
                            >
                              {pluginConfigText("encrypted")}
                            </NextText>
                            <NextButton
                              testID={`next-plugin-save-config:${pl().name}`}
                              tone="primary"
                              size="sm"
                              label={uiText("nextPluginsSaveConfig")}
                              busy={configSaving()}
                              disabled={!canSave()}
                              onPress={() => void saveConfig(pl())}
                            />
                          </View>
                        </View>
                      </View>
                    </If>

                    {/* Per-Agent Permission Toggles */}
                    <If when={!pl().problem && memberAgents().length > 0}>
                      <View style={{ gap: space[8] }}>
                        <NextText
                          variant="small"
                          tone="mutedInk"
                          weight={weight.strong}
                        >
                          {uiText("nextPluginsAgentsUsing")}
                        </NextText>
                        <View
                          style={{
                            ...el().surfaceStyle,
                            borderRadius: radius.lg,
                            padding: space[12],
                          }}
                        >
                          <View
                            style={{
                              ...row,
                              flexWrap: "wrap",
                              gap: space[8],
                            }}
                          >
                            <Each of={memberAgents()} key={(ag) => ag.id}>
                              {(ag) => {
                                const assigned = () =>
                                  (ag().plugins ?? []).includes(pl().name) ||
                                  pl().agents.some((a) => a.id === ag().id);
                                return (
                                  <View
                                    testID={`next-plugin-agent-chip:${ag().id}`}
                                    role="button"
                                    focusable
                                    accessibilityLabel={ag().name}
                                    accessibilityState={{
                                      selected: assigned(),
                                    }}
                                    onPress={() =>
                                      void toggleAgentPlugin(ag().id, pl().name)
                                    }
                                    hoverStyle={
                                      assigned()
                                        ? undefined
                                        : { backgroundColor: el().cardHover }
                                    }
                                    focusVisibleStyle={focusRing(c())}
                                    style={{
                                      ...row,
                                      gap: space[4],
                                      paddingVertical: space[4],
                                      paddingLeft: space[4],
                                      paddingRight: space[8],
                                      borderRadius: radius.md,
                                      ...(assigned()
                                        ? el().cardStyle
                                        : el().cardGhostStyle),
                                      ...nextTransition("control"),
                                      opacity:
                                        agentPending() === ag().id
                                          ? opacity.disabled
                                          : 1,
                                      cursor: "pointer",
                                    }}
                                  >
                                    <WinkfoldAvatar
                                      id={ag().id}
                                      size={avatar.sm}
                                    />
                                    <NextText
                                      variant="caption"
                                      tone={assigned() ? "ink" : "muted"}
                                      weight={weight.medium}
                                    >
                                      {ag().name}
                                    </NextText>
                                  </View>
                                );
                              }}
                            </Each>
                          </View>
                        </View>
                      </View>
                    </If>

                    {/* MCP Servers Inspection, Test Connection, OAuth & Missing Env */}
                    <PluginServersCard item={pl()} />

                    {/* Bundled Skills */}
                    <If when={pl().skills.length > 0}>
                      <View style={{ gap: space[8] }}>
                        <View
                          style={{
                            ...row,
                            justifyContent: "space-between",
                          }}
                        >
                          <NextText
                            variant="small"
                            tone="mutedInk"
                            weight={weight.strong}
                          >
                            {uiText("pluginSkillsHeading")}
                          </NextText>
                          <NextText variant="caption" tone="faint" mono tabular>
                            {pl().skills.length}
                          </NextText>
                        </View>
                        <View
                          style={{
                            ...el().surfaceStyle,
                            borderRadius: radius.lg,
                            overflow: "hidden",
                          }}
                        >
                          <Each of={pl().skills} key={(s) => s.name}>
                            {(skill, idx) => (
                              <View
                                style={{
                                  padding: space[12],
                                  gap: space[2],
                                  ...(idx() > 0
                                    ? {
                                        borderTopWidth: border.hair,
                                        borderColor: el().railBorder,
                                      }
                                    : {}),
                                }}
                              >
                                <NextText
                                  variant="small"
                                  weight={weight.strong}
                                  mono
                                >
                                  {skill().name}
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
                            ...el().surfaceStyle,
                            borderRadius: radius.lg,
                            overflow: "hidden",
                          }}
                        >
                          <Each of={pl().bundledAgents ?? []} key={(a) => a.id}>
                            {(agent, idx) => (
                              <View
                                style={{
                                  padding: space[12],
                                  gap: space[2],
                                  ...(idx() > 0
                                    ? {
                                        borderTopWidth: border.hair,
                                        borderColor: el().railBorder,
                                      }
                                    : {}),
                                }}
                              >
                                <NextText
                                  variant="small"
                                  weight={weight.strong}
                                >
                                  {agent().name}
                                </NextText>
                                <If when={agent().description}>
                                  <NextText variant="caption" tone="muted">
                                    {agent().description}
                                  </NextText>
                                </If>
                              </View>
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
                          {uiText("nextPluginsRecentReads")}
                        </NextText>
                        <View
                          style={{
                            ...el().surfaceStyle,
                            borderRadius: radius.lg,
                            overflow: "hidden",
                          }}
                        >
                          <Each of={reads()} key={(entry) => entry.id}>
                            {(entry, idx) => (
                              <View
                                style={{
                                  ...row,
                                  justifyContent: "space-between",
                                  gap: space[8],
                                  paddingVertical: space[8],
                                  paddingHorizontal: space[12],
                                  ...(idx() > 0
                                    ? {
                                        borderTopWidth: border.hair,
                                        borderColor: el().railBorder,
                                      }
                                    : {}),
                                }}
                              >
                                <NextText
                                  variant="caption"
                                  tone="mutedInk"
                                  lines={1}
                                  style={{ flex: 1, minWidth: 0 }}
                                >
                                  {`${entry().agentName ?? uiText("nextPluginsDeletedAgent")} · ${entry().field}`}
                                </NextText>
                                <NextText variant="caption" tone="faint" mono>
                                  {relativeTime(entry().at)}
                                </NextText>
                              </View>
                            )}
                          </Each>
                        </View>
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
            const bannerTone = () =>
              failed() ? pillPalette.red : pillPalette.green;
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
                  <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                    <NextText variant="title" weight={weight.bold} lines={1}>
                      {comp().name}
                    </NextText>
                    <NextText variant="caption" tone="faint" mono>
                      {`Composio · @composio/${comp().slug}`}
                    </NextText>
                  </View>
                  <If when={view()?.state === "ready"}>
                    {() => (
                      <NextToggle
                        testID={`next-composio-toggle:${comp().slug}`}
                        size="sm"
                        accessibilityLabel={uiText("composioPluginSwitch", {
                          name: view()!.name,
                        })}
                        checked={view()!.enabled}
                        disabled={togglePending() === view()!.name}
                        onChange={() => void toggleComposioEnabled(view()!)}
                      />
                    )}
                  </If>
                </View>

                <View
                  style={{
                    ...row,
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    borderRadius: radius.lg,
                    backgroundColor: c()[bannerTone().bg],
                  }}
                >
                  <NextText variant="small" tone={bannerTone().fg}>
                    {failed()
                      ? `${uiText("composioUnavailable")} · ${uiText("composioPluginError")}`
                      : comp().added === true
                        ? uiText("composioAdded")
                        : uiText("composioConnected")}
                  </NextText>
                </View>

                <If when={comp().description}>
                  <NextText variant="small" tone="mutedInk">
                    {comp().description}
                  </NextText>
                </If>

                <If when={composioError()}>
                  <View
                    style={{
                      paddingVertical: space[8],
                      paddingHorizontal: space[12],
                      borderRadius: radius.lg,
                      backgroundColor: c().redFill,
                    }}
                  >
                    <NextText variant="small" tone="red">
                      {composioError()}
                    </NextText>
                  </View>
                </If>

                <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                  <If
                    when={comp().added === true}
                    else={
                      <If when={composioManage()}>
                        <NextButton
                          testID={`next-composio-reconnect:${comp().slug}`}
                          size="sm"
                          tone="secondary"
                          label={uiText("composioReconnect")}
                          disabled={composioBusy()}
                          onPress={() => void reconnectComposio(comp().slug)}
                        />
                        <NextButton
                          testID={`next-composio-disconnect:${comp().slug}`}
                          size="sm"
                          tone="danger"
                          label={uiText("composioDisconnect")}
                          disabled={composioBusy()}
                          onPress={() => disconnectingComposio.set(comp())}
                        />
                      </If>
                    }
                  >
                    <NextButton
                      testID={`next-composio-remove:${comp().slug}`}
                      size="sm"
                      tone="danger"
                      label={uiText("composioRemove")}
                      disabled={composioBusy()}
                      onPress={() => void removeAddedComposio(comp().slug)}
                    />
                  </If>
                </View>
              </View>
            );
          }}
        </If>
      </NextScroll>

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
                <NextButton
                  tone="secondary"
                  label={uiText("cancel")}
                  disabled={removing()}
                  onPress={() => {
                    if (!removing()) removeTarget.set("");
                  }}
                />
                <NextButton
                  testID="next-plugin-remove-confirm"
                  tone="dangerSolid"
                  label={uiText("remove2")}
                  busy={removing()}
                  onPress={() => void confirmRemovePlugin()}
                />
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
                <NextButton
                  tone="secondary"
                  label={uiText("cancel")}
                  disabled={composioBusy()}
                  onPress={() => {
                    if (!composioBusy()) disconnectingComposio.set(undefined);
                  }}
                />
                <NextButton
                  testID="next-composio-disconnect-confirm"
                  tone="dangerSolid"
                  label={uiText("composioDisconnectConfirm")}
                  busy={composioBusy()}
                  onPress={() => void confirmDisconnectComposio(item())}
                />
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
