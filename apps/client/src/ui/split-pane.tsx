import type { ViewRef } from "nsh";
import type { Pane } from "../app/pane-width";
import { effect, keymap, PanResponder, signal, View } from "nsh";
import {
  draggedPaneWidth,
  paneLimits,
  paneWidth,
  savePaneWidth,
  setPaneWidth,
} from "../app/pane-width";
import { colors, focusRing } from "../components/theme";
import { border } from "../components/tokens";
import { useText } from "../i18n";
import { createAdjustable } from "./adjustable";

const gripWidth = 12;
const gripOutset = 4;
const labels: Record<Pane, "resizeSidebar" | "resizePanel" | "resizeTaskRail"> =
  {
    sidebar: "resizeSidebar",
    panel: "resizePanel",
    nextPanel: "resizePanel",
    task: "resizeTaskRail",
  };

/**
 * The strip on a pane's inner edge the reader drags (or adjusts via keyboard arrows / Home / End)
 * to resize it. It straddles the pane's border (the sidebar's right edge, the panel's and task
 * rail's left) with an 8px inward hit region and takes only the pointer there, so the pane's
 * content, its scrolling and its inputs are untouched.
 *
 * A caller that keeps the width itself (a tiling column's chat, or the panel it shares its width
 * with) passes `width` and `onResize` instead of leaving the width to the pane.
 */
export function PaneHandle(props: {
  pane: Pane;
  min?: number;
  max?: number;
  testID?: string;
  /** The caller's range for the width, in place of the pane's own. */
  limits?: { min: number; max: number };
  /** A width the caller keeps, read live; without it the pane keeps its own. */
  width?: number;
  /** Where a change of a caller-kept width goes. */
  onResize?: (next: number) => void;
  /** Told when a drag starts and ends, for what follows the width without animating. */
  onDragChange?: (dragging: boolean) => void;
  /** The edge the handle sits on. The pane's own (the sidebar's right, the others' left) unless set. */
  edge?: "left" | "right";
  /** What the handle resizes, for assistive technology; the pane's name unless set. */
  label?: string;
}) {
  const c = colors();
  const text = useText();
  const hovered = signal(false);
  const dragging = signal(false);
  const focused = signal(false);
  let handleRef: ViewRef | null = null;
  let start = 0;
  const limits = () => {
    const base = props.limits ?? paneLimits[props.pane];
    const min = Math.max(base.min, Math.round(props.min ?? base.min));
    const max = Math.max(
      min,
      Math.min(base.max, Math.round(props.max ?? base.max)),
    );
    return { min, max };
  };
  const clampToLimits = (width: number) => {
    const { min, max } = limits();
    return Math.min(max, Math.max(min, width));
  };
  const kept = () => props.width !== undefined;
  const currentWidth = () =>
    clampToLimits(kept() ? props.width! : paneWidth(props.pane));
  const resize = (next: number) => {
    const width = clampToLimits(next);
    if (kept()) props.onResize?.(width);
    else setPaneWidth(props.pane, width);
  };
  const dragEnded = () => {
    dragging.set(false);
    if (!kept()) savePaneWidth(props.pane);
    props.onDragChange?.(false);
  };
  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      start = currentWidth();
      dragging.set(true);
      focused.set(true);
      handleRef?.focus();
      props.onDragChange?.(true);
    },
    onPanResponderMove: (_, gesture) =>
      resize(
        props.edge === undefined
          ? draggedPaneWidth(props.pane, start, gesture.dx)
          : props.edge === "right"
            ? start + gesture.dx
            : start - gesture.dx,
      ),
    onPanResponderRelease: dragEnded,
    onPanResponderTerminate: dragEnded,
  });
  const adjustable = createAdjustable({
    min: () => limits().min,
    max: () => limits().max,
    value: currentWidth,
    onChange: (next) => {
      resize(next);
      if (!kept()) savePaneWidth(props.pane);
    },
  });
  const edge = () =>
    props.edge ?? (props.pane === "sidebar" ? "right" : "left");
  const sendKey = (key: string, shift = false) => {
    adjustable.onKeyDown({
      key,
      code: key,
      modifiers: {
        control: false,
        alt: false,
        shift,
        platform: false,
        altGraph: false,
      },
      repeat: false,
      isComposing: false,
      defaultPrevented: false,
      timestamp: 0,
      cancelled: false,
    });
  };
  effect(() => {
    if (!focused()) return;
    return keymap.bind(
      {
        left: () => sendKey("ArrowLeft"),
        right: () => sendKey("ArrowRight"),
        "shift+left": () => sendKey("ArrowLeft", true),
        "shift+right": () => sendKey("ArrowRight", true),
        home: () => sendKey("Home"),
        end: () => sendKey("End"),
      },
      { when: "notEditing", forFocus: true, repeat: true },
    );
  });
  return (
    <View
      ref={(node) => {
        handleRef = node;
      }}
      testID={props.testID ?? `pane-handle-${props.pane}`}
      {...responder.panHandlers}
      role="adjustable"
      focusable
      captureKeys={adjustable.captureKeys}
      onFocus={() => focused.set(true)}
      onBlur={() => focused.set(false)}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onKeyDown={(event) => {
        adjustable.onKeyDown(event);
      }}
      accessibilityLabel={props.label ?? text(labels[props.pane])}
      accessibilityValue={adjustable.accessibilityValue()}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        [edge()]: -gripOutset,
        width: gripWidth,
        cursor: "col-resize",
        zIndex: 1,
      }}
    >
      <View
        testID={
          props.testID
            ? `${props.testID}-divider`
            : `pane-handle-divider-${props.pane}`
        }
        style={{
          position: "absolute",
          top: 0,
          bottom: 0,
          [edge()]: gripOutset - border.hair,
          width: border.thick,
          pointerEvents: "none",
          backgroundColor: dragging()
            ? c().ring
            : hovered()
              ? c().strong
              : "transparent",
        }}
      />
    </View>
  );
}
