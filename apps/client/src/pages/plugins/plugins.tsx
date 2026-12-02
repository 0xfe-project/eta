import type {
  PluginBundledAgentView,
  PluginResults,
  PluginView,
} from "@eta/client-contracts";
import type { Layout } from "../../components";
import { effect, signal, untracked, View } from "nsh";
import {
  Button,
  Caption,
  colors,
  dialogWidth,
  grow,
  Header,
  Icon,
  Label,
  Modal,
  row,
  SmoothScroll,
} from "../../components";
import { startProgress } from "../../components/progress-notification";
import {
  avatar,
  control,
  icon,
  opacity,
  space,
  weight,
} from "../../components/tokens";
import { uiText } from "../../i18n";
import { follow, useHost } from "../../services/host";
import { ComposioConnected } from "./composio-connected";
import { AddPlugin, ConfigurePlugin, sheetEdge } from "./configure";
import { pluginText } from "./labels";
import { Market } from "./market";
import { BundledAgentRows, PluginDetail } from "./plugin-detail";
import { PluginLogo } from "./plugin-logo";
import { PluginEnabled, PluginName } from "./plugin-name";
import {
  authStyle,
  cardLogin,
  NoPlugins,
  PluginGlyph,
  Status,
} from "./plugin-status";
import { ServersDialog } from "./servers-panel";
import { PluginSettingsButton } from "./settings-button";
import { Skills } from "./skills/list";
import { PluginTablet } from "./tablet-list";
import { usePluginUpdateLock } from "./update-lock";
import { pluginWarnings, PluginWarningsDialog } from "./warnings";

/** A plugin's card in the grid. */
const cardWidth = 268;
/** The card's two lines of description, and its footer of actions. */
const descriptionHeight = 36;
const footerHeight = 36;
/** Maximum scrolling height for the desktop bundled-agents modal. */
const bundledAgentsHeight = 420;
/** A phone row: taller when it has a line asking for configuration. */
const phoneRowHeight = { needsConfig: 64, other: 60 } as const;

export type PluginsTab = "Plugins" | "Skills" | "Market";

export function Plugins(props: {
  layout: Layout;
  onBack?: () => void;
  /** Opens Settings on the plugin sources. */
  onSettings: () => void;
  /** Opens an address in the browser; the system's by default. */
  open?: (url: string) => Promise<void>;
  initialTab?: PluginsTab;
  initialPlugin?: string;
  onImportAgent?: (pluginName: string, agent: PluginBundledAgentView) => void;
}) {
  const host = useHost();
  const updateLock = usePluginUpdateLock();
  const c = colors();
  const tab = signal<PluginsTab>(props.initialTab ?? "Plugins");
  const add = signal(false);
  const config = signal("");
  const selected = signal(props.initialPlugin ?? "");
  const pendingDesktopOpen = signal(
    props.layout === "desktop" && props.initialPlugin
      ? props.initialPlugin
      : "",
  );
  const warnings = signal("");
  const source = signal("");
  const remove = signal("");
  const servers = signal("");
  const bundledAgents = signal("");
  const list = () => host.list<PluginView>("plugins");
  effect(() => {
    const nextTab = props.initialTab;
    if (nextTab) tab.set(nextTab);
  });
  effect(() => {
    const nextPlugin = props.initialPlugin;
    if (nextPlugin === undefined) return;
    untracked(() => {
      selected.set(nextPlugin);
      if (nextPlugin && !props.initialTab) tab.set("Plugins");
      if (nextPlugin && props.layout === "desktop")
        pendingDesktopOpen.set(nextPlugin);
    });
  });
  effect(() => {
    const targetName = pendingDesktopOpen();
    if (!targetName || props.layout !== "desktop") return;
    const target = list().find((item) => item.name === targetName);
    if (!target) return;
    untracked(() => {
      pendingDesktopOpen.set("");
      const hasFieldIssue = target.fields.some(
        (field) =>
          field.issue !== null ||
          (field.required &&
            !field.set &&
            field.value === null &&
            field.default == null),
      );
      const hasMissingEnv = target.servers.some(
        (server) => (server.missingEnv?.length ?? 0) > 0,
      );
      if (target.fields.length === 0 || (!hasFieldIssue && hasMissingEnv))
        servers.set(target.name);
      else config.set(target.name);
    });
  });
  const plugin = () => list().find((item) => item.name === config());
  const phone = () => props.layout === "phone";
  const tabletPlugins = () => props.layout === "tablet" && tab() === "Plugins";
  const detail = () =>
    list().find((item) => item.name === selected()) ??
    (tabletPlugins() ? list()[0] : undefined);
  const needsConfig = () =>
    list().filter((item) => item.state === "needs_config");
  const installed = () =>
    list().filter((item) => item.state !== "needs_config");
  const serversPlugin = () => list().find((item) => item.name === servers());
  const bundledAgentsPlugin = () =>
    list().find((item) => item.name === bundledAgents());
  const warningPlugin = () => list().find((item) => item.name === warnings());
  const sourcePlugin = () => list().find((item) => item.name === source());
  /** A recheck under way: the refresh icons turn meanwhile. */
  const refreshing = signal(false);
  /** The plugin being removed. */
  const removing = signal(false);
  /** Plugins currently running a git update. */
  const updating = signal<string[]>([]);
  async function refreshPlugins() {
    if (refreshing()) return;
    refreshing.set(true);
    await host.action(() => host.call("plugins", "recheck", {}));
    refreshing.set(false);
  }
  async function update(name: string) {
    if (updateLock.blocked() || updating().includes(name)) return false;
    updating.update((all) => [...all, name]);
    const progress = startProgress({
      id: `plugin-update-${name}`,
      icon: "plugins",
      title: uiText("update"),
      detail: name,
    });
    try {
      await host.call<PluginResults["update"]>("plugins", "update", { name });
      progress.complete({ title: name, detail: uiText("completed") });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      host.error.set(message);
      progress.fail({
        title: name,
        detail: message,
        onRetry: () => void update(name),
      });
      return false;
    } finally {
      updating.update((all) => all.filter((item) => item !== name));
    }
  }
  follow(() => "plugins");

  const hoveredTab = signal("");
  function tabs(tablet = false) {
    const items: PluginsTab[] = ["Plugins", "Skills", "Market"];
    const label = (item: PluginsTab) =>
      uiText(
        item === "Plugins"
          ? "plugins"
          : item === "Skills"
            ? "skillsTab"
            : "pluginMarket",
      );
    return (
      <View
        style={{
          ...row,
          paddingHorizontal: tablet
            ? space[16]
            : phone()
              ? space[16]
              : space[24],
          height: tablet ? space[40] : undefined,
          paddingTop: tablet ? 0 : phone() ? space[12] : space[16],
          paddingBottom: tablet ? 0 : phone() ? space[4] : space[8],
          flexShrink: 0,
          borderBottomWidth: tablet ? 1 : 0,
          borderColor: c().border,
        }}
      >
        <View
          style={{
            ...row,
            alignItems: "stretch",
            flex: tablet || phone() ? 1 : undefined,
            height: control.md,
            borderWidth: 1,
            borderColor: c().strong,
            backgroundColor: c().canvas,
          }}
        >
          <Each of={items}>
            {(item) => (
              <View
                role="button"
                accessibilityLabel={label(item())}
                accessibilityState={{ selected: tab() === item() }}
                onPress={() => tab.set(item())}
                // An inactive tab only darkens its label on hover, with no fill.
                onMouseEnter={() => hoveredTab.set(item())}
                onMouseLeave={() => hoveredTab.set("")}
                style={{
                  flex: tablet || phone() ? 1 : undefined,
                  alignItems: "center",
                  justifyContent: "center",
                  paddingHorizontal: space[12],
                  backgroundColor: tab() === item() ? c().button : undefined,
                  cursor: "pointer",
                }}
              >
                <Label
                  variant="small"
                  tone={
                    tab() === item()
                      ? "buttonInk"
                      : hoveredTab() === item()
                        ? "ink"
                        : "muted"
                  }
                >
                  {label(item())}
                </Label>
              </View>
            )}
          </Each>
        </View>
      </View>
    );
  }

  const detailView = () => (
    <Each of={detail() ? [detail()!] : []} key={(item) => item.name}>
      {(item) => (
        <PluginDetail
          item={item()}
          phone={phone()}
          onBack={() => selected.set("")}
          onConfigure={() => config.set(item().name)}
          onServers={() => servers.set(item().name)}
          onUpdate={() => update(item().name)}
          onRemove={() => remove.set(item().name)}
          onRefresh={refreshPlugins}
          onImportAgent={props.onImportAgent}
        />
      )}
    </Each>
  );
  const desktopList = () => (
    <SmoothScroll style={grow} scrollbar={false}>
      <View
        style={{
          paddingHorizontal: space[24],
          paddingTop: space[8],
          paddingBottom: space[16],
          gap: space[16],
        }}
      >
        <If when={!list().length}>
          <NoPlugins
            onAdd={() => add.set(true)}
            onMarket={() => tab.set("Market")}
          />
        </If>
        <View
          style={{
            ...row,
            flexWrap: "wrap",
            alignItems: "flex-start",
            gap: space[12],
          }}
        >
          <Each of={list()} key={(item) => item.name}>
            {(item) => (
              <PluginCard
                item={item()}
                updating={updating().includes(item().name)}
                onWarnings={() => warnings.set(item().name)}
                onSource={() => source.set(item().name)}
                onUpdate={() => void update(item().name)}
                onRemove={() => remove.set(item().name)}
                onConfigure={() => config.set(item().name)}
                onServers={() => servers.set(item().name)}
                onAgents={() => bundledAgents.set(item().name)}
              />
            )}
          </Each>
        </View>
        <ComposioConnected layout={props.layout} open={props.open} />
      </View>
    </SmoothScroll>
  );
  return (
    <View style={grow}>
      <If when={updateLock.blocked()}>
        <View
          testID="plugin-update-lock"
          style={{
            ...row,
            gap: space[8],
            paddingHorizontal: phone() ? space[16] : space[24],
            paddingVertical: space[8],
            backgroundColor: c().warningFill,
            borderBottomWidth: 1,
            borderColor: c().border,
          }}
        >
          <Icon name="lock" size={icon.sm} tone="warningInk" />
          <Label variant="small" tone="warningInk" style={{ flex: 1 }}>
            {updateLock.reason()}
          </Label>
        </View>
      </If>
      <If
        when={tabletPlugins()}
        else={
          <If
            when={phone() && detail()}
            else={
              <>
                <If when={phone() && tab() === "Plugins"}>
                  <Header
                    title={uiText("plugins")}
                    layout="phone"
                    onBack={props.onBack}
                  >
                    {/* Touch-sized outline buttons, 8pt apart. */}
                    <View style={{ ...row, gap: space[8] }}>
                      <PluginSettingsButton
                        layout="phone"
                        onPress={props.onSettings}
                      />
                      <Button
                        label={uiText("refreshPlugins")}
                        icon="refresh"
                        spinIcon
                        busy={refreshing()}
                        iconOnly
                        iconSize={icon.md}
                        size={control.touch}
                        onPress={() => void refreshPlugins()}
                      />
                      <Button
                        label={uiText("addFromGit")}
                        icon="plus"
                        iconSize={icon.md}
                        size={control.touch}
                        style={{ gap: space[4], paddingHorizontal: space[12] }}
                        disabled={updateLock.blocked()}
                        tooltip={
                          updateLock.blocked() ? updateLock.reason() : undefined
                        }
                        onPress={() => add.set(true)}
                      />
                    </View>
                  </Header>
                </If>
                <If when={!phone() && tab() === "Plugins"}>
                  <Header
                    title={uiText("plugins")}
                    layout={props.layout}
                    inset={space[12]}
                  >
                    <View style={{ flex: 1 }} />
                    <View style={{ ...row, gap: space[12] }}>
                      <PluginSettingsButton
                        layout={props.layout}
                        onPress={props.onSettings}
                      />
                      <Button
                        label={uiText("refreshPlugins")}
                        icon="refresh"
                        spinIcon
                        busy={refreshing()}
                        iconOnly
                        iconSize={icon.md}
                        size={control.sm}
                        style={{ paddingHorizontal: 0 }}
                        tone="ghost"
                        onPress={() => void refreshPlugins()}
                      />
                      <Button
                        label={uiText("addFromGit")}
                        icon="plus"
                        disabled={updateLock.blocked()}
                        tooltip={
                          updateLock.blocked() ? updateLock.reason() : undefined
                        }
                        onPress={() => add.set(true)}
                      />
                    </View>
                  </Header>
                </If>
                <If when={tab() === "Plugins"}>{tabs()}</If>
                <If
                  when={tab() === "Plugins"}
                  else={
                    <If
                      when={tab() === "Skills"}
                      else={
                        <Market
                          layout={props.layout}
                          onBack={props.onBack}
                          onSettings={props.onSettings}
                          open={props.open}
                          tabs={() => tabs(props.layout === "tablet")}
                        />
                      }
                    >
                      <Skills
                        layout={props.layout}
                        onBack={props.onBack}
                        onSettings={props.onSettings}
                        tabs={() => tabs(props.layout === "tablet")}
                      />
                    </If>
                  }
                >
                  <If when={phone()} else={desktopList()}>
                    <SmoothScroll style={grow} scrollbar={false}>
                      <Label
                        variant="small"
                        tone="muted"
                        style={{
                          paddingHorizontal: space[16],
                          paddingVertical: space[12],
                        }}
                      >
                        {uiText("pluginsIntroPhone")}
                      </Label>
                      <If when={!list().length}>
                        <NoPlugins
                          onAdd={() => add.set(true)}
                          onMarket={() => tab.set("Market")}
                        />
                      </If>
                      <If when={needsConfig().length}>
                        <PluginRows
                          caption={uiText("pluginsNeedAttention")}
                          items={needsConfig()}
                          first
                          onSelect={selected.set}
                        />
                      </If>
                      <If when={installed().length}>
                        <PluginRows
                          caption={uiText("pluginsInstalledCount", {
                            count: installed().length,
                          })}
                          items={installed()}
                          first={!needsConfig().length}
                          onSelect={selected.set}
                        />
                      </If>
                      <ComposioConnected layout="phone" open={props.open} />
                    </SmoothScroll>
                  </If>
                </If>
              </>
            }
          >
            {detailView()}
          </If>
        }
      >
        <PluginTablet
          items={list()}
          current={detail()}
          tabs={tabs(true)}
          onSelect={selected.set}
          onRefresh={refreshPlugins}
          onSettings={props.onSettings}
          onAdd={() => add.set(true)}
          onMarket={() => tab.set("Market")}
          detail={detailView()}
          extra={<ComposioConnected layout="tablet" />}
        />
      </If>
      <If when={warningPlugin()}>
        {(item) => (
          <PluginWarningsDialog
            item={item()}
            onClose={() => warnings.set("")}
          />
        )}
      </If>
      <Each
        of={serversPlugin() ? [serversPlugin()!] : []}
        key={(item) => item.name}
      >
        {(item) => (
          <ServersDialog
            item={item()}
            phone={phone()}
            onClose={() => servers.set("")}
          />
        )}
      </Each>
      <If when={bundledAgentsPlugin()}>
        {(item) => (
          <BundledAgentsDialog
            item={item()}
            phone={phone()}
            onImportAgent={
              props.onImportAgent
                ? (pluginName, agent) => {
                    bundledAgents.set("");
                    props.onImportAgent?.(pluginName, agent);
                  }
                : undefined
            }
            onClose={() => bundledAgents.set("")}
          />
        )}
      </If>
      <If when={sourcePlugin()}>
        {(item) => (
          <PluginSourceDialog item={item()} onClose={() => source.set("")} />
        )}
      </If>
      <If when={add()}>
        <AddPlugin phone={phone()} onClose={() => add.set(false)} />
      </If>
      <Each of={plugin() ? [plugin()!] : []} key={(item) => item.name}>
        {(item) => (
          <ConfigurePlugin
            item={item()}
            phone={phone()}
            tablet={props.layout === "tablet"}
            onClose={() => config.set("")}
            onServers={() => {
              const name = item().name;
              config.set("");
              servers.set(name);
            }}
          />
        )}
      </Each>
      <If when={remove()}>
        <Modal
          title={uiText("removePluginTitle", { name: remove() })}
          phone={phone()}
          sheet={phone()}
          plainSheetHeader={phone()}
          panelStyle={phone() ? sheetEdge : undefined}
          compact={!phone()}
          titleWeight={weight.regular}
          width={dialogWidth.md}
          overPhoneNavigation={phone()}
          onClose={() => remove.set("")}
        >
          {/* Phone: a bottom sheet with 14/20 copy and two 44pt buttons
              sharing the row. */}
          <View
            style={
              phone()
                ? { paddingHorizontal: space[16], paddingBottom: space[24] }
                : undefined
            }
          >
            <Label
              variant="small"
              tone="muted"
              style={phone() ? undefined : { paddingTop: space[8] }}
            >
              {uiText("removePluginDescription")}
            </Label>
            <View
              style={{
                ...row,
                justifyContent: "flex-end",
                gap: space[8],
                paddingTop: space[20],
              }}
            >
              <Button
                label={uiText("cancel")}
                size={phone() ? control.touch : control.md}
                style={phone() ? { flex: 1 } : undefined}
                onPress={() => remove.set("")}
              />
              <Button
                label={uiText("remove2")}
                tone="primary"
                size={phone() ? control.touch : control.md}
                labelWeight={phone() ? weight.regular : undefined}
                style={phone() ? { flex: 1 } : undefined}
                busy={removing()}
                disabled={updateLock.blocked()}
                tooltip={updateLock.blocked() ? updateLock.reason() : undefined}
                onPress={() => {
                  if (updateLock.blocked()) return;
                  removing.set(true);
                  void host
                    .action(async () => {
                      const name = remove();
                      await host.call("plugins", "remove", { name });
                      if (selected() === name) selected.set("");
                      remove.set("");
                    })
                    .finally(() => removing.set(false));
                }}
              />
            </View>
          </View>
        </Modal>
      </If>
    </View>
  );
}

function PluginCard(props: {
  item: PluginView;
  updating?: boolean;
  onWarnings: () => void;
  onSource: () => void;
  onUpdate: () => void;
  onRemove: () => void;
  onConfigure: () => void;
  onServers: () => void;
  onAgents: () => void;
}) {
  const c = colors();
  const updateLock = usePluginUpdateLock();
  const git = () =>
    props.item.source.kind === "git" ? props.item.source : undefined;
  const hasMissingEnv = () =>
    props.item.servers.some((server) => (server.missingEnv?.length ?? 0) > 0);
  const needsSetup = () =>
    props.item.state === "needs_config" || hasMissingEnv();
  const update = () => {
    if (!updateLock.blocked()) props.onUpdate();
  };
  const remove = () => {
    if (!updateLock.blocked()) props.onRemove();
  };
  return (
    <View
      role="button"
      accessibilityLabel={props.item.name}
      onPress={props.onServers}
      style={{
        width: cardWidth,
        padding: space[12],
        backgroundColor: c().canvas,
        borderWidth: 1,
        borderColor: c().border,
        gap: space[8],
        opacity: props.item.enabled ? 1 : opacity.muted,
      }}
    >
      <View style={{ ...row, alignItems: "flex-start", gap: space[12] }}>
        <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
          <View style={{ ...row, gap: space[8] }}>
            <PluginLogo name={props.item.name} installed />
            <View style={{ flex: 1, minWidth: 0 }}>
              <PluginName name={props.item.name} />
            </View>
            <If when={cardLogin(props.item)}>
              {(state) => (
                <View
                  testID={`card-login:${props.item.name}`}
                  style={{
                    flexShrink: 0,
                    opacity: props.item.enabled ? 1 : opacity.muted,
                    paddingHorizontal: space[8],
                    paddingVertical: 1,
                    backgroundColor: c()[authStyle(state()).fill],
                  }}
                >
                  <Label variant="caption" tone={authStyle(state()).tone}>
                    {uiText(authStyle(state()).text)}
                  </Label>
                </View>
              )}
            </If>
          </View>
          {/* Version, then where the plugin comes from, which takes what is left and is cut to one line. */}
          <View style={{ ...row, height: control.sm, gap: space[8] }}>
            <If when={props.item.version}>
              <Label variant="small" tone="muted" style={{ flexShrink: 0 }}>
                {props.item.version ?? ""}
              </Label>
            </If>
            <If
              when={git()}
              else={
                <Label
                  variant="small"
                  tone="muted"
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {uiText("localDirectory")}
                </Label>
              }
            >
              {(source) => (
                <Label
                  variant="small"
                  tone="muted"
                  lines={1}
                  style={{ flex: 1, minWidth: 0 }}
                >
                  {`${source().repo} @ ${source().sha.slice(0, 12)}`}
                </Label>
              )}
            </If>
            <Status item={props.item} hideOff />
            <If when={git()}>
              <Button
                label={uiText("sourceFor", { name: props.item.name })}
                icon="more"
                iconOnly
                tone="ghost"
                size={control.sm}
                onPress={props.onSource}
              />
            </If>
          </View>
        </View>
      </View>
      <Label
        variant="small"
        tone="muted"
        lines={2}
        style={{ height: descriptionHeight }}
      >
        {props.item.description}
      </Label>
      <View style={{ gap: space[4] }}>
        <View style={{ ...row, height: control.md, gap: space[4] }}>
          <Label
            variant="small"
            tone="muted"
            lines={1}
            style={{ flex: 1, minWidth: 0 }}
          >
            {uiText("skillsMcpServers", {
              length: props.item.skills.length,
              value2: props.item.servers.length,
            })}
          </Label>
          <If when={props.item.bundledAgents?.length}>
            <Button
              label={uiText("pluginBundledAgentsCount", {
                count: props.item.bundledAgents?.length ?? 0,
              })}
              tone="ghost"
              labelVariant="small"
              style={{ flexShrink: 0 }}
              onPress={props.onAgents}
            />
          </If>
          <If when={props.item.servers.length}>
            <Button
              label={uiText("serversButton")}
              tone="ghost"
              labelVariant="small"
              style={{ flexShrink: 0 }}
              onPress={props.onServers}
            />
          </If>
          <If when={pluginWarnings(props.item).length}>
            <Button
              label={uiText("warningsFor", { name: props.item.name })}
              icon="warning"
              iconOnly
              iconSize={icon.md}
              tone="ghost"
              labelTone={
                props.item.problem || props.item.state === "needs_config"
                  ? "red"
                  : undefined
              }
              onPress={props.onWarnings}
            />
          </If>
        </View>
      </View>
      <View
        style={{
          ...row,
          height: footerHeight,
          borderTopWidth: 1,
          borderColor: c().border,
          paddingTop: space[8],
          gap: space[4],
          alignItems: "center",
        }}
      >
        {/* Switch at the left end; with all three buttons the row is tight, so the label becomes a tooltip. */}
        <PluginEnabled
          item={props.item}
          compact={
            props.item.source.kind === "git" &&
            (props.item.fields.length > 0 || needsSetup())
          }
        />
        <View style={{ flex: 1 }} />
        <If when={props.item.source.kind === "git"}>
          <Button
            label={uiText("update")}
            tone="ghost"
            busy={props.updating}
            disabled={updateLock.blocked()}
            tooltip={updateLock.blocked() ? updateLock.reason() : undefined}
            onPress={update}
          />
          <Button
            label={uiText("remove2")}
            tone="ghost"
            disabled={updateLock.blocked()}
            tooltip={updateLock.blocked() ? updateLock.reason() : undefined}
            onPress={remove}
          />
        </If>
        <If
          when={props.item.fields.length}
          else={
            <If when={needsSetup()}>
              <Button
                label={uiText("configure")}
                tone="primary"
                onPress={props.onServers}
              />
            </If>
          }
        >
          <Button label={uiText("cardValues")} onPress={props.onConfigure} />
        </If>
      </View>
    </View>
  );
}

function BundledAgentsDialog(props: {
  item: PluginView;
  phone: boolean;
  onImportAgent?: (pluginName: string, agent: PluginBundledAgentView) => void;
  onClose: () => void;
}) {
  const c = colors();
  return (
    <Modal
      title={uiText("pluginBundledAgentsTitle", { name: props.item.name })}
      phone={props.phone}
      sheet={props.phone}
      plainSheetHeader={props.phone}
      compact={!props.phone}
      titleWeight={weight.regular}
      width={dialogWidth.md}
      overPhoneNavigation={props.phone}
      onClose={props.onClose}
    >
      <SmoothScroll
        style={{ maxHeight: bundledAgentsHeight }}
        scrollbar={false}
      >
        <View
          style={{
            paddingVertical: space[12],
            paddingHorizontal: props.phone ? space[16] : 0,
          }}
        >
          <BundledAgentRows
            pluginName={props.item.name}
            agents={props.item.bundledAgents ?? []}
            phone={props.phone}
            onImportAgent={props.onImportAgent}
          />
        </View>
      </SmoothScroll>
      <View
        style={{
          ...row,
          justifyContent: "flex-end",
          paddingHorizontal: props.phone ? space[16] : 0,
          paddingTop: space[12],
          paddingBottom: props.phone ? space[24] : 0,
          borderTopWidth: 1,
          borderColor: c().border,
        }}
      >
        <Button
          label={pluginText("ok")}
          tone="primary"
          size={props.phone ? control.touch : control.md}
          style={{ paddingHorizontal: space[16] }}
          onPress={props.onClose}
        />
      </View>
    </Modal>
  );
}

function PluginSourceDialog(props: { item: PluginView; onClose: () => void }) {
  const c = colors();
  const source = () =>
    props.item.source.kind === "git"
      ? `${props.item.source.repo} @ ${props.item.source.sha}`
      : props.item.source.path;
  return (
    <Modal
      title={uiText("sourceFor", { name: props.item.name })}
      width={dialogWidth.md}
      blurBackdrop={false}
      onClose={props.onClose}
    >
      <View style={{ padding: space[16] }}>
        <Label variant="small" tone="muted" style={{ userSelect: "text" }}>
          {source()}
        </Label>
      </View>
      <View
        style={{
          ...row,
          justifyContent: "flex-end",
          paddingHorizontal: space[16],
          paddingVertical: space[12],
          borderTopWidth: 1,
          borderColor: c().border,
        }}
      >
        <Button
          label={pluginText("ok")}
          tone="primary"
          size={control.md}
          style={{ paddingHorizontal: space[16] }}
          onPress={props.onClose}
        />
      </View>
    </Modal>
  );
}

function PluginRows(props: {
  caption: string;
  items: PluginView[];
  first?: boolean;
  onSelect: (name: string) => void;
}) {
  const c = colors();
  return (
    <>
      <View
        style={{
          paddingHorizontal: space[16],
          paddingTop: props.first ? space[8] : space[16],
          paddingBottom: space[8],
          borderBottomWidth: 1,
          borderColor: c().border,
        }}
      >
        <Caption text={props.caption} />
      </View>
      <View>
        <Each of={props.items} key={(item) => item.name}>
          {(item) => (
            <View
              role="button"
              accessibilityLabel={item().name}
              onPress={() => props.onSelect(item().name)}
              activeStyle={{ backgroundColor: c().selected }}
              style={{
                ...row,
                height:
                  item().state === "needs_config"
                    ? phoneRowHeight.needsConfig
                    : phoneRowHeight.other,
                gap: space[12],
                paddingLeft: space[16],
                paddingRight: space[12],
                borderBottomWidth: 1,
                borderColor: c().border,
                backgroundColor: c().canvas,
              }}
            >
              <PluginGlyph size={avatar.lg} />
              <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                <PluginName name={item().name} />
                <Label variant="caption" tone="muted" lines={1}>
                  {[
                    item().version,
                    uiText("skillsMcpServers", {
                      length: item().skills.length,
                      value2: item().servers.length,
                    }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Label>
              </View>
              <If when={item().state === "needs_config"}>
                <Status item={item()} />
              </If>
              <View style={{ width: space[16], alignItems: "center" }}>
                <Icon name="right" size={icon.md} />
              </View>
            </View>
          )}
        </Each>
      </View>
    </>
  );
}
