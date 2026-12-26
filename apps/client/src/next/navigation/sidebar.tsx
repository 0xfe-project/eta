import type { ConversationSummary } from "@eta/client-contracts";
import type {
  Bounds,
  ContextMenuEvent,
  GestureResponderEvent,
  PanResponderGestureState,
  Point,
  PressEvent,
  TouchProps,
  ViewStyle,
} from "nsh";
import type { MenuItem } from "nsh/desktop";
import type { Message } from "../../i18n";
import type { HostAddress } from "../../services/host";
import type {
  SidebarNavBucket,
  SidebarNavDropTarget,
  SidebarUtilityNavId,
} from "../../shared/next-layout-order";
import type { Page } from "../../shared/routes";
import type { KubaiIconName } from "../ui/kubai-icon";
import {
  cleanup,
  createMotion,
  effect,
  LayoutAnimation,
  Overlay,
  PanResponder,
  platform,
  reduceMotion,
  signal,
  View,
  windowSize,
} from "nsh";
import { isAvailable as desktopAvailable, Menu, titleBar } from "nsh/desktop";
import { PaneHandle } from "../../app/split-pane";
import { desktopWindow, navigationFill } from "../../desktop/material";
import { WindowBar } from "../../desktop/window";
import { uiText, useText } from "../../i18n";
import { relativeTime, useHost } from "../../services/host";
import { useLoadState } from "../../services/load-status";
import { memberFaceState } from "../../shared/avatar-state";
import { registerBackHandler } from "../../shared/back-handler";
import { resolveAgentAvatarSeed } from "../../shared/etavatar";
import { inboxItemsFromHost } from "../../shared/inbox-items";
import { messageTime } from "../../shared/message-time";
import { menuEnter, motion } from "../../shared/motion";
import {
  isDefaultSidebarNavLayout,
  moveSidebarNavItem,
  resetSidebarNavLayout,
  resolveSidebarNavDrop,
  setSidebarNavLayout,
  sidebarNavLayout,
} from "../../shared/next-layout-order";
import {
  nextOuterSidebarLimits,
  nextOuterSidebarWidth,
} from "../../shared/next-sidebar-width";
import {
  colors,
  fill,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../shared/theme";
import {
  border,
  control,
  icon,
  layer,
  opacity,
  radius,
  sizes,
  space,
  weight,
} from "../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  NextEmptyState,
  nextHintTooltip,
  NextListSkeleton,
  NextPopover,
  NextScroll,
  NextText,
  WinkfoldAvatar,
  WinkfoldAvatarStack,
} from "../ui";
import {
  NextArchiveGroupModal,
  NextRenameGroupModal,
  NextResetConversationContextModal,
} from "./group-actions";
import { NextHostSwitcher } from "./host-switcher";

// design-value: collapsed rail width without window controls
const collapsedRailWidth = 56;
// design-value: minimum width of the collapsed More navigation popover
const collapsedMorePopoverMinWidth = 180;
// design-value: numeric pill badge height matching concept v73 .num-badge
const numBadgeHeight = 16;
// design-value: status dot indicator on collapsed group rail items
const collapsedDotSize = 6;
const collapsedCaptainAvatarSize = icon.lg;
// design-value: 18px circular face optically matches 16px Kubai icons inside 28px collapsed rail cells while staying smaller than 20px/23px expanded group avatars
const collapsedGroupAvatarSize = 18;
// design-value: 5px pointer drag activation threshold to distinguish drags from clicks
const navDragThreshold = 5;
// design-value: subtle sidebar body glide and fade during collapse/expand transitions
const sidebarGlidePx = 10;
const sidebarStartOpacity = 0.78;
const sidebarMinInterruptMs = 60;
const collapseCurve = "cubic-bezier(0.23, 1, 0.32, 1)" as const;
const expandCurve = "cubic-bezier(0.32, 0.72, 0, 1)" as const;

/**
 * Schedules a native layout transition for the next left-sidebar collapse/expand commit.
 * Skipped on Web (which uses a scoped CSS `width` transition) and when `reduceMotion()` is on.
 */
export function prepareSidebarCollapseLayout(collapsing: boolean): void {
  if (reduceMotion() || platform.os === "web") return;
  LayoutAnimation.configureNext({
    duration: collapsing ? motion.pageOut : motion.pageIn,
    update: {
      type: "bezier",
      bezier: collapsing ? [0.23, 1, 0.32, 1] : [0.32, 0.72, 0, 1],
    },
    create: {
      type: "easeOut",
      property: "opacity",
      duration: 140,
    },
    delete: {
      type: "easeIn",
      property: "opacity",
      duration: 90,
    },
  });
}

interface UtilityNavItemMeta {
  icon: KubaiIconName;
  labelKey: Message;
  testID: string;
}

const UTILITY_NAV_ITEMS: Record<SidebarUtilityNavId, UtilityNavItemMeta> = {
  pending: { icon: "bell", labelKey: "pending", testID: "next-nav-pending" },
  tasks: { icon: "tasks", labelKey: "tasks", testID: "next-nav-tasks" },
  routines: {
    icon: "routines",
    labelKey: "routines",
    testID: "next-nav-routines",
  },
  plugins: {
    icon: "plugins",
    labelKey: "plugins",
    testID: "next-nav-plugins",
  },
  market: {
    icon: "globe",
    labelKey: "market",
    testID: "next-nav-market",
  },
  usage: { icon: "usage", labelKey: "usage", testID: "next-nav-usage" },
};

interface SidebarDragState {
  id: SidebarUtilityNavId;
  sourceBucket: SidebarNavBucket;
  ghostLeft: number;
  ghostTop: number;
  ghostWidth: number;
  target: SidebarNavDropTarget | null;
}

interface WebContextMenuState {
  testID: string;
  at: Point;
  note?: string;
  items: ReadonlyArray<
    | { type: "separator" }
    | {
        label: string;
        disabled?: boolean;
        tone?: "red";
        onSelect: () => void;
      }
  >;
}

function clampValue(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function currentPagePoint(
  e: GestureResponderEvent,
  g: PanResponderGestureState,
  fallback: Point,
): Point {
  const x = Number.isFinite(e.pageX) ? e.pageX : g.moveX || fallback.x + g.dx;
  const y = Number.isFinite(e.pageY) ? e.pageY : g.moveY || fallback.y + g.dy;
  return { x, y };
}

function NumBadge(props: {
  count: number;
  tone: "red" | "blue" | "warning";
  testID?: string;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <View
      testID={props.testID}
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
        lines={1}
        weight={weight.bold}
        style={{
          color: el().badgeInk,
        }}
      >
        {props.count > 99 ? "99+" : props.count}
      </NextText>
    </View>
  );
}

function SidebarIconBtn(props: {
  icon: KubaiIconName;
  label: string;
  sm?: boolean;
  showTooltip?: boolean;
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
      tooltip={
        props.showTooltip
          ? nextHintTooltip(props.label, { placement: "right" })
          : undefined
      }
      activeStyle={{ opacity: opacity.hover }}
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
  badgeTestID?: string;
  chevronOpen?: boolean;
  muted?: boolean;
  suppressTooltip?: boolean;
  onPress?: (e: PressEvent) => void;
  onPressDown?: (e: PressEvent) => void;
  onContextMenu?: (e: ContextMenuEvent) => void;
  onLayout?: (e: { bounds: Bounds }) => void;
  panHandlers?: TouchProps;
  dragDimmed?: boolean;
  dropHighlighted?: boolean;
  testID?: string;
}) {
  const c = colors();
  const hovered = signal(false);
  const el = () => nextElevation(c());
  const tooltipLabel = () =>
    props.badgeCount && props.badgeCount > 0
      ? `${props.label} (${props.badgeCount})`
      : props.label;

  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={
        props.active !== undefined ? { selected: props.active } : undefined
      }
      tooltip={
        props.collapsed && !props.suppressTooltip
          ? nextHintTooltip(tooltipLabel(), { placement: "right" })
          : undefined
      }
      {...(props.panHandlers ?? {})}
      activeStyle={{ opacity: opacity.hover }}
      onPress={props.onPress}
      onPressDown={props.onPressDown}
      onContextMenu={props.onContextMenu}
      onLayout={props.onLayout}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      hoverStyle={
        props.active || props.dropHighlighted
          ? undefined
          : { backgroundColor: el().cardHover }
      }
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        justifyContent: props.collapsed ? "center" : "space-between",
        paddingVertical: space[4],
        paddingHorizontal: props.collapsed ? space[4] : space[8],
        borderRadius: radius.md,
        ...(props.active
          ? el().cardStyle
          : props.dropHighlighted
            ? {
                backgroundColor: c().selectedSoft,
                borderWidth: border.hair,
                borderColor: c().ring,
              }
            : el().cardGhostStyle),
        opacity: props.dragDimmed ? opacity.disabled : undefined,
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
      <If
        when={
          !props.collapsed &&
          ((props.badgeCount ?? 0) > 0 || props.chevronOpen !== undefined)
        }
      >
        <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
          <If when={(props.badgeCount ?? 0) > 0}>
            <NumBadge
              testID={props.badgeTestID}
              count={props.badgeCount!}
              tone={props.badgeTone ?? "red"}
            />
          </If>
          <If when={props.chevronOpen !== undefined}>
            <KubaiIcon
              name="down"
              sm
              tone="faint"
              rotateDeg={props.chevronOpen ? 0 : -90}
            />
          </If>
        </View>
      </If>
    </View>
  );
}

function DraggableSidebarNavItem(props: {
  id: SidebarUtilityNavId;
  bucket: SidebarNavBucket;
  active: boolean;
  collapsed: boolean;
  badgeCount?: number;
  dragDimmed: boolean;
  onNavigate: (id: SidebarUtilityNavId) => void;
  onContextMenu: (
    id: SidebarUtilityNavId,
    bucket: SidebarNavBucket,
    e: ContextMenuEvent,
  ) => void;
  onFrameLayout: (
    id: SidebarUtilityNavId,
    bucket: SidebarNavBucket,
    bounds: Bounds,
  ) => void;
  onFrameRemove: (id: SidebarUtilityNavId, bucket: SidebarNavBucket) => void;
  getStartFrameInNav: (
    id: SidebarUtilityNavId,
    bucket: SidebarNavBucket,
  ) => Bounds | null;
  onDragStart: (id: SidebarUtilityNavId, bucket: SidebarNavBucket) => void;
  onDragMove: (
    id: SidebarUtilityNavId,
    bucket: SidebarNavBucket,
    pointerYInNav: number,
    ghostLeft: number,
    ghostTop: number,
    ghostWidth: number,
  ) => void;
  onDragEnd: (
    id: SidebarUtilityNavId,
    bucket: SidebarNavBucket,
    pointerYInNav: number | null,
    cancelled: boolean,
  ) => void;
}) {
  const text = useText();
  const meta = () => UTILITY_NAV_ITEMS[props.id];

  let pressOffset: Point | null = null;
  let originPage: Point | null = null;
  let startFrameInNav: Bounds | null = null;
  let suppressNextPress = false;

  cleanup(() => {
    props.onFrameRemove(props.id, props.bucket);
  });

  function computeDragPositions(
    e: GestureResponderEvent,
    g: PanResponderGestureState,
  ) {
    const startFrame =
      startFrameInNav ?? props.getStartFrameInNav(props.id, props.bucket);
    if (!startFrame) return null;
    startFrameInNav = startFrame;

    const origin = originPage ?? { x: g.x0, y: g.y0 };
    const page = currentPagePoint(e, g, origin);
    const totalDx = page.x - origin.x;
    const totalDy = page.y - origin.y;
    const grabX = clampValue(
      pressOffset?.x ?? startFrame.size.width / 2,
      0,
      startFrame.size.width,
    );
    const grabY = clampValue(
      pressOffset?.y ?? startFrame.size.height / 2,
      0,
      startFrame.size.height,
    );
    const pointerYInNav = startFrame.origin.y + grabY + totalDy;
    const ghostLeft = Math.max(space[4], page.x - grabX);
    const ghostTop = Math.max(space[4], page.y - grabY);

    return {
      pointerYInNav,
      ghostLeft,
      ghostTop,
      ghostWidth: startFrame.size.width,
      totalDx,
    };
  }

  const responder = PanResponder.create({
    onStartShouldSetPanResponder: (e, g) => {
      suppressNextPress = false;
      pressOffset = { x: e.locationX, y: e.locationY };
      originPage = {
        x: Number.isFinite(e.pageX) ? e.pageX : g.x0,
        y: Number.isFinite(e.pageY) ? e.pageY : g.y0,
      };
      return false;
    },
    onMoveShouldSetPanResponder: (e, g) => {
      if (props.collapsed) return false;
      if (Math.hypot(g.dx, g.dy) < navDragThreshold) return false;
      if (!originPage) {
        originPage = { x: g.x0, y: g.y0 };
      }
      if (!pressOffset) {
        pressOffset = { x: e.locationX - g.dx, y: e.locationY - g.dy };
      }
      startFrameInNav = props.getStartFrameInNav(props.id, props.bucket);
      return Boolean(startFrameInNav);
    },
    onPanResponderGrant: (e, g) => {
      suppressNextPress = true;
      props.onDragStart(props.id, props.bucket);
      const pos = computeDragPositions(e, g);
      if (pos) {
        props.onDragMove(
          props.id,
          props.bucket,
          pos.pointerYInNav,
          pos.ghostLeft,
          pos.ghostTop,
          pos.ghostWidth,
        );
      }
    },
    onPanResponderMove: (e, g) => {
      const pos = computeDragPositions(e, g);
      if (pos) {
        props.onDragMove(
          props.id,
          props.bucket,
          pos.pointerYInNav,
          pos.ghostLeft,
          pos.ghostTop,
          pos.ghostWidth,
        );
      }
    },
    onPanResponderRelease: (e, g) => {
      const pos = computeDragPositions(e, g);
      props.onDragEnd(
        props.id,
        props.bucket,
        pos ? pos.pointerYInNav : null,
        false,
      );
      pressOffset = null;
      originPage = null;
      startFrameInNav = null;
      setTimeout(() => {
        suppressNextPress = false;
      }, 0);
    },
    onPanResponderTerminate: () => {
      props.onDragEnd(props.id, props.bucket, null, true);
      pressOffset = null;
      originPage = null;
      startFrameInNav = null;
      setTimeout(() => {
        suppressNextPress = false;
      }, 0);
    },
  });

  return (
    <SidebarNavItem
      testID={meta().testID}
      icon={meta().icon}
      label={text(meta().labelKey)}
      active={props.active}
      collapsed={props.collapsed}
      badgeCount={props.badgeCount}
      badgeTone="red"
      dragDimmed={props.dragDimmed}
      panHandlers={responder.panHandlers}
      onLayout={({ bounds }) =>
        props.onFrameLayout(props.id, props.bucket, bounds)
      }
      onPressDown={(e) => {
        suppressNextPress = false;
        pressOffset = e.position;
        originPage = e.pagePosition;
      }}
      onPress={(e) => {
        if (e.clickCount !== 0 && suppressNextPress) {
          suppressNextPress = false;
          return;
        }
        props.onNavigate(props.id);
      }}
      onContextMenu={(e) => props.onContextMenu(props.id, props.bucket, e)}
    />
  );
}

function GroupChatRow(props: {
  group: ConversationSummary;
  active: boolean;
  onPress: () => void;
  onContextMenu?: (e: ContextMenuEvent) => void;
}) {
  const c = colors();
  const text = useText();
  const host = useHost();
  const hovered = signal(false);
  const el = () => nextElevation(c());
  const preview = () => props.group.preview.trim();
  const faces = () =>
    props.group.participants.slice(0, 3).map((p) => ({
      seed: resolveAgentAvatarSeed(host, p.agentId),
      state: memberFaceState(p.status),
    }));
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
      activeStyle={{ opacity: opacity.hover }}
      onPress={props.onPress}
      onContextMenu={props.onContextMenu}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      hoverStyle={
        props.active ? undefined : { backgroundColor: el().cardHover }
      }
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        paddingVertical: space[8],
        paddingHorizontal: space[8],
        borderRadius: radius.lg,
        gap: space[2],
        ...(props.active ? el().cardStyle : el().cardGhostStyle),
        cursor: "pointer",
      }}
    >
      <View style={{ ...row, justifyContent: "space-between", gap: space[4] }}>
        <NextText
          variant="small"
          tone="ink"
          weight={props.active ? weight.strong : weight.medium}
          lines={1}
          style={{ flex: 1, minWidth: 0 }}
        >
          {props.group.name}
        </NextText>
        <If when={faces().length > 0}>
          <WinkfoldAvatarStack
            faces={faces()}
            active={props.active}
            hovered={hovered()}
            avatarTestIDPrefix={`next-conv-avatar-${props.group.id}`}
          />
        </If>
      </View>
      <View style={{ ...row, justifyContent: "space-between", gap: space[4] }}>
        <NextText
          variant="caption"
          tone={preview() ? "muted" : "faint"}
          lines={1}
          style={{ flex: 1, minWidth: 0 }}
        >
          {preview() || text("nextNoMessagesYet")}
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
  onContextMenu?: (e: ContextMenuEvent) => void;
}) {
  const c = colors();
  const host = useHost();
  const el = () => nextElevation(c());
  const leadSeed = () => {
    const first = props.group.participants[0];
    return first ? resolveAgentAvatarSeed(host, first.agentId) : props.group.id;
  };
  const leadState = () =>
    memberFaceState(props.group.participants[0]?.status ?? "idle");
  const working = () =>
    props.group.participants.some((p) => p.status !== "idle");
  const tooltipLabel = () =>
    props.group.unread > 0
      ? `${props.group.name} (${props.group.unread})`
      : props.group.name;

  return (
    <View
      testID={`next-conv-row-${props.group.id}`}
      role="button"
      accessibilityLabel={props.group.name}
      accessibilityState={{ selected: props.active }}
      tooltip={nextHintTooltip(tooltipLabel(), { placement: "right" })}
      activeStyle={{ opacity: opacity.hover }}
      onPress={props.onPress}
      onContextMenu={props.onContextMenu}
      hoverStyle={
        props.active ? undefined : { backgroundColor: el().cardHover }
      }
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        position: "relative",
        width: control.md,
        height: control.md,
        alignSelf: "center",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: radius.md,
        ...(props.active ? el().cardStyle : el().cardGhostStyle),
        cursor: "pointer",
      }}
    >
      <WinkfoldAvatar
        testID={`next-conv-avatar-${props.group.id}`}
        seed={leadSeed()}
        size={collapsedGroupAvatarSize}
        shape="circle"
        state={leadState()}
      />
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

interface SidebarProps {
  page: Page;
  selectedConversation: string;
  collapsed: boolean;
  hideGroups?: boolean;
  previewStyle?: ViewStyle;
  onToggleCollapse: () => void;
  onNavigate: (page: Page) => void;
  onSelectConversation: (id: string) => void;
  onArchived?: (id: string) => void;
  onCreateGroup?: () => void;
  onSearch?: () => void;
  onSwitchHost?: (address: HostAddress) => void;
  onAddHost: () => void;
  onManageHosts: () => void;
}

export function NextSidebar(props: SidebarProps) {
  const c = colors();
  const text = useText();
  const host = useHost();
  const layout = () => sidebarNavLayout();
  const moreOpen = signal(
    sidebarNavLayout().more.includes(props.page as SidebarUtilityNavId),
  );
  const collapsedMoreOpen = signal(false);
  const dragState = signal<SidebarDragState | null>(null);
  const webMenu = signal<WebContextMenuState | null>(null);
  registerBackHandler({
    priority: "overlay",
    enabled: () => Boolean(webMenu()),
    onBack: () => {
      webMenu.set(null);
      return true;
    },
  });
  const renamingGroup = signal<ConversationSummary | undefined>(undefined);
  const resettingId = signal("");
  const archivingGroup = signal<ConversationSummary | undefined>(undefined);
  const el = () => nextElevation(c());
  const bodyMotion = createMotion();
  const transitionPhase = signal<"collapsing" | "expanding" | null>(null);
  let prevCollapsed = props.collapsed;
  let collapseRuns = 0;
  let gone = false;
  cleanup(() => {
    gone = true;
    ++collapseRuns;
    void bodyMotion.stop();
  });

  effect(() => {
    const nextCollapsed = props.collapsed;
    if (nextCollapsed === prevCollapsed) return;
    prevCollapsed = nextCollapsed;
    const run = ++collapseRuns;
    if (reduceMotion()) {
      bodyMotion.reset();
      transitionPhase.set(null);
      return;
    }
    const isCollapsing = nextCollapsed;
    const wasMoving = transitionPhase() !== null;
    const targetDuration = isCollapsing ? motion.pageOut : motion.pageIn;
    const easing = isCollapsing ? motion.close : motion.open;
    const startX = isCollapsing ? sidebarGlidePx : -sidebarGlidePx;
    transitionPhase.set(isCollapsing ? "collapsing" : "expanding");

    if (wasMoving) {
      void Promise.all([
        bodyMotion.translateX.stop(),
        bodyMotion.opacity.stop(),
      ]).then(([xRes, oRes]) => {
        if (gone || run !== collapseRuns) return;
        const fromX = Math.max(
          -sidebarGlidePx,
          Math.min(sidebarGlidePx, xRes.value),
        );
        const fromOpacity = Math.max(0, Math.min(1, oRes.value));
        const ratio = Math.max(
          Math.abs(fromX) / sidebarGlidePx,
          Math.abs(1 - fromOpacity) / (1 - sidebarStartOpacity),
        );
        const duration = Math.max(
          sidebarMinInterruptMs,
          Math.round(targetDuration * Math.min(1, ratio)),
        );
        void bodyMotion
          .play({
            keyframes: {
              translateX: [fromX, 0],
              opacity: [fromOpacity, 1],
            },
            duration,
            easing,
          })
          .then(() => {
            if (!gone && run === collapseRuns) transitionPhase.set(null);
          });
      });
      return;
    }

    bodyMotion.translateX.set(startX);
    bodyMotion.opacity.set(sidebarStartOpacity);
    void bodyMotion
      .play({
        keyframes: {
          translateX: [startX, 0],
          opacity: [sidebarStartOpacity, 1],
        },
        duration: targetDuration,
        easing,
      })
      .then(() => {
        if (!gone && run === collapseRuns) transitionPhase.set(null);
      });
  });

  const widthTransitionStyle = (): ViewStyle => {
    if (reduceMotion()) return {};
    const pendingPhase =
      props.collapsed !== prevCollapsed
        ? props.collapsed
          ? "collapsing"
          : "expanding"
        : transitionPhase();
    if (!pendingPhase) return {};
    if (platform.os !== "web") return {};
    return {
      transitionProperty: "all",
      transitionDuration:
        pendingPhase === "collapsing" ? motion.pageOut : motion.pageIn,
      transitionTimingFunction:
        pendingPhase === "collapsing" ? collapseCurve : expandCurve,
    };
  };

  const pinnedFrames = new Map<SidebarUtilityNavId, Bounds>();
  const moreFrames = new Map<SidebarUtilityNavId, Bounds>();
  let moreHeaderFrame: Bounds | null = null;
  let moreListFrame: Bounds | null = null;
  let dragStartedWithMoreCollapsed = false;
  let autoExpandedDuringDrag = false;

  const inboxCount = () => inboxItemsFromHost(host).length;
  const lastCaptainReply = () => host.captainConversation()?.lastMessageAt;
  const captainWorking = () => host.captain()?.status === "working";

  const moreBadgeCount = () =>
    !moreOpen() && layout().more.includes("pending") ? inboxCount() : 0;
  const collapsedMoreBadgeCount = () =>
    layout().more.includes("pending") ? inboxCount() : 0;

  const groupsLoad = useLoadState({ targets: () => ["conversations"] });
  const groups = () =>
    host
      .conversations()
      .filter((item) => !item.archived && item.kind === "group")
      .sort(
        (a, b) =>
          Math.max(b.lastMessageAt ?? 0, b.updatedAt) -
          Math.max(a.lastMessageAt ?? 0, a.updatedAt),
      );

  function handleFrameLayout(
    id: SidebarUtilityNavId,
    bucket: SidebarNavBucket,
    bounds: Bounds,
  ) {
    if (bucket === "pinned") {
      pinnedFrames.set(id, bounds);
    } else {
      moreFrames.set(id, bounds);
    }
  }

  function handleFrameRemove(
    id: SidebarUtilityNavId,
    bucket: SidebarNavBucket,
  ) {
    if (bucket === "pinned") {
      pinnedFrames.delete(id);
    } else {
      moreFrames.delete(id);
    }
  }

  function getStartFrameInNav(
    id: SidebarUtilityNavId,
    bucket: SidebarNavBucket,
  ): Bounds | null {
    if (bucket === "pinned") {
      return pinnedFrames.get(id) ?? null;
    }
    const frame = moreFrames.get(id);
    if (!frame || !moreListFrame) return null;
    return {
      origin: {
        x: moreListFrame.origin.x + frame.origin.x,
        y: moreListFrame.origin.y + frame.origin.y,
      },
      size: frame.size,
    };
  }

  function computeDropTarget(
    id: SidebarUtilityNavId,
    sourceBucket: SidebarNavBucket,
    pointerYInNav: number,
  ): SidebarNavDropTarget | null {
    return resolveSidebarNavDrop({
      layout: layout(),
      draggedId: id,
      sourceBucket,
      pointerY: pointerYInNav,
      moreOpen: moreOpen(),
      pinnedFrames,
      moreHeaderFrame,
      moreListFrame,
      moreFrames,
    });
  }

  function handleDragStart(
    _id: SidebarUtilityNavId,
    _bucket: SidebarNavBucket,
  ) {
    dragStartedWithMoreCollapsed = !moreOpen();
    autoExpandedDuringDrag = false;
    webMenu.set(null);
  }

  function handleDragMove(
    id: SidebarUtilityNavId,
    bucket: SidebarNavBucket,
    pointerYInNav: number,
    ghostLeft: number,
    ghostTop: number,
    ghostWidth: number,
  ) {
    const target = computeDropTarget(id, bucket, pointerYInNav);
    if (target?.bucket === "more" && !moreOpen()) {
      moreOpen.set(true);
      autoExpandedDuringDrag = true;
    }
    dragState.set({
      id,
      sourceBucket: bucket,
      ghostLeft,
      ghostTop,
      ghostWidth,
      target,
    });
  }

  function handleDragEnd(
    id: SidebarUtilityNavId,
    bucket: SidebarNavBucket,
    pointerYInNav: number | null,
    cancelled: boolean,
  ) {
    const active = dragState();
    const target =
      !cancelled && pointerYInNav !== null
        ? (computeDropTarget(id, bucket, pointerYInNav) ??
          active?.target ??
          null)
        : !cancelled
          ? (active?.target ?? null)
          : null;

    if (!cancelled && target && !target.isNoOp) {
      setSidebarNavLayout(
        moveSidebarNavItem(layout(), id, target.bucket, target.targetIndex),
      );
      if (autoExpandedDuringDrag) {
        if (
          (dragStartedWithMoreCollapsed &&
            target.bucket === "more" &&
            target.overMoreHeader) ||
          target.bucket === "pinned"
        ) {
          moreOpen.set(false);
        }
      }
    } else if (autoExpandedDuringDrag && dragStartedWithMoreCollapsed) {
      moreOpen.set(false);
    }

    dragState.set(null);
    dragStartedWithMoreCollapsed = false;
    autoExpandedDuringDrag = false;
  }

  function openContextMenu(
    testID: string,
    items: WebContextMenuState["items"],
    at: Point,
    note?: string,
  ): void {
    if (desktopAvailable) {
      const desktopItems: MenuItem[] = items.map((entry) =>
        "type" in entry
          ? entry
          : {
              label: entry.label,
              disabled: entry.disabled,
              onSelect: entry.onSelect,
            },
      );
      void Menu.popup(desktopItems, at);
      return;
    }
    webMenu.set({ testID, at, items, note });
  }

  function handleNavItemContextMenu(
    id: SidebarUtilityNavId,
    bucket: SidebarNavBucket,
    e: ContextMenuEvent,
  ) {
    const current = layout();
    const items: WebContextMenuState["items"] = [
      bucket === "pinned"
        ? {
            label: text("nextMoveToMore"),
            onSelect: () => {
              setSidebarNavLayout(moveSidebarNavItem(layout(), id, "more", 0));
            },
          }
        : {
            label: text("nextMoveOutOfMore"),
            onSelect: () => {
              const latest = layout();
              setSidebarNavLayout(
                moveSidebarNavItem(latest, id, "pinned", latest.pinned.length),
              );
            },
          },
      { type: "separator" },
      {
        label: text("nextResetDefaultOrder"),
        disabled: isDefaultSidebarNavLayout(current),
        onSelect: () => {
          resetSidebarNavLayout();
        },
      },
    ];
    openContextMenu("next-nav-context-menu", items, e.pagePosition);
  }

  function handleMoreContextMenu(e: ContextMenuEvent) {
    const items: WebContextMenuState["items"] = [
      {
        label: text("nextResetDefaultOrder"),
        disabled: isDefaultSidebarNavLayout(layout()),
        onSelect: () => {
          resetSidebarNavLayout();
        },
      },
    ];
    openContextMenu("next-nav-context-menu", items, e.pagePosition);
  }

  function resetItem(conversation: ConversationSummary) {
    return {
      label: uiText("resetContextMenu"),
      disabled: !host.can("conversations.resetContext"),
      onSelect: () => resettingId.set(conversation.id),
    };
  }

  function captainMenu(event: ContextMenuEvent) {
    const conversation = host.captainConversation();
    if (conversation)
      openContextMenu(
        "next-captain-context-menu",
        [resetItem(conversation)],
        event.pagePosition,
      );
  }

  function handleGroupContextMenu(
    group: ConversationSummary,
    e: ContextMenuEvent,
  ) {
    const editable = host.can("conversations.update");
    const items: WebContextMenuState["items"] = [
      {
        label: uiText("renameGroupMenu"),
        disabled: !editable,
        onSelect: () => {
          renamingGroup.set(group);
        },
      },
      resetItem(group),
      { type: "separator" },
      {
        label: uiText("archiveGroupMenu"),
        disabled: !editable,
        tone: "red",
        onSelect: () => {
          archivingGroup.set(group);
        },
      },
    ];
    openContextMenu(
      "next-conv-context-menu",
      items,
      e.pagePosition,
      editable ? undefined : uiText("groupsReadOnly"),
    );
  }

  const embedded = () => desktopWindow;
  const railWidth = () =>
    desktopWindow ? Math.max(sizes.rail, titleBar().left) : collapsedRailWidth;
  const actions = () => (
    <View
      style={{
        ...row,
        flex: 1,
        justifyContent: props.collapsed ? "center" : "flex-start",
      }}
    >
      <If when={!props.collapsed}>
        <NextHostSwitcher
          onSwitchHost={props.onSwitchHost}
          onAddHost={props.onAddHost}
          onManageHosts={props.onManageHosts}
        />
        <View style={{ flex: 1 }} />
        <If when={desktopWindow && props.onSearch}>
          <SidebarIconBtn
            testID="next-sidebar-search-btn"
            icon="search"
            label={text("searchConversations")}
            onPress={() => props.onSearch?.()}
          />
        </If>
      </If>
      <SidebarIconBtn
        testID="next-sidebar-collapse-btn"
        icon="sidebar"
        label={text(props.collapsed ? "expandSidebar" : "collapseSidebar")}
        showTooltip={props.collapsed}
        onPress={props.onToggleCollapse}
      />
    </View>
  );

  return (
    <View
      testID="next-desktop-sidebar"
      style={{
        position: "relative",
        width: props.collapsed
          ? railWidth()
          : nextOuterSidebarWidth(windowSize().width),
        height: "100%",
        flexShrink: 0,
        backgroundColor: navigationFill(el().recessed),
        borderRightWidth: !desktopWindow && el().isDark ? border.hair : 0,
        borderColor: el().railBorder,
        padding: space[8],
        paddingTop: embedded() ? 0 : space[8],
        gap: space[8],
        ...widthTransitionStyle(),
        ...props.previewStyle,
      }}
    >
      <If when={embedded()}>
        <View style={{ marginHorizontal: -space[8], flexShrink: 0 }}>
          <WindowBar embedded rail={props.collapsed}>
            <If when={!props.collapsed}>{actions()}</If>
          </WindowBar>
        </View>
      </If>
      <View
        testID="next-sidebar-body"
        accessibilityState={
          transitionPhase() !== null ? { busy: true } : undefined
        }
        style={{
          ...grow,
          minHeight: 0,
          gap: space[8],
          overflow: transitionPhase() !== null ? "hidden" : undefined,
          ...(transitionPhase() !== null ? bodyMotion.style : {}),
        }}
      >
        <If when={!embedded() || props.collapsed}>
          <View style={{ ...row, padding: space[2], flexShrink: 0 }}>
            {actions()}
          </View>
        </If>
        {/* Captain status card (status + last reply only) */}
        <View
          testID="next-captain-card"
          role="button"
          accessibilityLabel={text("captain")}
          accessibilityState={{ selected: props.page === "captain" }}
          tooltip={
            props.collapsed
              ? nextHintTooltip(
                  `${text("captain")} · ${text(captainWorking() ? "working" : "idle")}`,
                  { placement: "right" },
                )
              : undefined
          }
          activeStyle={{ opacity: opacity.hover }}
          onPress={() => props.onNavigate("captain")}
          onContextMenu={captainMenu}
          hoverStyle={{
            backgroundColor: el().cardHover,
            ...(el().isDark ? { borderColor: el().cardBorderHover } : {}),
          }}
          focusVisibleStyle={focusRing(c())}
          style={{
            ...row,
            justifyContent: props.collapsed ? "center" : "flex-start",
            gap: space[8],
            height: props.collapsed ? control.lg : undefined,
            paddingVertical: props.collapsed ? 0 : space[8],
            paddingHorizontal: props.collapsed ? space[4] : space[8],
            borderRadius: radius.lg,
            ...(desktopWindow
              ? { backgroundColor: c().selectedSoft }
              : el().cardStyle),
            flexShrink: 0,
            cursor: "pointer",
          }}
        >
          <CaptainBloomAvatar
            testID="next-captain-avatar"
            size={props.collapsed ? collapsedCaptainAvatarSize : undefined}
          />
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
              <NextText variant="caption" tone="muted" tabular lines={1}>
                {lastCaptainReply()
                  ? uiText("captainLastReply", {
                      time: messageTime(lastCaptainReply()!, false),
                    })
                  : text("captainNoConversation")}
              </NextText>
            </View>
          </If>
        </View>

        {/* Utility navigation: customizable pinned items + 更多 (collapsible group) */}
        <View
          web={{ element: "nav" }}
          style={{ position: "relative", gap: space[1], flexShrink: 0 }}
        >
          <If
            when={
              !props.collapsed &&
              layout().pinned.length === 0 &&
              dragState()?.sourceBucket === "more" &&
              dragState()?.target?.bucket === "pinned"
            }
          >
            <View
              testID="next-nav-pinned-drop-zone"
              style={{
                ...row,
                justifyContent: "center",
                paddingVertical: space[4],
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                borderWidth: border.hair,
                borderStyle: "dashed",
                borderColor: c().ring,
                backgroundColor: c().selectedSoft,
              }}
            >
              <NextText variant="caption" tone="ink" lines={1}>
                {text("nextSidebarDropHere")}
              </NextText>
            </View>
          </If>

          <Each of={layout().pinned} key={(id) => id}>
            {(id) => (
              <DraggableSidebarNavItem
                id={id()}
                bucket="pinned"
                active={props.page === id()}
                collapsed={props.collapsed}
                badgeCount={id() === "pending" ? inboxCount() : undefined}
                dragDimmed={dragState()?.id === id()}
                onNavigate={(navId) => props.onNavigate(navId)}
                onContextMenu={handleNavItemContextMenu}
                onFrameLayout={handleFrameLayout}
                onFrameRemove={handleFrameRemove}
                getStartFrameInNav={getStartFrameInNav}
                onDragStart={handleDragStart}
                onDragMove={handleDragMove}
                onDragEnd={handleDragEnd}
              />
            )}
          </Each>

          <If
            when={!props.collapsed}
            else={
              <If when={layout().more.length > 0}>
                <NextPopover
                  open={collapsedMoreOpen()}
                  onOpenChange={collapsedMoreOpen.set}
                  placement="right"
                  align="start"
                  offset={space[8]}
                  popupStyle={{
                    minWidth: collapsedMorePopoverMinWidth,
                    padding: space[4],
                    gap: space[1],
                  }}
                  trigger={
                    <SidebarNavItem
                      testID="next-nav-more"
                      icon="more"
                      label={text("more")}
                      active={
                        collapsedMoreOpen() ||
                        layout().more.includes(
                          props.page as SidebarUtilityNavId,
                        )
                      }
                      collapsed
                      muted={
                        !collapsedMoreOpen() &&
                        !layout().more.includes(
                          props.page as SidebarUtilityNavId,
                        )
                      }
                      badgeCount={collapsedMoreBadgeCount()}
                      suppressTooltip={collapsedMoreOpen()}
                    />
                  }
                >
                  <View
                    testID="next-nav-more-popover"
                    style={{ gap: space[1] }}
                  >
                    <Each of={layout().more} key={(id) => id}>
                      {(id) => {
                        const meta = () => UTILITY_NAV_ITEMS[id()];
                        return (
                          <SidebarNavItem
                            testID={meta().testID}
                            icon={meta().icon}
                            label={text(meta().labelKey)}
                            active={props.page === id()}
                            badgeCount={
                              id() === "pending" ? inboxCount() : undefined
                            }
                            onPress={() => {
                              collapsedMoreOpen.set(false);
                              props.onNavigate(id());
                            }}
                          />
                        );
                      }}
                    </Each>
                  </View>
                </NextPopover>
              </If>
            }
          >
            <SidebarNavItem
              testID="next-nav-more"
              icon="more"
              label={text("more")}
              muted
              badgeCount={moreBadgeCount()}
              badgeTone="red"
              badgeTestID="next-nav-more-badge"
              chevronOpen={moreOpen()}
              dropHighlighted={Boolean(dragState()?.target?.overMoreHeader)}
              onLayout={({ bounds }) => {
                moreHeaderFrame = bounds;
              }}
              onPress={() => moreOpen.set(!moreOpen())}
              onContextMenu={handleMoreContextMenu}
            />
            <If when={moreOpen()}>
              <View
                onLayout={({ bounds }) => {
                  moreListFrame = bounds;
                }}
                style={{ gap: space[1], paddingLeft: space[8] }}
              >
                <If when={layout().more.length === 0}>
                  <View
                    testID="next-nav-more-empty-hint"
                    style={{
                      ...row,
                      paddingVertical: space[4],
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      borderWidth: border.hair,
                      borderStyle: "dashed",
                      borderColor:
                        dragState()?.target?.bucket === "more"
                          ? c().ring
                          : el().surfaceBorder,
                      backgroundColor:
                        dragState()?.target?.bucket === "more"
                          ? c().selectedSoft
                          : "transparent",
                    }}
                  >
                    <NextText variant="caption" tone="muted" lines={1}>
                      {text("nextSidebarDropHere")}
                    </NextText>
                  </View>
                </If>
                <Each of={layout().more} key={(id) => id}>
                  {(id) => (
                    <DraggableSidebarNavItem
                      id={id()}
                      bucket="more"
                      active={props.page === id()}
                      collapsed={false}
                      badgeCount={id() === "pending" ? inboxCount() : undefined}
                      dragDimmed={dragState()?.id === id()}
                      onNavigate={(navId) => props.onNavigate(navId)}
                      onContextMenu={handleNavItemContextMenu}
                      onFrameLayout={handleFrameLayout}
                      onFrameRemove={handleFrameRemove}
                      getStartFrameInNav={getStartFrameInNav}
                      onDragStart={handleDragStart}
                      onDragMove={handleDragMove}
                      onDragEnd={handleDragEnd}
                    />
                  )}
                </Each>
              </View>
            </If>
          </If>

          <If when={dragState()?.target && !dragState()!.target!.isNoOp}>
            <View
              testID="next-nav-drop-indicator"
              style={{
                position: "absolute",
                pointerEvents: "none",
                left: dragState()!.target!.indented ? space[8] : 0,
                right: 0,
                top: Math.max(0, dragState()!.target!.indicatorY - border.hair),
                height: border.thick,
                borderRadius: radius.pill,
                backgroundColor: c().ring,
                zIndex: layer.sticky,
              }}
            />
          </If>
        </View>

        {/* Group chats section: in Scrollable Tiling mode, keep a single nav button to return to Chat UI while the group tabs live above Chat */}
        <If
          when={!props.hideGroups}
          else={
            <View style={{ ...grow, gap: space[2] }}>
              <SidebarNavItem
                testID="next-nav-groups"
                icon="chat"
                label={text("nextGroupsHeader")}
                active={props.page === "chat"}
                collapsed={props.collapsed}
                onPress={() => props.onNavigate("chat")}
              />
            </View>
          }
        >
          <If
            when={!props.collapsed}
            else={
              <View style={{ ...grow, alignItems: "center", gap: space[4] }}>
                <If when={props.onCreateGroup}>
                  <SidebarIconBtn
                    testID="next-sidebar-collapsed-new-group-btn"
                    icon="plus"
                    sm
                    showTooltip
                    label={text("newGroup")}
                    onPress={() => props.onCreateGroup?.()}
                  />
                </If>
                <NextScroll
                  style={{ ...grow, width: "100%" }}
                  scrollbar={false}
                >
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
                          onContextMenu={(e) =>
                            handleGroupContextMenu(group(), e)
                          }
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
                <If when={!desktopWindow && props.onSearch}>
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
            <NextScroll
              style={{ ...grow, marginHorizontal: -space[8] }}
              scrollbar={false}
            >
              <View
                style={{
                  gap: space[4],
                  paddingHorizontal: space[8],
                  paddingTop: space[4],
                  paddingBottom: space[8],
                }}
              >
                <If
                  when={groups().length > 0}
                  else={
                    <NextEmptyState
                      testID="next-sidebar-groups-empty"
                      size="row"
                      load={groupsLoad}
                      loading={
                        <NextListSkeleton
                          label={uiText("loadingConversations")}
                          compact
                          rows={4}
                        />
                      }
                      empty={{
                        title: text("nextNoGroups"),
                      }}
                    />
                  }
                >
                  <Each of={groups()} key={(item) => item.id}>
                    {(group) => (
                      <GroupChatRow
                        group={group()}
                        active={
                          props.page === "chat" &&
                          props.selectedConversation === group().id
                        }
                        onPress={() => props.onSelectConversation(group().id)}
                        onContextMenu={(e) =>
                          handleGroupContextMenu(group(), e)
                        }
                      />
                    )}
                  </Each>
                </If>
              </View>
            </NextScroll>
          </If>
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
      </View>
      <If when={!props.collapsed}>
        <PaneHandle
          pane="sidebar"
          max={nextOuterSidebarLimits(windowSize().width).max}
        />
      </If>

      {/* Floating drag ghost */}
      <If when={dragState()}>
        {(drag) => {
          const meta = () => UTILITY_NAV_ITEMS[drag().id];
          return (
            <Overlay
              style={{ ...fill, zIndex: layer.toast, pointerEvents: "none" }}
            >
              <View
                testID="next-nav-drag-ghost"
                style={{
                  position: "absolute",
                  pointerEvents: "none",
                  left: 0,
                  top: 0,
                  transform: [
                    { translateX: drag().ghostLeft },
                    { translateY: drag().ghostTop },
                  ],
                  width: drag().ghostWidth,
                  ...row,
                  justifyContent: "space-between",
                  paddingVertical: space[4],
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  ...el().popoverStyle,
                }}
              >
                <View style={{ ...row, gap: space[8], minWidth: 0 }}>
                  <KubaiIcon name={meta().icon} />
                  <NextText
                    variant="small"
                    tone="ink"
                    weight={weight.strong}
                    lines={1}
                  >
                    {text(meta().labelKey)}
                  </NextText>
                </View>
                <If when={drag().id === "pending" && inboxCount() > 0}>
                  <NumBadge count={inboxCount()} tone="red" />
                </If>
              </View>
            </Overlay>
          );
        }}
      </If>

      {/* Web context menu fallback */}
      <If when={webMenu()}>
        {(menu) => {
          const enter = menuEnter("top left");
          return (
            <Overlay
              anchor={menu().at}
              placement="bottom"
              align="start"
              offset={space[2]}
              onPressOutside={() => webMenu.set(null)}
              onCancel={() => webMenu.set(null)}
            >
              <View
                testID={menu().testID}
                style={{
                  padding: space[4],
                  borderRadius: radius.md,
                  gap: space[2],
                  ...el().popoverStyle,
                  ...enter(),
                }}
              >
                <Each of={menu().items}>
                  {(entry) => {
                    const item = entry();
                    if ("type" in item) {
                      return (
                        <View
                          style={{
                            height: border.hair,
                            backgroundColor: el().surfaceBorder,
                            marginVertical: space[2],
                          }}
                        />
                      );
                    }
                    return (
                      <View
                        role="menuitem"
                        disabled={item.disabled}
                        onPress={() => {
                          if (item.disabled) return;
                          webMenu.set(null);
                          item.onSelect();
                        }}
                        hoverStyle={
                          item.disabled
                            ? undefined
                            : { backgroundColor: el().cardHover }
                        }
                        activeStyle={
                          item.disabled
                            ? undefined
                            : {
                                backgroundColor: el().cardHover,
                                opacity: opacity.hover,
                              }
                        }
                        style={{
                          paddingVertical: space[4],
                          paddingHorizontal: space[8],
                          borderRadius: radius.sm,
                          opacity: item.disabled ? opacity.disabled : undefined,
                          cursor: item.disabled ? "default" : "pointer",
                        }}
                      >
                        <NextText
                          variant="small"
                          tone={
                            item.disabled
                              ? "muted"
                              : item.tone === "red"
                                ? "red"
                                : "ink"
                          }
                        >
                          {item.label}
                        </NextText>
                      </View>
                    );
                  }}
                </Each>
                <If when={menu().note}>
                  {(note) => (
                    <NextText
                      variant="caption"
                      tone="muted"
                      style={{
                        paddingVertical: space[4],
                        paddingHorizontal: space[8],
                      }}
                    >
                      {note()}
                    </NextText>
                  )}
                </If>
              </View>
            </Overlay>
          );
        }}
      </If>

      <If when={renamingGroup()}>
        {(group) => (
          <NextRenameGroupModal
            group={group()}
            onClose={() => renamingGroup.set(undefined)}
          />
        )}
      </If>
      <If when={host.conversation(resettingId())}>
        {(conversation) => (
          <NextResetConversationContextModal
            conversation={conversation()}
            onClose={() => resettingId.set("")}
          />
        )}
      </If>
      <If when={archivingGroup()}>
        {(group) => (
          <NextArchiveGroupModal
            group={group()}
            onArchived={(id) => props.onArchived?.(id)}
            onClose={() => archivingGroup.set(undefined)}
          />
        )}
      </If>
    </View>
  );
}
