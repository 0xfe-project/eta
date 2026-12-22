import type { ViewRef } from "nsh";
import type { Pane } from "../app/pane-width";
import { cleanup, effect, keymap, PanResponder, signal, View } from "nsh";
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
const activeKeyboardPane = signal<Pane | null>(null);

/**
 * The strip on a pane's inner edge the reader drags (or adjusts via keyboard arrows / Home / End)
 * to resize it. It straddles the pane's border (the sidebar's right edge, the panel's and task
 * rail's left) with an 8px inward hit region and takes only the pointer there, so the pane's
 * content, its scrolling and its inputs are untouched.
 */
export function PaneHandle(props: { pane: Pane }) {
  const c = colors();
  const text = useText();
  const hovered = signal(false);
  const dragging = signal(false);
  let handleRef: ViewRef | null = null;
  let start = 0;
  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      start = paneWidth(props.pane);
      dragging.set(true);
      activeKeyboardPane.set(props.pane);
      handleRef?.focus();
    },
    onPanResponderMove: (_, gesture) =>
      setPaneWidth(props.pane, draggedPaneWidth(props.pane, start, gesture.dx)),
    onPanResponderRelease: () => {
      dragging.set(false);
      savePaneWidth(props.pane);
    },
    onPanResponderTerminate: () => {
      dragging.set(false);
      savePaneWidth(props.pane);
    },
  });
  const limits = () => paneLimits[props.pane];
  const adjustable = createAdjustable({
    min: () => limits().min,
    max: () => limits().max,
    value: () => paneWidth(props.pane),
    onChange: (next) => {
      setPaneWidth(props.pane, next);
      savePaneWidth(props.pane);
    },
  });
  const edge = () => (props.pane === "sidebar" ? "right" : "left");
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
    if (activeKeyboardPane() !== props.pane) return;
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
  cleanup(() => {
    if (activeKeyboardPane() === props.pane) activeKeyboardPane.set(null);
  });
  return (
    <View
      ref={(node) => {
        handleRef = node;
      }}
      testID={`pane-handle-${props.pane}`}
      {...responder.panHandlers}
      role="adjustable"
      focusable
      captureKeys={adjustable.captureKeys}
      onFocus={() => activeKeyboardPane.set(props.pane)}
      onBlur={() => {
        if (activeKeyboardPane() === props.pane) activeKeyboardPane.set(null);
      }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onKeyDown={(event) => {
        adjustable.onKeyDown(event);
      }}
      accessibilityLabel={text(labels[props.pane])}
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
        testID={`pane-handle-divider-${props.pane}`}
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
