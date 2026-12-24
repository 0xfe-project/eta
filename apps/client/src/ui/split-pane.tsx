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
 */
export function PaneHandle(props: {
  pane: Pane;
  min?: number;
  max?: number;
  testID?: string;
}) {
  const c = colors();
  const text = useText();
  const hovered = signal(false);
  const dragging = signal(false);
  const focused = signal(false);
  let handleRef: ViewRef | null = null;
  let start = 0;
  const limits = () => {
    const base = paneLimits[props.pane];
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
  const currentWidth = () => clampToLimits(paneWidth(props.pane));
  const responder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      start = currentWidth();
      dragging.set(true);
      focused.set(true);
      handleRef?.focus();
    },
    onPanResponderMove: (_, gesture) =>
      setPaneWidth(
        props.pane,
        clampToLimits(draggedPaneWidth(props.pane, start, gesture.dx)),
      ),
    onPanResponderRelease: () => {
      dragging.set(false);
      savePaneWidth(props.pane);
    },
    onPanResponderTerminate: () => {
      dragging.set(false);
      savePaneWidth(props.pane);
    },
  });
  const adjustable = createAdjustable({
    min: () => limits().min,
    max: () => limits().max,
    value: currentWidth,
    onChange: (next) => {
      setPaneWidth(props.pane, clampToLimits(next));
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
