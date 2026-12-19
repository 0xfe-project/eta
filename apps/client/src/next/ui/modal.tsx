import type { JSX, ViewStyle } from "nsh";
import {
  cleanup,
  createMotion,
  Overlay,
  reduceMotion,
  signal,
  View,
  windowSize,
} from "nsh";
import { registerBackHandler } from "../../shared/back-handler";
import { createDismissable } from "../../shared/dismissable";
import { dialogPresence, motion } from "../../shared/motion";
import { NEXT_PHONE_WIDTH } from "../../shared/next-responsive";
import { NotificationDepth } from "../../shared/notification-depth";
import { canHover } from "../../shared/pointer";
import { screenInsets } from "../../shared/safe-area";
import {
  colors,
  fill,
  focusRing,
  nextElevation,
  row,
} from "../../shared/theme";
import {
  border,
  control,
  layer,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextNotificationHost } from "./notifications";
import { NextScroll } from "./scroll";
import { NextText } from "./text";

const defaultModalWidth = 560;
// design-value: phone modal leaves 8% breathing room vertically
const phoneModalMaxHeight = "92%" as const;
const desktopModalMaxHeight = "82%" as const;
const BACK_END_FALLBACK_MS = 32;
const FS_SCRUB_SCALE_DELTA = 0.05;
const FS_SCRUB_SHIFT_X = 14;
const FS_SCRUB_SHIFT_Y = 8;
const FS_SCRUB_OPACITY_DELTA = 0.18;

export function Modal(props: {
  title: string;
  subtitle?: string;
  subtitleMono?: boolean;
  width?: number;
  dismissible?: boolean;
  headerLeading?: JSX.Element;
  headerActions?: JSX.Element;
  footer?: JSX.Element;
  testID?: string;
  scroll?: boolean;
  hideHeader?: boolean;
  flush?: boolean;
  panelStyle?: ViewStyle;
  children?: JSX.Element;
  onEscape?: () => boolean;
  onBack?: () => boolean;
  onBeforeClose?: () => boolean;
  onClose: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());

  const presence = dialogPresence("below", "window", !reduceMotion());

  const leaving = signal(false);
  let gone = false;
  let backEndTimer: ReturnType<typeof setTimeout> | undefined;
  const clearBackEndTimer = () => {
    if (backEndTimer !== undefined) {
      clearTimeout(backEndTimer);
      backEndTimer = undefined;
    }
  };
  cleanup(() => {
    gone = true;
    clearBackEndTimer();
  });

  const close = () => {
    clearBackEndTimer();
    if (props.dismissible === false || leaving()) return;
    if (props.onBeforeClose?.() === false) return;
    leaving.set(true);
    void presence.leave().then(() => {
      if (!gone) props.onClose();
    });
  };

  createDismissable({
    onDismiss: () => {
      if (props.onEscape?.()) return;
      close();
    },
    enabled: () => props.dismissible !== false && !leaving(),
  });
  registerBackHandler({
    priority: "overlay",
    enabled: () => !leaving(),
    onBack: () => {
      clearBackEndTimer();
      if (props.onBack ? props.onBack() : props.onEscape?.()) {
        void presence.cancelScrub();
        return true;
      }
      if (props.dismissible === false) return true;
      if (props.onBeforeClose?.() === false) {
        void presence.cancelScrub();
        return true;
      }
      leaving.set(true);
      void presence.leave().then(() => {
        if (!gone) props.onClose();
      });
      return true;
    },
    onProgress: (event) => {
      clearBackEndTimer();
      if (leaving() || reduceMotion() || props.dismissible === false) return;
      if (event.phase === "start" || event.phase === "move") {
        presence.scrub(event.progress, event.edge);
      } else if (event.phase === "cancel") {
        void presence.cancelScrub();
      } else if (event.phase === "end") {
        backEndTimer = setTimeout(() => {
          backEndTimer = undefined;
          if (!leaving()) void presence.cancelScrub();
        }, BACK_END_FALLBACK_MS);
      }
    },
  });

  const insets = screenInsets();
  const parentDepth = NotificationDepth();
  const modalDepth = () => parentDepth() + 1;
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const pad = () => (isPhone() ? space[8] : space[24]);

  return (
    <>
      <Overlay style={fill}>
        <NotificationDepth.Provider value={modalDepth}>
          <View
            style={{
              ...fill,
              zIndex: layer.modal,
              alignItems: "center",
              justifyContent: "center",
              paddingTop: insets().top + pad(),
              paddingBottom: insets().bottom + pad(),
              paddingLeft: insets().left + pad(),
              paddingRight: insets().right + pad(),
            }}
          >
            <View
              style={{
                ...fill,
                backgroundColor: el().scrim,
                ...presence.scrim(),
                pointerEvents: leaving() ? "none" : "auto",
              }}
              onPress={props.dismissible === false ? undefined : close}
            />
            <View
              testID={props.testID}
              role="dialog"
              accessibilityLabel={props.title}
              style={{
                width: props.width ?? defaultModalWidth,
                maxWidth: "100%",
                maxHeight:
                  props.panelStyle?.height !== undefined
                    ? "100%"
                    : isPhone()
                      ? phoneModalMaxHeight
                      : desktopModalMaxHeight,
                ...el().popoverStyle,
                borderRadius: radius.lg,
                borderCurve: "continuous",
                overflow: "hidden",
                ...props.panelStyle,
                ...presence.panel(),
                pointerEvents: leaving() ? "none" : "auto",
              }}
            >
              <If when={!props.hideHeader}>
                <View
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[12],
                    paddingTop: space[16],
                    paddingHorizontal: space[20],
                    paddingBottom: space[12],
                    flexShrink: 0,
                  }}
                >
                  <View
                    style={{ ...row, flex: 1, minWidth: 0, gap: space[12] }}
                  >
                    {props.headerLeading}
                    <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                      <NextText variant="body" weight={weight.strong} lines={1}>
                        {props.title}
                      </NextText>
                      <If when={props.subtitle}>
                        {(sub) => (
                          <NextText
                            variant={props.subtitleMono ? "caption" : "small"}
                            tone="muted"
                            mono={props.subtitleMono}
                            lines={1}
                          >
                            {sub()}
                          </NextText>
                        )}
                      </If>
                    </View>
                  </View>
                  <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
                    {props.headerActions}
                    <If when={props.dismissible !== false}>
                      <View
                        role="button"
                        accessibilityLabel="Close"
                        onPress={close}
                        hitSlop={
                          isPhone()
                            ? (control.touch - control.lg) / 2
                            : undefined
                        }
                        hoverStyle={
                          canHover
                            ? { backgroundColor: el().cardHover }
                            : undefined
                        }
                        activeStyle={{
                          backgroundColor: el().cardHover,
                          opacity: opacity.hover,
                        }}
                        focusVisibleStyle={focusRing(c())}
                        style={{
                          width: isPhone() ? control.lg : control.sm,
                          height: isPhone() ? control.lg : control.sm,
                          borderRadius: radius.md,
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer",
                        }}
                      >
                        <KubaiIcon name="close" sm />
                      </View>
                    </If>
                  </View>
                </View>
              </If>
              <If
                when={props.scroll !== false}
                else={
                  <View
                    style={{
                      flex: 1,
                      minHeight: 0,
                      ...(props.flush
                        ? {}
                        : {
                            paddingHorizontal: space[20],
                            paddingBottom: space[16],
                          }),
                    }}
                  >
                    {props.children}
                  </View>
                }
              >
                <NextScroll
                  style={{
                    flexGrow: props.panelStyle?.height ? 1 : 0,
                    flexShrink: 1,
                    minHeight: 0,
                    ...(props.flush
                      ? {}
                      : {
                          paddingHorizontal: space[20],
                          paddingBottom: space[16],
                        }),
                  }}
                  scrollbar={false}
                >
                  {props.children}
                </NextScroll>
              </If>
              <If when={props.footer}>
                <View
                  style={{
                    ...row,
                    justifyContent: "space-between",
                    gap: space[8],
                    paddingVertical: space[12],
                    paddingHorizontal: space[20],
                    backgroundColor: el().recessed,
                    borderTopWidth: el().isDark ? border.hair : 0,
                    borderColor: el().surfaceBorder,
                    flexShrink: 0,
                  }}
                >
                  {props.footer}
                </View>
              </If>
            </View>
          </View>
        </NotificationDepth.Provider>
      </Overlay>
      <NextNotificationHost active={!leaving()} depth={modalDepth()} />
    </>
  );
}

/**
 * Full-window Next UI overlay wrapper that lifts `NotificationDepth` and mounts
 * `NextNotificationHost` above its layer so global toasts, progress cards, and host errors
 * stay visible and interactive over full-screen overlays (lightbox, host restart, app update).
 */
export function NextFullscreenOverlay(props: {
  active?: boolean;
  zIndex?: number;
  dismissible?: boolean;
  overFocused?: boolean;
  onDismiss?: () => void;
  children?: JSX.Element;
}) {
  const parentDepth = NotificationDepth();
  const overlayDepth = () => parentDepth() + 1;
  const previewMotion = createMotion();
  const scrubActive = signal(false);
  let gone = false;
  let cancelRuns = 0;
  let scrubSnap: {
    opacity: number;
    tx: number;
    ty: number;
    scale: number;
  } | null = null;
  let backEndTimer: ReturnType<typeof setTimeout> | undefined;
  const clearBackEndTimer = () => {
    if (backEndTimer !== undefined) {
      clearTimeout(backEndTimer);
      backEndTimer = undefined;
    }
  };
  cleanup(() => {
    gone = true;
    ++cancelRuns;
    clearBackEndTimer();
    void previewMotion.stop();
  });

  const cancelPreview = () => {
    const snap = scrubSnap;
    if (!snap) return;
    scrubSnap = null;
    const run = ++cancelRuns;
    if (gone || reduceMotion()) {
      scrubActive.set(false);
      return;
    }
    void previewMotion
      .play({
        keyframes: {
          opacity: [snap.opacity, 1],
          translateX: [snap.tx, 0],
          translateY: [snap.ty, 0],
          scale: [snap.scale, 1],
        },
        duration: motion.dialogOut.window,
        easing: motion.open,
      })
      .then(() => {
        if (!gone && run === cancelRuns) scrubActive.set(false);
      });
  };

  createDismissable({
    onDismiss: () => props.onDismiss?.(),
    enabled: () => Boolean(props.dismissible && props.onDismiss),
    overFocused: props.overFocused,
  });
  registerBackHandler({
    priority: "overlay",
    enabled: () => props.active !== false,
    onBack: () => {
      clearBackEndTimer();
      if (props.dismissible && props.onDismiss) {
        scrubSnap = null;
        props.onDismiss();
      }
      return true;
    },
    onProgress: (event) => {
      clearBackEndTimer();
      if (
        props.active === false ||
        !props.dismissible ||
        !props.onDismiss ||
        reduceMotion()
      ) {
        return;
      }
      if (event.phase === "start" || event.phase === "move") {
        ++cancelRuns;
        void previewMotion.stop();
        const p = Number.isFinite(event.progress)
          ? Math.max(0, Math.min(1, event.progress))
          : 0;
        const opacity = 1 - FS_SCRUB_OPACITY_DELTA * p;
        const tx = Math.round(
          (event.edge === "right" ? -1 : 1) * FS_SCRUB_SHIFT_X * p,
        );
        const ty = Math.round(FS_SCRUB_SHIFT_Y * p);
        const scale = 1 - FS_SCRUB_SCALE_DELTA * p;
        scrubSnap = { opacity, tx, ty, scale };
        previewMotion.opacity.set(opacity);
        previewMotion.translateX.set(tx);
        previewMotion.translateY.set(ty);
        previewMotion.scale.set(scale);
        scrubActive.set(true);
      } else if (event.phase === "cancel") {
        cancelPreview();
      } else if (event.phase === "end") {
        backEndTimer = setTimeout(() => {
          backEndTimer = undefined;
          cancelPreview();
        }, BACK_END_FALLBACK_MS);
      }
    },
  });
  return (
    <>
      <Overlay style={{ ...fill, zIndex: props.zIndex ?? layer.modal }}>
        <NotificationDepth.Provider value={overlayDepth}>
          <View
            style={{
              ...fill,
              ...(scrubActive() ? previewMotion.style : {}),
            }}
          >
            {props.children}
          </View>
        </NotificationDepth.Provider>
      </Overlay>
      <NextNotificationHost
        active={props.active !== false}
        depth={overlayDepth()}
      />
    </>
  );
}
