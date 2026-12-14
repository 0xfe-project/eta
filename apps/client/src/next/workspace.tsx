import type { AgentView, ArtifactView } from "@eta/client-contracts";
import type { HostAddress } from "../services/host";
import type {
  ChatWidth,
  IconVariant,
  Theme,
  UiVersion,
} from "../shared/appearance-types";
import type { ChatFocusTarget } from "../shared/chat-decisions";
import type { Flavor, PaletteId } from "../shared/palettes";
import type { Page } from "../shared/routes";
import type { SettingsSectionId } from "../shared/settings-sections";
import type { Layout } from "../shared/theme";
import type { NextActionId } from "./navigation/search-palette";
import {
  cleanup,
  effect,
  keymap,
  platform,
  signal,
  UrlScheme,
  View,
} from "nsh";
import {
  iconVariantPreference,
  setActiveIconVariant,
} from "../app/appearance-preferences";
import { NextEditorSkinScope } from "../app/editor-skin";
import { useText } from "../i18n";
import { follow, useHost } from "../services/host";
import { link, workspaceLocation } from "../shared/routes";
import { rememberPlace } from "../shared/search/recent";
import { colors, focusRing, grow, nextElevation, row } from "../shared/theme";
import { radius, space, weight } from "../shared/tokens";
import { NextClientUpdateNotice } from "./navigation/client-update-notice";
import { NextReconnectingBanner } from "./navigation/reconnecting-banner";
import { NextSearchPalette } from "./navigation/search-palette";
import { NextSidebar } from "./navigation/sidebar";
import { AutomationsPage } from "./pages/automations";
import { NextChatPage } from "./pages/chat/chat-page";
import { NextNewConversation } from "./pages/chat/new-conversation";
import { NextInboxPage } from "./pages/inbox/inbox-page";
import { PluginsPage } from "./pages/plugins";
import { NextSettingsPage } from "./pages/settings";
import { NextTasksPage } from "./pages/tasks/tasks-page";
import { UsagePage } from "./pages/usage";
import { ArtifactPreviewModal, KubaiIcon, NextText, SegControl } from "./ui";

export interface NextWorkspaceProps {
  layout: Layout;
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
  phoneSetupDismissedFor?: string;
  onDismissPhoneSetup?: (origin: string) => void;
  /** When `true`, `App.tsx` owns the global `NextClientUpdateNotice` strip across pre-workspace and workspace states. */
  updateNoticeManaged?: boolean;
}

/**
 * Desktop-only redesigned workspace shell (`src/next/`).
 * Shares the same host subscriptions, URL location, and appearance preferences
 * as legacy `Workspace`, hosting all 7 desktop pages with global Cmd/Ctrl+K
 * quick switcher, host switcher, reconnecting banner, and client update notice.
 */
export function NextWorkspace(props: NextWorkspaceProps) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const start = workspaceLocation();
  const page = signal<Page>(start.page === "onboard" ? "chat" : start.page);
  const previousPage = signal<Page>("chat");
  const settingsSection = signal<SettingsSectionId>("appearance");
  const conversation = signal(start.conversation);
  const dockedTask = signal("");
  const focusedTask = signal("");
  const chatFocus = signal<ChatFocusTarget | undefined>(undefined);
  let chatFocusToken = 0;
  const collapsed = signal(false);
  const newGroup = signal(false);
  const searching = signal(false);
  const previewArtifact = signal<ArtifactView | undefined>(undefined);

  // Global keyboard shortcuts: Cmd/Ctrl+K quick switcher, Cmd/Ctrl+B / Cmd/Ctrl+\ sidebar collapse.
  keymap.bind("mod+k", () => searching.set(!searching()), { when: "always" });
  keymap.bind("mod+b", () => collapsed.set(!collapsed()), {
    when: "notEditing",
  });
  keymap.bind("mod+\\", () => collapsed.set(!collapsed()), { when: "always" });

  // Keep the same host subscriptions active so switching Legacy <-> Next preserves live state.
  effect(() => {
    if (props.iconVariant !== undefined) {
      setActiveIconVariant(props.iconVariant);
    }
  });
  follow(() => "agents");
  follow(() => "conversations");
  follow(() => "projects");
  follow(() => "inbox");
  follow(() => "tasks");
  follow(() => "routines");
  follow(() => "captain");
  follow(() => "providers");
  follow(() => (host.can("llm.refresh") ? "llm" : undefined));
  follow(() => "plugins");

  if (platform.os === "web") {
    cleanup(
      UrlScheme.on("change", () => {
        const next = workspaceLocation();
        page.set(next.page === "onboard" ? "chat" : next.page);
        conversation.set(next.conversation);
      }),
    );
  }

  effect(() => {
    if (!conversation()) {
      const first = host
        .conversations()
        .find((item) => item.kind === "group" && !item.archived);
      if (first) conversation.set(first.id);
    }
  });

  function navigate(next: Page) {
    if (next === "settings" && page() !== "settings") {
      previousPage.set(page());
    }
    page.set(next);
    link(next, next === "chat" ? conversation() || undefined : undefined);
  }

  function openSettings(section: SettingsSectionId = "appearance") {
    if (page() !== "settings") previousPage.set(page());
    settingsSection.set(section);
    page.set("settings");
    link("settings");
  }

  function selectConversation(
    id: string,
    focus?: { messageId?: string; seq?: number; cardKey?: string },
  ) {
    dockedTask.set("");
    if (focus) {
      chatFocusToken += 1;
      chatFocus.set({ conversationId: id, ...focus, token: chatFocusToken });
    } else {
      chatFocus.set(undefined);
    }
    const isCaptain =
      id === host.captainConversation()?.id ||
      host.conversation(id)?.kind === "captain";
    if (isCaptain) {
      page.set("captain");
      link("captain");
      return;
    }
    rememberPlace("group", id);
    conversation.set(id);
    page.set("chat");
    link("chat", id);
  }

  function openTaskInChat(conversationId: string | null, taskId: string) {
    rememberPlace("task", taskId);
    if (conversationId) conversation.set(conversationId);
    dockedTask.set(taskId);
    page.set("chat");
    link("chat", conversation() || undefined);
  }

  const focusedInbox = signal("");

  function openPending(focus?: string) {
    if (focus) focusedInbox.set(focus);
    navigate("pending");
  }

  function openTaskPage(taskId?: string) {
    if (taskId) {
      rememberPlace("task", taskId);
      focusedTask.set(taskId);
    }
    page.set("tasks");
    link("tasks");
  }

  function openAgent(agent: AgentView) {
    const group = host
      .conversations()
      .filter(
        (item) =>
          item.kind === "group" &&
          !item.archived &&
          item.participants.some((person) => person.agentId === agent.id),
      )
      .sort(
        (a, b) =>
          Math.max(b.lastMessageAt ?? 0, b.updatedAt) -
          Math.max(a.lastMessageAt ?? 0, a.updatedAt),
      )[0];
    if (group) selectConversation(group.id);
    else navigate("chat");
  }

  function runAction(id: NextActionId) {
    switch (id) {
      case "go-captain":
        navigate("captain");
        break;
      case "go-pending":
        navigate("pending");
        break;
      case "go-tasks":
      case "new-task":
        openTaskPage();
        break;
      case "go-routines":
        navigate("routines");
        break;
      case "go-plugins":
        navigate("plugins");
        break;
      case "go-usage":
        navigate("usage");
        break;
      case "new-group":
        navigate("chat");
        break;
      case "switch-host":
        openSettings("hosts");
        break;
      case "settings":
      case "appearance":
        openSettings("appearance");
        break;
      case "machines":
        openSettings("machines");
        break;
    }
  }

  const headerControls = () => (
    <View style={{ ...row, gap: space[8] }}>
      <SegControl
        testID="next-theme-seg"
        value={props.theme}
        options={[
          { value: "system", label: text("system") },
          { value: "light", label: text("light") },
          { value: "dark", label: text("dark") },
        ]}
        onChange={props.onTheme}
      />
      <View
        testID="next-switch-legacy-btn"
        role="button"
        accessibilityLabel={text("nextBackToLegacy")}
        onPress={() => props.onUiVersion("legacy")}
        hoverStyle={{ backgroundColor: nextElevation(c()).cardHover }}
        focusVisibleStyle={focusRing(c())}
        style={{
          ...row,
          gap: space[4],
          paddingVertical: space[4],
          paddingHorizontal: space[12],
          borderRadius: radius.md,
          ...nextElevation(c()).cardStyle,
          cursor: "pointer",
        }}
      >
        <KubaiIcon name="sliders" sm />
        <NextText variant="small" weight={weight.medium}>
          {text("nextBackToLegacy")}
        </NextText>
      </View>
    </View>
  );

  const activeChatConversation = () =>
    page() === "captain"
      ? (host.captainConversation()?.id ?? conversation())
      : conversation();

  return (
    <NextEditorSkinScope>
      <View
        testID="next-workspace"
        style={{
          ...grow,
          backgroundColor: c().canvas,
        }}
      >
        <If when={host.disconnected()}>
          <NextReconnectingBanner
            onReconnect={() => host.reconnect()}
            onConnect={props.onConnect}
          />
        </If>

        <View
          style={{
            ...row,
            ...grow,
            alignItems: "stretch",
            minHeight: 0,
          }}
        >
          <If when={page() !== "settings"}>
            <NextSidebar
              page={page()}
              selectedConversation={conversation()}
              collapsed={collapsed()}
              onToggleCollapse={() => collapsed.set(!collapsed())}
              onNavigate={navigate}
              onSelectConversation={selectConversation}
              onCreateGroup={() => newGroup.set(true)}
              onSearch={() => searching.set(true)}
              onSwitchHost={props.onSwitchHost}
              onAddHost={props.onConnect}
              onManageHosts={() => openSettings("hosts")}
            />
          </If>

          <If when={page() === "chat" || page() === "captain"}>
            <NextChatPage
              conversationId={activeChatConversation()}
              chatWidth={props.chatWidth}
              dockedTaskId={dockedTask()}
              focusMessage={chatFocus()}
              onDockedTaskChange={dockedTask.set}
              onNavigateCaptain={() => navigate("captain")}
              onNewConversation={() => newGroup.set(true)}
              onPending={openPending}
            />
          </If>
          <If when={page() === "pending"}>
            <NextInboxPage
              initialFocus={focusedInbox()}
              onOpenTaskInChat={openTaskInChat}
              onOpenConversation={selectConversation}
              onOpenTaskPage={openTaskPage}
              onOpenRoutines={() => navigate("routines")}
            />
          </If>
          <If when={page() === "tasks"}>
            <NextTasksPage
              initialTaskId={focusedTask()}
              onOpenTaskInChat={openTaskInChat}
            />
          </If>
          <If when={page() === "routines"}>
            <AutomationsPage headerTrailing={headerControls()} />
          </If>
          <If when={page() === "plugins"}>
            <View style={{ ...grow, backgroundColor: c().canvas }}>
              <PluginsPage onSettings={() => openSettings("plugins")} />
            </View>
          </If>
          <If when={page() === "usage"}>
            <View style={{ ...grow, backgroundColor: c().canvas }}>
              <UsagePage onOpenModelServices={() => openSettings("models")} />
            </View>
          </If>
          <If when={page() === "settings"}>
            <NextSettingsPage
              initialSection={settingsSection()}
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
              iconVariant={props.iconVariant ?? iconVariantPreference()}
              onIconVariant={props.onIconVariant ?? setActiveIconVariant}
              notifications={props.notifications}
              onConnect={props.onConnect}
              onSwitchHost={props.onSwitchHost}
              onNavigatePlugins={() => navigate("plugins")}
              onBack={() => navigate(previousPage())}
            />
          </If>
        </View>

        <If when={!props.updateNoticeManaged}>
          <NextClientUpdateNotice />
        </If>

        <If when={searching()}>
          <NextSearchPalette
            onClose={() => searching.set(false)}
            onGroup={selectConversation}
            onTask={openTaskPage}
            onMessage={(conversationId) => selectConversation(conversationId)}
            onAgent={openAgent}
            onArtifact={previewArtifact.set}
            onAction={runAction}
            onCreateTask={() => openTaskPage()}
          />
        </If>

        <If when={previewArtifact()}>
          {(artifact) => (
            <ArtifactPreviewModal
              artifact={artifact()}
              onClose={() => previewArtifact.set(undefined)}
            />
          )}
        </If>
        <If when={newGroup()}>
          <NextNewConversation
            onOpen={(id) => {
              newGroup.set(false);
              selectConversation(id);
            }}
            onClose={() => newGroup.set(false)}
          />
        </If>
      </View>
    </NextEditorSkinScope>
  );
}
