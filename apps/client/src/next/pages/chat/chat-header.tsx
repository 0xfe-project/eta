import type { RoutineSummary } from "@eta/client-contracts";
import type { Bounds, ViewRef } from "nsh";
import type { RoutineDeepLink } from "../../../shared/inbox-items";
import type { TilePlace } from "./tile-place-controls";
import { Overlay, PanResponder, signal, View } from "nsh";
import { uiText, useText } from "../../../i18n";
import { createDismissable } from "../../../shared/dismissable";
import { menuEnter, switchTransition } from "../../../shared/motion";
import { shortenHomePath } from "../../../shared/path-format";
import { canHover } from "../../../shared/pointer";
import { routineModeBadgeLabel } from "../../../shared/routines/automations";
import {
  scheduleLabel,
  triggerTargetLabel,
} from "../../../shared/routines/schedule";
import { useRoutinePillActions } from "../../../shared/routines/use-pill-actions";
import { colors, focusRing, nextElevation, row } from "../../../shared/theme";
import {
  avatar,
  border,
  control,
  layer,
  opacity,
  radius,
  space,
  weight,
} from "../../../shared/tokens";
import {
  CaptainBloomAvatar,
  KubaiIcon,
  nextHintTooltip,
  NextText,
  WinkfoldAvatar,
} from "../../ui";
import { AutoButton, TogglePill } from "../automations/automations-controls";
import { TilePlaceControl } from "./tile-place-controls";

// design-value: concept v73 .main-head height is 44px
const headerHeight = 44;
const pathChipMaxWidth = 280;
const routinesPopoverWidth = 316;
// design-value: keep anchored popover inside narrow phone viewports
const routinesPopoverMaxWidth = "92%";
const runningDotSize = 6;
/** How far the title moves sideways before a press on it is a drag of its column, not a press on it. */
const tileDragSlack = 8;
/** The column menu's width. */
const tileMenuWidth = 176;

/** Scrollable Tiling: a column dragged along the strip by its title. */
export interface TileDragHandlers {
  /** The title moved sideways: the column leaves its place. */
  onDragStart: () => void;
  /** The drag carried the title `dx` points since it began; `pageX` is where the pointer is on the page. */
  onDragMove: (dx: number, pageX: number) => void;
  /** Let go: the column lands where it is drawn. */
  onDragEnd: () => void;
  /** The gesture was taken away: the column goes back to its place. */
  onDragCancel: () => void;
}

/** A row of the column menu. */
function TileMenuRow(props: {
  testID: string;
  label: string;
  onPress: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <View
      testID={props.testID}
      role="menuitem"
      focusable
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: el().cardHover }}
      activeStyle={{ opacity: opacity.hover }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        ...row,
        height: control.md,
        paddingHorizontal: space[12],
        borderRadius: radius.sm,
        cursor: "pointer",
      }}
    >
      <NextText variant="small" tone="ink" lines={1}>
        {props.label}
      </NextText>
    </View>
  );
}

function modeBadgeOfRoutine(routine: RoutineSummary) {
  return routine.execution?.mode === "script"
    ? ("hybrid" as const)
    : ("prompt" as const);
}

function RoutinesPopoverDismiss(props: { onDismiss: () => void }) {
  createDismissable({ onDismiss: props.onDismiss });
  return null;
}

/**
 * Single clean desktop chat header: chat title + optional shortened project path chip
 * (hidden in Captain conversations; machine chip removed across all conversations),
 * plus an optional right-sidebar collapse/expand toggle button.
 */
export function NextChatHeader(props: {
  title: string;
  projectPath?: string;
  isCaptain?: boolean;
  memberIds?: readonly string[];
  groupRoutines?: readonly RoutineSummary[];
  captainOn?: boolean;
  onOpenRoutines?: (target?: RoutineDeepLink) => void;
  phone?: boolean;
  onBack?: () => void;
  rightSidebarOpen?: boolean;
  onToggleRightSidebar?: () => void;
  /** Closes this column of the Scrollable Tiling strip (the conversation itself stays as it is). */
  onCloseTile?: () => void;
  /** Scrollable Tiling: the column menu's control for moving the column along the strip (set when there is somewhere to move it). */
  tilePlace?: TilePlace;
  /** Scrollable Tiling: the pointer is over the column, which is what shows its menu button. */
  tileHovered?: boolean;
  /** Scrollable Tiling: the title drags the column along the strip (set when there is somewhere to drag it). */
  tileDrag?: TileDragHandlers;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const toggleHovered = signal(false);
  const menuFocused = signal(false);
  const menuOpen = signal(false);
  let tileMenuRef: ViewRef | undefined;
  /**
   * What the menu is placed against: its button, which goes with its column; while the control
   * drags the column, the box the button had when the drag began, so the menu stays under the
   * pointer; let go, and back to the button, gliding with the column as it lands.
   */
  const menuAnchor = signal<ViewRef | Bounds | null>(null);
  const openMenu = () => {
    menuAnchor.set(tileMenuRef ?? null);
    menuOpen.set(true);
  };
  /**
   * The control's move of the column, the menu kept in place meanwhile (see `menuAnchor`): the
   * column starts moving only once the menu is seen to, so the box is the button's at rest.
   */
  const menuPlace = (place: TilePlace): TilePlace => {
    let begun: Promise<void> = Promise.resolve();
    return {
      ...place,
      drag: {
        start: () => {
          const button = tileMenuRef?.measure() ?? Promise.resolve(null);
          begun = button.then((measured) => {
            if (measured)
              menuAnchor.set({
                origin: measured.pagePosition,
                size: measured.bounds.size,
              });
            place.drag.start();
          });
        },
        at: (index) => {
          void begun.then(() => place.drag.at(index));
        },
        end: (cancelled) => {
          void begun.then(() => {
            place.drag.end(cancelled);
            menuAnchor.set(tileMenuRef ?? null);
          });
        },
      },
    };
  };
  const tileDragging = signal(false);
  const text = useText();
  const routinesOpen = signal(false);
  const actions = useRoutinePillActions();
  let routinesPillRef: ViewRef | undefined;

  // The title becomes a drag of its column once the pointer has moved sideways past a press's
  // slack (`panActivation` decides that before a scroll view around takes the touch, so a finger
  // still scrolls the strip with a sweep anywhere else, and a sweep up or down is not a drag). A
  // press that stays put is a press on the column like any other.
  let tileDragBase: number | undefined;
  const tileResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => props.tileDrag !== undefined,
    onPanResponderGrant: () => {
      tileDragBase = undefined;
      tileDragging.set(true);
      props.tileDrag?.onDragStart();
    },
    onPanResponderMove: (e, gesture) => {
      tileDragBase ??= gesture.dx;
      props.tileDrag?.onDragMove(gesture.dx - tileDragBase, e.pageX);
    },
    onPanResponderRelease: () => {
      tileDragging.set(false);
      props.tileDrag?.onDragEnd();
    },
    onPanResponderTerminate: () => {
      tileDragging.set(false);
      props.tileDrag?.onDragCancel();
    },
  });
  const tileCursor = () =>
    props.tileDrag === undefined
      ? undefined
      : tileDragging()
        ? "grabbing"
        : "grab";

  /** The column's menu button is in view under the pointer, on keyboard focus, and wherever there is no hovering. */
  const menuShown = () =>
    Boolean(props.tileHovered) ||
    menuFocused() ||
    menuOpen() ||
    Boolean(props.phone) ||
    !canHover;

  const closeTile = () => {
    menuOpen.set(false);
    props.onCloseTile?.();
  };

  const visibleRoutines = () =>
    props.isCaptain ? [] : (props.groupRoutines ?? []);
  const anyRoutineRunning = () => visibleRoutines().some(actions.isRunning);

  const displayPath = () => {
    if (props.phone || props.isCaptain || !props.projectPath) return undefined;
    const shortened = shortenHomePath(props.projectPath.trim());
    return shortened || undefined;
  };
  const headerMemberIds = () => (props.memberIds ?? []).slice(0, 3);

  const toggleLabel = () =>
    uiText(props.rightSidebarOpen ? "hidePanel" : "showPanel");

  return (
    <View
      testID="next-chat-header"
      desktop={{ windowDrag: true }}
      style={{
        ...row,
        justifyContent: "space-between",
        height: props.phone ? control.touch : headerHeight,
        paddingHorizontal: props.phone ? space[8] : space[20],
        gap: space[8],
        flexShrink: 0,
        backgroundColor: c().canvas,
      }}
    >
      <View style={{ ...row, gap: space[4], minWidth: 0, flex: 1 }}>
        <If when={props.onBack}>
          <View
            testID="next-chat-back-btn"
            role="button"
            focusable
            accessibilityLabel={uiText("back")}
            onPress={() => props.onBack?.()}
            hoverStyle={
              canHover ? { backgroundColor: el().cardHover } : undefined
            }
            activeStyle={{ opacity: opacity.hover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.touch,
              height: control.touch,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="back" sm />
          </View>
        </If>
        <If when={props.phone}>
          <View
            testID="next-chat-header-avatars"
            style={{ ...row, flexShrink: 0, marginRight: space[4] }}
          >
            <If
              when={props.isCaptain}
              else={
                <If when={headerMemberIds().length > 0}>
                  <If
                    when={headerMemberIds().length > 1}
                    else={
                      <WinkfoldAvatar
                        id={headerMemberIds()[0]!}
                        size={avatar.md}
                      />
                    }
                  >
                    <Each of={headerMemberIds()} key={(id) => id}>
                      {(id, idx) => (
                        <View
                          style={{
                            marginLeft: idx() > 0 ? -space[8] : 0,
                            borderWidth: border.thick,
                            borderColor: c().canvas,
                            borderRadius: radius.pill,
                            backgroundColor: c().canvas,
                          }}
                        >
                          <WinkfoldAvatar id={id()} size={avatar.md} />
                        </View>
                      )}
                    </Each>
                  </If>
                </If>
              }
            >
              <CaptainBloomAvatar size={avatar.md} />
            </If>
          </View>
        </If>
        {/* The title: a tap focuses its column, a drag carries it along the strip. */}
        <View
          testID="next-chat-title-handle"
          {...tileResponder.panHandlers}
          panActivation={{
            activeOffsetX: tileDragSlack,
            failOffsetY: tileDragSlack,
          }}
          desktop={props.tileDrag ? { windowDrag: false } : undefined}
          tooltip={
            props.tileDrag &&
            nextHintTooltip(text("moveTile"), { placement: "bottom" })
          }
          style={{
            ...row,
            gap: space[4],
            minWidth: 0,
            flex: 1,
            cursor: tileCursor(),
          }}
        >
          <NextText
            variant="body"
            weight={weight.bold}
            tracking="tight"
            lines={1}
            style={{ flexShrink: 1, minWidth: 0 }}
          >
            {props.title}
          </NextText>

          <If when={displayPath()}>
            {(path) => (
              <View
                testID="next-chat-header-path"
                style={{
                  ...row,
                  gap: space[4],
                  paddingVertical: space[2],
                  paddingHorizontal: space[8],
                  borderRadius: radius.sm,
                  ...el().surfaceStyle,
                  maxWidth: pathChipMaxWidth,
                  minWidth: 0,
                  flexShrink: 1,
                  overflow: "hidden",
                }}
              >
                <KubaiIcon name="folder" sm />
                <NextText
                  variant="caption"
                  tone="mutedInk"
                  mono
                  lines={1}
                  style={{ flexShrink: 1, minWidth: 0 }}
                >
                  {path()}
                </NextText>
              </View>
            )}
          </If>
        </View>
      </View>

      <View style={{ ...row, gap: space[8], flexShrink: 0 }}>
        <If when={visibleRoutines().length > 0}>
          <View
            ref={(node) => {
              routinesPillRef = node ?? undefined;
            }}
            testID="next-chat-routines-pill"
            role="button"
            focusable
            accessibilityLabel={`${uiText("autoGroupPillTitle")} (${visibleRoutines().length})`}
            accessibilityState={{ expanded: routinesOpen() }}
            tooltip={nextHintTooltip(uiText("autoGroupPillTitle"), {
              placement: "bottom",
              align: "end",
            })}
            onPress={() => routinesOpen.set(!routinesOpen())}
            hoverStyle={
              canHover ? { backgroundColor: el().cardHover } : undefined
            }
            activeStyle={{ opacity: opacity.hover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              gap: space[4],
              height: props.phone ? control.md : control.sm + space[4],
              paddingHorizontal: space[8],
              borderRadius: radius.pill,
              ...el().cardStyle,
              flexShrink: 0,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="workflow" sm />
            <NextText
              variant="caption"
              tone="ink"
              weight={weight.strong}
              mono
              tabular
            >
              {String(visibleRoutines().length)}
            </NextText>
            <If when={anyRoutineRunning()}>
              <View
                testID="next-chat-routines-running-dot"
                style={{
                  width: runningDotSize,
                  height: runningDotSize,
                  borderRadius: radius.pill,
                  backgroundColor: c().green,
                  flexShrink: 0,
                }}
              />
            </If>
          </View>

          <If when={routinesOpen() && routinesPillRef}>
            <Overlay
              anchor={routinesPillRef!}
              placement="bottom"
              align="end"
              offset={space[4]}
              style={{ zIndex: layer.modal }}
            >
              <RoutinesPopoverDismiss
                onDismiss={() => routinesOpen.set(false)}
              />
              <View
                testID="next-chat-routines-popover"
                style={{
                  width: routinesPopoverWidth,
                  maxWidth: routinesPopoverMaxWidth,
                  borderRadius: radius.lg,
                  ...el().popoverStyle,
                  boxShadow: [...el().shadow.float],
                  overflow: "hidden",
                }}
              >
                <View
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    paddingVertical: space[8],
                    paddingHorizontal: space[12],
                    borderBottomWidth: border.hair,
                    borderColor: c().border,
                  }}
                >
                  <View style={{ ...row, gap: space[8], minWidth: 0 }}>
                    <KubaiIcon name="workflow" sm />
                    <NextText variant="small" tone="ink" weight={weight.strong}>
                      {uiText("autoGroupPillTitle")}
                    </NextText>
                  </View>
                  <NextText variant="caption" tone="muted" mono tabular>
                    {String(visibleRoutines().length)}
                  </NextText>
                </View>

                <Each of={visibleRoutines()} key={(item) => item.id}>
                  {(item, idx) => {
                    const running = () => actions.isRunning(item());
                    const whenText = () =>
                      scheduleLabel(item().schedule) ||
                      (item().trigger
                        ? triggerTargetLabel(item().trigger!)
                        : "") ||
                      routineModeBadgeLabel(modeBadgeOfRoutine(item()));
                    return (
                      <View
                        testID={`next-chat-routine-item-${item().id}`}
                        style={{
                          paddingVertical: space[8],
                          paddingHorizontal: space[12],
                          gap: space[8],
                          borderTopWidth: idx() > 0 ? border.hair : 0,
                          borderColor: c().border,
                        }}
                      >
                        <View
                          style={{
                            ...row,
                            justifyContent: "space-between",
                            alignItems: "flex-start",
                            gap: space[8],
                          }}
                        >
                          <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                            <View
                              style={{ ...row, gap: space[4], minWidth: 0 }}
                            >
                              <If when={running()}>
                                <View
                                  style={{
                                    width: runningDotSize,
                                    height: runningDotSize,
                                    borderRadius: radius.pill,
                                    backgroundColor: c().green,
                                    flexShrink: 0,
                                  }}
                                />
                              </If>
                              <NextText
                                variant="small"
                                tone="ink"
                                weight={weight.strong}
                                lines={1}
                                style={{ flexShrink: 1, minWidth: 0 }}
                              >
                                {item().name}
                              </NextText>
                            </View>
                            <NextText variant="caption" tone="muted" lines={1}>
                              {whenText()}
                            </NextText>
                          </View>
                          <TogglePill
                            testID={`next-chat-routine-toggle-${item().id}`}
                            on={item().enabled}
                            label={item().name}
                            onToggle={() => actions.toggle(item())}
                          />
                        </View>

                        <View
                          style={{
                            ...row,
                            justifyContent: "flex-end",
                            gap: space[8],
                          }}
                        >
                          <AutoButton
                            testID={`next-chat-routine-run-${item().id}`}
                            label={uiText("autoGroupPillRunNow")}
                            variant="secondary"
                            compact
                            disabled={props.captainOn === false || running()}
                            onPress={() =>
                              actions.runNow(item(), props.captainOn !== false)
                            }
                          />
                          <AutoButton
                            testID={`next-chat-routine-open-${item().id}`}
                            label={uiText("autoGroupPillOpen")}
                            variant="quiet"
                            compact
                            onPress={() => {
                              routinesOpen.set(false);
                              props.onOpenRoutines?.({ routineId: item().id });
                            }}
                          />
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </Overlay>
          </If>
        </If>

        <If when={props.onToggleRightSidebar}>
          <View
            testID="next-chat-rail-toggle"
            role="button"
            accessibilityLabel={toggleLabel()}
            accessibilityState={{ expanded: Boolean(props.rightSidebarOpen) }}
            tooltip={nextHintTooltip(toggleLabel(), {
              placement: "bottom",
              align: "end",
            })}
            onPress={() => props.onToggleRightSidebar?.()}
            onMouseEnter={() => toggleHovered.set(canHover)}
            onMouseLeave={() => toggleHovered.set(false)}
            hoverStyle={
              canHover ? { backgroundColor: el().cardHover } : undefined
            }
            activeStyle={{ opacity: opacity.hover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: props.phone ? control.touch : control.md,
              height: props.phone ? control.touch : control.md,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              ...el().cardGhostStyle,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="panel" sm hovered={toggleHovered()} />
          </View>
        </If>

        <If when={props.onCloseTile || props.tilePlace}>
          {/* Quiet like a drawer's close: no card, the width kept whether or not it is in view. */}
          <View
            ref={(node) => {
              tileMenuRef = node ?? undefined;
            }}
            testID="next-chat-tile-menu"
            role="button"
            focusable
            accessibilityLabel={text("tileMenu")}
            accessibilityState={{ expanded: menuOpen() }}
            tooltip={nextHintTooltip(text("tileMenu"), {
              placement: "bottom",
              align: "end",
            })}
            onPress={() => (menuOpen() ? menuOpen.set(false) : openMenu())}
            onFocus={() => menuFocused.set(true)}
            onBlur={() => menuFocused.set(false)}
            hoverStyle={
              canHover ? { backgroundColor: el().cardHover } : undefined
            }
            activeStyle={{ opacity: opacity.hover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: props.phone ? control.lg : control.sm,
              height: props.phone ? control.touch : control.sm,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              cursor: "pointer",
              opacity: menuShown() ? 1 : 0,
              pointerEvents: menuShown() ? "auto" : "none",
              ...switchTransition("opacity"),
            }}
          >
            <KubaiIcon name="more" sm />
          </View>
        </If>
      </View>

      {/* The column's menu: where to move it along the strip, and out of the strip. */}
      <If when={menuOpen() && menuAnchor()}>
        {() => {
          const enter = menuEnter("top right");
          return (
            // Any press elsewhere closes it, as a menu does; so does Escape.
            <Overlay
              anchor={menuAnchor()}
              placement="bottom"
              align="end"
              offset={space[4]}
              style={{ zIndex: layer.modal }}
              onPressOutside={() => menuOpen.set(false)}
              onCancel={() => menuOpen.set(false)}
            >
              <RoutinesPopoverDismiss onDismiss={() => menuOpen.set(false)} />
              <View
                testID="next-chat-tile-menu-popover"
                role="menu"
                style={{
                  width: tileMenuWidth,
                  padding: space[4],
                  borderRadius: radius.md,
                  ...el().popoverStyle,
                  ...enter(),
                }}
              >
                <If when={props.tilePlace}>
                  {(place) => <TilePlaceControl place={menuPlace(place())} />}
                </If>
                <If when={props.tilePlace && props.onCloseTile}>
                  <View
                    style={{
                      height: border.hair,
                      marginHorizontal: space[4],
                      marginVertical: space[2],
                      backgroundColor: c().border,
                    }}
                  />
                </If>
                <If when={props.onCloseTile}>
                  <TileMenuRow
                    testID="next-chat-tile-close"
                    label={text("closeTile")}
                    onPress={closeTile}
                  />
                </If>
              </View>
            </Overlay>
          );
        }}
      </If>
    </View>
  );
}
