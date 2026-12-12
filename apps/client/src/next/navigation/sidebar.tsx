import type {
  CaptainOperationView,
  ConversationSummary,
  RoutineSummary,
} from "@eta/client-contracts";
import type { Page } from "../../shared/routes";
import type { KubaiIconName } from "../ui/kubai-icon";
import { signal, View } from "nsh";
import { paneWidth } from "../../app/pane-width";
import { PaneHandle } from "../../app/split-pane";
import { uiText, useText } from "../../i18n";
import { relativeTime, useHost } from "../../services/host";
import { buildInboxItems } from "../../shared/inbox-items";
import { messageTime } from "../../shared/message-time";
import { colors, focusRing, grow, isDarkCanvas, row } from "../../shared/theme";
import {
  avatar,
  control,
  nextShadow,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  NextScroll,
  NextText,
  WinkfoldAvatar,
  WinkfoldAvatarStack,
} from "../ui";

// design-value: collapsed desktop rail width for NextSidebar
const collapsedRailWidth = 56;
// design-value: numeric pill badge height matching concept v73 .num-badge
const numBadgeHeight = 16;
// design-value: status dot indicator on collapsed group rail items
const collapsedDotSize = 6;

function NumBadge(props: { count: number; tone: "red" | "blue" | "warning" }) {
  const c = colors();
  return (
    <View
      style={{
        minWidth: numBadgeHeight,
        height: numBadgeHeight,
        paddingHorizontal: space[4],
        borderRadius: radius.pill,
        backgroundColor: c()[props.tone],
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <NextText
        variant="caption"
        tone="buttonInk"
        mono
        tabular
        weight={weight.bold}
        style={{
          // design-value: white ink on saturated red/blue/warning numeric pill badge (.num-badge)
          color: "#ffffff",
        }}
      >
        {props.count}
      </NextText>
    </View>
  );
}

function SidebarIconBtn(props: {
  icon: KubaiIconName;
  label: string;
  sm?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const c = colors();
  const hovered = signal(false);
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c())}
      style={{
        width: control.sm,
        height: control.sm,
        borderRadius: radius.md,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        cursor: "pointer",
      }}
    >
      <KubaiIcon name={props.icon} sm={props.sm} hovered={hovered()} />
    </View>
  );
}

function SidebarNavItem(props: {
  icon: KubaiIconName;
  label: string;
  active?: boolean;
  collapsed?: boolean;
  badgeCount?: number;
  badgeTone?: "red" | "blue" | "warning";
  chevronOpen?: boolean;
  muted?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const c = colors();
  const hovered = signal(false);
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={
        props.active !== undefined ? { selected: props.active } : undefined
      }
      onPress={props.onPress}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      hoverStyle={
        props.active ? undefined : { backgroundColor: c().selectedSoft }
      }
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        justifyContent: props.collapsed ? "center" : "space-between",
        paddingVertical: space[4],
        paddingHorizontal: props.collapsed ? space[4] : space[8],
        borderRadius: radius.md,
        backgroundColor: props.active ? c().canvas : "transparent",
        boxShadow: props.active ? [...shadowSet().btn] : undefined,
        cursor: "pointer",
      }}
    >
      <View style={{ ...row, gap: space[8], minWidth: 0 }}>
        <KubaiIcon name={props.icon} hovered={hovered()} />
        <If when={!props.collapsed}>
          <NextText
            variant="small"
            tone={props.active ? "ink" : props.muted ? "muted" : "mutedInk"}
            weight={props.active ? weight.strong : weight.medium}
            lines={1}
          >
            {props.label}
          </NextText>
        </If>
      </View>
      <If when={!props.collapsed && (props.badgeCount ?? 0) > 0}>
        <NumBadge count={props.badgeCount!} tone={props.badgeTone ?? "red"} />
      </If>
      <If when={!props.collapsed && props.chevronOpen !== undefined}>
        <KubaiIcon
          name="down"
          sm
          tone="faint"
          rotateDeg={props.chevronOpen ? 0 : -90}
        />
      </If>
    </View>
  );
}

function GroupChatRow(props: {
  group: ConversationSummary;
  active: boolean;
  onPress: () => void;
}) {
  const c = colors();
  const host = useHost();
  const hovered = signal(false);
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;
  const seeds = () =>
    props.group.participants
      .slice(0, 3)
      .map((p) => host.agent(p.agentId)?.name ?? p.agentId);
  const time = () =>
    relativeTime(
      Math.max(props.group.lastMessageAt ?? 0, props.group.updatedAt),
    );

  return (
    <View
      testID={`next-conv-row-${props.group.id}`}
      role="button"
      accessibilityLabel={props.group.name}
      accessibilityState={{ selected: props.active }}
      onPress={props.onPress}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      hoverStyle={
        props.active ? undefined : { backgroundColor: c().selectedSoft }
      }
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        paddingVertical: space[8],
        paddingHorizontal: space[8],
        borderRadius: radius.lg,
        gap: space[2],
        backgroundColor: props.active ? c().canvas : "transparent",
        boxShadow: props.active ? [...shadowSet().btn] : undefined,
        cursor: "pointer",
      }}
    >
      <View style={{ ...row, justifyContent: "space-between", gap: space[4] }}>
        <NextText
          variant="small"
          tone="ink"
          weight={props.active ? weight.strong : weight.medium}
          lines={1}
          style={{ flex: 1 }}
        >
          {props.group.name}
        </NextText>
        <If when={seeds().length > 0}>
          <WinkfoldAvatarStack
            seeds={seeds()}
            active={props.active}
            hovered={hovered()}
          />
        </If>
      </View>
      <View style={{ ...row, justifyContent: "space-between", gap: space[4] }}>
        <NextText variant="caption" tone="muted" lines={1} style={{ flex: 1 }}>
          {props.group.preview || " "}
        </NextText>
        <If
          when={props.group.unread > 0}
          else={
            <NextText variant="caption" tone="faint" mono tabular>
              {time()}
            </NextText>
          }
        >
          <NumBadge count={props.group.unread} tone="blue" />
        </If>
      </View>
    </View>
  );
}

function CollapsedGroupRow(props: {
  group: ConversationSummary;
  active: boolean;
  onPress: () => void;
}) {
  const c = colors();
  const host = useHost();
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;
  const leadSeed = () => {
    const first = props.group.participants[0];
    return first
      ? (host.agent(first.agentId)?.name ?? first.agentId)
      : props.group.id;
  };
  const working = () =>
    props.group.participants.some((p) => p.status !== "idle");

  return (
    <View
      testID={`next-conv-row-${props.group.id}`}
      role="button"
      accessibilityLabel={props.group.name}
      accessibilityState={{ selected: props.active }}
      onPress={props.onPress}
      hoverStyle={
        props.active ? undefined : { backgroundColor: c().selectedSoft }
      }
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        position: "relative",
        width: control.lg,
        height: control.lg,
        alignSelf: "center",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: radius.md,
        backgroundColor: props.active ? c().canvas : "transparent",
        boxShadow: props.active ? [...shadowSet().btn] : undefined,
        cursor: "pointer",
      }}
    >
      <WinkfoldAvatar seed={leadSeed()} size={avatar.md} shape="circle" />
      <If when={props.group.unread > 0 || working()}>
        <View
          style={{
            position: "absolute",
            top: space[2],
            right: space[2],
            width: collapsedDotSize,
            height: collapsedDotSize,
            borderRadius: radius.pill,
            backgroundColor: props.group.unread > 0 ? c().blue : c().green,
          }}
        />
      </If>
    </View>
  );
}

export function NextSidebar(props: {
  page: Page;
  selectedConversation: string;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onNavigate: (page: Page) => void;
  onSelectConversation: (id: string) => void;
  onCreateGroup?: () => void;
  onSearch?: () => void;
  onHostMenu?: () => void;
}) {
  const c = colors();
  const text = useText();
  const host = useHost();
  const moreOpen = signal(
    props.page === "routines" ||
      props.page === "plugins" ||
      props.page === "usage",
  );
  const shadowSet = () =>
    isDarkCanvas(c().canvas) ? nextShadow.dark : nextShadow.light;

  const inboxCount = () =>
    buildInboxItems({
      pending: host.pending(),
      tasks: host.tasks(),
      operations: host.list<CaptainOperationView>("captain", "operations"),
      routines: host.list<RoutineSummary>("routines"),
    }).length;
  const lastCaptainReply = () => host.captainConversation()?.lastMessageAt;
  const captainWorking = () => host.captain()?.status === "working";

  const groups = () =>
    host
      .conversations()
      .filter((item) => !item.archived && item.kind === "group")
      .sort(
        (a, b) =>
          Math.max(b.lastMessageAt ?? 0, b.updatedAt) -
          Math.max(a.lastMessageAt ?? 0, a.updatedAt),
      );

  return (
    <View
      testID="next-desktop-sidebar"
      style={{
        position: "relative",
        width: props.collapsed ? collapsedRailWidth : paneWidth("sidebar"),
        height: "100%",
        flexShrink: 0,
        backgroundColor: c().surface,
        padding: space[8],
        gap: space[8],
      }}
    >
      {/* Top bar: ETA wordmark + collapse button */}
      <View
        style={{
          ...row,
          justifyContent: props.collapsed ? "center" : "space-between",
          padding: space[2],
          flexShrink: 0,
        }}
      >
        <If when={!props.collapsed}>
          <View
            testID="next-host-btn"
            role="button"
            accessibilityLabel="ETA"
            onPress={() =>
              props.onHostMenu ? props.onHostMenu() : props.onNavigate("chat")
            }
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              paddingVertical: space[4],
              paddingHorizontal: space[8],
              borderRadius: radius.md,
              cursor: "pointer",
            }}
          >
            <NextText variant="body" mono weight={weight.bold} tracking="caps">
              ETA
            </NextText>
            <KubaiIcon name="down" sm tone="muted" />
          </View>
        </If>
        <SidebarIconBtn
          testID="next-sidebar-collapse-btn"
          icon="sidebar"
          label={text(props.collapsed ? "expandSidebar" : "collapseSidebar")}
          onPress={props.onToggleCollapse}
        />
      </View>

      {/* Captain status card (status + last reply only) */}
      <View
        testID="next-captain-card"
        role="button"
        accessibilityLabel={text("captain")}
        accessibilityState={{ selected: props.page === "captain" }}
        onPress={() => props.onNavigate("captain")}
        hoverStyle={{ backgroundColor: c().selectedSoft }}
        focusVisibleStyle={focusRing(c())}
        style={{
          ...row,
          justifyContent: props.collapsed ? "center" : "flex-start",
          gap: space[8],
          paddingVertical: space[8],
          paddingHorizontal: props.collapsed ? space[4] : space[8],
          borderRadius: radius.lg,
          backgroundColor: c().canvas,
          boxShadow: [...shadowSet().btn],
          flexShrink: 0,
          cursor: "pointer",
        }}
      >
        <CaptainBloomAvatar />
        <If when={!props.collapsed}>
          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
            <View style={{ ...row, gap: space[4] }}>
              <NextText variant="small" weight={weight.strong}>
                {text("captain")}
              </NextText>
              <NextText variant="caption" tone="muted">
                {text(captainWorking() ? "working" : "idle")}
              </NextText>
            </View>
            <NextText variant="caption" tone="muted" lines={1}>
              {lastCaptainReply()
                ? uiText("captainLastReply", {
                    time: messageTime(lastCaptainReply()!, false),
                  })
                : text("captainNoConversation")}
            </NextText>
          </View>
        </If>
      </View>

      {/* Utility navigation: 待处理, 任务, 更多 (collapsible: 自动化, 插件, 用量) */}
      <View web={{ element: "nav" }} style={{ gap: space[1], flexShrink: 0 }}>
        <SidebarNavItem
          testID="next-nav-pending"
          icon="bell"
          label={text("pending")}
          active={props.page === "pending"}
          collapsed={props.collapsed}
          badgeCount={inboxCount()}
          badgeTone="red"
          onPress={() => props.onNavigate("pending")}
        />
        <SidebarNavItem
          testID="next-nav-tasks"
          icon="tasks"
          label={text("tasks")}
          active={props.page === "tasks"}
          collapsed={props.collapsed}
          onPress={() => props.onNavigate("tasks")}
        />
        <If when={!props.collapsed}>
          <SidebarNavItem
            testID="next-nav-more"
            icon="more"
            label={text("more")}
            muted
            chevronOpen={moreOpen()}
            onPress={() => moreOpen.set(!moreOpen())}
          />
          <If when={moreOpen()}>
            <View style={{ gap: space[1], paddingLeft: space[8] }}>
              <SidebarNavItem
                testID="next-nav-routines"
                icon="routines"
                label={text("routines")}
                active={props.page === "routines"}
                onPress={() => props.onNavigate("routines")}
              />
              <SidebarNavItem
                testID="next-nav-plugins"
                icon="plugins"
                label={text("plugins")}
                active={props.page === "plugins"}
                onPress={() => props.onNavigate("plugins")}
              />
              <SidebarNavItem
                testID="next-nav-usage"
                icon="usage"
                label={text("usage")}
                active={props.page === "usage"}
                onPress={() => props.onNavigate("usage")}
              />
            </View>
          </If>
        </If>
      </View>

      {/* Group chats section header + scrollable list */}
      <If
        when={!props.collapsed}
        else={
          <View style={{ ...grow, alignItems: "center", gap: space[4] }}>
            <If when={props.onCreateGroup}>
              <SidebarIconBtn
                testID="next-sidebar-collapsed-new-group-btn"
                icon="plus"
                sm
                label={text("newGroup")}
                onPress={() => props.onCreateGroup?.()}
              />
            </If>
            <NextScroll style={{ ...grow, width: "100%" }} scrollbar={false}>
              <View
                style={{
                  gap: space[4],
                  paddingVertical: space[2],
                  alignItems: "center",
                }}
              >
                <Each of={groups()} key={(item) => item.id}>
                  {(group) => (
                    <CollapsedGroupRow
                      group={group()}
                      active={
                        props.page === "chat" &&
                        props.selectedConversation === group().id
                      }
                      onPress={() => props.onSelectConversation(group().id)}
                    />
                  )}
                </Each>
              </View>
            </NextScroll>
          </View>
        }
      >
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            paddingTop: space[4],
            paddingLeft: space[8],
            paddingRight: space[4],
            flexShrink: 0,
          }}
        >
          <NextText
            variant="caption"
            tone="faint"
            mono
            weight={weight.strong}
            tracking="caps"
            style={{ textTransform: "uppercase" }}
          >
            {text("nextGroupsHeader")}
          </NextText>
          <View style={{ ...row, gap: space[2] }}>
            <If when={props.onSearch}>
              <SidebarIconBtn
                testID="next-sidebar-search-btn"
                icon="search"
                sm
                label={text("searchConversations")}
                onPress={() => props.onSearch?.()}
              />
            </If>
            <If when={props.onCreateGroup}>
              <SidebarIconBtn
                testID="next-sidebar-new-group-btn"
                icon="plus"
                sm
                label={text("newGroup")}
                onPress={() => props.onCreateGroup?.()}
              />
            </If>
          </View>
        </View>
        <NextScroll style={grow} scrollbar={false}>
          <View style={{ gap: space[4], paddingVertical: space[2] }}>
            <Each of={groups()} key={(item) => item.id}>
              {(group) => (
                <GroupChatRow
                  group={group()}
                  active={
                    props.page === "chat" &&
                    props.selectedConversation === group().id
                  }
                  onPress={() => props.onSelectConversation(group().id)}
                />
              )}
            </Each>
          </View>
        </NextScroll>
      </If>

      {/* Footer: Settings */}
      <View style={{ paddingTop: space[4], flexShrink: 0 }}>
        <SidebarNavItem
          testID="next-nav-settings"
          icon="settings"
          label={text("settings")}
          active={props.page === "settings"}
          collapsed={props.collapsed}
          onPress={() => props.onNavigate("settings")}
        />
      </View>
      <If when={!props.collapsed}>
        <PaneHandle pane="sidebar" />
      </If>
    </View>
  );
}
