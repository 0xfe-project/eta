import type {
  PluginFieldView,
  PluginResults,
  PluginValue,
  PluginView,
} from "@eta/client-contracts";
import { effect, signal, untracked, View } from "nsh";
import { Input } from "nsh/base";
import { formatLocale, uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  fieldIssueText,
  groupInstalledPlugins,
  installedPluginStateMeta,
  pluginSourceExcerpt,
  pluginWarnings,
} from "../../../shared/plugins-logic";
import {
  colors,
  focusRing,
  grow,
  isDarkCanvas,
  nextMonoFont,
  nextSansFont,
  row,
  textFaces,
  textStyle,
} from "../../../shared/theme";
import {
  avatar,
  control,
  nextShadow,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  KubaiIcon,
  NextScroll,
  NextText,
  TonalCard,
  WinkfoldAvatar,
} from "../../ui";

// design-value: concept v73 .tonal-list width is 312px, .detail-col max-width is 680px
const listWidth = 312;
const detailMaxWidth = 680;
// design-value: concept v73 .toggle is 30x17 with 13px knob
const toggleWidth = 30; // design-value: concept v73 .toggle is 30x17
const toggleHeight = 17; // design-value: concept v73 .toggle is 30x17
const toggleKnobSize = 13; // design-value: concept v73 .toggle-knob is 13px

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
}) {
  const host = useHost();
  const c = colors();
  const type = textFaces();
  const isZh = () => formatLocale().startsWith("zh");
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const query = signal("");
  const plugins = () => host.list<PluginView>("plugins");
  const groups = () => groupInstalledPlugins(plugins(), query());

  const selectedPlugin = () => {
    const all = plugins();
    if (all.length === 0) return undefined;
    return all.find((p) => p.name === props.selectedName) ?? all[0];
  };

  effect(() => {
    const current = selectedPlugin();
    if (current && current.name !== props.selectedName) {
      untracked(() => props.onSelect(current.name));
    }
  });

  // Inline config drafts reset whenever selected plugin changes
  const fieldDrafts = signal<Record<string, PluginValue | null>>({});
  const fieldIssues = signal<PluginResults["configure"]["issues"]>([]);
  const configSaving = signal(false);
  const configNote = signal("");
  const warningsExpanded = signal(false);
  const togglePending = signal<string>("");
  const agentPending = signal<string>("");
  const updating = signal(false);
  const removing = signal(false);

  effect(() => {
    const name = selectedPlugin()?.name ?? "";
    void name;
    untracked(() => {
      fieldDrafts.set({});
      fieldIssues.set([]);
      configNote.set("");
      warningsExpanded.set(false);
    });
  });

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

  async function saveConfig(item: PluginView) {
    if (configSaving()) return;
    const drafts = fieldDrafts();
    if (Object.keys(drafts).length === 0) return;
    configSaving.set(true);
    configNote.set("");
    try {
      const result = await host.action(() =>
        host.call<PluginResults["configure"]>("plugins", "configure", {
          name: item.name,
          values: drafts,
        }),
      );
      if (result) {
        fieldIssues.set(result.issues);
        if (result.issues.length === 0) {
          fieldDrafts.set({});
          configNote.set(isZh() ? "已保存" : "Saved");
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

  async function removeGitPlugin(name: string) {
    if (removing()) return;
    removing.set(true);
    try {
      await host.action(() => host.call("plugins", "remove", { name }));
      if (props.selectedName === name) props.onSelect("");
    } finally {
      removing.set(false);
    }
  }

  const fieldValue = (field: PluginFieldView): string => {
    const drafts = fieldDrafts();
    if (Object.hasOwn(drafts, field.name)) {
      const v = drafts[field.name];
      return v === null || v === undefined ? "" : String(v);
    }
    if (field.value !== null && field.value !== undefined) {
      return String(field.value);
    }
    return "";
  };

  const fieldErrorText = (field: PluginFieldView): string => {
    const submitted = fieldIssues().find((i) => i.field === field.name);
    if (submitted) return fieldIssueText(field, submitted);
    if (field.issue && !Object.hasOwn(fieldDrafts(), field.name)) {
      return fieldIssueText(field, field.issue);
    }
    return "";
  };

  const memberAgents = () => host.agents().filter((agent) => !agent.systemRole);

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
          backgroundColor: c().surface,
          borderRightWidth: 1,
          borderColor: c().border,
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
            backgroundColor: c().canvas,
            boxShadow: [...shadowSet().btn],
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

        <NextScroll style={grow} scrollbar={false}>
          <View style={{ gap: space[4], paddingBottom: space[12] }}>
            <If
              when={groups().length > 0}
              else={
                <View style={{ padding: space[12], gap: space[8] }}>
                  <NextText variant="small" tone="muted">
                    {query().trim()
                      ? isZh()
                        ? "未找到匹配的插件"
                        : "No matching plugins"
                      : uiText("noPluginsYet")}
                  </NextText>
                  <If when={!query().trim()}>
                    <View style={row}>
                      <View
                        role="button"
                        focusable
                        accessibilityLabel={uiText("browseMarket")}
                        onPress={props.onOpenMarket}
                        hoverStyle={{ backgroundColor: c().selected }}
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
                          {uiText("browseMarket")}
                        </NextText>
                      </View>
                    </View>
                  </If>
                </View>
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
                                : { backgroundColor: c().selectedSoft }
                            }
                            focusVisibleStyle={focusRing(c(), "inset")}
                            style={{
                              paddingVertical: space[8],
                              paddingHorizontal: space[12],
                              borderRadius: radius.lg,
                              backgroundColor: active()
                                ? c().canvas
                                : "transparent",
                              boxShadow: active()
                                ? [...shadowSet().btn]
                                : undefined,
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
          when={selectedPlugin()}
          else={
            <View style={{ padding: space[32] }}>
              <NextText variant="small" tone="muted">
                {isZh() ? "选择一个已安装插件查看详情" : "Select a plugin"}
              </NextText>
            </View>
          }
        >
          {(pl) => {
            const meta = () => installedPluginStateMeta(pl());
            const warnings = () => pluginWarnings(pl());
            const sourceInfo = () => pluginSourceExcerpt(pl().source);
            const provides = () => [
              ...pl().skills.map((s) => s.name),
              ...pl().servers.map((s) => `mcp:${s.name}`),
            ];
            const bannerColors = () => pillPalette[meta().tone];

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
                {/* Title + Toggle + Git actions */}
                <View
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[12],
                  }}
                >
                  <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                    <View style={{ ...row, gap: space[8] }}>
                      <NextText variant="title" weight={weight.bold} lines={1}>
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
                    <NextText variant="caption" tone="faint" mono lines={1}>
                      {sourceInfo().label}
                    </NextText>
                  </View>

                  <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
                    <If when={pl().source.kind === "git"}>
                      <View
                        role="button"
                        focusable
                        accessibilityLabel={uiText("update")}
                        onPress={() => void updateGitPlugin(pl().name)}
                        hoverStyle={{ backgroundColor: c().selectedSoft }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          paddingVertical: space[4],
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          opacity: updating() ? opacity.disabled : 1,
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="caption" tone="muted">
                          {updating() ? uiText("updating") : uiText("update")}
                        </NextText>
                      </View>
                      <View
                        role="button"
                        focusable
                        accessibilityLabel={uiText("remove2")}
                        onPress={() => void removeGitPlugin(pl().name)}
                        hoverStyle={{ backgroundColor: c().redFill }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          paddingVertical: space[4],
                          paddingHorizontal: space[8],
                          borderRadius: radius.md,
                          opacity: removing() ? opacity.disabled : 1,
                          cursor: "pointer",
                        }}
                      >
                        <NextText variant="caption" tone="red">
                          {uiText("remove2")}
                        </NextText>
                      </View>
                    </If>

                    <If when={!pl().problem}>
                      <View
                        testID={`next-plugin-toggle:${pl().name}`}
                        role="switch"
                        focusable
                        accessibilityLabel={uiText("pluginSwitchFor", {
                          name: pl().name,
                        })}
                        accessibilityState={{ checked: pl().enabled }}
                        onPress={() => void toggleEnabled(pl())}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          ...row,
                          width: toggleWidth,
                          height: toggleHeight,
                          borderRadius: radius.pill,
                          padding: space[2],
                          backgroundColor: pl().enabled
                            ? c().button
                            : c().strong,
                          justifyContent: pl().enabled
                            ? "flex-end"
                            : "flex-start",
                          opacity:
                            togglePending() === pl().name
                              ? opacity.disabled
                              : 1,
                          cursor: "pointer",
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
                    <View
                      role="button"
                      focusable
                      accessibilityLabel={
                        isZh() ? "查看警告详情" : "View warnings"
                      }
                      onPress={() => warningsExpanded.set(!warningsExpanded())}
                      hoverStyle={{ backgroundColor: c().surface }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        paddingVertical: space[2],
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        backgroundColor: c().canvas,
                        boxShadow: [...shadowSet().btn],
                        flexShrink: 0,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="caption" weight={weight.medium}>
                        {warningsExpanded()
                          ? isZh()
                            ? "收起日志"
                            : "Hide"
                          : isZh()
                            ? "查看错误日志"
                            : "Details"}
                      </NextText>
                    </View>
                  </If>
                </View>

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

                {/* Description */}
                <If when={pl().description}>
                  <NextText variant="small" tone="mutedInk">
                    {pl().description}
                  </NextText>
                </If>

                {/* Inline Configuration Fields */}
                <If when={pl().fields.length > 0}>
                  <TonalCard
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
                        const err = () => fieldErrorText(field());
                        return (
                          <View style={{ gap: space[4] }}>
                            <View style={{ ...row, gap: space[4] }}>
                              <NextText
                                variant="caption"
                                tone="mutedInk"
                                weight={weight.medium}
                              >
                                {field().title}
                              </NextText>
                              <If when={field().required}>
                                <NextText variant="caption" tone="red">
                                  *
                                </NextText>
                              </If>
                            </View>
                            <View style={{ ...row, gap: space[8] }}>
                              <View
                                style={{
                                  flex: 1,
                                  minWidth: 0,
                                  height: control.md,
                                  paddingHorizontal: space[8],
                                  borderRadius: radius.md,
                                  backgroundColor: c().canvas,
                                  boxShadow: [...shadowSet().btn],
                                  justifyContent: "center",
                                }}
                              >
                                <Input
                                  accessibilityLabel={field().title}
                                  placeholder={
                                    field().secret && field().set
                                      ? "••••••••"
                                      : field().name
                                  }
                                  masked={field().secret}
                                  value={fieldValue(field())}
                                  onChange={({ value }) =>
                                    fieldDrafts.update((prev) => ({
                                      ...prev,
                                      [field().name]: value || null,
                                    }))
                                  }
                                  style={{
                                    ...textStyle(type("small")),
                                    fontFamily: nextMonoFont,
                                    color: c().ink,
                                    placeholderColor: c().faint,
                                  }}
                                />
                              </View>
                            </View>
                            <If when={err()}>
                              <NextText variant="caption" tone="red">
                                {err()}
                              </NextText>
                            </If>
                          </View>
                        );
                      }}
                    </Each>

                    <View style={{ ...row, justifyContent: "flex-end" }}>
                      <View
                        role="button"
                        focusable
                        accessibilityLabel={isZh() ? "保存配置" : "Save"}
                        onPress={() => void saveConfig(pl())}
                        hoverStyle={{ opacity: opacity.muted }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          paddingVertical: space[4],
                          paddingHorizontal: space[12],
                          borderRadius: radius.md,
                          backgroundColor: c().button,
                          opacity:
                            configSaving() ||
                            Object.keys(fieldDrafts()).length === 0
                              ? opacity.disabled
                              : 1,
                          cursor: "pointer",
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

                {/* Per-Agent Permission Toggles */}
                <If when={!pl().problem && memberAgents().length > 0}>
                  <TonalCard
                    variant="surface"
                    style={{ padding: space[12], gap: space[8] }}
                  >
                    <NextText variant="small" weight={weight.strong}>
                      {isZh()
                        ? "哪些智能体使用此插件"
                        : "Agents using this plugin"}
                    </NextText>
                    <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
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
                              accessibilityState={{ selected: assigned() }}
                              onPress={() =>
                                void toggleAgentPlugin(ag().id, pl().name)
                              }
                              hoverStyle={
                                assigned()
                                  ? undefined
                                  : { backgroundColor: c().selected }
                              }
                              focusVisibleStyle={focusRing(c())}
                              style={{
                                ...row,
                                gap: space[4],
                                paddingVertical: space[4],
                                paddingLeft: space[4],
                                paddingRight: space[8],
                                borderRadius: radius.md,
                                backgroundColor: assigned()
                                  ? c().canvas
                                  : c().surface,
                                boxShadow: assigned()
                                  ? [...shadowSet().btn]
                                  : undefined,
                                opacity:
                                  agentPending() === ag().id
                                    ? opacity.disabled
                                    : 1,
                                cursor: "pointer",
                              }}
                            >
                              <WinkfoldAvatar
                                seed={ag().name}
                                size={avatar.sm}
                              />
                              <NextText
                                variant="caption"
                                tone={assigned() ? "ink" : "muted"}
                                weight={
                                  assigned() ? weight.strong : weight.medium
                                }
                              >
                                {ag().name}
                              </NextText>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </TonalCard>
                </If>

                {/* Provided Tools & Skills */}
                <If when={provides().length > 0}>
                  <View style={{ gap: space[8] }}>
                    <View
                      style={{
                        ...row,
                        justifyContent: "space-between",
                        paddingHorizontal: space[2],
                      }}
                    >
                      <NextText
                        variant="small"
                        tone="mutedInk"
                        weight={weight.strong}
                      >
                        {isZh() ? "提供的工具与技能" : "Tools & Skills"}
                      </NextText>
                      <NextText variant="caption" tone="faint" mono tabular>
                        {provides().length}
                      </NextText>
                    </View>
                    <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
                      <Each of={provides()} key={(item) => item}>
                        {(item) => (
                          <View
                            style={{
                              paddingHorizontal: space[8],
                              paddingVertical: space[2],
                              borderRadius: radius.sm,
                              backgroundColor: c().selected,
                            }}
                          >
                            <NextText
                              variant="caption"
                              tone="mutedInk"
                              weight={weight.medium}
                              mono
                            >
                              {item()}
                            </NextText>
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
                    <TonalCard
                      variant="surface"
                      style={{ padding: space[8], gap: space[4] }}
                    >
                      <Each of={pl().bundledAgents ?? []} key={(a) => a.id}>
                        {(agent) => (
                          <TonalCard
                            variant="elevated"
                            style={{ padding: space[8], gap: space[2] }}
                          >
                            <NextText variant="small" weight={weight.strong}>
                              {agent().name}
                            </NextText>
                            <If when={agent().description}>
                              <NextText variant="caption" tone="muted">
                                {agent().description}
                              </NextText>
                            </If>
                          </TonalCard>
                        )}
                      </Each>
                    </TonalCard>
                  </View>
                </If>
              </View>
            );
          }}
        </If>
      </NextScroll>
    </View>
  );
}
