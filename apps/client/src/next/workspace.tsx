import type { HostAddress } from "../services/host";
import type { ChatWidth, Theme, UiVersion } from "../shared/appearance-types";
import type { Flavor, PaletteId } from "../shared/palettes";
import type { Page } from "../shared/routes";
import type { SettingsSectionId } from "../shared/settings-sections";
import type { Layout } from "../shared/theme";
import { cleanup, effect, platform, signal, UrlScheme, View } from "nsh";
import { useText } from "../i18n";
import { follow, useHost } from "../services/host";
import { link, workspaceLocation } from "../shared/routes";
import { colors, focusRing, grow, isDarkCanvas, row } from "../shared/theme";
import { nextShadow, radius, space, weight } from "../shared/tokens";
import { NextSidebar } from "./navigation/sidebar";
import { AutomationsPage } from "./pages/automations";
import { NextChatPage } from "./pages/chat/chat-page";
import { NextNewConversation } from "./pages/chat/new-conversation";
import { NextInboxPage } from "./pages/inbox/inbox-page";
import { PluginsPage } from "./pages/plugins";
import { NextSettingsPage } from "./pages/settings";
import { NextTasksPage } from "./pages/tasks/tasks-page";
import { UsagePage } from "./pages/usage";
import { KubaiIcon, NextText, SegControl } from "./ui";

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
  notifications?: {
    enabled: () => boolean;
    changeEnabled: (on: boolean) => void;
  };
  onConnect: () => void;
  onSwitchHost?: (address: HostAddress) => void;
  phoneSetupDismissedFor?: string;
  onDismissPhoneSetup?: (origin: string) => void;
}

/**
 * Desktop-only redesigned workspace shell (`src/next/`).
 * Shares the same host subscriptions, URL location, and appearance preferences
 * as legacy `Workspace`, hosting all 7 desktop pages with zero placeholder routes.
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
  const collapsed = signal(false);
  const newGroup = signal(false);

  // Keep the same host subscriptions active so switching Legacy <-> Next preserves live state.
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

  function selectConversation(id: string) {
    dockedTask.set("");
    conversation.set(id);
    page.set("chat");
    link("chat", id);
  }

  function openTaskInChat(conversationId: string | null, taskId: string) {
    if (conversationId) conversation.set(conversationId);
    dockedTask.set(taskId);
    page.set("chat");
    link("chat", conversation() || undefined);
  }

  function openTaskPage(taskId?: string) {
    if (taskId) focusedTask.set(taskId);
    page.set("tasks");
    link("tasks");
  }

  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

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
        hoverStyle={{ backgroundColor: c().surface }}
        focusVisibleStyle={focusRing(c())}
        style={{
          ...row,
          gap: space[4],
          paddingVertical: space[4],
          paddingHorizontal: space[12],
          borderRadius: radius.md,
          backgroundColor: c().canvas,
          boxShadow: [...shadowSet().btn],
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
    <View
      testID="next-workspace"
      style={{
        ...row,
        ...grow,
        alignItems: "stretch",
        backgroundColor: c().canvas,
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
          onHostMenu={props.onConnect}
        />
      </If>

      <If when={page() === "chat" || page() === "captain"}>
        <NextChatPage
          conversationId={activeChatConversation()}
          dockedTaskId={dockedTask()}
          onDockedTaskChange={dockedTask.set}
          onNavigateCaptain={() => navigate("captain")}
          onNewConversation={() => newGroup.set(true)}
        />
      </If>
      <If when={page() === "pending"}>
        <NextInboxPage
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
          notifications={props.notifications}
          onConnect={props.onConnect}
          onSwitchHost={props.onSwitchHost}
          onNavigatePlugins={() => navigate("plugins")}
          onBack={() => navigate(previousPage())}
        />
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
  );
}
