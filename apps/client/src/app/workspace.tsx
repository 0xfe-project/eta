import type {
  AgentView,
  ArtifactView,
  PluginBundledAgentView,
  ProvidersView,
  TaskSourceView,
} from "@eta/client-contracts";
import type { ViewRef } from "nsh";
import type { Layout } from "../components";
import type { MotionFrom } from "../components/motion";
import type { Flavor, PaletteId } from "../components/palettes";
import type { Page } from "../navigation/routes";
import type { ActionId } from "../navigation/search/model";
import type { MessageAnchor } from "../pages/chat/history-window";
import type {
  OnboardingFlow,
  OnboardingStep,
} from "../pages/onboarding/record";
import type { PluginsTab } from "../pages/plugins/plugins";
import type { ChatWidth, Theme } from "../pages/settings/appearance";
import type { SettingsSection } from "../pages/settings/overview";
import type { HostAddress } from "../services/host";
import type { UiVersion } from "../shared/appearance-types";
import type { ImportedBotDraft } from "../shared/templates/local-import";
import {
  cleanup,
  effect,
  keymap,
  platform,
  signal,
  untracked,
  UrlScheme,
  View,
  windowSize,
} from "nsh";
import { captainApi } from "../api/domains/captain";
import { useSubmit } from "../api/use-submit";
import {
  colors,
  fill,
  grow,
  keyboardShown,
  Palette,
  row,
  sizes,
} from "../components";
import { useModels } from "../components/model-select";
import { fadeIn, motion, passing, pushed } from "../components/motion";
import { SystemNotifications } from "../components/system-notifications";
import { control } from "../components/tokens";
import { desktopWindow, materialPalette } from "../desktop/material";
import { WindowBar } from "../desktop/window";
import { ChatList } from "../navigation/chat-list";
import {
  link,
  linkAutomation,
  workspaceLocation,
} from "../navigation/location";
import { PhoneNavigation } from "../navigation/phone-tabs";
import { SearchPalette } from "../navigation/search/palette";
import { rememberPlace } from "../navigation/search/recent";
import { DesktopSidebar } from "../navigation/sidebar";
import { TabletRail } from "../navigation/tablet-rail";
import { ArtifactPreview } from "../pages/chat/artifacts/preview";
import { Conversation } from "../pages/chat/conversation";
import { ConversationEmpty } from "../pages/chat/conversation-empty";
import { anchorAt } from "../pages/chat/history-window";
import { Pending } from "../pages/chat/pending";
import { ReconnectingBanner } from "../pages/connection/reconnecting-banner";
import { More } from "../pages/more";
import { NewConversation } from "../pages/new-conversation";
import { Onboard } from "../pages/onboarding";
import { PhoneHostSetup } from "../pages/onboarding/phone-host-setup";
import {
  fullOnboarding,
  onboardingSteps,
  readOnboarded,
  saveOnboarded,
} from "../pages/onboarding/record";
import { Plugins } from "../pages/plugins/plugins";
import { Routines } from "../pages/routines/routines";
import { settingsColumn } from "../pages/settings/navigation";
import { Settings } from "../pages/settings/settings";
import { NewTask } from "../pages/tasks/new-task";
import { TaskRunConfirm } from "../pages/tasks/run-confirm";
import { TaskDetail } from "../pages/tasks/task-detail";
import { TaskWorkspace } from "../pages/tasks/task-workspace";
import { TemplateGallery } from "../pages/templates/gallery";
import { UsagePage } from "../pages/usage/usage-page";
import { follow, useHost } from "../services/host";
import { chatMaxWidth } from "../shared/appearance-types";
import { exitAppOnBack, registerBackHandler } from "../shared/back-handler";
import { TaskSourceNavigation } from "../shared/task-source";
import { openAgentChat } from "../shared/templates/agent-chat";
import { pluginBundledAgentDraft } from "../shared/templates/gallery-helpers";
import { requestedTemplate } from "../shared/templates/link";
import { StatusBarBackground } from "./status-bar-background";
import { showsPhoneHostSetup } from "./workspace-gate";

/** The conversation list on a tablet narrower than 960. */
const narrowListWidth = 280;
/** What covers the workspace's own panes: a task opened over a page, Settings over all of it. */
const paneOrder = { task: 10, settings: 30 } as const;

export function Workspace(props: {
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
  uiVersion?: UiVersion;
  onUiVersion?: (version: UiVersion) => void;
  /** Whether eta tells the user what waits, and how to change that. */
  notifications?: {
    enabled: () => boolean;
    changeEnabled: (on: boolean) => void;
  };
  onConnect: () => void;
  onSwitchHost?: (address: HostAddress) => void;
  /** Host origin whose phone setup gate was dismissed by the parent app (survives Connection round-trips). */
  phoneSetupDismissedFor?: string;
  onDismissPhoneSetup?: (origin: string) => void;
  /** When true, the parent App hosts the onboarding modal across UI versions. */
  onboardingManaged?: boolean;
}) {
  const host = useHost();
  const c = colors();
  const start = workspaceLocation();
  const page = signal<Page>(
    start.page === "settings" || start.page === "onboard" ? "chat" : start.page,
  );
  const conversation = signal(start.conversation);
  const captain = signal("");
  const mobileOpen = signal(Boolean(start.conversation));
  const collapsed = signal(false);
  /** A tablet's group list folded away, so the conversation takes the width. */
  const listFolded = signal(false);
  const listHidden = () => props.layout === "tablet" && listFolded();
  // The button that folds the list and the one that brings it back are two views: the one pressed
  // is gone once the list changes, so the other takes the focus, as the desktop toggle does.
  let focusListToggle = false;
  function toggleList() {
    focusListToggle = true;
    listFolded.set(!listFolded());
  }
  function attachListToggle(node: ViewRef | null) {
    if (!node || !focusListToggle) return;
    focusListToggle = false;
    node.focus();
  }
  const desktopRail = () => props.layout === "desktop" && collapsed();
  const narrowChat = () => desktopRail() && props.chatWidth === "standard";
  const settings = signal<SettingsSection | undefined>(start.settings);
  const settingsAgent = signal<string | undefined>(undefined);
  const conversationWidth = () =>
    chatMaxWidth(props.chatWidth, { narrow: narrowChat() });
  const routineId = signal(start.routineId ?? "");
  /** The run Routines opens its report at, from a link to it (Pending's "Open run"). */
  const routineRun = signal(start.runId ?? "");
  const task = signal("");
  const phone = () => props.layout === "phone";
  // On a phone a page pushed in (a conversation over the chat list, a task, Settings) comes in
  // over the page it opened from and goes back off it: both are drawn while it moves. A page of
  // More or Routines, which takes the place of the one before, fades in from the trailing edge,
  // and the one before, coming back, from the leading edge. Tab changes and the larger layouts
  // change at once, as before.
  const pane = passing();
  function step(from: MotionFrom) {
    if (phone()) void pane.play(fadeIn(from, motion.pageIn), true);
  }
  const chatPush = pushed();
  const taskPush = pushed();
  const settingsPush = pushed();
  /** The task going back off the page it opened from, drawn while it goes. */
  let leavingTask = "";
  /** A task changed in the layer it opened in: it comes in over the page under it, or another
   * takes its place. On the Tasks page the page itself does the same. */
  const taskLayer = () =>
    page() !== "tasks" && (phone() || page() === "pending");
  const taskCovers = () => Boolean(task() && taskLayer());
  const taskBackStack: string[] = [];
  function openTask(id: string) {
    rememberPlace("task", id);
    taskBackStack.length = 0;
    const was = task();
    task.set(id);
    if (!id || !taskLayer()) taskPush.settle();
    else if (!was) void taskPush.enter();
    else if (was !== id) taskPush.swap("end");
  }
  function openRelatedTask(id: string) {
    if (id === task()) return;
    if (task()) taskBackStack.push(task());
    task.set(id);
    if (taskLayer()) taskPush.swap("end");
  }
  function closeTask() {
    const was = task();
    const next = taskBackStack.pop() ?? "";
    task.set(next);
    if (!taskLayer()) return;
    if (next) taskPush.swap("start");
    else if (was) {
      leavingTask = was;
      void taskPush.leave();
    }
  }
  /** On a phone, the conversation comes in over the chat list or goes back off it. */
  let leavingChat = "";
  function showConversation(shown: boolean) {
    if (!shown) leavingChat = conversation();
    if (phone() && shown !== mobileOpen())
      void (shown ? chatPush.enter() : chatPush.leave());
    mobileOpen.set(shown);
  }
  const newGroup = signal(false);
  /** Where the Plugins page should open (tab, specific plugin, or return path). */
  const pluginsIntent = signal<
    | { tab?: PluginsTab; plugin?: string; returnToNewAgent?: boolean }
    | undefined
  >(undefined);
  /** The template gallery, open on a template id ("" for none in particular). */
  const templateGallery = signal<string | undefined>(undefined);
  /** A pre-loaded draft (e.g. a plugin-bundled agent) to open the template gallery on. */
  const templateDraft = signal<ImportedBotDraft | undefined>(undefined);
  function closeTemplateGallery() {
    templateGallery.set(undefined);
    templateDraft.set(undefined);
  }
  function openPluginAgent(pluginName: string, agent: PluginBundledAgentView) {
    templateDraft.set(pluginBundledAgentDraft(pluginName, agent));
    templateGallery.set("");
  }
  // A template link (`eta://template?id=…`, `?template=…`) opens the gallery on it.
  effect(() => {
    const id = requestedTemplate();
    if (!id) return;
    requestedTemplate.set(undefined);
    // An agent is made in Settings › Agents now: a link gets out of Settings first.
    const section = settings();
    if (section) closeSettings(section);
    templateDraft.set(undefined);
    templateGallery.set(id);
  });
  const newTask = signal(false);
  /** The title a new task starts with, when the search palette made it from its query. */
  const newTaskTitle = signal<string | undefined>(undefined);
  const searching = signal(false);
  /** An artifact the search palette opened, over the page it opened on. */
  const artifactShown = signal<ArtifactView | undefined>(undefined);
  // ⌘K / Ctrl+K opens the search palette from anywhere, an input or the composer included, and
  // closes it again.
  keymap.bind("mod+k", () => searching.set(!searching()), { when: "always" });
  function openSearchedTask(id: string) {
    navigate("tasks");
    openTask(id);
  }
  /** An agent's group: the one it was active in last, else a new chat of its own. */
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
    if (group) open(group.id);
    else void chatWith(agent);
  }
  function runAction(id: ActionId) {
    switch (id) {
      case "new-task":
        newTaskTitle.set(undefined);
        newTask.set(true);
        break;
      case "new-group":
        newGroup.set(true);
        break;
      case "switch-host":
        showSettings("Hosts");
        break;
      case "settings":
        showSettings();
        break;
      case "appearance":
        showSettings("Appearance");
        break;
      case "machines":
        showSettings("Machines");
        break;
    }
  }
  /** The onboarding when it is open: the steps it asks, and whether it opens on the welcome. */
  const availableSteps = () =>
    onboardingSteps.filter(
      (step) =>
        step !== "appearance" ||
        (!phone() && Boolean(props.uiVersion && props.onUiVersion)),
    );
  const setup = signal<OnboardingFlow | undefined>(
    !props.onboardingManaged && start.page === "onboard"
      ? { ...fullOnboarding, steps: availableSteps() }
      : undefined,
  );
  /** The onboarding steps this device has been through; null until read. */
  const onboarded = signal<OnboardingStep[] | undefined | null>(null);
  if (!props.onboardingManaged) void readOnboarded().then(onboarded.set);
  let checkedSetup = false;
  /** Leaves the onboarding, finished or skipped: it does not open by itself again. */
  function leaveSetup() {
    saveOnboarded();
    setup.set(undefined);
    link("chat");
  }
  const models = useModels();
  const phoneTabs = () => phone() && !keyboardShown();
  const localDismissedPhoneSetup = signal<string | undefined>(undefined);
  effect(() => {
    if (props.onDismissPhoneSetup) return;
    const origin = host.address()?.origin ?? "";
    const dismissed = untracked(localDismissedPhoneSetup);
    if (dismissed !== undefined && dismissed !== origin) {
      localDismissedPhoneSetup.set(undefined);
    }
  });
  const dismissedPhoneSetupFor = () =>
    props.onDismissPhoneSetup
      ? props.phoneSetupDismissedFor
      : localDismissedPhoneSetup();
  const waitingForHost = () =>
    showsPhoneHostSetup({
      phone: phone(),
      startPage: start.page,
      hostOpen: host.state().status === "open",
      providersLoaded: Boolean(host.section("providers", "config")),
      agentsLoaded: Boolean(host.state().targets.agents),
      agentCount: host.people().length,
      hasGroupConversation: host
        .conversations()
        .some((item) => item.kind === "group"),
      hostOrigin: host.address()?.origin,
      dismissedForOrigin: dismissedPhoneSetupFor(),
    });
  follow(() => "agents");
  follow(() => "conversations");
  follow(() => "projects");
  follow(() => "inbox");
  follow(() => "tasks");
  follow(() => "captain");
  follow(() => "providers");
  follow(() => (host.can("llm.refresh") ? "llm" : undefined));
  follow(() => "plugins");
  if (platform.os === "web")
    cleanup(
      UrlScheme.on("change", () => {
        const next = workspaceLocation();
        page.set(
          next.page === "settings" || next.page === "onboard"
            ? "chat"
            : next.page,
        );
        if (!props.onboardingManaged)
          setup.set(
            next.page === "onboard"
              ? { ...fullOnboarding, steps: availableSteps() }
              : undefined,
          );
        settings.set(next.settings);
        conversation.set(next.conversation);
        if (next.page === "routines") {
          routineId.set(next.routineId ?? "");
          routineRun.set(next.runId ?? "");
        }
        showConversation(Boolean(next.conversation));
      }),
    );
  // Unified Android/HarmonyOS LIFO back stack (overlay > drawer > detail > navigation > root).
  // Within each tier, newer registrations run first: Settings pops before pushed Task, and
  // phone conversation pops before standalone onboarding.
  registerBackHandler({
    priority: "drawer",
    enabled: taskCovers,
    onBack: () => {
      closeTask();
      return true;
    },
  });
  registerBackHandler({
    priority: "drawer",
    enabled: () => Boolean(settings()),
    onBack: () => {
      const current = settings();
      if (!current) return false;
      closeSettings(current);
      return true;
    },
  });
  registerBackHandler({
    priority: "navigation",
    enabled: () => !props.onboardingManaged && Boolean(setup()),
    onBack: () => {
      leaveSetup();
      return true;
    },
  });
  registerBackHandler({
    priority: "navigation",
    enabled: () => phone() && page() === "chat" && mobileOpen(),
    onBack: () => {
      back();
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
  // The groups opened before this one, newest last: archiving the open group goes back to them.
  const previous: string[] = [];
  function open(id: string) {
    rememberPlace("group", id);
    openTask("");
    settings.set(undefined);
    settingsPush.settle();
    page.set("chat");
    if (conversation() && conversation() !== id) previous.push(conversation());
    conversation.set(id);
    showConversation(true);
    link("chat", id);
  }
  const anchor = signal<MessageAnchor | undefined>(undefined);
  function openMessage(conversationId: string, seq: number) {
    open(conversationId);
    anchor.set(anchorAt(conversationId, seq));
  }
  function openTaskSource(source: TaskSourceView) {
    if (source.kind === "conversation") {
      anchor.set(undefined);
      open(source.conversationId);
    } else {
      openMessage(source.conversationId, source.seq);
    }
  }
  function back() {
    showConversation(false);
    link("chat");
  }
  /** The section Settings goes back off the page under it with. */
  let leavingSettings: SettingsSection = "Agents";
  function showSettings(section: SettingsSection = "Agents", agent?: string) {
    if (phone() && !settings()) void settingsPush.enter();
    settingsAgent.set(agent);
    settings.set(section);
    link("settings");
  }
  /** Settings closes the way its own close does, off the page under it. */
  function closeSettings(section: SettingsSection) {
    leavingSettings = section;
    settingsAgent.set(undefined);
    settings.set(undefined);
    if (phone() && page() === "chat" && !conversation()) {
      navigate("more");
    } else {
      link(page(), page() === "chat" ? conversation() : undefined);
    }
    if (phone()) void settingsPush.leave();
  }
  /** The chat of an agent just made from a template: a group of its own, opened. */
  async function chatWith(agent: AgentView) {
    const id = await openAgentChat(host, agent);
    if (id) open(id);
  }
  function openPlugins(intent?: {
    tab?: PluginsTab;
    plugin?: string;
    returnToNewAgent?: boolean;
  }) {
    navigate("plugins");
    pluginsIntent.set(intent);
  }
  function returnToNewAgent() {
    pluginsIntent.set(undefined);
    showSettings("Agents", "new");
  }
  /** Its error is why Captain's conversation did not open: shown in its pane, with Retry. */
  const direct = useSubmit(captainApi.mutations.direct, {
    errorPolicy: "inline",
  });
  function openCaptain() {
    if (captain() || !host.can("captain.direct")) return;
    void direct.run(
      {},
      { onSuccess: (result) => captain.set(result.conversationId) },
    );
  }
  function navigate(next: Page) {
    openTask("");
    if (next === "settings") {
      showSettings();
      return;
    }
    pluginsIntent.set(undefined);
    settings.set(undefined);
    settingsPush.settle();
    chatPush.settle();
    page.set(next);
    mobileOpen.set(false);
    link(next);
  }
  /** The item Pending selects on arrival (`pendingKey`), from a link to it. */
  const pendingFocus = signal("");
  function openPending(focus?: string) {
    pendingFocus.set(focus ?? "");
    navigate("pending");
  }
  function showRoutine(id?: string, run?: string) {
    routineId.set(id ?? "");
    routineRun.set(run ?? "");
    openTask("");
    pluginsIntent.set(undefined);
    settings.set(undefined);
    settingsPush.settle();
    chatPush.settle();
    page.set("routines");
    mobileOpen.set(false);
    if (id) linkAutomation(id, run);
    else link("routines");
    step("end");
  }
  const activeId = () => (page() === "captain" ? captain() : conversation());
  function leaveUnavailableChat() {
    const next = host
      .conversations()
      .find(
        (item) =>
          item.kind === "group" &&
          !item.archived &&
          item.id !== activeId() &&
          !host.state().missing[`conversations.${item.id}`],
      );
    if (!phone() && next) {
      open(next.id);
      return;
    }
    conversation.set("");
    navigate(phone() ? "chat" : "tasks");
  }
  /** A group archived from the sidebar: if it was open, the one opened before it, else the empty page. */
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
    if (back && !phone()) {
      open(back);
      return;
    }
    conversation.set("");
    if (!phone()) link("chat");
  }
  /** The conversation drawn: the open one, or on a phone the one going back off the list. */
  const shownChat = () =>
    page() === "chat" && phone() && !mobileOpen() && chatPush.leaving()
      ? leavingChat
      : activeId();
  const conversationVisible = () =>
    Boolean(shownChat()) &&
    (page() === "captain" || !phone() || mobileOpen() || chatPush.leaving());
  effect(() => {
    const providers = host.section<ProvidersView>("providers", "config");
    const record = onboarded();
    if (
      !props.onboardingManaged &&
      !checkedSetup &&
      record !== null &&
      providers &&
      host.state().targets.agents &&
      (!host.can("llm.refresh") || host.state().targets.llm) &&
      host.state().status === "open"
    ) {
      checkedSetup = true;
      const agentsSetUp =
        host.people().length > 0 ||
        host.conversations().some((item) => item.kind === "group");
      const steps = availableSteps();
      const missing: Record<OnboardingStep, boolean> = {
        appearance: !phone() && Boolean(props.uiVersion && props.onUiVersion),
        model: !models().length,
        agents: !agentsSetUp,
      };
      // A version that kept no record opened its onboarding only on a host without agents or
      // groups: a host that has them went through every step there is.
      const handled = record ?? (agentsSetUp ? onboardingSteps : []);
      const pending = steps.filter(
        (step) => !handled.includes(step) && missing[step],
      );
      if (start.page === "chat" && !phone() && pending.length)
        setup.set({
          steps: pending,
          welcome: pending.length === steps.length,
        });
    }
    const all = host.conversations();
    if (
      conversation() &&
      host.state().targets.conversations &&
      !all.some((item) => item.id === conversation())
    ) {
      const next = phone()
        ? undefined
        : all.find(
            (item) =>
              item.kind === "group" &&
              !item.archived &&
              !host.state().missing[`conversations.${item.id}`],
          );
      conversation.set(next?.id ?? "");
      if (phone()) showConversation(false);
      if (!settings() && page() === "chat") link("chat", next?.id || undefined);
    }
    if (!phone() && !conversation()) {
      const first = all.find(
        (item) =>
          item.kind === "group" &&
          !item.archived &&
          !host.state().missing[`conversations.${item.id}`],
      );
      if (first) conversation.set(first.id);
    }
    if (
      host.state().status === "open" &&
      (page() === "captain" ||
        !all.some((item) => item.kind === "group" && !item.archived)) &&
      !captain()
    )
      untracked(() => {
        openCaptain();
      });
  });
  // Phone headers use canvas except for Automations. The empty chat has no
  // header unless it needs to offer the button to unfold the group list.
  const headerFill = () => {
    if (page() === "routines") return c().surface;
    if (phone() || page() === "usage") return c().canvas;
    if (
      (page() === "chat" || page() === "captain") &&
      !conversationVisible() &&
      !captain() &&
      !listHidden()
    )
      return c().canvas;
    return c().surface;
  };
  /** The open conversation, Captain's, or the empty page. */
  const chat = () => (
    <If
      when={conversationVisible()}
      else={
        <If
          when={page() === "chat" && !phone() && captain()}
          else={
            <ConversationEmpty
              captain={page() === "captain"}
              captainProblem={direct.error()}
              onRetryCaptain={() => openCaptain()}
              onCreate={() => newGroup.set(true)}
              onExpandList={listHidden() ? toggleList : undefined}
              attachExpandList={attachListToggle}
            />
          }
        >
          <Conversation
            id={captain()}
            layout={props.layout}
            captain
            onExpandList={listHidden() ? toggleList : undefined}
            attachExpandList={attachListToggle}
            onPending={openPending}
            onTask={openTask}
            onAccessLost={leaveUnavailableChat}
            onRelatedTask={openRelatedTask}
            onRoutines={showRoutine}
            contentWidth={conversationWidth()}
            alignComposer={narrowChat()}
            rail={props.chatRail}
            taskId={task()}
            onCloseTask={closeTask}
            anchor={anchor()}
          />
        </If>
      }
    >
      <Each of={[shownChat()]}>
        {(id) => (
          <Conversation
            id={id()}
            onReadDraft={() => mobileOpen.set(true)}
            captain={page() === "captain"}
            layout={props.layout}
            onExpandList={listHidden() ? toggleList : undefined}
            attachExpandList={attachListToggle}
            onPending={openPending}
            onTask={openTask}
            onAccessLost={leaveUnavailableChat}
            onRelatedTask={openRelatedTask}
            onRoutines={showRoutine}
            contentWidth={conversationWidth()}
            alignComposer={narrowChat()}
            rail={props.chatRail}
            taskId={task()}
            onCloseTask={closeTask}
            onBack={phone() && page() === "chat" ? back : undefined}
            anchor={anchor()}
          />
        )}
      </Each>
    </If>
  );
  function openNotification(id: string) {
    if (id === captain()) {
      navigate("captain");
      return;
    }
    settings.set(undefined);
    settingsPush.settle();
    open(id);
  }
  const renderSettings = (section: SettingsSection) => (
    <Settings
      initial={section}
      initialAgent={settingsAgent()}
      layout={props.layout}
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
      notifications={props.notifications}
      onTask={(id) => {
        navigate("tasks");
        openTask(id);
      }}
      onConnect={props.onConnect}
      onSwitchHost={props.onSwitchHost}
      onClose={() => closeSettings(section)}
      onOpenMarket={(context) => {
        closeSettings(section);
        openPlugins({
          tab: "Market",
          returnToNewAgent: context?.returnToNewAgent,
        });
      }}
      onOpenPlugins={(plugin) => {
        closeSettings(section);
        openPlugins({ tab: "Plugins", plugin });
      }}
    />
  );
  const workspace = () => (
    <View style={grow}>
      <If
        when={
          desktopWindow &&
          (props.layout !== "desktop" || settings() || host.disconnected())
        }
      >
        <WindowBar
          column={
            props.layout === "desktop" && settings() && !host.disconnected()
              ? settingsColumn(c())
              : undefined
          }
        />
      </If>
      <SystemNotifications
        captain={() => captain()}
        onOpen={openNotification}
        enabled={() => props.notifications?.enabled() ?? false}
      />
      <TaskRunConfirm layout={props.layout} />
      <If
        when={
          host.disconnected() &&
          (!phone() ||
            (!(page() === "captain" && captain()) &&
              !(page() === "chat" && mobileOpen() && conversation())))
        }
      >
        <ReconnectingBanner phone={phone()} onConnect={props.onConnect} />
      </If>
      <View style={{ ...row, ...grow, alignItems: "stretch" }}>
        <If when={props.layout === "desktop" && !settings()}>
          <Palette.Provider value={() => materialPalette(c())}>
            <DesktopSidebar
              page={page()}
              onNavigate={navigate}
              // A group reads as current only while its conversation is open.
              selected={page() === "chat" ? conversation() : ""}
              onConversation={open}
              onCreate={() => newGroup.set(true)}
              onArchived={leaveArchived}
              onSearch={() => searching.set(true)}
              collapsed={collapsed()}
              onToggle={() => collapsed.set(!collapsed())}
              onSwitchHost={props.onSwitchHost}
              onAddHost={props.onConnect}
              onManageHosts={() => showSettings("Hosts")}
            />
          </Palette.Provider>
        </If>
        <If when={props.layout === "tablet"}>
          <TabletRail
            page={settings() ? "settings" : page()}
            onNavigate={navigate}
            onSearch={() => searching.set(true)}
          />
        </If>
        <View
          testID="workspace-content"
          accessibilityElementsHidden={props.layout !== "phone" && !!settings()}
          importantForAccessibility={
            props.layout !== "phone" && settings()
              ? "no-hide-descendants"
              : "auto"
          }
          style={{
            ...row,
            ...grow,
            alignItems: "stretch",
            // On desktop the conversation paints its own canvas. Keep the
            // window backdrop visible behind the adjacent context panel.
            backgroundColor:
              desktopWindow &&
              props.layout === "desktop" &&
              (page() === "chat" || page() === "captain") &&
              (conversationVisible() || captain())
                ? undefined
                : c().canvas,
            ...pane.style(),
            display: props.layout !== "phone" && settings() ? "none" : "flex",
            visibility:
              props.layout !== "phone" && settings() ? "hidden" : "visible",
          }}
        >
          <StatusBarBackground
            testID="workspace-status-bar"
            left={phone()}
            right
            color={headerFill()}
          />
          <If
            when={
              ((page() === "chat" &&
                (props.layout === "tablet" ||
                  (phone() && (!mobileOpen() || chatPush.under())))) ||
                (page() === "captain" && props.layout === "tablet")) &&
              !listHidden()
            }
          >
            <ChatList
              width={
                windowSize().width < 960 ? narrowListWidth : sizes.tabletList
              }
              layout={props.layout}
              selected={conversation()}
              onConversation={open}
              onCreate={() => newGroup.set(true)}
              onArchived={leaveArchived}
              onSearch={() => searching.set(true)}
              onFold={props.layout === "tablet" ? toggleList : undefined}
              attachFold={attachListToggle}
            />
          </If>
          <If
            when={
              (page() === "chat" &&
                (!phone() || mobileOpen() || chatPush.leaving())) ||
              page() === "captain"
            }
          >
            <If when={phone() && page() === "chat"} else={chat()}>
              <View
                style={{
                  ...fill,
                  backgroundColor: c().canvas,
                  ...chatPush.style(),
                  pointerEvents: chatPush.leaving() ? "none" : "auto",
                }}
              >
                {chat()}
              </View>
            </If>
          </If>
          <If when={page() === "tasks"}>
            <TaskWorkspace
              layout={props.layout}
              taskId={task()}
              onOpen={openTask}
              onRelatedTask={openRelatedTask}
              onClose={closeTask}
              onCreate={() => newTask.set(true)}
            />
          </If>
          <If when={page() === "routines"}>
            <Routines
              onCaptain={() => navigate("captain")}
              onPlugins={() => navigate("plugins")}
              onPluginSettings={() => showSettings("Plugins")}
              initialId={routineId()}
              initialRun={routineRun()}
              layout={props.layout}
              onBack={
                phone()
                  ? () => {
                      navigate("pending");
                      step("start");
                    }
                  : undefined
              }
            />
          </If>
          <If when={page() === "plugins"}>
            <Plugins
              layout={props.layout}
              initialTab={pluginsIntent()?.tab}
              initialPlugin={pluginsIntent()?.plugin}
              onSettings={() => showSettings("Plugins")}
              onImportAgent={openPluginAgent}
              onReturnToNewAgent={
                pluginsIntent()?.returnToNewAgent ? returnToNewAgent : undefined
              }
              onBack={
                pluginsIntent()?.returnToNewAgent
                  ? returnToNewAgent
                  : phone()
                    ? () => {
                        navigate("more");
                        step("start");
                      }
                    : undefined
              }
            />
          </If>
          <If when={page() === "usage"}>
            <UsagePage
              layout={props.layout}
              onOpenModelServices={() => showSettings("Model services")}
              onBack={
                phone()
                  ? () => {
                      navigate("more");
                      step("start");
                    }
                  : undefined
              }
            />
          </If>
          <If when={page() === "pending"}>
            <Pending
              layout={props.layout}
              focus={pendingFocus()}
              onTask={openTask}
              onRoutines={showRoutine}
              onConversation={open}
              onMessage={openMessage}
            />
          </If>
          <If when={page() === "more"}>
            <More
              layout={props.layout}
              onNavigate={(next) => {
                navigate(next);
                step("end");
              }}
              onSettings={() => showSettings()}
              onHosts={() => showSettings("Hosts")}
            />
          </If>
        </View>
        <If when={props.layout === "desktop" ? settings() : undefined}>
          {(section) => renderSettings(section())}
        </If>
      </View>
      {/* The keyboard covers the tab bar, as a native tab bar is: the space
          above it goes to the page and its input. */}
      <If when={phoneTabs()}>
        <PhoneNavigation
          page={settings() ? "settings" : page()}
          onNavigate={navigate}
        />
      </If>
      <If when={props.onboardingManaged ? undefined : setup()}>
        {(flow) => (
          <Onboard
            phone={phone()}
            steps={flow().steps}
            welcome={flow().welcome}
            uiVersion={props.uiVersion}
            onUiVersion={props.onUiVersion}
            theme={props.theme}
            onTheme={props.onTheme}
            onClose={leaveSetup}
          />
        )}
      </If>
      <If
        when={
          props.layout !== "desktop"
            ? (settings() ??
              (settingsPush.leaving() ? leavingSettings : undefined))
            : undefined
        }
      >
        {(section) => {
          return (
            <View
              style={{
                ...fill,
                ...settingsPush.style(),
                pointerEvents: settingsPush.leaving() ? "none" : "auto",
                zIndex: paneOrder.settings,
                top: desktopWindow ? control.touch : 0,
                left: props.layout === "tablet" ? sizes.rail : 0,
                bottom: phoneTabs() ? sizes.phoneNav : 0,
              }}
            >
              {renderSettings(section())}
            </View>
          );
        }}
      </If>
      <If when={newGroup()}>
        <NewConversation
          layout={props.layout}
          onOpen={open}
          onClose={() => newGroup.set(false)}
        />
      </If>
      <If when={templateGallery() !== undefined}>
        <TemplateGallery
          phone={phone()}
          tablet={props.layout === "tablet"}
          initialId={templateGallery() || undefined}
          initialDraft={templateDraft()}
          onClose={closeTemplateGallery}
          onCreated={(agent) => {
            closeTemplateGallery();
            void chatWith(agent);
          }}
          onModelServices={() => {
            closeTemplateGallery();
            showSettings("Model services");
          }}
          onOpenMarket={() => {
            closeTemplateGallery();
            openPlugins({ tab: "Market" });
          }}
          onOpenPlugins={(plugin) => {
            closeTemplateGallery();
            openPlugins({ tab: "Plugins", plugin });
          }}
        />
      </If>
      <If when={newTask()}>
        <NewTask
          phone={phone()}
          conversation={conversation() || undefined}
          title={newTaskTitle()}
          onOpen={openTask}
          onClose={() => {
            newTask.set(false);
            newTaskTitle.set(undefined);
          }}
        />
      </If>
      <If when={searching()}>
        <SearchPalette
          layout={props.layout}
          onClose={() => searching.set(false)}
          onGroup={(id) => {
            if (settings()) closeSettings(settings()!);
            open(id);
          }}
          onTask={openSearchedTask}
          onMessage={(conversationId, seq) => {
            if (settings()) closeSettings(settings()!);
            openMessage(conversationId, seq);
          }}
          onAgent={openAgent}
          onArtifact={artifactShown.set}
          onAction={runAction}
          onCreateTask={(title) => {
            newTaskTitle.set(title);
            newTask.set(true);
          }}
        />
      </If>
      <If when={artifactShown()}>
        {(artifact) => (
          <ArtifactPreview
            artifact={artifact()}
            layout={props.layout}
            onClose={() => artifactShown.set(undefined)}
          />
        )}
      </If>
      <If
        when={
          (task() || taskPush.leaving()) &&
          page() !== "tasks" &&
          (phone() || page() === "pending")
        }
      >
        {() => {
          return (
            <View
              testID="task-layer"
              style={{
                ...fill,
                zIndex: paneOrder.task,
                top:
                  desktopWindow && props.layout !== "desktop"
                    ? control.touch
                    : 0,
                backgroundColor: c().canvas,
                ...taskPush.style(),
                pointerEvents: taskPush.leaving() ? "none" : "auto",
              }}
            >
              {/* A wide window's bar is in the sidebar, which the task covers. */}
              <If when={desktopWindow && props.layout === "desktop"}>
                <WindowBar />
              </If>
              <Each of={[task() || leavingTask]}>
                {(id) => (
                  <TaskDetail
                    id={id()}
                    layout={props.layout}
                    onClose={closeTask}
                    onTask={openRelatedTask}
                  />
                )}
              </Each>
            </View>
          );
        }}
      </If>
    </View>
  );
  return (
    <If
      when={waitingForHost()}
      else={
        <TaskSourceNavigation.Provider value={openTaskSource}>
          {workspace()}
        </TaskSourceNavigation.Provider>
      }
    >
      <If when={desktopWindow}>
        <WindowBar />
      </If>
      <PhoneHostSetup
        noModel={!models().length}
        hostName={host.address()?.origin}
        onContinue={() => {
          const origin = host.address()?.origin ?? "";
          if (props.onDismissPhoneSetup) props.onDismissPhoneSetup(origin);
          else localDismissedPhoneSetup.set(origin);
          showSettings();
        }}
        onConnect={props.onConnect}
      />
    </If>
  );
}
