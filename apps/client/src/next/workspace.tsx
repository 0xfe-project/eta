import type { HostAddress } from "../services/host";
import type { ChatWidth, Theme, UiVersion } from "../shared/appearance-types";
import type { Flavor, PaletteId } from "../shared/palettes";
import type { Page } from "../shared/routes";
import type { Layout } from "../shared/theme";
import { cleanup, effect, platform, signal, UrlScheme, View } from "nsh";
import { useText } from "../i18n";
import { follow, useHost } from "../services/host";
import { link, workspaceLocation } from "../shared/routes";
import { colors, focusRing, grow, isDarkCanvas, row } from "../shared/theme";
import { nextShadow, radius, sizes, space, weight } from "../shared/tokens";
import { NextSidebar } from "./navigation/sidebar";
import { AutomationsPage } from "./pages/automations";
import { NextChatPage } from "./pages/chat/chat-page";
import { NextInboxPage } from "./pages/inbox/inbox-page";
import { PluginsPage } from "./pages/plugins";
import { RouteSlot } from "./pages/slot";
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
 * as legacy `Workspace`, hosting clean route slots for Phase 1–3 PRs.
 */
export function NextWorkspace(props: NextWorkspaceProps) {
  const host = useHost();
  const c = colors();
  const text = useText();
  const start = workspaceLocation();
  const page = signal<Page>(start.page === "onboard" ? "chat" : start.page);
  const conversation = signal(start.conversation);
  const dockedTask = signal("");
  const focusedTask = signal("");
  const collapsed = signal(false);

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
    page.set(next);
    link(next, next === "chat" ? conversation() || undefined : undefined);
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

  const activeGroup = () =>
    host.conversations().find((item) => item.id === conversation());

  const pageTitle = () => {
    switch (page()) {
      case "chat":
        return activeGroup()?.name ?? text("chat");
      case "captain":
        return text("captain");
      case "pending":
        return text("pending");
      case "tasks":
        return text("tasks");
      case "routines":
        return text("routines");
      case "plugins":
        return text("plugins");
      case "usage":
        return text("usage");
      case "settings":
        return text("settings");
      default:
        return text("chat");
    }
  };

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
      <NextSidebar
        page={page()}
        selectedConversation={conversation()}
        collapsed={collapsed()}
        onToggleCollapse={() => collapsed.set(!collapsed())}
        onNavigate={navigate}
        onSelectConversation={selectConversation}
        onHostMenu={props.onConnect}
      />
      <If when={page() === "chat"}>
        <NextChatPage
          conversationId={conversation()}
          dockedTaskId={dockedTask()}
          onDockedTaskChange={dockedTask.set}
          onNavigateTasks={openTaskPage}
          onNavigateCaptain={() => navigate("captain")}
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
          <PluginsPage onSettings={() => navigate("settings")} />
        </View>
      </If>
      <If when={page() === "usage"}>
        <View style={{ ...grow, backgroundColor: c().canvas }}>
          <UsagePage onOpenModelServices={() => navigate("settings")} />
        </View>
      </If>
      <If
        when={
          page() !== "chat" &&
          page() !== "pending" &&
          page() !== "tasks" &&
          page() !== "routines" &&
          page() !== "plugins" &&
          page() !== "usage"
        }
      >
        <View style={{ ...grow, backgroundColor: c().canvas }}>
          <View
            style={{
              ...row,
              justifyContent: "space-between",
              height: sizes.header,
              paddingHorizontal: space[20],
              flexShrink: 0,
            }}
          >
            <View style={{ ...row, gap: space[8], minWidth: 0 }}>
              <NextText variant="body" weight={weight.bold} lines={1}>
                {pageTitle()}
              </NextText>
              <View
                style={{
                  paddingVertical: space[2],
                  paddingHorizontal: space[8],
                  borderRadius: radius.sm,
                  backgroundColor: c().surface,
                }}
              >
                <NextText variant="caption" tone="muted" mono>
                  next/{page()}
                </NextText>
              </View>
            </View>
            {headerControls()}
          </View>
          <RouteSlot page={page()} title={pageTitle()} />
        </View>
      </If>
    </View>
  );
}
