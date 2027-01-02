import type {
  ArtifactView,
  BoardTaskView,
  MemberView,
  ProjectView,
} from "@eta/client-contracts";
import type {
  Bounds,
  ContextMenuEvent,
  Edges,
  GestureResponderEvent,
  PanResponderGestureState,
  Point,
  PressEvent,
} from "nsh";
import type { MenuItem } from "nsh/desktop";
import type { ArtifactPreviewTarget } from "../../../shared/artifact-preview";
import type {
  HorizontalTabDropTarget,
  RightTabId,
} from "../../../shared/next-layout-order";
import type { KubaiIconName } from "../../ui/kubai-icon";
import {
  cleanup,
  effect,
  Overlay,
  PanResponder,
  reduceMotion,
  signal,
  View,
  windowSize,
} from "nsh";
import { isAvailable as desktopAvailable, Menu } from "nsh/desktop";
import { paneWidth } from "../../../app/pane-width";
import { PaneHandle } from "../../../app/split-pane";
import { navigationFill } from "../../../desktop/material";
import { useText } from "../../../i18n";
import { registerBackHandler } from "../../../shared/back-handler";
import { menuEnter } from "../../../shared/motion";
import {
  isDefaultRightTabOrder,
  moveRightTab,
  resetRightTabOrder,
  resolveHorizontalTabDrop,
  rightTabOrder,
  setRightTabOrder,
} from "../../../shared/next-layout-order";
import { canHover } from "../../../shared/pointer";
import {
  createLeavingSnapshot,
  createPushTransition,
  MIN_PUSH_TRAVEL_PX,
} from "../../../shared/push-transition";
import {
  colors,
  fill,
  focusRing,
  grow,
  nextElevation,
  row,
} from "../../../shared/theme";
import {
  border,
  control,
  layer,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { KubaiIcon, nextHintTooltip, NextScroll, NextText } from "../../ui";
import { NextArtifactsTab } from "./artifacts-tab";
import { NextCaptainAvatarControls } from "./captain-avatar-controls";
import { NextCaptainModelControls } from "./captain-model-controls";
import { NextFilesTab } from "./files-tab";
import { NextMembersTab } from "./members-tab";
import { NextTasksTab } from "./tasks-tab";
import { NextTerminalTab } from "./terminal-tab";

export type NextRightTab = RightTabId;

export function resolveRightSidebarPushTravel(params: {
  measuredWidth: number;
  sheet?: boolean;
  viewportWidth: number;
  panelWidth: number;
}): number {
  const measured = Math.round(params.measuredWidth);
  if (measured > 0) return Math.max(MIN_PUSH_TRAVEL_PX, measured);
  if (params.sheet) {
    return Math.max(MIN_PUSH_TRAVEL_PX, Math.round(params.viewportWidth));
  }
  return Math.max(200, Math.round(params.panelWidth));
}

// design-value: concept v73 .ctx-drawer is 292px wide, .ctx-tabbar-wrap is 44px tall
const tabbarHeight = 44;
// design-value: 5px horizontal drag threshold to distinguish tab drags from clicks
const tabDragThreshold = 5;
// design-value: segmented control sliding thumb timing (matches shared motion.open)
const segSlideMs = 220;
/** How long after the panel's last width change its scroll indicator may show again. */
const resizeSettleMs = 200;
const segEasing = "cubic-bezier(0.32, 0.72, 0, 1)" as const;

function tabIcon(id: RightTabId): KubaiIconName {
  switch (id) {
    case "members":
      return "context";
    case "tasks":
      return "tasks";
    case "artifacts":
      return "artifact";
    case "files":
      return "folder";
    case "terminal":
      return "terminal";
  }
}

interface RightTabDragState {
  id: RightTabId;
  icon: KubaiIconName;
  label: string;
  ghostLeft: number;
  ghostTop: number;
  target: HorizontalTabDropTarget | null;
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

function DraggableRightTab(props: {
  id: RightTabId;
  icon: KubaiIconName;
  label: string;
  active: boolean;
  draggable?: boolean;
  hasThumb: boolean;
  dragDimmed: boolean;
  onSelect: () => void;
  onContextMenu: (e: ContextMenuEvent) => void;
  onFrameLayout: (id: RightTabId, bounds: Bounds) => void;
  onFrameRemove: (id: RightTabId) => void;
  getStartFrame: (id: RightTabId) => Bounds | null;
  onDragStart: () => void;
  onDragMove: (
    id: RightTabId,
    label: string,
    pointerXInTablist: number,
    ghostLeft: number,
    ghostTop: number,
  ) => void;
  onDragEnd: (
    id: RightTabId,
    pointerXInTablist: number | null,
    cancelled: boolean,
  ) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const hovered = signal(false);

  let pressOffset: Point | null = null;
  let originPage: Point | null = null;
  let startFrame: Bounds | null = null;
  let suppressNextPress = false;

  cleanup(() => {
    props.onFrameRemove(props.id);
  });

  function computeDragPositions(
    e: GestureResponderEvent,
    g: PanResponderGestureState,
  ) {
    const frame = startFrame ?? props.getStartFrame(props.id);
    if (!frame) return null;
    startFrame = frame;

    const origin = originPage ?? { x: g.x0, y: g.y0 };
    const page = currentPagePoint(e, g, origin);
    const totalDx = page.x - origin.x;
    const grabX = clampValue(
      pressOffset?.x ?? frame.size.width / 2,
      0,
      frame.size.width,
    );
    const grabY = clampValue(
      pressOffset?.y ?? frame.size.height / 2,
      0,
      frame.size.height,
    );
    const pointerXInTablist = frame.origin.x + grabX + totalDx;
    const ghostLeft = Math.max(space[4], page.x - grabX);
    const ghostTop = Math.max(space[4], page.y - grabY);

    return { pointerXInTablist, ghostLeft, ghostTop };
  }

  const responder = PanResponder.create({
    onStartShouldSetPanResponder: (e, g) => {
      if (props.draggable === false) return false;
      suppressNextPress = false;
      pressOffset = { x: e.locationX, y: e.locationY };
      originPage = {
        x: Number.isFinite(e.pageX) ? e.pageX : g.x0,
        y: Number.isFinite(e.pageY) ? e.pageY : g.y0,
      };
      return false;
    },
    onMoveShouldSetPanResponder: (e, g) => {
      if (props.draggable === false) return false;
      if (Math.abs(g.dx) < tabDragThreshold) return false;
      if (!originPage) {
        originPage = { x: g.x0, y: g.y0 };
      }
      if (!pressOffset) {
        pressOffset = { x: e.locationX - g.dx, y: e.locationY - g.dy };
      }
      startFrame = props.getStartFrame(props.id);
      return Boolean(startFrame);
    },
    onPanResponderGrant: (e, g) => {
      suppressNextPress = true;
      props.onDragStart();
      const pos = computeDragPositions(e, g);
      if (pos) {
        props.onDragMove(
          props.id,
          props.label,
          pos.pointerXInTablist,
          pos.ghostLeft,
          pos.ghostTop,
        );
      }
    },
    onPanResponderMove: (e, g) => {
      const pos = computeDragPositions(e, g);
      if (pos) {
        props.onDragMove(
          props.id,
          props.label,
          pos.pointerXInTablist,
          pos.ghostLeft,
          pos.ghostTop,
        );
      }
    },
    onPanResponderRelease: (e, g) => {
      const pos = computeDragPositions(e, g);
      props.onDragEnd(props.id, pos ? pos.pointerXInTablist : null, false);
      pressOffset = null;
      originPage = null;
      startFrame = null;
      setTimeout(() => {
        suppressNextPress = false;
      }, 0);
    },
    onPanResponderTerminate: () => {
      props.onDragEnd(props.id, null, true);
      pressOffset = null;
      originPage = null;
      startFrame = null;
      setTimeout(() => {
        suppressNextPress = false;
      }, 0);
    },
  });

  return (
    <View
      testID={`next-rtab-${props.id}`}
      role="tab"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.active }}
      tooltip={
        props.active
          ? undefined
          : nextHintTooltip(props.label, { placement: "bottom" })
      }
      {...responder.panHandlers}
      onLayout={({ bounds }) => props.onFrameLayout(props.id, bounds)}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPressDown={(e: PressEvent) => {
        suppressNextPress = false;
        pressOffset = e.position;
        originPage = e.pagePosition;
      }}
      onPress={(e: PressEvent) => {
        if (e.clickCount !== 0 && suppressNextPress) {
          suppressNextPress = false;
          return;
        }
        props.onSelect();
      }}
      onContextMenu={props.onContextMenu}
      hoverStyle={
        props.active
          ? undefined
          : { backgroundColor: el().isDark ? el().cardHover : c().selected }
      }
      activeStyle={{ opacity: opacity.hover }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        position: "relative",
        zIndex: 1,
        justifyContent: "center",
        flexShrink: 0,
        width: props.active ? undefined : control.md,
        height: control.md,
        gap: space[4],
        paddingHorizontal: props.active ? space[8] : 0,
        borderRadius: radius.md,
        ...(props.active
          ? props.hasThumb
            ? el().cardGhostStyle
            : el().cardStyle
          : el().cardGhostStyle),
        opacity: props.dragDimmed ? opacity.disabled : undefined,
        cursor: "pointer",
      }}
    >
      <KubaiIcon name={props.icon} sm hovered={hovered()} />
      <If when={props.active}>
        <NextText variant="small" tone="ink" weight={weight.strong} lines={1}>
          {props.label}
        </NextText>
      </If>
    </View>
  );
}

/**
 * Full-height desktop right sidebar flush to page top (`292px`, tonal `surface` background)
 * with 5 customizable tabs: 成员, 任务, 产物, 文件, 终端.
 * Captain's own conversation adds the model and thinking-level controls at the top of 成员.
 * A group chat keeps the same five tabs.
 */
export function NextRightSidebar(props: {
  tab: NextRightTab;
  onTabChange: (tab: NextRightTab) => void;
  /** Captain's own conversation, not a group that merely lists Captain. */
  captain?: boolean;
  drawer?: boolean;
  sheet?: boolean;
  onDockedLeavingChange?: (leaving: boolean) => void;
  insets?: () => Edges;
  onCloseDrawer?: () => void;
  conversationId: string;
  conversationName: string;
  isGroup: boolean;
  archived: boolean;
  stewardId?: string | null;
  members: MemberView[];
  tasks: BoardTaskView[];
  artifacts: ArtifactView[];
  project?: ProjectView;
  dockedTaskId: string;
  onSelectTask: (taskId: string) => void;
  onCreateTask: () => void;
  onOpenArtifact: (artifact: ArtifactPreviewTarget, version?: number) => void;
  onOpenCaptain: () => void;
  onMentionFile?: (path: string) => void;
  /** The panel's width, kept by the caller (a tiling column shares its width with its chat); the device's otherwise. */
  panelWidth?: number;
  /** Where a drag of the panel's edge goes when the caller keeps its width. */
  onPanelResize?: (next: number) => void;
  /** Told when the panel's edge starts and stops being dragged, for what follows it without animating. */
  onPanelDragChange?: (dragging: boolean) => void;
  /** Narrower than the panel's own widest, where the caller needs the room (a tiling column's chat). */
  panelMax?: number;
}) {
  const c = colors();
  const text = useText();
  const el = () => nextElevation(c());
  const topInset = () => props.insets?.().top ?? 0;
  const rightInset = () => props.insets?.().right ?? 0;
  const bottomInset = () => props.insets?.().bottom ?? 0;
  const dragState = signal<RightTabDragState | null>(null);
  const webMenu = signal<{
    at: Point;
    disabled: boolean;
  } | null>(null);
  registerBackHandler({
    priority: "overlay",
    enabled: () => Boolean(webMenu()),
    onBack: () => {
      webMenu.set(null);
      return true;
    },
  });
  const tabFrames = new Map<RightTabId, Bounds>();
  const frameRev = signal(0);
  const thumbAnimated = signal(false);

  const activeFrame = (): Bounds | null => {
    frameRev();
    return tabFrames.get(props.tab) ?? null;
  };

  function selectTab(next: RightTabId) {
    if (next === props.tab) return;
    props.onTabChange(next);
  }

  const dockedTaskOpen = () =>
    props.tab === "tasks" && Boolean(props.dockedTaskId);

  const tabLabel = (id: RightTabId): string => {
    switch (id) {
      case "members":
        return text("nextMembers");
      case "tasks":
        return text("tasks");
      case "artifacts":
        return text("nextArtifacts");
      case "files":
        return text("nextFiles");
      case "terminal":
        return text("nextTerminal");
    }
  };

  const tabs = () =>
    rightTabOrder().map((id) => ({
      id,
      icon: tabIcon(id),
      label: tabLabel(id),
    }));

  function handleTabContextMenu(e: ContextMenuEvent) {
    const disabled = isDefaultRightTabOrder(rightTabOrder());
    const items: MenuItem[] = [
      {
        label: text("nextResetDefaultOrder"),
        disabled,
        onSelect: () => {
          resetRightTabOrder();
        },
      },
    ];
    if (desktopAvailable) {
      void Menu.popup(items, e.pagePosition);
      return;
    }
    webMenu.set({ at: e.pagePosition, disabled });
  }

  function handleDragMove(
    id: RightTabId,
    label: string,
    pointerXInTablist: number,
    ghostLeft: number,
    ghostTop: number,
  ) {
    const target = resolveHorizontalTabDrop({
      order: rightTabOrder(),
      draggedId: id,
      pointerX: pointerXInTablist,
      frames: tabFrames,
    });
    dragState.set({
      id,
      icon: tabIcon(id),
      label,
      ghostLeft,
      ghostTop,
      target,
    });
  }

  function handleDragEnd(
    id: RightTabId,
    pointerXInTablist: number | null,
    cancelled: boolean,
  ) {
    const active = dragState();
    const order = rightTabOrder();
    const target =
      !cancelled && pointerXInTablist !== null
        ? (resolveHorizontalTabDrop({
            order,
            draggedId: id,
            pointerX: pointerXInTablist,
            frames: tabFrames,
          }) ??
          active?.target ??
          null)
        : !cancelled
          ? (active?.target ?? null)
          : null;

    if (!cancelled && target && !target.isNoOp) {
      setRightTabOrder(moveRightTab(order, id, target.targetIndex));
    }
    dragState.set(null);
  }

  const measuredWidth = signal(0);
  const width = () => props.panelWidth ?? paneWidth("nextPanel");
  const livePanelWidth = () =>
    measuredWidth() > 0
      ? measuredWidth()
      : props.sheet
        ? windowSize().width
        : width();
  /** The panel's width is being dragged (or nudged by the keyboard): its scroll indicator waits
   * it out, as it cannot follow a width, and is back a moment after the last change. */
  const resizing = signal(false);
  let resizedTimer: ReturnType<typeof setTimeout> | undefined;
  const noteResized = () => {
    resizing.set(true);
    if (resizedTimer !== undefined) clearTimeout(resizedTimer);
    resizedTimer = setTimeout(() => {
      resizedTimer = undefined;
      resizing.set(false);
    }, resizeSettleMs);
  };
  cleanup(() => {
    if (resizedTimer !== undefined) clearTimeout(resizedTimer);
  });
  const dockedPushTravel = () =>
    resolveRightSidebarPushTravel({
      measuredWidth: measuredWidth(),
      sheet: props.sheet,
      viewportWidth: windowSize().width,
      panelWidth: width(),
    });
  const dockedPushEnterMs = 200;
  const dockedPushExitMs = 160;
  const dockedPushParallax = 0.14;
  const dockedPushScrim = 0.6;
  const dockedPush = createPushTransition({
    travel: dockedPushTravel,
    parallaxRatio: dockedPushParallax,
    scrimOpacity: dockedPushScrim,
    enterDuration: dockedPushEnterMs,
    exitDuration: dockedPushExitMs,
  });
  effect(() => {
    props.onDockedLeavingChange?.(dockedPush.leaving());
  });
  cleanup(() => {
    props.onDockedLeavingChange?.(false);
  });
  const leavingDockedTaskId = createLeavingSnapshot(() =>
    dockedTaskOpen() ? props.dockedTaskId : undefined,
  );
  let prevConvId = props.conversationId;
  let prevTab = props.tab;
  let prevDockedOpen = dockedTaskOpen();
  let switchedToTasksInTick = false;
  effect(() => {
    const convId = props.conversationId;
    const tab = props.tab;
    const isOpen = dockedTaskOpen();
    const sameConv = convId === prevConvId;
    const tabChanged = tab !== prevTab;
    if (tabChanged && tab === "tasks") {
      switchedToTasksInTick = true;
      queueMicrotask(() => {
        switchedToTasksInTick = false;
      });
    } else if (tabChanged || !sameConv) {
      switchedToTasksInTick = false;
    }
    const stayedOnTasks =
      sameConv &&
      prevTab === "tasks" &&
      tab === "tasks" &&
      !switchedToTasksInTick;
    const changedOpen = isOpen !== prevDockedOpen;
    prevConvId = convId;
    prevTab = tab;
    prevDockedOpen = isOpen;

    if (!stayedOnTasks) {
      if (dockedPush.animating()) dockedPush.settle();
      return;
    }
    if (!changedOpen) return;
    if (isOpen) void dockedPush.enter();
    else void dockedPush.leave();
  });

  return (
    <View
      testID="next-right-sidebar"
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0) measuredWidth.set(bounds.size.width);
      }}
      style={{
        position: "relative",
        width: props.drawer ? "100%" : width(),
        height: props.drawer ? "100%" : undefined,
        flexShrink: 0,
        backgroundColor: props.drawer
          ? el().recessed
          : navigationFill(el().recessed),
        borderLeftWidth: !props.drawer && el().isDark ? border.hair : 0,
        borderColor: el().railBorder,
        paddingTop: topInset(),
        paddingRight: rightInset(),
      }}
    >
      <View style={{ ...grow, overflow: "hidden" }}>
        <View
          style={{
            ...row,
            justifyContent: "space-between",
            height: tabbarHeight,
            paddingHorizontal: space[12],
            gap: space[4],
            flexShrink: 0,
          }}
        >
          <View
            role="tablist"
            style={{
              position: "relative",
              ...row,
              minWidth: 0,
              padding: space[2],
              gap: space[2],
              borderRadius: radius.lg,
              backgroundColor: el().isDark ? el().canvas : c().selectedSoft,
              borderWidth: el().isDark ? border.hair : 0,
              borderColor: el().isDark ? el().surfaceBorder : undefined,
            }}
          >
            <If when={dragState() ? null : activeFrame()}>
              {(frame) => (
                <View
                  testID="next-rtab-thumb"
                  style={{
                    position: "absolute",
                    pointerEvents: "none",
                    left: 0,
                    top: frame().origin.y,
                    height: frame().size.height,
                    width: frame().size.width,
                    borderRadius: radius.md,
                    zIndex: 0,
                    ...el().cardStyle,
                    transform: [{ translateX: frame().origin.x }],
                    ...(thumbAnimated() && !reduceMotion()
                      ? {
                          transitionProperty: "transform",
                          transitionDuration: segSlideMs,
                          transitionTimingFunction: segEasing,
                        }
                      : {}),
                  }}
                />
              )}
            </If>
            <Each of={tabs()} key={(t) => t.id}>
              {(tab) => (
                <DraggableRightTab
                  id={tab().id}
                  icon={tab().icon}
                  label={tab().label}
                  active={props.tab === tab().id}
                  draggable={!props.drawer}
                  hasThumb={Boolean(activeFrame() && !dragState())}
                  dragDimmed={dragState()?.id === tab().id}
                  onSelect={() => selectTab(tab().id)}
                  onContextMenu={handleTabContextMenu}
                  onFrameLayout={(id, bounds) => {
                    const prev = tabFrames.get(id);
                    if (
                      prev &&
                      Math.abs(prev.origin.x - bounds.origin.x) < 0.25 &&
                      Math.abs(prev.size.width - bounds.size.width) < 0.25
                    ) {
                      return;
                    }
                    tabFrames.set(id, bounds);
                    frameRev.set(frameRev() + 1);
                    if (!thumbAnimated() && id === props.tab) {
                      setTimeout(() => thumbAnimated.set(true), 0);
                    }
                  }}
                  onFrameRemove={(id) => {
                    tabFrames.delete(id);
                    frameRev.set(frameRev() + 1);
                  }}
                  getStartFrame={(id) => tabFrames.get(id) ?? null}
                  onDragStart={() => {
                    webMenu.set(null);
                  }}
                  onDragMove={handleDragMove}
                  onDragEnd={handleDragEnd}
                />
              )}
            </Each>

            <If when={dragState()?.target && !dragState()!.target!.isNoOp}>
              <View
                testID="next-rtab-drop-indicator"
                style={{
                  position: "absolute",
                  pointerEvents: "none",
                  left: dragState()!.target!.indicatorX,
                  top: space[4],
                  bottom: space[4],
                  width: border.thick,
                  borderRadius: radius.pill,
                  backgroundColor: c().ring,
                  zIndex: layer.sticky,
                }}
              />
            </If>
          </View>
          <If when={props.drawer && props.onCloseDrawer}>
            <View
              testID="next-right-sidebar-close"
              role="button"
              accessibilityLabel={text("close")}
              tooltip={nextHintTooltip(text("close"), {
                placement: "bottom",
                align: "end",
              })}
              onPress={() => props.onCloseDrawer?.()}
              hitSlop={!canHover ? (control.touch - control.sm) / 2 : undefined}
              hoverStyle={
                canHover ? { backgroundColor: el().cardHover } : undefined
              }
              activeStyle={{ opacity: opacity.hover }}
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
              <KubaiIcon name="close" sm />
            </View>
          </If>
        </View>

        <View
          style={{
            ...grow,
            position: "relative",
            overflow: "hidden",
            minHeight: 0,
            display: props.tab === "terminal" ? "none" : "flex",
          }}
        >
          <NextScroll
            scrollbar={resizing() ? false : undefined}
            style={{
              ...grow,
              display:
                dockedTaskOpen() && !dockedPush.animating() ? "none" : "flex",
              ...dockedPush.underStyle(),
            }}
            contentStyle={{
              width: "100%",
              maxWidth: "100%",
              minWidth: 0,
              paddingTop: space[2],
              paddingHorizontal: space[12],
              paddingBottom: space[12] + bottomInset(),
              gap: space[8],
            }}
          >
            <If when={props.captain && props.tab === "members"}>
              <NextCaptainAvatarControls />
              <NextCaptainModelControls />
            </If>
            <NextMembersTab
              hidden={props.tab !== "members"}
              captain={props.captain}
              conversationId={props.conversationId}
              conversationName={props.conversationName}
              isGroup={props.isGroup}
              archived={props.archived}
              stewardId={props.stewardId}
              projectMachineId={props.project?.machineId}
              members={props.members}
              tasks={props.tasks}
              onOpenTask={props.onSelectTask}
              onOpenCaptain={props.onOpenCaptain}
            />
            <If
              when={
                props.tab === "tasks" &&
                (!props.dockedTaskId || dockedPush.animating())
              }
            >
              <NextTasksTab
                tasks={props.tasks}
                dockedTaskId=""
                panelWidth={livePanelWidth()}
                onSelectTask={props.onSelectTask}
                onCreateTask={props.onCreateTask}
                onOpenArtifact={props.onOpenArtifact}
              />
            </If>
            <If when={props.tab === "artifacts"}>
              <NextArtifactsTab
                artifacts={props.artifacts}
                tasks={props.tasks}
                onOpenArtifact={props.onOpenArtifact}
                onOpenTask={props.onSelectTask}
              />
            </If>
            <If when={props.tab === "files"}>
              <NextFilesTab
                project={props.project}
                onMention={props.onMentionFile}
              />
            </If>
          </NextScroll>

          <If when={props.tab === "tasks" && dockedPush.animating()}>
            <View
              style={{
                ...fill,
                backgroundColor: c().scrim,
                pointerEvents: "none",
                ...dockedPush.scrimStyle(),
              }}
            />
          </If>

          <If
            when={
              props.tab === "tasks" &&
              (dockedTaskOpen() || dockedPush.leaving())
            }
          >
            <View
              style={{
                ...fill,
                backgroundColor: el().recessed,
                minHeight: 0,
                paddingBottom: bottomInset(),
                pointerEvents: dockedPush.leaving() ? "none" : "auto",
                ...dockedPush.topStyle(),
              }}
            >
              <NextTasksTab
                tasks={props.tasks}
                dockedTaskId={leavingDockedTaskId() ?? ""}
                panelWidth={livePanelWidth()}
                onSelectTask={props.onSelectTask}
                onCreateTask={props.onCreateTask}
                onOpenArtifact={props.onOpenArtifact}
                onCloseDrawer={props.onCloseDrawer}
              />
            </View>
          </If>
        </View>

        <If when={props.tab === "terminal"}>
          <View
            style={{
              ...grow,
              paddingTop: space[2],
              paddingHorizontal: space[12],
              paddingBottom: space[12] + bottomInset(),
            }}
          >
            <NextTerminalTab project={props.project} />
          </View>
        </If>
      </View>
      <If when={!props.drawer}>
        <PaneHandle
          pane="nextPanel"
          width={props.panelWidth}
          onResize={(next) => {
            noteResized();
            props.onPanelResize?.(next);
          }}
          onDragChange={(dragging) => {
            if (dragging) resizing.set(true);
            else noteResized();
            props.onPanelDragChange?.(dragging);
          }}
          max={props.panelMax}
        />
      </If>

      {/* Floating drag ghost */}
      <If when={dragState()}>
        {(drag) => (
          <Overlay
            style={{ ...fill, zIndex: layer.toast, pointerEvents: "none" }}
          >
            <View
              testID="next-rtab-drag-ghost"
              style={{
                position: "absolute",
                pointerEvents: "none",
                left: 0,
                top: 0,
                transform: [
                  { translateX: drag().ghostLeft },
                  { translateY: drag().ghostTop },
                ],
                ...row,
                gap: space[4],
                paddingVertical: space[4],
                paddingHorizontal: space[8],
                borderRadius: radius.lg,
                ...el().popoverStyle,
              }}
            >
              <KubaiIcon name={drag().icon} sm />
              <NextText variant="small" tone="ink" weight={weight.strong}>
                {drag().label}
              </NextText>
            </View>
          </Overlay>
        )}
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
                testID="next-rtab-context-menu"
                style={{
                  padding: space[4],
                  borderRadius: radius.md,
                  ...el().popoverStyle,
                  ...enter(),
                }}
              >
                <View
                  role="menuitem"
                  disabled={menu().disabled}
                  onPress={() => {
                    if (menu().disabled) return;
                    webMenu.set(null);
                    resetRightTabOrder();
                  }}
                  hoverStyle={
                    menu().disabled
                      ? undefined
                      : { backgroundColor: el().cardHover }
                  }
                  style={{
                    paddingVertical: space[4],
                    paddingHorizontal: space[8],
                    borderRadius: radius.sm,
                    opacity: menu().disabled ? opacity.disabled : undefined,
                    cursor: menu().disabled ? "default" : "pointer",
                  }}
                >
                  <NextText
                    variant="small"
                    tone={menu().disabled ? "muted" : "ink"}
                  >
                    {text("nextResetDefaultOrder")}
                  </NextText>
                </View>
              </View>
            </Overlay>
          );
        }}
      </If>
    </View>
  );
}
