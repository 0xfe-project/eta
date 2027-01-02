import type {
  AgentView,
  ArtifactView,
  PluginBundledAgentView,
  TaskSourceView,
} from "@eta/client-contracts";
import type { JSX } from "nsh";
import type { HostAddress } from "../services/host";
import type {
  ChatWidth,
  IconVariant,
  Theme,
  UiVersion,
} from "../shared/appearance-types";
import type { ChatFocusTarget } from "../shared/chat-decisions";
import type { RoutineDeepLink } from "../shared/inbox-items";
import type { Flavor, PaletteId } from "../shared/palettes";
import type { Page } from "../shared/routes";
import type { SettingsSectionId } from "../shared/settings-sections";
import type { ImportedBotDraft } from "../shared/templates/local-import";
import type { Layout } from "../shared/theme";
import type { PhoneTabId } from "./navigation/phone-tab-bar";
import type { NextActionId } from "./navigation/search-palette";
import type { TilingTiles } from "./pages/chat/tiling-workspace";
import {
  cleanup,
  createMotion,
  effect,
  keymap,
  platform,
  reduceMotion,
  signal,
  untracked,
  UrlScheme,
  View,
  windowSize,
} from "nsh";
import { captainApi } from "../api/domains/captain";
import { useSubmit } from "../api/use-submit";
import {
  iconVariantPreference,
  setActiveIconVariant,
} from "../app/appearance-preferences";
import { NextEditorSkinScope } from "../app/editor-skin";
import { StatusBarBackground } from "../app/status-bar-background";
import { desktopWindow, materialPalette } from "../desktop/material";
import { WindowBar } from "../desktop/window";
import { useText } from "../i18n";
import { follow, useHost } from "../services/host";
import { exitAppOnBack, registerBackHandler } from "../shared/back-handler";
import { inboxItemsFromHost } from "../shared/inbox-items";
import { motion } from "../shared/motion";
import { resolveNextResponsiveLayout } from "../shared/next-responsive";
import { createLeavingSnapshot } from "../shared/push-transition";
import { link, linkAutomation, workspaceLocation } from "../shared/routes";
import { androidStatusBarHeight, keyboardShown } from "../shared/safe-area";
import { rememberPlace } from "../shared/search/recent";
import { bindSystemNotifications } from "../shared/system-notifications";
import { TaskSourceNavigation } from "../shared/task-source";
import { openAgentChat } from "../shared/templates/agent-chat";
import { pluginBundledAgentDraft } from "../shared/templates/gallery-helpers";
import { requestedTemplate } from "../shared/templates/link";
import {
  colors,
  focusRing,
  grow,
  nextElevation,
  Palette,
  row,
} from "../shared/theme";
import { border, control, radius, space, weight } from "../shared/tokens";
import { NextClientUpdateNotice } from "./navigation/client-update-notice";
import { NextPhoneChatList } from "./navigation/phone-chat-list";
import { NextPhoneMorePage } from "./navigation/phone-more-page";
import {
  NextPhoneTabBar,
  useNativePhoneTabBar,
} from "./navigation/phone-tab-bar";
import { NextReconnectingBanner } from "./navigation/reconnecting-banner";
import { NextSearchPalette } from "./navigation/search-palette";
import {
  NextSidebar,
  prepareSidebarCollapseLayout,
} from "./navigation/sidebar";
import { AutomationsPage } from "./pages/automations";
import { NextChatPage } from "./pages/chat/chat-page";
import { NextNewConversation } from "./pages/chat/new-conversation";
import { NextTilingWorkspace } from "./pages/chat/tiling-workspace";
import { NextInboxPage } from "./pages/inbox/inbox-page";
import { PluginsPage } from "./pages/plugins";
import { nextSettingsColumn, NextSettingsPage } from "./pages/settings";
import { NextTaskRunConfirm } from "./pages/tasks/task-run-confirm";
import { NextTasksPage } from "./pages/tasks/tasks-page";
import { NextTemplateGallery } from "./pages/templates/template-gallery";
import { UsagePage } from "./pages/usage";
import { ArtifactPreviewModal, KubaiIcon, NextText } from "./ui";
import { PushStack } from "./ui/push-stack";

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
  const phoneChatOpen = signal(
    Boolean(start.conversation) || start.page === "captain",
  );
  const dockedTask = signal("");
  const focusedTask = signal("");
  const chatFocus = signal<ChatFocusTarget | undefined>(undefined);
  let chatFocusToken = 0;
  const collapsed = signal(false);
  const narrowSidebarExpanded = signal(true);
  const captain = signal("");
  const captainProblem = signal<unknown>(undefined);
  let openingCaptain = false;
  const direct = useSubmit(captainApi.mutations.direct, {
    errorPolicy: "inline",
    lock: "open",
  });
  let captainOrigin: string | undefined;
  const previous: string[] = [];
  const newGroup = signal(false);
  const templateGallery = signal<string | undefined>(undefined);
  const templateDraft = signal<ImportedBotDraft | undefined>(undefined);
  const routineTarget = signal<RoutineDeepLink | undefined>(
    start.routineId
      ? {
          routineId: start.routineId,
          ...(start.runId ? { runId: start.runId } : {}),
        }
      : undefined,
  );
  const pluginsIntent = signal<
    | {
        scene?: "local" | "market";
        plugin?: string;
        returnToNewAgent?: boolean;
      }
    | undefined
  >(undefined);
  /** Bumped when the market's "back to new agent" lands: the agents section opens its create form. */
  const newAgentIntent = signal(0);
  const searching = signal(false);
  /** A new task the search palette starts from its query: the tasks page opens the form on it. */
  const createTaskDraft = signal<{ title: string } | undefined>(undefined);
  const previewArtifact = signal<ArtifactView | undefined>(undefined);

  const responsive = () =>
    resolveNextResponsiveLayout({
      width: windowSize().width,
      desktopSidebarCollapsed: collapsed(),
      desktopRightPanelOpen: true,
      narrowSidebarExpanded: narrowSidebarExpanded(),
      narrowRightDrawerOpen: false,
    });
  const isPhone = () => responsive().phone;
  /**
   * Scrollable Tiling: the sidebar (a phone's list of groups) is the strip's tab bar, and Captain
   * opens as a column of the strip instead of a page of its own.
   */
  const tiling = () => Boolean(props.scrollableTiling);
  /** Captain asked for while tiling: the strip opens (or scrolls back to) Captain's column. */
  const captainWanted = signal(false);
  /** Bumped on every group pick outside the strip, so the strip scrolls to that group's column. */
  const selectRequest = signal(0);
  const tiles = signal<TilingTiles>({
    captainOpen: false,
    captainFocused: false,
    empty: true,
  });

  let wasPhone = isPhone();
  effect(() => {
    const nowPhone = isPhone();
    const nowNarrowLeft = responsive().narrowLeftSidebar;
    if (wasPhone && !nowPhone) {
      // Unfolding a foldable (<600px -> >=600px) immediately opens the left sidebar expanded.
      narrowSidebarExpanded.set(true);
      if (!nowNarrowLeft && collapsed()) collapsed.set(false);
    } else if (!nowNarrowLeft && !narrowSidebarExpanded()) {
      narrowSidebarExpanded.set(true);
    }
    wasPhone = nowPhone;
    if (!nowPhone && page() === "more") {
      page.set("chat");
    }
  });

  // The search palette's new-task draft is for the tasks page alone: leaving it (any path)
  // drops the draft so the create form does not reopen on the next visit.
  effect(() => {
    if (page() !== "tasks") createTaskDraft.set(undefined);
  });

  function toggleSidebar() {
    if (responsive().narrowLeftSidebar) {
      const nextExpanded = !narrowSidebarExpanded();
      prepareSidebarCollapseLayout(!nextExpanded);
      narrowSidebarExpanded.set(nextExpanded);
    } else {
      const nextCollapsed = !collapsed();
      prepareSidebarCollapseLayout(nextCollapsed);
      collapsed.set(nextCollapsed);
    }
  }

  // Global keyboard shortcuts: Cmd/Ctrl+K quick switcher, Cmd/Ctrl+B / Cmd/Ctrl+\ sidebar collapse.
  keymap.bind("mod+k", () => searching.set(!searching()), { when: "always" });
  keymap.bind("mod+b", toggleSidebar, {
    when: "notEditing",
  });
  keymap.bind("mod+\\", toggleSidebar, { when: "always" });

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
        routineTarget.set(
          next.routineId
            ? {
                routineId: next.routineId,
                ...(next.runId ? { runId: next.runId } : {}),
              }
            : undefined,
        );
      }),
    );
  }

  function openCaptain() {
    if (openingCaptain || captain() || !host.can("captain.direct")) return;
    openingCaptain = true;
    captainProblem.set(undefined);
    void direct.run(
      {},
      {
        onSuccess: (result) => {
          if (result?.conversationId) captain.set(result.conversationId);
        },
        onError: (problem) =>
          captainProblem.set(problem ?? new Error("failed")),
        onSettled: () => (openingCaptain = false),
      },
    );
  }

  const resolvedCaptainId = () =>
    captain() || host.captainConversation()?.id || "";

  function openNotification(id: string) {
    if (id === resolvedCaptainId()) {
      navigate("captain");
      return;
    }
    selectConversation(id);
  }

  bindSystemNotifications({
    captain: resolvedCaptainId,
    onOpen: openNotification,
    enabled: () => props.notifications?.enabled() ?? false,
  });

  effect(() => {
    const id = requestedTemplate();
    if (!id) return;
    requestedTemplate.set(undefined);
    if (page() === "settings") navigate(previousPage());
    templateDraft.set(undefined);
    templateGallery.set(id);
  });

  effect(() => {
    const origin = host.address()?.origin;
    if (origin !== captainOrigin) {
      captainOrigin = origin;
      openingCaptain = false;
      captain.set("");
      captainProblem.set(undefined);
    }
    const all = host.conversations();
    const hasGroups = all.some(
      (item) => item.kind === "group" && !item.archived,
    );
    if (
      host.state().status === "open" &&
      (page() === "captain" || !hasGroups) &&
      !captain()
    ) {
      untracked(() => {
        openCaptain();
      });
    }
  });

  // A group is selected whenever there are groups, the chat page having one to show. Save in
  // Scrollable Tiling once the reader closed every column: nothing is selected then (no group row
  // is marked), and a strip that starts afresh selects on its own.
  effect(() => {
    if (conversation() || (tiling() && tiles().empty)) return;
    const first = host
      .conversations()
      .find((item) => item.kind === "group" && !item.archived);
    if (first) conversation.set(first.id);
  });

  function showCaptainInTiling() {
    openCaptain();
    phoneChatOpen.set(true);
    if (page() !== "chat") navigate("chat");
    captainWanted.set(true);
  }

  // Captain reached any other way (a link, a restored location, leaving the phone layout) opens
  // its column too.
  effect(() => {
    if (tiling() && page() === "captain") untracked(showCaptainInTiling);
  });

  // A Captain column kept from the last visit needs Captain's conversation.
  effect(() => {
    if (
      tiling() &&
      tiles().captainOpen &&
      host.state().status === "open" &&
      !resolvedCaptainId()
    ) {
      untracked(openCaptain);
    }
  });

  function navigate(next: Page) {
    if (next === "captain" && tiling()) {
      showCaptainInTiling();
      return;
    }
    pluginsIntent.set(undefined);
    if (next !== "routines") routineTarget.set(undefined);
    if (next === "settings" && page() !== "settings") {
      previousPage.set(page());
    }
    // Sidebar and phone tabs open Tasks with no id, so drop the last one.
    if (next === "tasks") focusedTask.set("");
    page.set(next);
    link(next, next === "chat" ? conversation() || undefined : undefined);
  }

  function openRoutines(target?: RoutineDeepLink) {
    pluginsIntent.set(undefined);
    routineTarget.set(target);
    page.set("routines");
    if (target?.routineId) {
      linkAutomation(target.routineId, target.runId);
    } else {
      link("routines");
    }
  }

  function openSettings(section: SettingsSectionId = "appearance") {
    pluginsIntent.set(undefined);
    if (page() !== "settings") previousPage.set(page());
    settingsSection.set(section);
    page.set("settings");
    link("settings");
  }

  function closeTemplateGallery() {
    templateGallery.set(undefined);
    templateDraft.set(undefined);
  }

  async function chatWith(agent: AgentView) {
    const id = await openAgentChat(host, agent);
    if (id) selectConversation(id);
  }

  function openPluginAgent(pluginName: string, agent: PluginBundledAgentView) {
    templateDraft.set(pluginBundledAgentDraft(pluginName, agent));
    templateGallery.set("");
  }

  function openPlugins(intent?: {
    scene?: "local" | "market";
    plugin?: string;
    returnToNewAgent?: boolean;
  }) {
    navigate("plugins");
    pluginsIntent.set(intent);
  }

  /** The market's "back to new agent": settings opens on the agents section, form up. */
  function returnToNewAgent() {
    pluginsIntent.set(undefined);
    newAgentIntent.update((count) => count + 1);
    openSettings("agents");
  }

  function leaveArchived(id: string) {
    if (conversation() !== id) return;
    const live = (other: string) =>
      host
        .conversations()
        .some(
          (item) =>
            item.id === other && item.kind === "group" && !item.archived,
        );
    let back: string | undefined;
    while (back === undefined && previous.length) {
      const other = previous.pop()!;
      if (other !== id && live(other)) back = other;
    }
    if (back) {
      selectConversation(back);
      return;
    }
    conversation.set("");
    if (page() === "chat") link("chat");
  }

  /** Shows a group (or Captain); `reveal` false for a pick made inside the tiling strip itself. */
  function selectConversation(
    id: string,
    focus?: { messageId?: string; seq?: number; cardKey?: string },
    reveal = true,
  ) {
    dockedTask.set("");
    if (focus) {
      chatFocusToken += 1;
      chatFocus.set({ conversationId: id, ...focus, token: chatFocusToken });
    } else {
      chatFocus.set(undefined);
    }
    // No id selects nothing (the tiling strip closed down to no column): Captain's conversation
    // is not it, though its id may not be known yet.
    const isCaptain =
      Boolean(id) &&
      (id === resolvedCaptainId() || host.conversation(id)?.kind === "captain");
    if (isCaptain && tiling()) {
      showCaptainInTiling();
      return;
    }
    if (isCaptain) {
      phoneChatOpen.set(true);
      page.set("captain");
      link("captain");
      return;
    }
    rememberPlace("group", id);
    if (conversation() && conversation() !== id) {
      previous.push(conversation());
    }
    conversation.set(id);
    phoneChatOpen.set(true);
    page.set("chat");
    link("chat", id);
    if (reveal) selectRequest.update((count) => count + 1);
  }

  function openTaskInChat(conversationId: string | null, taskId: string) {
    rememberPlace("task", taskId);
    if (conversationId) conversation.set(conversationId);
    dockedTask.set(taskId);
    phoneChatOpen.set(true);
    page.set("chat");
    link("chat", conversation() || undefined);
    selectRequest.update((count) => count + 1);
  }

  function openTaskSource(source: TaskSourceView) {
    selectConversation(
      source.conversationId,
      source.kind === "conversation"
        ? undefined
        : {
            messageId: source.messageId,
            seq: source.seq,
            cardKey:
              source.kind === "card" ? `card:${source.messageId}` : undefined,
          },
    );
  }

  function selectPhoneTab(tab: PhoneTabId) {
    if (tab === "chat") {
      phoneChatOpen.set(false);
      navigate("chat");
      return;
    }
    navigate(tab);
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
    } else {
      focusedTask.set("");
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
    else void chatWith(agent);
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
        openTaskPage();
        break;
      case "new-task":
        createTaskDraft.set({ title: "" });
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
        newGroup.set(true);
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

  const workspacePage = () => (page() === "settings" ? previousPage() : page());
  /**
   * While Captain's column holds the strip's focus the sidebar shows Captain as the current page,
   * so by its own rules it marks no group row.
   */
  const sidebarPage = (): Page =>
    tiling() && workspacePage() === "chat" && tiles().captainFocused
      ? "captain"
      : workspacePage();

  const activeChatConversation = () =>
    workspacePage() === "captain"
      ? resolvedCaptainId()
      : conversation() || resolvedCaptainId();

  const isMoreSubpageOf = (p: Page) =>
    p === "routines" || p === "plugins" || p === "market" || p === "usage";

  const showPhoneChatDetail = () =>
    isPhone() &&
    ((workspacePage() === "chat" && phoneChatOpen()) ||
      workspacePage() === "captain");
  const showingTiles = () =>
    tiling() &&
    (isPhone()
      ? page() !== "settings" && showPhoneChatDetail()
      : page() === "chat");
  const isPhoneMoreSubpage = () =>
    isPhone() && isMoreSubpageOf(workspacePage());
  const activeMoreSubpage = createLeavingSnapshot(() =>
    isMoreSubpageOf(workspacePage()) ? workspacePage() : undefined,
  );
  const sidebarScrubShiftX = 28;
  const sidebarScrubScaleXDelta = 0.04;
  const sidebarScrubOpacityDelta = 0.12;
  const sidebarBackEndFallbackMs = 32;

  const sidebarPreview = createMotion();
  const sidebarPreviewActive = signal(false);
  let sidebarScrubSnap: {
    tx: number;
    scaleX: number;
    opacity: number;
  } | null = null;
  let sidebarCancelRuns = 0;
  let sidebarBackEndTimer: ReturnType<typeof setTimeout> | undefined;
  const clearSidebarBackEndTimer = () => {
    if (sidebarBackEndTimer !== undefined) {
      clearTimeout(sidebarBackEndTimer);
      sidebarBackEndTimer = undefined;
    }
  };
  cleanup(() => {
    ++sidebarCancelRuns;
    clearSidebarBackEndTimer();
    void sidebarPreview.stop();
  });

  const cancelSidebarPreview = () => {
    const snap = sidebarScrubSnap;
    if (!snap) return;
    sidebarScrubSnap = null;
    const run = ++sidebarCancelRuns;
    if (reduceMotion()) {
      sidebarPreview.reset();
      sidebarPreviewActive.set(false);
      return;
    }
    void sidebarPreview
      .play({
        keyframes: {
          translateX: [snap.tx, 0],
          scaleX: [snap.scaleX, 1],
          opacity: [snap.opacity, 1],
        },
        duration: motion.dialogOut.window,
        easing: motion.open,
      })
      .then(() => {
        if (run === sidebarCancelRuns) sidebarPreviewActive.set(false);
      });
  };

  registerBackHandler({
    priority: "drawer",
    enabled: () => responsive().narrowLeftSidebar && narrowSidebarExpanded(),
    onBack: () => {
      clearSidebarBackEndTimer();
      ++sidebarCancelRuns;
      sidebarScrubSnap = null;
      sidebarPreview.reset();
      sidebarPreviewActive.set(false);
      prepareSidebarCollapseLayout(true);
      narrowSidebarExpanded.set(false);
      return true;
    },
    onProgress: (event) => {
      clearSidebarBackEndTimer();
      if (reduceMotion()) return;
      if (event.phase === "start" || event.phase === "move") {
        ++sidebarCancelRuns;
        void sidebarPreview.stop();
        const p = Number.isFinite(event.progress)
          ? Math.max(0, Math.min(1, event.progress))
          : 0;
        const tx = -Math.round(sidebarScrubShiftX * p);
        const scaleX = 1 - sidebarScrubScaleXDelta * p;
        const opacity = 1 - sidebarScrubOpacityDelta * p;
        sidebarScrubSnap = { tx, scaleX, opacity };
        sidebarPreview.translateX.set(tx);
        sidebarPreview.scaleX.set(scaleX);
        sidebarPreview.opacity.set(opacity);
        sidebarPreviewActive.set(true);
      } else if (event.phase === "cancel") {
        cancelSidebarPreview();
      } else if (event.phase === "end") {
        sidebarBackEndTimer = setTimeout(() => {
          sidebarBackEndTimer = undefined;
          cancelSidebarPreview();
        }, sidebarBackEndFallbackMs);
      }
    },
  });
  registerBackHandler({
    priority: "navigation",
    enabled: () =>
      page() !== "settings" &&
      !showPhoneChatDetail() &&
      !isPhoneMoreSubpage() &&
      page() !== "chat",
    onBack: () => {
      phoneChatOpen.set(false);
      navigate("chat");
      return true;
    },
  });
  registerBackHandler({
    priority: "root",
    onBack: () => {
      exitAppOnBack();
      return true;
    },
  });
  const pendingCount = () => inboxItemsFromHost(host).length;

  const backToPhoneChats = () => {
    phoneChatOpen.set(false);
    navigate("chat");
  };

  const renderChatPage = () => (
    <NextChatPage
      conversationId={activeChatConversation()}
      chatWidth={props.chatWidth}
      dockedTaskId={dockedTask()}
      focusMessage={chatFocus()}
      phone={isPhone()}
      onBack={isPhone() ? backToPhoneChats : undefined}
      captainMode={
        workspacePage() === "captain" ||
        (!conversation() && Boolean(resolvedCaptainId()))
      }
      captainProblem={
        workspacePage() === "captain" ? captainProblem() : undefined
      }
      onRetryCaptain={() => openCaptain()}
      onDockedTaskChange={dockedTask.set}
      onNavigateCaptain={() => {
        phoneChatOpen.set(true);
        navigate("captain");
      }}
      onNewConversation={() => newGroup.set(true)}
      onPending={openPending}
      onOpenRoutines={openRoutines}
    />
  );

  const renderTiling = () => (
    <NextTilingWorkspace
      selectedConversation={conversation()}
      chatWidth={props.chatWidth}
      phone={isPhone()}
      onBack={isPhone() ? backToPhoneChats : undefined}
      dockedTaskId={dockedTask()}
      focusMessage={chatFocus()}
      captainId={resolvedCaptainId() || undefined}
      captainProblem={captainProblem()}
      onRetryCaptain={() => openCaptain()}
      captainWanted={captainWanted()}
      onCaptainShown={() => captainWanted.set(false)}
      selectRequest={selectRequest()}
      onSelectConversation={(id) => selectConversation(id, undefined, false)}
      onTilesChange={tiles.set}
      onDockedTaskChange={dockedTask.set}
      onNewConversation={() => newGroup.set(true)}
      onPending={openPending}
      onOpenRoutines={openRoutines}
    />
  );

  const renderSubpageContent = (target: () => Page | undefined) => (
    <>
      <If when={target() === "routines"}>
        <AutomationsPage
          initialTarget={routineTarget()}
          onConsumeTarget={() => routineTarget.set(undefined)}
        />
      </If>
      <If when={target() === "plugins"}>
        <View style={{ ...grow, backgroundColor: c().canvas }}>
          <PluginsPage
            mode="local"
            onSettings={() => openSettings("plugins")}
            onOpenMarket={() => navigate("market")}
            initialPlugin={pluginsIntent()?.plugin}
            onReturnToNewAgent={
              pluginsIntent()?.returnToNewAgent ? returnToNewAgent : undefined
            }
            onImportAgent={openPluginAgent}
          />
        </View>
      </If>
      <If when={target() === "market"}>
        <View style={{ ...grow, backgroundColor: c().canvas }}>
          <PluginsPage
            mode="market"
            onSettings={() => openSettings("plugins")}
            onOpenInstalled={(name) => {
              pluginsIntent.set({ scene: "local", plugin: name });
              navigate("plugins");
            }}
            onImportAgent={openPluginAgent}
          />
        </View>
      </If>
      <If when={target() === "usage"}>
        <View style={{ ...grow, backgroundColor: c().canvas }}>
          <UsagePage onOpenModelServices={() => openSettings("models")} />
        </View>
      </If>
    </>
  );

  const nativeIosTabBar = useNativePhoneTabBar();

  const renderPhoneTabShell = (content: () => JSX.Element) =>
    nativeIosTabBar ? (
      <View style={{ ...grow, minHeight: 0 }}>{content()}</View>
    ) : (
      <View style={{ ...grow, minHeight: 0 }}>
        <View style={{ ...grow, minHeight: 0 }}>{content()}</View>
        <If when={!keyboardShown()}>
          <NextPhoneTabBar
            page={workspacePage()}
            pendingCount={pendingCount()}
            onSelect={selectPhoneTab}
          />
        </If>
      </View>
    );

  const renderPhoneMoreSubpage = () => (
    <View style={{ ...grow, minHeight: 0, backgroundColor: c().canvas }}>
      <View
        testID="next-phone-subpage-bar"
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
          testID="next-phone-subpage-back"
          role="button"
          focusable
          accessibilityLabel={text("back")}
          onPress={() => navigate("more")}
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
            {text("more")}
          </NextText>
        </View>
      </View>
      <View style={{ ...grow, minHeight: 0 }}>
        {renderSubpageContent(activeMoreSubpage)}
      </View>
    </View>
  );

  const renderMainWorkspace = () => (
    <View style={{ ...grow, minHeight: 0, position: "relative" }}>
      <If when={isPhone()}>
        <If when={workspacePage() === "chat" || workspacePage() === "captain"}>
          <PushStack
            testID="next-phone-chat-stack"
            open={showPhoneChatDetail()}
            animated
            backPriority="navigation"
            backEnabled={page() !== "settings"}
            onBack={() => {
              phoneChatOpen.set(false);
              if (page() !== "chat") navigate("chat");
            }}
            base={() =>
              renderPhoneTabShell(() => (
                <NextPhoneChatList
                  onOpenCaptain={() => {
                    phoneChatOpen.set(true);
                    navigate("captain");
                  }}
                  onSelectConversation={selectConversation}
                  onCreateGroup={() => newGroup.set(true)}
                  onSearch={() => searching.set(true)}
                />
              ))
            }
            pushed={() => (
              <If when={tiling()} else={renderChatPage()}>
                {renderTiling()}
              </If>
            )}
          />
        </If>

        <If
          when={workspacePage() === "more" || isMoreSubpageOf(workspacePage())}
        >
          <PushStack
            testID="next-phone-more-stack"
            open={isPhoneMoreSubpage()}
            animated
            backPriority="navigation"
            backEnabled={page() !== "settings"}
            onBack={() => navigate("more")}
            base={() =>
              renderPhoneTabShell(() => (
                <NextPhoneMorePage onNavigate={navigate} />
              ))
            }
            pushed={renderPhoneMoreSubpage}
          />
        </If>

        <If when={workspacePage() === "pending"}>
          {renderPhoneTabShell(() => (
            <NextInboxPage
              initialFocus={focusedInbox()}
              onOpenTaskInChat={openTaskInChat}
              onOpenConversation={selectConversation}
              onOpenTaskPage={openTaskPage}
              onOpenRoutines={openRoutines}
            />
          ))}
        </If>

        <If when={workspacePage() === "tasks"}>
          {renderPhoneTabShell(() => (
            <NextTasksPage
              initialTaskId={focusedTask()}
              createTaskDraft={createTaskDraft()}
              conversationId={conversation()}
              onOpenTaskInChat={openTaskInChat}
              onDetailClosed={() => focusedTask.set("")}
            />
          ))}
        </If>

        <If when={nativeIosTabBar}>
          <NextPhoneTabBar
            page={workspacePage()}
            pendingCount={pendingCount()}
            hidden={keyboardShown() || page() === "settings"}
            onSelect={selectPhoneTab}
          />
        </If>
      </If>

      <If when={!isPhone()}>
        <View
          style={{
            ...row,
            ...grow,
            alignItems: "stretch",
            minHeight: 0,
          }}
        >
          <Palette.Provider value={() => materialPalette(c())}>
            <NextSidebar
              page={sidebarPage()}
              selectedConversation={conversation()}
              collapsed={responsive().sidebarCollapsed}
              previewStyle={
                sidebarPreviewActive()
                  ? { transformOrigin: "left center", ...sidebarPreview.style }
                  : undefined
              }
              onToggleCollapse={toggleSidebar}
              onNavigate={navigate}
              onSelectConversation={selectConversation}
              onArchived={leaveArchived}
              onCreateGroup={() => newGroup.set(true)}
              onSearch={() => searching.set(true)}
              onSwitchHost={props.onSwitchHost}
              onAddHost={props.onConnect}
              onManageHosts={() => openSettings("hosts")}
            />
          </Palette.Provider>

          <If
            when={workspacePage() === "chat" || workspacePage() === "captain"}
          >
            <If
              when={tiling() && workspacePage() === "chat"}
              else={renderChatPage()}
            >
              {renderTiling()}
            </If>
          </If>
          <If when={workspacePage() === "pending"}>
            <NextInboxPage
              initialFocus={focusedInbox()}
              onOpenTaskInChat={openTaskInChat}
              onOpenConversation={selectConversation}
              onOpenTaskPage={openTaskPage}
              onOpenRoutines={openRoutines}
            />
          </If>
          <If when={workspacePage() === "tasks"}>
            <NextTasksPage
              initialTaskId={focusedTask()}
              createTaskDraft={createTaskDraft()}
              conversationId={conversation()}
              onOpenTaskInChat={openTaskInChat}
              onDetailClosed={() => focusedTask.set("")}
            />
          </If>
          {renderSubpageContent(workspacePage)}
        </View>
      </If>
    </View>
  );

  const content = () => (
    <NextEditorSkinScope>
      <View
        testID="next-workspace"
        style={{
          ...grow,
          backgroundColor: desktopWindow ? undefined : c().canvas,
        }}
      >
        <If when={desktopWindow && (isPhone() || page() === "settings")}>
          <WindowBar column={isPhone() ? undefined : nextSettingsColumn(c())} />
        </If>
        <If when={host.disconnected()}>
          <NextReconnectingBanner
            onReconnect={() =>
              host.paused() ? host.retry() : host.reconnect()
            }
            onConnect={props.onConnect}
            topOffset={desktopWindow ? control.touch + space[8] : space[8]}
          />
        </If>

        {/* The native phone stacks clip to their pages. Keep the page ground
            outside them, with the tablet's individual panes painting over it. */}
        <StatusBarBackground
          testID="next-status-bar"
          left
          right
          color={
            page() === "tasks" || showingTiles()
              ? nextElevation(c()).recessed
              : c().canvas
          }
        />
        <PushStack
          testID="next-settings-stack"
          clip={isPhone() || !androidStatusBarHeight()}
          open={page() === "settings"}
          animated={isPhone()}
          native={isPhone()}
          clear={!isPhone()}
          backPriority="navigation"
          onBack={() => navigate(previousPage())}
          base={renderMainWorkspace}
          pushed={() => (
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
              scrollableTiling={props.scrollableTiling}
              onScrollableTiling={props.onScrollableTiling}
              onFonts={props.onFonts}
              uiVersion={props.uiVersion}
              onUiVersion={props.onUiVersion}
              iconVariant={props.iconVariant ?? iconVariantPreference()}
              onIconVariant={props.onIconVariant ?? setActiveIconVariant}
              notifications={props.notifications}
              onConnect={props.onConnect}
              onSwitchHost={props.onSwitchHost}
              onNavigatePlugins={() => navigate("plugins")}
              onNavigateMarket={() => navigate("market")}
              onOpenMarketFromAgent={() =>
                openPlugins({ scene: "market", returnToNewAgent: true })
              }
              newAgentIntent={newAgentIntent}
              onBack={() => navigate(previousPage())}
            />
          )}
        />

        <If when={!props.updateNoticeManaged}>
          <NextClientUpdateNotice />
        </If>

        <If when={searching()}>
          <NextSearchPalette
            onClose={() => searching.set(false)}
            onGroup={selectConversation}
            onTask={openTaskPage}
            onMessage={(conversationId, seq) =>
              selectConversation(conversationId, { seq })
            }
            onAgent={openAgent}
            onArtifact={previewArtifact.set}
            onAction={runAction}
            onCreateTask={(title) => {
              createTaskDraft.set({ title });
              openTaskPage();
            }}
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
        <If when={templateGallery() !== undefined}>
          <NextTemplateGallery
            initialId={templateGallery() || undefined}
            initialDraft={templateDraft()}
            onClose={closeTemplateGallery}
            onCreated={(agent) => {
              closeTemplateGallery();
              void chatWith(agent);
            }}
            onModelServices={() => {
              closeTemplateGallery();
              openSettings("models");
            }}
            onOpenMarket={() => {
              closeTemplateGallery();
              openPlugins({ scene: "market" });
            }}
            onOpenPlugins={(plugin) => {
              closeTemplateGallery();
              openPlugins({ scene: "local", plugin });
            }}
          />
        </If>

        <NextTaskRunConfirm />
      </View>
    </NextEditorSkinScope>
  );
  return (
    <TaskSourceNavigation.Provider value={openTaskSource}>
      {content()}
    </TaskSourceNavigation.Provider>
  );
}
