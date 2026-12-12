import type {
  AcpMachineList,
  ChannelView,
  ProviderSummary,
} from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type { Layout } from "../../components";
import type { HostAddress } from "../../services/host";
import type { AppearanceProps } from "./appearance";
import type { SettingsSection } from "./overview";
import { effect, platform, signal, View } from "nsh";
import { useSavedHosts } from "../../app/saved-hosts";
import {
  Button,
  colors,
  grow,
  Header,
  Modal,
  row,
  SmoothScroll,
} from "../../components";
import { EmptyState } from "../../components/empty-state";
import { ListSkeleton } from "../../components/loading-skeleton";
import { control, icon, space } from "../../components/tokens";
import { uiText, useText } from "../../i18n";
import { useHost } from "../../services/host";
import { useLoadState } from "../../services/load-status";
import { createDismissable } from "../../shared/dismissable";
import { AgentEditor } from "./agents/editor";
import { Appearance } from "./appearance";
import { ArchiveSettings } from "./archive";
import { ChannelSettings } from "./channels/channel-list";
import { DiagnosticsSettings } from "./diagnostics";
import { ExternalAgentDetail } from "./external-agent";
import {
  acpMachines,
  acpWritable,
  ExternalAgentForm,
} from "./external-agent-form";
import { ExternalAgentList } from "./external-agent-list";
import { HostSettings } from "./hosts";
import { Machines } from "./machines/machines";
import { McpSettings } from "./mcp/server-list";
import { MemorySettings } from "./memory";
import { AddSource } from "./models/add-source";
import { ProviderDetail } from "./models/provider-detail";
import { ModelSourceList, useModelSources } from "./models/source-list";
import { useSourceSummaries } from "./models/source-summaries";
import { SubscriptionDetail } from "./models/subscription-detail";
import { SettingsNavigation } from "./navigation";
import { NetworkSettings } from "./network";
import { NotificationsPage } from "./notifications";
import { sections, useSettingsOverview } from "./overview";
import { PluginSettings } from "./plugins";
import { RuntimeList } from "./runtimes/runtime-list";
import { emptyStyle, SectionHeader } from "./section";
import { AgentSetting } from "./setting-row";
import { TaskSettings } from "./tasks";
import { UpdateSettings } from "./updates/update";

/** Max width of the right content pane in full-page desktop Settings. */
const settingsContentMaxWidth = 768;

export function Settings(
  props: AppearanceProps & {
    initial: SettingsSection;
    /** Agent editor to open immediately ("new" or an agent id). */
    initialAgent?: string;
    layout: Layout;
    onConnect: () => void;
    onSwitchHost?: (address: HostAddress) => void;
    onTask: (id: string) => void;
    /** Start from a template instead: the workspace opens the template gallery; no link without it. */
    onTemplates?: () => void;
    /** Jump to the Plugins marketplace tab; no link without it. */
    onOpenMarket?: (context?: { returnToNewAgent?: boolean }) => void;
    /** Jump to the Plugins page (optionally on a specific plugin); no link without it. */
    onOpenPlugins?: (plugin?: string) => void;
    /** Whether eta tells the user what waits, and how to change that. */
    notifications?: {
      enabled: () => boolean;
      changeEnabled: (on: boolean) => void;
    };
    onClose: () => void;
  },
) {
  const host = useHost();
  const savedHosts = useSavedHosts();
  const c = colors();
  const text = useText();
  const sectionTitle = (name: SettingsSection) =>
    text(sections.find(([key]) => key === name)![2]);
  const section = signal<SettingsSection | undefined>(
    props.layout === "phone" &&
      props.initial === "Agents" &&
      !props.initialAgent
      ? undefined
      : props.initial,
  );
  const agent = signal<string | undefined>(props.initialAgent);
  effect(() => {
    const next = props.initial;
    if (props.layout === "phone" && next === "Agents" && !props.initialAgent) {
      return;
    }
    section.set(next);
  });
  effect(() => {
    agent.set(props.initialAgent);
  });
  createDismissable({
    onDismiss: props.onClose,
    enabled: () => props.layout === "desktop",
  });
  const provider = signal<ProviderSummary | undefined>(undefined);
  /** The add-source dialog: open on its first step (`true`) or on a preset's connect step. */
  const sources = signal<boolean | string>(false);
  const connector = signal<string>();
  /** The add-channel dialog of Settings › Chat channels. */
  const addingChannel = signal(false);
  let returnTo: string | undefined;
  function sourceRef(id: string, node: ViewRef) {
    if (id !== returnTo) return;
    returnTo = undefined;
    queueMicrotask(() => node.focus());
  }
  const acpAgent = signal<{ machineId: string; id: string } | undefined>(
    undefined,
  );
  /** The external-agent form: adding (no `agentId`) or editing that agent on `machineId`. */
  const acpForm = signal<{ machineId: string; agentId?: string } | undefined>(
    undefined,
  );
  const phone = () => props.layout === "phone";
  const showingProvider = () =>
    section() === "Model services" && (connector() || provider());
  const summaries = useSourceSummaries(
    () => section() === "Model services" && !showingProvider(),
  );
  const { machines, externalAgents, runtimes, summary } = useSettingsOverview(
    () => props.theme,
  );
  const selectedAcp = () => {
    const selected = acpAgent();
    return externalAgents().find(
      (item) =>
        item.machineId === selected?.machineId && item.agent.id === selected.id,
    );
  };
  const agentsLoad = useLoadState({ targets: () => ["agents"] });
  const sourcesLoad = useLoadState({ targets: () => ["providers", "llm"] });
  const acpLoad = useLoadState({ targets: () => ["acp"] });
  const { count: sourceCount } = useModelSources();
  const acpLists = () =>
    host.section<Record<string, AcpMachineList>>("acp", "machines") ?? {};
  /** Where a new external agent goes unless another is chosen: the first machine that can take one. */
  const acpTarget = () =>
    acpMachines(machines()).find((item) => acpWritable(item, acpLists()));
  const editAcp = (machineId: string, agentId: string) =>
    acpForm.set({ machineId, agentId });
  const offlineMachines = () =>
    machines().filter((item) => item.status === "offline");
  const sectionCount = (name: SettingsSection) =>
    (name === "Agents"
      ? host.people().length
      : name === "Model services"
        ? sourceCount()
        : name === "External agents"
          ? externalAgents().length
          : name === "Chat channels"
            ? host.list<ChannelView>("channels").length
            : name === "Hosts"
              ? savedHosts.hosts().length
              : undefined) || undefined;
  const sectionHint = (name: SettingsSection) =>
    name === "External agents"
      ? uiText("externalAgentsHint")
      : name === "Runtimes"
        ? uiText("runtimesHint")
        : name === "Chat channels"
          ? uiText("channelsHint")
          : name === "Hosts"
            ? uiText("hostsHint")
            : undefined;
  /** Panes that draw their own header instead of the section header. */
  const ownHeader = (name: SettingsSection) =>
    name === "Machines" ||
    name === "MCP servers" ||
    name === "Diagnostics" ||
    !!showingProvider();
  /** The phone and the tablet page draw the section header's row and buttons 28px tall. */
  const tall = () => phone() || props.layout === "tablet";
  const actionSize = () => (tall() ? 28 : undefined);
  const actionStyle = () =>
    tall() ? { paddingHorizontal: space[12], gap: space[4] } : undefined;
  const actions = (name: SettingsSection) => (
    <>
      <If when={name === "Agents"}>
        <Button
          label={uiText("new")}
          size={actionSize()}
          style={actionStyle()}
          icon="plus"
          onPress={() => agent.set("new")}
        />
      </If>
      <If when={name === "Model services"}>
        <Button
          label={uiText("addSource")}
          size={actionSize()}
          style={actionStyle()}
          icon="plus"
          onPress={() => sources.set(true)}
        />
      </If>
      <If when={name === "External agents" && host.can("acp.save")}>
        <Button
          label={uiText("acpAddAgent")}
          size={actionSize()}
          style={actionStyle()}
          icon="plus"
          disabled={!acpTarget()}
          onPress={() => {
            const target = acpTarget();
            if (target) acpForm.set({ machineId: target.id });
          }}
        />
      </If>
      <If when={name === "Chat channels" && host.can("channels.add")}>
        <Button
          label={uiText("channelsAdd")}
          size={actionSize()}
          style={actionStyle()}
          icon="plus"
          onPress={() => addingChannel.set(true)}
        />
      </If>
      <If when={name === "Hosts"}>
        <Button
          label={uiText("addHost")}
          size={actionSize()}
          style={actionStyle()}
          icon="plus"
          onPress={props.onConnect}
        />
      </If>
    </>
  );
  const content = () => (
    <>
      <View style={{ ...row, ...grow, alignItems: "stretch" }}>
        <If when={!phone() || !section()}>
          <SettingsNavigation
            current={section()}
            phone={phone()}
            summary={summary}
            onSelect={(next) => section.set(next)}
          />
        </If>
        <If when={section()}>
          {(current) => (
            <View style={grow}>
              <View
                style={
                  props.layout === "desktop"
                    ? {
                        ...grow,
                        width: "100%",
                        maxWidth: settingsContentMaxWidth,
                        alignSelf: "center",
                      }
                    : grow
                }
              >
                <If when={phone() && !ownHeader(current())}>
                  <Header
                    title={text("settings")}
                    layout={props.layout}
                    onBack={() => section.set(undefined)}
                    backIconSize={icon.md}
                  />
                </If>
                <If
                  when={
                    !ownHeader(current()) &&
                    current() !== "Update" &&
                    current() !== "Archived"
                  }
                >
                  <SectionHeader
                    title={sectionTitle(current())}
                    count={sectionCount(current())}
                    description={sectionHint(current())}
                    phone={tall()}
                  >
                    {actions(current())}
                  </SectionHeader>
                </If>
                <If when={current() === "Agents"}>
                  <If
                    when={host.people().length}
                    else={
                      <EmptyState
                        size="page"
                        width="narrow"
                        style={emptyStyle}
                        status={agentsLoad.shown()}
                        loading={
                          <ListSkeleton label={uiText("loadingAgents")} />
                        }
                        error={{
                          title: uiText("agentsDidNotLoad"),
                          description: agentsLoad.why(),
                          retry: agentsLoad.retry,
                          retrying: agentsLoad.retrying(),
                        }}
                        empty={{
                          art: "agents",
                          title: uiText("settingsNoAgents"),
                          description: uiText("settingsNoAgentsHint"),
                          actions: [
                            {
                              label: uiText("newAgent"),
                              icon: "plus",
                              onPress: () => agent.set("new"),
                            },
                          ],
                        }}
                      />
                    }
                  >
                    <SmoothScroll style={grow} scrollbar={false}>
                      <Each of={host.people()} key={(item) => item.id}>
                        {(item) => (
                          <AgentSetting
                            agent={item()}
                            avatar={props.layout === "tablet" ? 28 : undefined}
                            phone={phone()}
                            onPress={() => agent.set(item().id)}
                          />
                        )}
                      </Each>
                    </SmoothScroll>
                  </If>
                </If>
                <If when={current() === "Model services"}>
                  <If
                    when={showingProvider()}
                    else={
                      <If
                        when={sourceCount()}
                        else={
                          <EmptyState
                            size="page"
                            width="narrow"
                            style={emptyStyle}
                            status={sourcesLoad.shown()}
                            loading={
                              <ListSkeleton
                                label={uiText("loadingModelSources")}
                              />
                            }
                            error={{
                              title: uiText("modelSourcesDidNotLoad"),
                              description: sourcesLoad.why(),
                              retry: sourcesLoad.retry,
                              retrying: sourcesLoad.retrying(),
                            }}
                            empty={{
                              art: "plug",
                              title: uiText("noModelSources"),
                              description: uiText("noModelSourcesHint"),
                              actions: [
                                {
                                  label: uiText("addEtaTokenPlan"),
                                  onPress: () => sources.set("eta"),
                                },
                              ],
                            }}
                          />
                        }
                      >
                        <SmoothScroll style={grow} scrollbar={false}>
                          <ModelSourceList
                            summaries={summaries()}
                            phone={phone()}
                            onRef={sourceRef}
                            onProvider={(item) => {
                              returnTo = `source:${item.id}`;
                              provider.set(item);
                            }}
                            onAccount={(id, name) => {
                              returnTo = `account:${id}`;
                              connector.set(name);
                            }}
                          />
                        </SmoothScroll>
                      </If>
                    }
                  >
                    <If
                      when={connector()}
                      else={
                        <ProviderDetail
                          id={
                            (provider() as ProviderSummary | undefined)?.id ??
                            ""
                          }
                          phone={phone()}
                          onClose={() => provider.set(undefined)}
                        />
                      }
                    >
                      <SubscriptionDetail
                        connector={connector()!}
                        phone={phone()}
                        onClose={() => connector.set(undefined)}
                      />
                    </If>
                  </If>
                </If>
                <If when={current() === "Machines"}>
                  <Machines
                    machines={machines()}
                    layout={props.layout}
                    onTask={props.onTask}
                    onBack={() => section.set(undefined)}
                  />
                </If>
                <If when={current() === "MCP servers"}>
                  <McpSettings
                    layout={props.layout}
                    onBack={() => section.set(undefined)}
                  />
                </If>
                <If when={current() === "Plugins"}>
                  <PluginSettings phone={phone()} />
                </If>
                <If when={current() === "External agents"}>
                  <If
                    when={externalAgents().length || offlineMachines().length}
                    else={
                      <EmptyState
                        size="page"
                        width="narrow"
                        style={emptyStyle}
                        status={acpLoad.shown()}
                        loading={
                          <ListSkeleton
                            label={uiText("loadingExternalAgents")}
                          />
                        }
                        error={{
                          title: uiText("externalAgentsDidNotLoad"),
                          description: acpLoad.why(),
                          retry: acpLoad.retry,
                          retrying: acpLoad.retrying(),
                        }}
                        empty={{
                          art: "terminal",
                          title: uiText("settingsNoExternalAgents"),
                          description: uiText("settingsNoExternalAgentsHint"),
                          actions:
                            host.can("acp.save") && acpTarget()
                              ? [
                                  {
                                    label: uiText("acpAddAgent"),
                                    icon: "plus",
                                    onPress: () => {
                                      const target = acpTarget();
                                      if (target)
                                        acpForm.set({ machineId: target.id });
                                    },
                                  },
                                ]
                              : undefined,
                        }}
                      />
                    }
                  >
                    <SmoothScroll style={grow} scrollbar={false}>
                      <ExternalAgentList
                        lists={acpLists()}
                        machines={machines()}
                        onAgent={(machineId, item) =>
                          acpAgent.set({ machineId, id: item.id })
                        }
                        onEdit={
                          host.can("acp.save")
                            ? (machineId, item) => editAcp(machineId, item.id)
                            : undefined
                        }
                      />
                    </SmoothScroll>
                  </If>
                </If>
                <If when={current() === "Runtimes"}>
                  <SmoothScroll style={grow} scrollbar={false}>
                    <RuntimeList
                      listing={runtimes}
                      phone={phone()}
                      onExternalAgent={(machineId, id) =>
                        acpAgent.set({ machineId, id })
                      }
                    />
                  </SmoothScroll>
                </If>
                <If when={current() === "Tasks"}>
                  <TaskSettings phone={phone()} />
                </If>
                <If when={current() === "Memory"}>
                  <MemorySettings phone={phone()} />
                </If>
                <If when={current() === "Chat channels"}>
                  <ChannelSettings
                    phone={phone()}
                    adding={addingChannel()}
                    onAdd={() => addingChannel.set(true)}
                    onAddClose={() => addingChannel.set(false)}
                    onNetwork={() => section.set("Network")}
                  />
                </If>
                <If when={current() === "Network"}>
                  <NetworkSettings phone={phone()} />
                </If>
                <If when={current() === "Diagnostics"}>
                  <DiagnosticsSettings
                    layout={props.layout}
                    onBack={() => section.set(undefined)}
                  />
                </If>
                <If when={current() === "Archived"}>
                  <ArchiveSettings phone={phone()} />
                </If>
                <If when={current() === "Notifications"}>
                  <NotificationsPage
                    phone={phone()}
                    enabled={() => props.notifications?.enabled() ?? false}
                    changeEnabled={(on) =>
                      props.notifications?.changeEnabled(on)
                    }
                  />
                </If>
                <If when={current() === "Appearance"}>
                  <Appearance
                    phone={phone()}
                    showUiVersion={
                      props.layout === "desktop" &&
                      platform.os !== "ios" &&
                      platform.os !== "android"
                    }
                    theme={props.theme}
                    onTheme={props.onTheme}
                    paletteId={props.paletteId}
                    onPalette={props.onPalette}
                    flavor={props.flavor}
                    onFlavor={props.onFlavor}
                    chatWidth={props.chatWidth}
                    onChatWidth={props.onChatWidth}
                    chatRail={props.chatRail}
                    onChatRail={props.onChatRail}
                    onFonts={props.onFonts}
                    uiVersion={props.uiVersion}
                    onUiVersion={props.onUiVersion}
                  />
                </If>
                <If when={current() === "Hosts"}>
                  <HostSettings
                    phone={phone()}
                    onConnect={props.onConnect}
                    onSwitchHost={props.onSwitchHost}
                  />
                </If>
                <If when={current() === "Update"}>
                  <UpdateSettings
                    onConnect={props.onConnect}
                    layout={props.layout}
                  />
                </If>
              </View>
            </View>
          )}
        </If>
      </View>
      <If when={agent()}>
        {(value) => (
          <AgentEditor
            id={value() === "new" ? undefined : value()}
            phone={phone()}
            tablet={props.layout === "tablet"}
            onClose={() => agent.set(undefined)}
            onModelServices={() => {
              agent.set(undefined);
              section.set("Model services");
            }}
            onRuntimes={() => {
              agent.set(undefined);
              section.set("Runtimes");
            }}
            onTemplates={
              props.onTemplates &&
              (() => {
                agent.set(undefined);
                props.onTemplates?.();
              })
            }
            onOpenMarket={
              props.onOpenMarket &&
              (() => {
                const returnToNewAgent = value() === "new";
                agent.set(undefined);
                props.onOpenMarket?.({ returnToNewAgent });
              })
            }
            onOpenPlugins={
              props.onOpenPlugins &&
              ((plugin) => {
                agent.set(undefined);
                props.onOpenPlugins?.(plugin);
              })
            }
          />
        )}
      </If>
      <If when={sources()}>
        {(adding) => (
          <AddSource
            phone={phone()}
            initialPreset={adding() === true ? undefined : String(adding())}
            onClose={() => sources.set(false)}
          />
        )}
      </If>
      <If when={selectedAcp()}>
        {(item) => (
          <ExternalAgentDetail
            agent={item().agent}
            machineId={item().machineId}
            machine={machines().find(
              (machine) => machine.id === item().machineId,
            )}
            phone={phone()}
            writable={acpWritable(
              machines().find((machine) => machine.id === item().machineId),
              acpLists(),
            )}
            onEdit={
              host.can("acp.save")
                ? () => editAcp(item().machineId, item().agent.id)
                : undefined
            }
            onClose={() => acpAgent.set(undefined)}
          />
        )}
      </If>
      <If when={acpForm()}>
        {(form) => (
          <ExternalAgentForm
            machines={machines()}
            lists={acpLists()}
            machineId={form().machineId}
            agent={
              form().agentId === undefined
                ? undefined
                : acpLists()[form().machineId]?.agents?.find(
                    (agent) => agent.id === form().agentId,
                  )
            }
            phone={phone()}
            onSaved={(machineId, id) => {
              const edited = form().agentId;
              const open = acpAgent();
              // The open detail follows its agent to the id it was saved as.
              if (
                edited !== undefined &&
                open?.machineId === machineId &&
                open.id === edited
              )
                acpAgent.set({ machineId, id });
              acpForm.set(undefined);
            }}
            onClose={() => acpForm.set(undefined)}
          />
        )}
      </If>
    </>
  );
  return (
    <If
      when={phone()}
      else={
        <View
          testID="settings-page"
          style={{ ...grow, backgroundColor: c().canvas }}
        >
          <Header
            title={text("settings")}
            layout={props.layout}
            background="canvas"
            leading={
              <Button
                label={text("back")}
                icon="arrowLeft"
                iconOnly
                tone="ghost"
                iconSize={icon.md}
                size={control.sm}
                style={{ paddingHorizontal: 0 }}
                onPress={props.onClose}
              />
            }
          />
          {content()}
        </View>
      }
    >
      <Modal
        title={text("settings")}
        phone
        phonePage
        hideHeader
        height="100%"
        modalFocus
        onEscape={() => {
          if (section()) {
            section.set(undefined);
            return true;
          }
          return false;
        }}
        onClose={props.onClose}
      >
        <If when={!section()}>
          <Header
            title={text("settings")}
            layout="phone"
            onBack={props.onClose}
            backIconSize={icon.md}
          />
        </If>
        {content()}
      </Modal>
    </If>
  );
}
