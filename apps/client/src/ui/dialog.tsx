import type { JSX, ViewStyle } from "nsh";
import type { DialogProps } from "nsh/base";
import {
  cleanup,
  computed,
  createMotion,
  Overlay,
  PanResponder,
  platform,
  signal,
  View,
  windowSize,
} from "nsh";
import { Dialog } from "nsh/base";
import { Regular } from "../components/density";
import {
  ElementPickerOverlay,
  PickerLayer,
} from "../components/element-picker";
import { dialogPresence, motion } from "../components/motion";
import {
  NotificationDepth,
  NotificationHost,
} from "../components/notifications";
import { overlaySafeInsets, screenInsets } from "../components/safe-area";
import { colors, fill, row } from "../components/theme";
import {
  control,
  icon,
  layer,
  shadow,
  space,
  weight,
} from "../components/tokens";
import { dispatchBackPress, registerBackHandler } from "../shared/back-handler";
import { createDismissable } from "../shared/dismissable";
import {
  followPosition,
  releaseDismisses,
  sheetExitMs,
  sheetRestingReleaseMs,
  sheetScrimAt,
  sheetSpring,
} from "../shared/sheet-gesture";
import { TextSelectable } from "../shared/text-selectable";
import { CloseButton } from "./button";
import { Header } from "./header";
import { Label } from "./text";

/** A centred dialog's width: `sm` a confirmation, `md` a short form (the default), `lg` a form
 * with rows, `xl` a dialog with its own layout. Not tokens: only a dialog takes them. */
export const dialogWidth = { sm: 360, md: 448, lg: 560, xl: 640 } as const;

/** The grabber atop a phone sheet. */
const grabberWidth = 36;

/** The header bar: a phone sheet's (44 with no divider under it), a stepped dialog's. */
const headerHeight = { sheet: 40, plainSheet: 44, step: 48 } as const;

type NativeDialogProps = DialogProps & {
  leaving?: boolean;
  phone?: boolean;
  managedBack?: boolean;
};

/**
 * Shared native `<Dialog>` primitive that mounts the unified `NotificationHost` inside its native
 * top-level layer so Toasts, Progress Notifications, and Host Error alerts stay above its backdrop.
 */
export function NativeDialog(props: NativeDialogProps) {
  const pickerLayer = {};
  // Around the surface: what it holds is made from inside it.
  return (
    <PickerLayer.Provider value={pickerLayer}>
      <DialogSurface {...props} />
    </PickerLayer.Provider>
  );
}

function DialogSurface(props: NativeDialogProps) {
  const parentDepth = NotificationDepth();
  const depth = () => parentDepth() + 1;
  // Memoize children so sibling NotificationHost overlay updates never re-evaluate or remount the dialog body.
  const content = computed(() => props.children);
  if (!props.managedBack) {
    registerBackHandler({
      priority: "overlay",
      enabled: () => props.open !== false && !props.leaving,
      onBack: () => {
        if (props.closeOnEscape === false) return true;
        props.onOpenChange?.({ open: false, reason: "cancel" });
        return true;
      },
    });
  }
  return (
    <Dialog
      testID={props.testID}
      open={props.open}
      animation={props.animation}
      presentation={props.presentation}
      closeOnEscape={props.closeOnEscape}
      closeOnBackdropPress={props.closeOnBackdropPress}
      closeOnSwipe={props.closeOnSwipe}
      detents={props.detents}
      detent={props.detent}
      defaultDetent={props.defaultDetent}
      grabber={props.grabber}
      largestUndimmedDetent={props.largestUndimmedDetent}
      onDetentChange={props.onDetentChange}
      transitionShader={props.transitionShader}
      statusBar={props.statusBar}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityDescription={props.accessibilityDescription}
      role={props.role}
      onOpen={props.onOpen}
      onClose={props.onClose}
      onCancel={props.onCancel}
      onOpenChange={props.onOpenChange}
      style={props.style}
      class={props.class}
      backdropStyle={props.backdropStyle}
      backdropClass={props.backdropClass}
      backdropTestID={props.backdropTestID}
      ios={props.ios}
      android={props.android}
    >
      <NotificationDepth.Provider value={depth}>
        {content()}
      </NotificationDepth.Provider>
      <ElementPickerOverlay layer={PickerLayer()} />
      <NotificationHost
        active={props.open !== false && !props.leaving}
        phone={props.phone}
        depth={depth()}
      />
    </Dialog>
  );
}

export function Modal(props: {
  title: string;
  subtitle?: string;
  subtitleTone?: "green" | "warning" | "muted";
  width?: number;
  height?: ViewStyle["height"];
  phone?: boolean;
  dismissible?: boolean;
  side?: boolean;
  sheet?: boolean;
  phonePage?: boolean;
  hideHeader?: boolean;
  /** A title row inside the dialog's 14pt padding instead of a header bar. */
  compact?: boolean;
  /** The compact title's weight (600 by default). */
  titleWeight?: number;
  /** A sheet's 44pt header with no divider under it, and a 16pt grabber. */
  plainSheetHeader?: boolean;
  /** The design's stepped-dialog header off phones: 48pt tall, 20pt insets,
   * a 14/18 semibold title and a 16pt close glyph. */
  stepHeader?: boolean;
  headerActions?: JSX.Element;
  blurBackdrop?: boolean;
  modalFocus?: boolean;
  instant?: boolean;
  testID?: string;
  panelStyle?: ViewStyle;
  /** A centred dialog's distance from the top of the window, in place of the middle: a palette
   * whose height follows its results stays where it opened. */
  top?: number;
  overPhoneNavigation?: boolean;
  children?: JSX.Element;
  /** Return false to keep the modal open without starting its exit animation. */
  onBeforeClose?: () => boolean;
  /** Escape and the system back go here first; return true when the modal stepped back instead
   * of closing. The close button and the backdrop always close. */
  onEscape?: () => boolean;
  onBack?: () => boolean;
  onClose: () => void;
}) {
  const color = colors();
  const from =
    props.phonePage || (props.side && !props.phone) ? "end" : "below";
  const pace = props.phone ? "phone" : "window";
  const presence = dialogPresence(from, pace, !props.instant);
  const leaving = signal(false);
  let gone = false;
  const dragPanel = props.sheet ? createMotion() : undefined;
  const dragScrim = props.sheet ? createMotion() : undefined;
  let measuredSheetHeight = 0;
  cleanup(() => {
    gone = true;
    dragPanel?.stop();
    dragScrim?.stop();
  });
  const sheetHeight = () =>
    measuredSheetHeight > 0
      ? measuredSheetHeight
      : Math.round(windowSize().height * 0.6);
  const canDragClose = () =>
    !leaving() &&
    props.dismissible !== false &&
    props.onBeforeClose?.() !== false;
  const springSheetBack = () => {
    if (!dragPanel || !dragScrim) return;
    void dragPanel.play({
      keyframes: { translateY: [0] },
      spring: sheetSpring,
    });
    void dragScrim.play({
      keyframes: { opacity: [1] },
      spring: sheetSpring,
    });
  };
  const exitDraggedSheet = async () => {
    if (!dragPanel || !dragScrim) return;
    leaving.set(true);
    const height = sheetHeight();
    const [fromY, fromScrim] = await Promise.all([
      dragPanel.translateY.getValue(),
      dragScrim.opacity.getValue(),
    ]);
    const duration = sheetExitMs(fromY, height);
    await Promise.all([
      dragScrim.play({
        keyframes: { opacity: [fromScrim, 0] },
        duration,
        easing: motion.close,
      }),
      dragPanel.play({
        keyframes: { translateY: [fromY, height] },
        duration,
        easing: motion.close,
      }),
    ]);
    if (!gone) props.onClose();
  };
  let sheetGrabbed: Promise<number> | undefined;
  let sheetLastMoveAt = 0;
  const grabSheet = () => {
    if (!sheetGrabbed && dragPanel && dragScrim) {
      sheetGrabbed = Promise.all([
        dragPanel.translateY.stop(),
        dragScrim.opacity.stop(),
      ]).then(([position]) => position.value);
    }
    return sheetGrabbed ?? Promise.resolve(0);
  };
  const showSheetAt = (shown: number, dy: number) => {
    const displacement = followPosition(shown, dy);
    dragPanel?.translateY.set(displacement);
    dragScrim?.opacity.set(sheetScrimAt(displacement, sheetHeight()));
    return displacement;
  };
  const endSheetGesture = (onShown: (shown: number) => void) => {
    const pending = grabSheet();
    sheetGrabbed = undefined;
    void pending.then((shown) => {
      if (!leaving()) onShown(shown);
    });
  };
  const sheetResponder = props.sheet
    ? PanResponder.create({
        onStartShouldSetPanResponder: () =>
          !leaving() && props.dismissible !== false,
        onPanResponderGrant: (e) => {
          sheetLastMoveAt = e.timestamp;
          if (!leaving()) void grabSheet();
        },
        onPanResponderMove: (e, g) => {
          if (leaving()) return;
          sheetLastMoveAt = e.timestamp;
          const dy = g.dy;
          void grabSheet().then((shown) => {
            if (leaving()) return;
            showSheetAt(shown, dy);
          });
        },
        onPanResponderRelease: (e, g) => {
          if (leaving()) return;
          const dy = g.dy;
          const vy =
            e.timestamp - sheetLastMoveAt > sheetRestingReleaseMs ? 0 : g.vy;
          endSheetGesture((shown) => {
            const displacement = showSheetAt(shown, dy);
            if (
              dy > 0 &&
              releaseDismisses(displacement, vy, sheetHeight()) &&
              canDragClose()
            ) {
              void exitDraggedSheet();
              return;
            }
            springSheetBack();
          });
        },
        onPanResponderTerminate: () => {
          if (leaving()) return;
          endSheetGesture(() => springSheetBack());
        },
      })
    : undefined;
  const close = () => {
    if (props.dismissible === false || leaving()) return;
    if (props.onBeforeClose?.() === false) return;
    if (props.instant) {
      props.onClose();
      return;
    }
    leaving.set(true);
    void presence.leave().then(() => {
      if (!gone) props.onClose();
    });
  };
  createDismissable({
    onDismiss: () => {
      if (!props.onEscape?.()) close();
    },
    enabled: () => props.dismissible !== false && !leaving(),
  });
  registerBackHandler({
    priority: "overlay",
    enabled: () => !leaving(),
    onBack: () => {
      if (props.onBack ? props.onBack() : props.onEscape?.()) return true;
      if (props.dismissible === false) return true;
      close();
      return true;
    },
  });
  const surfaceInsets = screenInsets();
  const insets = overlaySafeInsets();
  const focused = props.modalFocus && !props.phone;
  const tablet = () => !props.phone && windowSize().width < 1200;
  const sheetChrome = () => Boolean(props.phone) && !props.phonePage;
  const sideDrawer = () => Boolean(props.side) && !props.phone;
  const centred = () => !props.phone && !props.side;
  const stepHeader = () => Boolean(props.stepHeader) && centred();
  const top = () => (centred() ? props.top : undefined);
  const overlayTop = () =>
    top() === undefined
      ? insets().top
      : Math.max(insets().top, surfaceInsets().top + top()!);
  const popupStyle = (): ViewStyle => ({
    width: props.phone ? "100%" : (props.width ?? dialogWidth.md),
    maxWidth: "100%",
    maxHeight: "100%",
    height: props.height,
    backgroundColor: color().canvas,
    borderWidth: props.phonePage || sideDrawer() ? 0 : 1,
    borderLeftWidth: props.phonePage ? 0 : 1,
    borderColor: color().strong,
    overflow: "hidden",
    boxShadow: centred() ? [shadow.popover] : undefined,
    ...(props.compact ? { padding: space[16] } : {}),
    ...props.panelStyle,
    ...presence.panel(),
    pointerEvents: leaving() ? "none" : "auto",
  });
  const backdropStyle = (): ViewStyle => {
    // Only apply live backdrop blur on instant (non-animated) scrims to avoid
    // full-viewport blur re-sampling every frame during modal enter/exit fades.
    const blur =
      Boolean(props.instant) &&
      !props.sheet &&
      !props.phonePage &&
      (props.blurBackdrop ?? (centred() && !tablet()));
    const usesSystemMaterial = platform.os === "macos" || platform.os === "ios";
    return {
      backgroundColor: props.phonePage
        ? color().canvas
        : props.phone || props.side || tablet()
          ? color().sheetScrim
          : color().scrim,
      backdropFilter: blur ? "blur(3px)" : undefined,
      maskImage:
        blur && usesSystemMaterial
          ? "linear-gradient(black, black)"
          : undefined,
    };
  };
  const dialogContent = () => (
    <View
      testID={props.testID}
      role="dialog"
      accessibilityLabel={props.title}
      onLayout={
        props.sheet
          ? (e) => {
              if (e.bounds.size.height > 0) {
                measuredSheetHeight = e.bounds.size.height;
              }
            }
          : undefined
      }
      style={popupStyle()}
    >
      <If when={props.sheet}>
        <View
          {...(sheetResponder ? sheetResponder.panHandlers : {})}
          testID="modal-sheet-handle"
          hitSlop={{ top: space[8], bottom: space[12] }}
          style={{
            minHeight: props.plainSheetHeader ? space[20] : space[24],
            paddingTop: space[8],
            paddingBottom: space[4],
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            cursor: props.dismissible === false ? "default" : "grab",
          }}
        >
          <View
            style={{
              width: grabberWidth,
              height: space[4],
              backgroundColor: color().strong,
            }}
          />
        </View>
      </If>
      <If when={!props.hideHeader && props.compact}>
        <View style={{ ...row, gap: space[12], flexShrink: 0 }}>
          <Label
            weight={props.titleWeight ?? weight.strong}
            lines={2}
            style={{ flex: 1, minWidth: 0 }}
          >
            {props.title}
          </Label>
          {props.headerActions}
          <If when={props.dismissible !== false}>
            <CloseButton
              onPress={close}
              iconSize={icon.md}
              style={{ marginVertical: -space[4], marginRight: -space[4] }}
            />
          </If>
        </View>
      </If>
      <If when={!props.hideHeader && !props.compact}>
        <Header
          title={props.title}
          subtitle={props.subtitle}
          subtitleTone={props.subtitleTone}
          layout={props.phone ? "phone" : "desktop"}
          inset={
            sheetChrome()
              ? space[16]
              : sideDrawer()
                ? space[12]
                : stepHeader()
                  ? space[20]
                  : space[16]
          }
          end={
            sheetChrome() || sideDrawer() || props.phonePage
              ? space[8]
              : stepHeader()
                ? space[16]
                : space[8]
          }
          height={
            sheetChrome()
              ? props.plainSheetHeader
                ? headerHeight.plainSheet
                : headerHeight.sheet
              : stepHeader()
                ? headerHeight.step
                : undefined
          }
          divider={!(sheetChrome() && props.plainSheetHeader)}
          background={sideDrawer() ? "surface" : undefined}
          titleVariant={
            sheetChrome() || sideDrawer() || stepHeader() ? "body" : undefined
          }
          titleWeight={
            sheetChrome() || sideDrawer() || stepHeader()
              ? weight.strong
              : undefined
          }
          dialog={!props.phonePage}
          onBack={props.phonePage ? close : undefined}
        >
          <View style={{ flex: 1 }} />
          {props.headerActions}
          <If when={props.dismissible !== false && !props.phonePage}>
            <CloseButton
              onPress={close}
              size={sheetChrome() ? control.lg : undefined}
              iconSize={icon.md}
            />
          </If>
        </Header>
      </If>
      {props.children}
    </View>
  );
  const panel = () => (
    <TextSelectable.Provider value={undefined}>
      <Regular>
        <View
          style={{
            ...fill,
            ...(dragScrim ? dragScrim.style : {}),
            pointerEvents: leaving() ? "none" : "auto",
          }}
        >
          <View
            testID={props.testID ? `${props.testID}-backdrop` : undefined}
            style={{
              ...fill,
              ...backdropStyle(),
              ...presence.scrim(),
              pointerEvents: leaving() ? "none" : "auto",
            }}
            onPress={props.dismissible === false ? undefined : close}
          />
        </View>
        <If when={Boolean(dragPanel)} else={dialogContent()}>
          <View
            style={{
              width: "100%",
              maxHeight: "100%",
              ...(dragPanel ? dragPanel.style : {}),
            }}
          >
            {dialogContent()}
          </View>
        </If>
      </Regular>
    </TextSelectable.Provider>
  );
  if (focused)
    return (
      <NativeDialog
        accessibilityLabel={props.title}
        style={{
          ...fill,
          alignItems: props.side ? "flex-end" : "center",
          justifyContent: top() === undefined ? "center" : "flex-start",
          paddingTop: overlayTop(),
          paddingBottom: insets().bottom,
          paddingLeft: insets().left,
          paddingRight: insets().right,
        }}
        animation="none"
        closeOnEscape={false}
        closeOnBackdropPress={false}
        managedBack
        leaving={leaving()}
        phone={props.phone}
        onCancel={() => {
          if (platform.os === "android") dispatchBackPress();
        }}
        onOpenChange={({ open }) => {
          if (!open) close();
        }}
      >
        {panel()}
      </NativeDialog>
    );
  const dialog = (overlay: boolean) => (
    <View
      style={{
        ...fill,
        paddingTop: overlay ? overlayTop() : (top() ?? 0),
        paddingBottom: overlay ? insets().bottom : 0,
        paddingLeft: overlay ? insets().left : 0,
        paddingRight: overlay ? insets().right : 0,
        zIndex: layer.modal,
        alignItems: props.side ? "flex-end" : "center",
        justifyContent: props.phone
          ? "flex-end"
          : top() === undefined
            ? "center"
            : "flex-start",
      }}
    >
      {panel()}
    </View>
  );
  const parentDepth = NotificationDepth();
  const modalDepth = () => parentDepth() + 1;
  return (
    <Each of={[Boolean(props.overPhoneNavigation) || !props.phone]}>
      {(overlay) =>
        overlay() ? (
          <>
            <Overlay style={fill}>
              <NotificationDepth.Provider value={modalDepth}>
                {dialog(true)}
              </NotificationDepth.Provider>
            </Overlay>
            <NotificationHost
              active={!leaving()}
              phone={props.phone}
              depth={modalDepth()}
            />
          </>
        ) : (
          dialog(false)
        )
      }
    </Each>
  );
}
