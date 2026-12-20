import type { Edges, JSX, ViewStyle } from "nsh";
import {
  cleanup,
  Overlay,
  reduceMotion,
  safeArea,
  signal,
  View,
  windowSize,
} from "nsh";
import { uiText } from "../../i18n";
import { registerBackHandler } from "../../shared/back-handler";
import { createDismissable } from "../../shared/dismissable";
import { dialogPresence } from "../../shared/motion";
import {
  NEXT_DESKTOP_WIDTH,
  NEXT_PHONE_WIDTH,
} from "../../shared/next-responsive";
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
// design-value: phone/tablet/desktop modal vertical breathing room tiers
const phoneModalMaxHeight = "92%" as const;
const tabletModalMaxHeight = "88%" as const;
const desktopModalMaxHeight = "82%" as const;

/** Responsive outer margin around centered Next UI modals across phone, tablet, and desktop. */
export function nextModalPadding(width = windowSize().width): number {
  if (width < NEXT_PHONE_WIDTH) return space[8];
  if (width < NEXT_DESKTOP_WIDTH) return space[16];
  return space[24];
}

/**
 * Combines window `safeArea()` with `screenInsets()` (surface insets + keyboard height)
 * so overlays never zero out top/bottom/side safe-area insets on phones or tablets.
 */
function combinedSafeInsets(): () => Edges {
  const surface = screenInsets();
  return () => {
    const root = safeArea();
    const s = surface();
    return {
      top: Math.max(root.top, s.top),
      right: Math.max(root.right, s.right),
      bottom: Math.max(root.bottom, s.bottom),
      left: Math.max(root.left, s.left),
    };
  };
}

export function Modal(props: {
  title: string;
  subtitle?: string;
  subtitleMono?: boolean;
  width?: ViewStyle["width"];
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
  cleanup(() => {
    gone = true;
  });

  const close = () => {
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
      if (props.onBack ? props.onBack() : props.onEscape?.()) return true;
      if (props.dismissible === false) return true;
      close();
      return true;
    },
  });

  const insets = combinedSafeInsets();
  const parentDepth = NotificationDepth();
  const modalDepth = () => parentDepth() + 1;
  const isPhone = () => windowSize().width < NEXT_PHONE_WIDTH;
  const isTablet = () => {
    const w = windowSize().width;
    return w >= NEXT_PHONE_WIDTH && w < NEXT_DESKTOP_WIDTH;
  };
  const pad = () => nextModalPadding(windowSize().width);
  const maxPanelHeight = () =>
    props.panelStyle?.height !== undefined
      ? ("100%" as const)
      : isPhone()
        ? phoneModalMaxHeight
        : isTablet()
          ? tabletModalMaxHeight
          : desktopModalMaxHeight;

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
                ...el().popoverStyle,
                borderRadius: radius.lg,
                borderCurve: "continuous",
                overflow: "hidden",
                ...props.panelStyle,
                maxWidth: "100%",
                maxHeight: maxPanelHeight(),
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
  createDismissable({
    onDismiss: () => props.onDismiss?.(),
    enabled: () => Boolean(props.dismissible && props.onDismiss),
    overFocused: props.overFocused,
  });
  registerBackHandler({
    priority: "overlay",
    enabled: () => props.active !== false,
    onBack: () => {
      if (props.dismissible && props.onDismiss) props.onDismiss();
      return true;
    },
  });
  return (
    <>
      <Overlay style={{ ...fill, zIndex: props.zIndex ?? layer.modal }}>
        <NotificationDepth.Provider value={overlayDepth}>
          {props.children}
        </NotificationDepth.Provider>
      </Overlay>
      <NextNotificationHost
        active={props.active !== false}
        depth={overlayDepth()}
      />
    </>
  );
}

/**
 * Dedicated edge-to-edge full-screen phone page for Next UI dialogs (`ArtifactPreviewModal`,
 * `NextProcessModal`, `MemberInspectModal`). Respects window `safeArea()` insets, mounts
 * inside `NextFullscreenOverlay` (lifting `NotificationDepth` and wiring `registerBackHandler`),
 * and renders a compact 44px phone header with a back button, title/subtitle, and actions.
 */
export function NextPhonePage(props: {
  title: string;
  subtitle?: string;
  subtitleMono?: boolean;
  headerLeading?: JSX.Element;
  headerActions?: JSX.Element;
  subHeader?: JSX.Element;
  testID?: string;
  headerTestID?: string;
  closeTestID?: string;
  scroll?: boolean;
  flush?: boolean;
  background?: "canvas" | "popover";
  onClose: () => void;
  children?: JSX.Element;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const insets = combinedSafeInsets();
  const hairline = () => (el().isDark ? el().surfaceBorder : c().border);
  const bg = () => (props.background === "popover" ? el().popover : c().canvas);

  return (
    <NextFullscreenOverlay dismissible onDismiss={props.onClose}>
      <View
        testID={props.testID}
        role="dialog"
        accessibilityLabel={props.title}
        style={{
          ...fill,
          backgroundColor: bg(),
          paddingTop: insets().top,
          paddingBottom: insets().bottom,
          paddingLeft: insets().left,
          paddingRight: insets().right,
        }}
      >
        <View
          testID={props.headerTestID}
          style={{
            ...row,
            minHeight: control.touch,
            paddingHorizontal: space[8],
            paddingVertical: space[4],
            gap: space[8],
            backgroundColor: bg(),
            borderBottomWidth: border.hair,
            borderColor: hairline(),
            flexShrink: 0,
          }}
        >
          <View
            testID={props.closeTestID}
            role="button"
            accessibilityLabel={uiText("back")}
            onPress={props.onClose}
            hitSlop={(control.touch - control.lg) / 2}
            hoverStyle={
              canHover ? { backgroundColor: el().cardHover } : undefined
            }
            activeStyle={{
              backgroundColor: el().cardHover,
              opacity: opacity.hover,
            }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.lg,
              height: control.lg,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <KubaiIcon name="back" sm />
          </View>

          <View style={{ ...row, flex: 1, minWidth: 0, gap: space[8] }}>
            {props.headerLeading}
            <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
              <NextText variant="body" weight={weight.strong} lines={1}>
                {props.title}
              </NextText>
              <If when={props.subtitle}>
                {(sub) => (
                  <NextText
                    variant="caption"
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

          <If when={props.headerActions}>
            <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
              {props.headerActions}
            </View>
          </If>
        </View>

        <If when={props.subHeader}>
          <View
            style={{
              backgroundColor: bg(),
              borderBottomWidth: border.hair,
              borderColor: hairline(),
              flexShrink: 0,
            }}
          >
            {props.subHeader}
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
                      paddingHorizontal: space[16],
                      paddingVertical: space[12],
                    }),
              }}
            >
              {props.children}
            </View>
          }
        >
          <NextScroll
            style={{
              flex: 1,
              minHeight: 0,
              ...(props.flush
                ? {}
                : {
                    paddingHorizontal: space[16],
                    paddingVertical: space[12],
                  }),
            }}
            scrollbar={false}
          >
            {props.children}
          </NextScroll>
        </If>
      </View>
    </NextFullscreenOverlay>
  );
}
