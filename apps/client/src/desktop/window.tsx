import type { JSX, ViewStyle } from "nsh";
import type { WindowRef } from "nsh/desktop";
import { cleanup, Image, platform, signal, View } from "nsh";
import { TitleBar } from "nsh/base";
import { Application, Window, windowState } from "nsh/desktop";
import { paneWidth } from "../app/pane-width";
import { useText } from "../i18n";
import { colors, fill, light, row } from "../shared/theme";
import { control, opacity, radius, space } from "../shared/tokens";
import { loadWindowMaterial, windowMaterial } from "./material";

const mac = platform.os === "macos";
// design-value: match the diameter of the native macOS controls.
const lampSize = 14;
// design-value: keep a drag target even beside the workspace controls.
const minimumWindow = { width: 480, height: 320 };
// Each mark is centered at (7, 7) in the same box as its lamp, independent of font metrics.
function mark(path: string, stroke: number) {
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 14 14"><path d="${path}" fill="none" stroke="${light.ink}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  )}`;
}
const restoreMark = mark("M3.5 5.5H8.5V10.5H3.5Z M5.5 3.5H10.5V8.5", 1);
const inset = (control.touch - lampSize) / 2;
const lamps = [
  {
    action: "close",
    // design-value: window controls retain their identity across palettes.
    color: "#f66c65",
    mark: mark("M4.5 4.5L9.5 9.5M9.5 4.5L4.5 9.5", 1.4),
    label: "close",
  },
  {
    action: "minimize",
    // design-value: standard amber minimize control.
    color: "#f1bb45",
    mark: mark("M4 7H10", 1.5),
    label: "minimizeWindow",
  },
  {
    action: "maximize",
    // design-value: standard green maximize control.
    color: "#48c879",
    mark: mark("M3.5 3.5H10.5V10.5H3.5Z", 1),
    label: "maximizeWindow",
  },
] as const;

export function DesktopWindow(props: { children?: JSX.Element }) {
  loadWindowMaterial();
  const open = mac ? signal(true) : undefined;
  const mainWindow = mac ? signal<WindowRef | null>(null) : undefined;
  if (open) {
    // macOS keeps the app running after its last window closes. Hide the main window instead
    // of closing it, so the workspace, its host connection and an open onboarding survive until
    // the app is asked to show the window again.
    cleanup(
      Application.on("reopen", () => {
        const main = Window.get("main");
        if (main) main.focus();
        else open.set(true);
      }),
    );
  }
  return (
    <Window
      id="main"
      open={open?.()}
      onOpenChange={(event) => open?.set(event.open)}
      ref={mainWindow ? (node) => mainWindow.set(node) : undefined}
      closeOnPress={!mac}
      onClosePress={
        mainWindow
          ? () => {
              mainWindow()?.hide();
            }
          : undefined
      }
      title="Eta"
      restoreBounds
      frame={mac ? undefined : "none"}
      titleBar={
        mac
          ? {
              style: "hidden",
              height: control.touch,
              controlsOffset: { x: inset, y: inset },
            }
          : undefined
      }
      minSize={minimumWindow}
      {...windowMaterial(platform.os)}
    >
      {props.children}
    </Window>
  );
}

function WindowControls(props: { rail?: boolean }) {
  const text = useText();
  const hover = signal(false);
  return (
    <View
      style={{ ...row, marginRight: props.rail ? 0 : space[8] }}
      onMouseEnter={() => hover.set(true)}
      onMouseLeave={() => hover.set(false)}
    >
      <Each of={lamps}>
        {(lamp) => {
          const restore = () =>
            lamp().action === "maximize" && windowState()?.mode === "maximized";
          return (
            <View
              testID={`window-${lamp().action}`}
              role="button"
              accessibilityLabel={text(
                restore() ? "restoreWindow" : lamp().label,
              )}
              desktop={{ windowControl: lamp().action }}
              style={{
                width: props.rail ? space[20] : control.sm,
                height: control.md,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <View
                style={{
                  width: lampSize,
                  height: lampSize,
                  borderRadius: radius.sm,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: lamp().color,
                  opacity:
                    windowState()?.focused === false && !hover()
                      ? opacity.muted
                      : 1,
                }}
              >
                <If when={hover()}>
                  <Image
                    testID={`window-${lamp().action}-mark`}
                    src={restore() ? restoreMark : lamp().mark}
                    fadeDuration={0}
                    accessibilityElementsHidden
                    style={{
                      width: lampSize,
                      height: lampSize,
                      pointerEvents: "none",
                    }}
                  />
                </If>
              </View>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

/** Embedded in an open sidebar, or full width when no sidebar can hold it. */
export function WindowBar(props: {
  embedded?: boolean;
  rail?: boolean;
  height?: number;
  /** The look of a navigation column below a full-width bar, which then reaches the window's top. */
  column?: ViewStyle;
  children?: JSX.Element;
}) {
  const c = colors();
  return (
    <TitleBar
      style={{
        height: props.height ?? control.touch,
        flexShrink: 0,
        backgroundColor:
          props.embedded || props.column ? undefined : c().canvas,
      }}
    >
      <If when={props.column}>
        {(column) => (
          <View style={{ ...fill, ...row, alignItems: "stretch" }}>
            <View testID="desktop-window-bar-column" style={column()} />
            <View style={{ flex: 1, backgroundColor: c().canvas }} />
          </View>
        )}
      </If>
      <View
        testID="desktop-window-bar"
        style={{
          ...row,
          flex: 1,
          maxWidth: paneWidth("sidebar"),
          height: "100%",
          paddingHorizontal: props.rail ? 0 : space[8],
          justifyContent: props.rail ? "center" : "flex-start",
        }}
      >
        <If when={!mac}>
          <WindowControls rail={props.rail} />
        </If>
        {props.children}
      </View>
    </TitleBar>
  );
}
