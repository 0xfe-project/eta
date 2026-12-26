import type {
  AcpMachineList,
  BoardTaskView,
  ChannelView,
  DiagnosticsStatus,
  LlmAccounts,
  MachineView,
  McpServerView,
  MemoryGovernanceSettings,
  ProvidersView,
} from "@eta/client-contracts";
import type { ScrollRef, ViewRef } from "nsh";
import type { HostAddress } from "../../../services/host";
import type {
  ChatWidth,
  IconVariant,
  Theme,
  UiVersion,
} from "../../../shared/appearance-types";
import type { Flavor, PaletteId } from "../../../shared/palettes";
import type {
  DiagnosticsTabId,
  SettingsSearchMatch,
  SettingsSectionId,
} from "../../../shared/settings-sections";
import type { UpdatesSectionProps } from "./section-updates";
import type { SettingsBadge } from "./settings-nav";
import { cleanup, effect, signal, View, windowSize } from "nsh";
import { useSavedHosts } from "../../../app/saved-hosts";
import { materialPalette } from "../../../desktop/material";
import { formatLocale, uiText, useText } from "../../../i18n";
import { clientUpdate } from "../../../services/client-update";
import { follow, useHost } from "../../../services/host";
import { needsAttention } from "../../../shared/channel-model";
import {
  NEXT_DESKTOP_WIDTH,
  NEXT_PHONE_WIDTH,
} from "../../../shared/next-responsive";
import {
  findSettingsSection,
  searchSettingsRows,
} from "../../../shared/settings-sections";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  Palette,
  row,
} from "../../../shared/theme";
import { border, control, radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextScroll, NextText } from "../../ui";
import { PushStack } from "../../ui/push-stack";
import { AgentsSection } from "./crud-agents";
import { ChannelsSection } from "./crud-channels";
import { ExternalAgentsSection } from "./crud-external-agents";
import { HostsSection, MachinesSection } from "./crud-machines-hosts";
import { McpServersSection } from "./crud-mcp";
import { ModelServicesSection } from "./crud-models";
import { DiagnosticsSection } from "./diagnostics-section";
import { MemorySection } from "./section-memory";
import { PluginsSettingsSection } from "./section-plugins";
import { UpdatesSection } from "./section-updates";
import {
  AppearanceSection,
  ArchivedSection,
  NetworkSection,
  NotificationsSection,
  RuntimesSection,
  TasksSection,
} from "./sections-general";
import { SettingsNav } from "./settings-nav";
import { SettingsHighlightContext } from "./settings-primitives";

// design-value: concept v73 .set-col max-width is 680px, .set-canvas padding is 36px 32px 64px
const settingsColMaxWidth = 680;
const settingsCanvasPadTop = 36;
const HIGHLIGHT_MS = 3500;
const SCROLL_SETTLE_EARLY_MS = 50;
const SCROLL_SETTLE_LATE_MS = 150;

export interface NextSettingsPageProps {
  initialSection?: SettingsSectionId;
  theme: Theme;
  onTheme: (mode: Theme) => void;
  paletteId: PaletteId;
  onPalette: (id: PaletteId) => void;
  flavor: Flavor;
  onFlavor: (flavor: Flavor) => void;
  chatWidth: ChatWidth;
  onChatWidth: (width: ChatWidth) => void;
  chatRail: boolean;
  onChatRail: (on: boolean) => void;
  scrollableTiling?: boolean;
  onScrollableTiling?: (on: boolean) => void;
  onFonts: (fonts: { interface: string; mono: string }) => void;
  uiVersion: UiVersion;
  onUiVersion: (version: UiVersion) => void;
  iconVariant?: IconVariant;
  onIconVariant?: (variant: IconVariant) => void;
  notifications?: {
    enabled: () => boolean;
    changeEnabled: (on: boolean) => void;
  };
  onConnect: () => void;
  onSwitchHost?: (address: HostAddress) => void;
  onNavigatePlugins?: () => void;
  onNavigateMarket?: () => void;
  onTemplates?: () => void;
  /** The agents editor's "browse market": the plugins page opens on the market, and comes back. */
  onOpenMarketFromAgent?: () => void;
  /** Bumped when the market's "back to new agent" lands; the agents section then opens its form. */
  newAgentIntent?: () => number;
  updatesOverride?: Omit<UpdatesSectionProps, "onConnect">;
  onBack: () => void;
}

export function NextSettingsPage(props: NextSettingsPageProps) {
  const host = useHost();
  const savedHosts = useSavedHosts();
  const c = colors();
  const text = useText();

  const activeSection = signal<SettingsSectionId>(
    props.initialSection ?? "appearance",
  );
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const isTablet = () => {
    const w = windowSize().width;
    return w >= NEXT_PHONE_WIDTH && w < NEXT_DESKTOP_WIDTH;
  };
  const phoneDetailOpen = signal(false);
  const diagnosticsTab = signal<DiagnosticsTabId>("overview");
  const query = signal("");

  // Follow the same live sections as legacy `useSettingsOverview` + agent editor.
  follow(() => "machines");
  follow(() => "mcp");
  follow(() => "acp");
  follow(() => (host.can("diagnostics.logs") ? "diagnostics" : undefined));
  follow(() => "channels");
  follow(() => (host.can("memory.setSettings") ? "memory" : undefined));
  follow(() => "plugins");
  follow(() => "personas");

  const askedAcp = new Set<string>();
  effect(() => {
    if (host.state().status !== "open" || !host.can("acp.refresh")) return;
    for (const machine of host.list<MachineView>("machines")) {
      if (machine.kind !== "daemon") continue;
      if (machine.status !== "online") {
        askedAcp.delete(machine.id);
        continue;
      }
      if (askedAcp.has(machine.id)) continue;
      askedAcp.add(machine.id);
      void host
        .call("acp", "refresh", { machineId: machine.id }, { silent: true })
        .catch(() => askedAcp.delete(machine.id));
    }
  });

  let checkingUpgrade = false;
  effect(() => {
    if (
      activeSection() === "updates" ||
      checkingUpgrade ||
      host.upgradeCheck() ||
      host.state().status !== "open" ||
      !host.can("upgrade.check")
    ) {
      return;
    }
    checkingUpgrade = true;
    void host.checkUpgrade().catch(() => {
      checkingUpgrade = false;
    });
  });

  const badgeOf = (id: SettingsSectionId): SettingsBadge | undefined => {
    switch (id) {
      case "agents":
        return { text: String(host.people().length) };
      case "models": {
        // A signed-in subscription is a source of models as much as a configured service.
        const sources = [
          ...(
            host.section<ProvidersView>("providers", "config")?.providers ?? []
          ).map((provider) => provider.models.length > 0),
          ...(
            host.section<LlmAccounts>("llm", "accounts")?.connections ?? []
          ).map((connection) => connection.state !== "needs_login"),
        ];
        const broken = sources.filter((works) => !works).length;
        return broken
          ? { text: String(broken), tone: "warning" }
          : sources.length
            ? { text: String(sources.length) }
            : undefined;
      }
      case "external": {
        const acp =
          host.section<Record<string, AcpMachineList>>("acp", "machines") ?? {};
        const count = Object.values(acp).reduce(
          (sum, list) => sum + (list.agents?.length ?? 0),
          0,
        );
        return count ? { text: String(count) } : undefined;
      }
      case "mcp": {
        const servers = host.list<McpServerView>("mcp");
        const needsLogin = new Set(
          servers.filter((s) => s.auth === "needs_login").map((s) => s.server),
        ).size;
        if (needsLogin) return { text: String(needsLogin), tone: "warning" };
        const count = new Set(servers.map((s) => s.server)).size;
        return count ? { text: String(count) } : undefined;
      }
      case "channels": {
        const channels = host.list<ChannelView>("channels");
        const attn = channels.filter(needsAttention).length;
        if (attn) return { text: String(attn), tone: "warning" };
        return channels.length ? { text: String(channels.length) } : undefined;
      }
      case "machines": {
        const list = host.list<MachineView>("machines");
        const pending = list.filter((m) => m.status === "pending").length;
        if (pending) return { text: String(pending), tone: "warning" };
        const online = list.filter((m) => m.status === "online").length;
        return online ? { text: String(online) } : undefined;
      }
      case "memory": {
        const mem = host.section<MemoryGovernanceSettings>(
          "memory",
          "settings",
        );
        if (mem === undefined) return undefined;
        return {
          text: uiText(mem.autoConsolidate ? "memoryAutoOn" : "memoryAutoOff"),
        };
      }
      case "network": {
        const net = host.section<ProvidersView>(
          "providers",
          "config",
        )?.privateNetwork;
        if (net?.invalid.length)
          return { text: String(net.invalid.length), tone: "warning" };
        return net?.allow.length
          ? { text: String(net.allow.length) }
          : undefined;
      }
      case "archived": {
        const total =
          host.conversations().filter((item) => item.archived).length +
          host.list<BoardTaskView>("tasks", "archived").length;
        return total ? { text: String(total) } : undefined;
      }
      case "hosts":
        return savedHosts.hosts().length
          ? { text: String(savedHosts.hosts().length) }
          : undefined;
      case "diagnostics": {
        const errs =
          host.section<DiagnosticsStatus>("diagnostics", "status")?.errors ?? 0;
        return errs ? { text: String(errs), tone: "warning" } : undefined;
      }
      case "updates": {
        const check = host.upgradeCheck();
        if (check?.available) {
          return { text: check.latest ?? "new", tone: "warning" };
        }
        const clientOffer =
          props.updatesOverride?.clientUpdateState?.offer() ??
          clientUpdate.offer();
        return clientOffer
          ? { text: clientOffer.version, tone: "warning" }
          : undefined;
      }
      default:
        return undefined;
    }
  };

  const currentMeta = () => findSettingsSection(activeSection());
  const lang = () => (formatLocale().startsWith("zh") ? "zh" : "en");
  const rowMatches = () => searchSettingsRows(query(), lang());

  const highlightedRowId = signal<string | undefined>(undefined);
  const rowRefs = new Map<string, ViewRef>();
  let scrollRef: ScrollRef | undefined;
  let contentRef: ViewRef | undefined;
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;
  let scrollTimers: ReturnType<typeof setTimeout>[] = [];

  const clearScrollTimers = () => {
    for (const timer of scrollTimers) clearTimeout(timer);
    scrollTimers = [];
  };

  cleanup(() => {
    clearTimeout(highlightTimer);
    clearScrollTimers();
  });

  const registerRow = (rowId: string, ref: ViewRef | undefined) => {
    if (ref) rowRefs.set(rowId, ref);
    else rowRefs.delete(rowId);
  };

  const scrollToRow = (rowId: string) => {
    const targetRef = rowRefs.get(rowId);
    if (!targetRef || !contentRef || !scrollRef) return;
    void Promise.all([targetRef.measure(), contentRef.measure()])
      .then(([targetBox, contentBox]) => {
        if (!targetBox || !contentBox || !scrollRef) return;
        const offset = Math.max(
          0,
          targetBox.pagePosition.y - contentBox.pagePosition.y - space[24],
        );
        scrollRef.scrollTo({ y: offset, animated: false });
      })
      .catch(() => {});
  };

  const jumpToRow = (match: SettingsSearchMatch) => {
    activeSection.set(match.row.sectionId);
    if (isPhone()) phoneDetailOpen.set(true);
    if (match.row.subTab) diagnosticsTab.set(match.row.subTab);
    highlightedRowId.set(match.row.id);

    clearTimeout(highlightTimer);
    highlightTimer = setTimeout(() => {
      if (highlightedRowId() === match.row.id) highlightedRowId.set(undefined);
    }, HIGHLIGHT_MS);

    clearScrollTimers();
    scrollTimers.push(
      setTimeout(scrollToRow, SCROLL_SETTLE_EARLY_MS, match.row.id),
      setTimeout(scrollToRow, SCROLL_SETTLE_LATE_MS, match.row.id),
    );
  };

  const renderNav = () => (
    <SettingsNav
      active={activeSection()}
      query={query()}
      onQuery={query.set}
      onSelect={(section) => {
        activeSection.set(section);
        if (isPhone()) phoneDetailOpen.set(true);
      }}
      onBack={props.onBack}
      badgeOf={badgeOf}
      matches={rowMatches()}
      onJumpRow={jumpToRow}
      phone={isPhone()}
    />
  );

  const renderDetail = () => (
    <SettingsHighlightContext.Provider
      value={{ highlightedRowId, registerRow }}
    >
      <View style={{ ...grow, backgroundColor: c().canvas }}>
        <If when={isPhone()}>
          <View
            testID="next-settings-phone-back-bar"
            style={{
              ...row,
              height: control.touch,
              paddingHorizontal: space[8],
              backgroundColor: c().canvas,
              borderBottomWidth: border.hair,
              borderColor: nextElevation(c()).railBorder,
              flexShrink: 0,
            }}
          >
            <View
              role="button"
              focusable
              accessibilityLabel={text("back")}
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
                {text("settings")}
              </NextText>
            </View>
          </View>
        </If>
        <NextScroll
          ref={(node) => {
            scrollRef = node;
          }}
          style={grow}
          scrollbar={false}
        >
          <View
            ref={(node) => {
              contentRef = node;
            }}
            style={{
              width: "100%",
              maxWidth: settingsColMaxWidth + space[64],
              alignSelf: "center",
              paddingTop: isPhone() ? space[16] : settingsCanvasPadTop,
              paddingHorizontal: isPhone()
                ? space[16]
                : isTablet()
                  ? space[24]
                  : space[32],
              paddingBottom: space[64],
              gap: space[24],
            }}
          >
            <View testID="next-settings-title">
              <NextText variant="title" weight={weight.bold} tracking="tight">
                {text(currentMeta().message)}
              </NextText>
            </View>

            <If when={activeSection() === "appearance"}>
              <AppearanceSection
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
                scrollableTiling={props.scrollableTiling}
                onScrollableTiling={props.onScrollableTiling}
                onFonts={props.onFonts}
                uiVersion={props.uiVersion}
                onUiVersion={props.onUiVersion}
                iconVariant={props.iconVariant}
                onIconVariant={props.onIconVariant}
              />
            </If>
            <If when={activeSection() === "agents"}>
              <AgentsSection
                onTemplates={props.onTemplates}
                onOpenMarket={props.onOpenMarketFromAgent}
                onOpenModels={() => activeSection.set("models")}
                newAgentIntent={props.newAgentIntent}
              />
            </If>
            <If when={activeSection() === "models"}>
              <ModelServicesSection />
            </If>
            <If when={activeSection() === "external"}>
              <ExternalAgentsSection />
            </If>
            <If when={activeSection() === "mcp"}>
              <McpServersSection />
            </If>
            <If when={activeSection() === "plugins"}>
              <PluginsSettingsSection
                onNavigatePlugins={props.onNavigatePlugins}
                onNavigateMarket={props.onNavigateMarket}
              />
            </If>
            <If when={activeSection() === "channels"}>
              <ChannelsSection />
            </If>
            <If when={activeSection() === "tasks"}>
              <TasksSection />
            </If>
            <If when={activeSection() === "memory"}>
              <MemorySection />
            </If>
            <If when={activeSection() === "machines"}>
              <MachinesSection />
            </If>
            <If when={activeSection() === "runtimes"}>
              <RuntimesSection />
            </If>
            <If when={activeSection() === "network"}>
              <NetworkSection />
            </If>
            <If when={activeSection() === "archived"}>
              <ArchivedSection />
            </If>
            <If when={activeSection() === "notifications"}>
              <NotificationsSection notifications={props.notifications} />
            </If>
            <If when={activeSection() === "hosts"}>
              <HostsSection
                onConnect={props.onConnect}
                onSwitchHost={props.onSwitchHost}
              />
            </If>
            <If when={activeSection() === "diagnostics"}>
              <DiagnosticsSection
                activeTab={diagnosticsTab()}
                onTabChange={diagnosticsTab.set}
              />
            </If>
            <If when={activeSection() === "updates"}>
              <UpdatesSection
                onConnect={props.onConnect}
                {...props.updatesOverride}
              />
            </If>
          </View>
        </NextScroll>
      </View>
    </SettingsHighlightContext.Provider>
  );

  return (
    <View
      testID="next-settings-page"
      style={{
        ...row,
        ...grow,
        alignItems: "stretch",
      }}
    >
      <If when={isPhone()}>
        <PushStack
          open={phoneDetailOpen()}
          animated
          onBack={() => phoneDetailOpen.set(false)}
          backPriority="detail"
          base={renderNav}
          pushed={renderDetail}
        />
      </If>
      <If when={!isPhone()}>
        <Palette.Provider value={() => materialPalette(c())}>
          {renderNav()}
        </Palette.Provider>
        {renderDetail()}
      </If>
    </View>
  );
}
