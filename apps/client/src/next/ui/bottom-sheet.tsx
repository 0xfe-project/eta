import type { JSX, ViewStyle } from "nsh";
import type { SheetDetent } from "nsh/base";
import { cleanup, platform, signal, View } from "nsh";
import { Sheet } from "nsh/base";
import {
  dispatchBackPress,
  registerBackHandler,
} from "../../shared/back-handler";
import { createDismissable, layerStack } from "../../shared/dismissable";
import { NotificationDepth } from "../../shared/notification-depth";
import { screenInsets } from "../../shared/safe-area";
import {
  followPosition,
  releaseDismisses,
  sheetGrabberHeight,
  sheetGrabberWidth,
} from "../../shared/sheet-gesture";
import { colors, nextElevation } from "../../shared/theme";
import { border, control, radius } from "../../shared/tokens";
import { NextNotificationHost } from "./notifications";

export type { SheetDetent };
export { followPosition, releaseDismisses };

// design-value: Apple WWDC fluid bottom sheet continuous 20px top corners
const sheetCornerRadius = 20;
const defaultHeightFraction = 0.86;

/**
 * Native NSH `Sheet`-backed bottom sheet for Next UI:
 * - Multi-stop `detents` with native iOS/Android scroll-handoff and keyboard auto-expansion
 * - Native `grabber` handle with accessible detent cycling and 1:1 drag/flick physics
 * - Optional docked `footer` that stays pinned at the visible bottom across detents and keyboard resize
 * - Unified `registerBackHandler` + `createDismissable` integration without double-dismiss
 * - Hands `children` (and optional `footer` render function) a `close` callback through the same exit
 */
export function NextBottomSheet(props: {
  testID?: string;
  heightFraction?: number;
  detents?: SheetDetent[];
  detent?: SheetDetent | null;
  defaultDetent?: SheetDetent | null;
  onDetentChange?: (detent: SheetDetent) => void;
  grabber?: boolean;
  grabberAccessibilityLabel?: string;
  footer?: JSX.Element | ((close: () => void) => JSX.Element);
  footerStyle?: ViewStyle;
  backgroundColor?: string;
  dismissible?: boolean;
  closeOnSwipe?: boolean;
  closeOnBackdropPress?: boolean;
  closeOnEscape?: boolean;
  autoFocus?: boolean;
  accessibilityLabel?: string;
  onEscape?: () => boolean;
  onClose: () => void;
  onBeforeClose?: () => boolean;
  children: (close: () => void) => JSX.Element;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const insets = screenInsets();
  const parentDepth = NotificationDepth();
  const sheetDepth = () => parentDepth() + 1;

  const open = signal(true);
  const leaving = signal(false);
  let gone = false;
  let escapeHandledInTick = false;
  let nonCancelCloseInTick = false;
  let dispatchingNestedOverlay = false;

  cleanup(() => {
    gone = true;
  });

  const allowSwipe = () =>
    (props.closeOnSwipe ?? true) && props.dismissible !== false;
  const allowBackdrop = () =>
    (props.closeOnBackdropPress ?? true) && props.dismissible !== false;
  const allowEscape = () =>
    (props.closeOnEscape ?? true) && props.dismissible !== false;

  const canClose = () =>
    !leaving() &&
    props.dismissible !== false &&
    props.onBeforeClose?.() !== false;

  const requestClose = () => {
    if (!canClose()) return;
    leaving.set(true);
    open.set(false);
  };

  const clearEscapeTick = () => {
    queueMicrotask(() => {
      queueMicrotask(() => {
        escapeHandledInTick = false;
      });
    });
  };

  const handleEscapeOnce = () => {
    if (leaving() || escapeHandledInTick) return;
    if (props.dismissible === false) return;
    escapeHandledInTick = true;
    clearEscapeTick();
    if (props.onEscape?.()) return;
    if (!allowEscape()) return;
    requestClose();
  };

  const dismissable = createDismissable({
    enabled: () =>
      !leaving() && (props.onEscape !== undefined || allowEscape()),
    onDismiss: handleEscapeOnce,
  });

  const handleSheetCancel = () => {
    if (gone || leaving()) return;
    if (!dismissable.isTop()) {
      if (platform.os === "android") {
        dispatchingNestedOverlay = true;
        try {
          if (dispatchBackPress("overlay")) return;
        } finally {
          dispatchingNestedOverlay = false;
        }
      }
      layerStack.dismissTop("escape-key");
      return;
    }
    handleEscapeOnce();
  };

  registerBackHandler({
    priority: "overlay",
    enabled: () => !leaving() && !dispatchingNestedOverlay,
    onBack: () => {
      handleSheetCancel();
      return true;
    },
  });

  const delegateCancelToJs = () =>
    !dismissable.isTop() ||
    props.dismissible === false ||
    props.onEscape !== undefined ||
    props.onBeforeClose !== undefined ||
    !allowEscape();

  const resolvedDetents = (): SheetDetent[] =>
    props.detents && props.detents.length > 0
      ? props.detents
      : [{ fraction: props.heightFraction ?? defaultHeightFraction }];

  const resolvedFooter = (): JSX.Element | undefined => {
    if (props.footer === undefined) return undefined;
    return typeof props.footer === "function"
      ? props.footer(requestClose)
      : props.footer;
  };

  const showGrabber = () => props.grabber !== false;

  return (
    <>
      <NotificationDepth.Provider value={sheetDepth}>
        <Sheet
          side="bottom"
          open={open()}
          detents={resolvedDetents()}
          detent={props.detent}
          defaultDetent={props.defaultDetent}
          onDetentChange={(event) => props.onDetentChange?.(event.detent)}
          closeOnSwipe={allowSwipe()}
          closeOnBackdropPress={allowBackdrop()}
          closeOnEscape={!delegateCancelToJs()}
          autoFocus={props.autoFocus}
          accessibilityLabel={props.accessibilityLabel}
          grabber={showGrabber()}
          grabberAccessibilityLabel={props.grabberAccessibilityLabel}
          grabberStyle={{
            width: "100%",
            flexShrink: 0,
            cursor: "grab",
          }}
          grabberContent={
            <View
              testID="next-bottom-sheet-handle"
              style={{
                width: "100%",
                minHeight: control.lg,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <View
                style={{
                  width: sheetGrabberWidth,
                  height: sheetGrabberHeight,
                  borderRadius: radius.pill,
                  backgroundColor: c().strong,
                }}
              />
            </View>
          }
          backdropStyle={{
            backgroundColor: el().scrim,
          }}
          popupStyle={{
            width: "100%",
            paddingBottom: props.footer ? 0 : insets().bottom,
            paddingLeft: insets().left,
            paddingRight: insets().right,
            backgroundColor: props.backgroundColor ?? el().recessed,
            borderTopLeftRadius: sheetCornerRadius,
            borderTopRightRadius: sheetCornerRadius,
            borderCurve: "continuous",
            borderTopWidth: el().isDark ? border.hair : 0,
            borderColor: el().popoverBorder,
            overflow: "hidden",
            pointerEvents: leaving() ? "none" : "auto",
          }}
          footer={resolvedFooter()}
          footerStyle={
            props.footer
              ? {
                  paddingBottom: insets().bottom,
                  backgroundColor: props.backgroundColor ?? el().recessed,
                  ...props.footerStyle,
                }
              : props.footerStyle
          }
          onCancel={() => {
            queueMicrotask(() => {
              if (gone || leaving() || nonCancelCloseInTick) return;
              handleSheetCancel();
            });
          }}
          onOpenChange={(event) => {
            if (event.open) return;
            if (event.reason === "cancel") {
              handleSheetCancel();
              return;
            }
            nonCancelCloseInTick = true;
            queueMicrotask(() => {
              queueMicrotask(() => {
                nonCancelCloseInTick = false;
              });
            });
            if (event.reason === "backdropPress" && !allowBackdrop()) return;
            if (event.reason === "swipe" && !allowSwipe()) return;
            requestClose();
          }}
          onClose={() => {
            if (!gone && leaving()) props.onClose();
          }}
        >
          <View
            testID={props.testID ?? "next-bottom-sheet"}
            style={{ flex: 1, minHeight: 0 }}
          >
            <View
              testID="next-bottom-sheet-panel"
              style={{ flex: 1, minHeight: 0 }}
            >
              {props.children(requestClose)}
            </View>
          </View>
        </Sheet>
      </NotificationDepth.Provider>
      <NextNotificationHost active={!leaving()} depth={sheetDepth()} />
    </>
  );
}
