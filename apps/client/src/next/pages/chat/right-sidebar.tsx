import type {
  ArtifactView,
  BoardTaskView,
  MemberView,
  ProjectView,
} from "@eta/client-contracts";
import type {
  Bounds,
  ContextMenuEvent,
  GestureResponderEvent,
  PanResponderGestureState,
  Point,
  PressEvent,
} from "nsh";
import type { MenuItem } from "nsh/desktop";
import type {
  HorizontalTabDropTarget,
  RightTabId,
} from "../../../shared/next-layout-order";
import { cleanup, Overlay, PanResponder, signal, View } from "nsh";
import { isAvailable as desktopAvailable, Menu } from "nsh/desktop";
import { CaptainModelControls } from "../../../app/captain-model";
import { paneWidth } from "../../../app/pane-width";
import { PaneHandle } from "../../../app/split-pane";
import { useText } from "../../../i18n";
import {
  isDefaultRightTabOrder,
  moveRightTab,
  resetRightTabOrder,
  resolveHorizontalTabDrop,
  rightTabOrder,
  setRightTabOrder,
} from "../../../shared/next-layout-order";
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
  layer,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import { NextScroll, NextText } from "../../ui";
import { NextArtifactsTab } from "./artifacts-tab";
import { NextFilesTab } from "./files-tab";
import { NextMembersTab } from "./members-tab";
import { NextTasksTab } from "./tasks-tab";
import { NextTerminalTab } from "./terminal-tab";

export type NextRightTab = RightTabId;

// design-value: concept v73 .ctx-drawer is 292px wide, .ctx-tabbar-wrap is 44px tall
const tabbarHeight = 44;
// design-value: Option A segmented track is 30px tall
const tabTrackHeight = 30;
// design-value: Option A segmented pill height is 26px (30px - 2*2px)
const tabPillHeight = 26;
// design-value: 5px horizontal drag threshold to distinguish tab drags from clicks
const tabDragThreshold = 5;

interface RightTabDragState {
  id: RightTabId;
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
  label: string;
  active: boolean;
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
      suppressNextPress = false;
      pressOffset = { x: e.locationX, y: e.locationY };
      originPage = {
        x: Number.isFinite(e.pageX) ? e.pageX : g.x0,
        y: Number.isFinite(e.pageY) ? e.pageY : g.y0,
      };
      return false;
    },
    onMoveShouldSetPanResponder: (e, g) => {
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
      {...responder.panHandlers}
      onLayout={({ bounds }) => props.onFrameLayout(props.id, bounds)}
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
        props.active ? undefined : { backgroundColor: el().cardHover }
      }
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        justifyContent: "center",
        flexGrow: 1,
        flexShrink: 1,
        minWidth: 0,
        height: tabPillHeight,
        paddingHorizontal: space[4],
        borderRadius: radius.md,
        ...(props.active ? el().cardStyle : el().cardGhostStyle),
        opacity: props.dragDimmed ? opacity.disabled : undefined,
        cursor: "pointer",
      }}
    >
      <NextText
        variant="small"
        tone={props.active ? "ink" : "muted"}
        weight={props.active ? weight.strong : weight.medium}
        lines={1}
      >
        {props.label}
      </NextText>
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
  onOpenArtifact: (artifact: ArtifactView, version?: number) => void;
  onOpenCaptain: () => void;
  onMentionFile?: (path: string) => void;
}) {
  const c = colors();
  const text = useText();
  const el = () => nextElevation(c());
  const dragState = signal<RightTabDragState | null>(null);
  const webMenu = signal<{
    at: Point;
    disabled: boolean;
  } | null>(null);
  const tabFrames = new Map<RightTabId, Bounds>();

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

  return (
    <View
      testID="next-right-sidebar"
      style={{
        position: "relative",
        width: paneWidth("nextPanel"),
        flexShrink: 0,
        backgroundColor: el().recessed,
        borderLeftWidth: el().isDark ? border.hair : 0,
        borderColor: el().railBorder,
      }}
    >
      <View style={{ ...grow, overflow: "hidden" }}>
        <View
          style={{
            height: tabbarHeight,
            paddingHorizontal: space[12],
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <View
            role="tablist"
            style={{
              position: "relative",
              ...row,
              width: "100%",
              height: tabTrackHeight,
              padding: space[2],
              gap: space[1],
              borderRadius: radius.lg,
              ...(el().isDark
                ? {
                    backgroundColor: c().canvas,
                    borderWidth: border.hair,
                    borderColor: el().surfaceBorder,
                  }
                : { backgroundColor: c().selected }),
            }}
          >
            <Each of={tabs()} key={(t) => t.id}>
              {(tab) => (
                <DraggableRightTab
                  id={tab().id}
                  label={tab().label}
                  active={props.tab === tab().id}
                  dragDimmed={dragState()?.id === tab().id}
                  onSelect={() => props.onTabChange(tab().id)}
                  onContextMenu={handleTabContextMenu}
                  onFrameLayout={(id, bounds) => {
                    tabFrames.set(id, bounds);
                  }}
                  onFrameRemove={(id) => {
                    tabFrames.delete(id);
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
        </View>

        <NextScroll
          style={{
            ...grow,
            display:
              props.tab === "terminal" || dockedTaskOpen() ? "none" : "flex",
          }}
          contentStyle={{
            width: "100%",
            maxWidth: "100%",
            minWidth: 0,
            paddingTop: space[2],
            paddingHorizontal: space[12],
            paddingBottom: space[12],
            gap: space[8],
          }}
        >
          <If when={props.captain && props.tab === "members"}>
            <CaptainModelControls />
          </If>
          <NextMembersTab
            hidden={props.tab !== "members"}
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
          <If when={props.tab === "tasks" && !props.dockedTaskId}>
            <NextTasksTab
              tasks={props.tasks}
              dockedTaskId=""
              onSelectTask={props.onSelectTask}
              onCreateTask={props.onCreateTask}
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

        <If when={dockedTaskOpen()}>
          <NextTasksTab
            tasks={props.tasks}
            dockedTaskId={props.dockedTaskId}
            onSelectTask={props.onSelectTask}
            onCreateTask={props.onCreateTask}
          />
        </If>

        <If when={props.tab === "terminal"}>
          <View
            style={{
              ...grow,
              paddingTop: space[2],
              paddingHorizontal: space[12],
              paddingBottom: space[12],
            }}
          >
            <NextTerminalTab project={props.project} />
          </View>
        </If>
      </View>
      <PaneHandle pane="nextPanel" />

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
                left: drag().ghostLeft,
                top: drag().ghostTop,
                paddingVertical: space[4],
                paddingHorizontal: space[8],
                borderRadius: radius.md,
                ...el().popoverStyle,
              }}
            >
              <NextText variant="small" tone="ink" weight={weight.strong}>
                {drag().label}
              </NextText>
            </View>
          </Overlay>
        )}
      </If>

      {/* Web context menu fallback */}
      <If when={webMenu()}>
        {(menu) => (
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
        )}
      </If>
    </View>
  );
}
