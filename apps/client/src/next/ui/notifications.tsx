import type { IconName } from "../../shared/icons";
import type { ProgressEntry } from "../../shared/progress-store";
import type { ToastTone } from "../../shared/toast-store";
import type { KubaiIconName } from "./kubai-icon";
import {
  cleanup,
  Clipboard,
  createMotion,
  effect,
  Overlay,
  reduceMotion,
  safeArea,
  signal,
  View,
  windowSize,
} from "nsh";
import { uiText } from "../../i18n";
import { Host } from "../../services/host";
import {
  errorDetailsOpen,
  NotificationDepth,
  registerNotificationHost,
  resetHostErrorDetails,
  syncHostErrorDetails,
} from "../../shared/notification-depth";
import {
  dismissProgressEntry,
  formatProgressStatusLine,
  hasVisibleProgress,
  INDETERMINATE_MS,
  visibleProgressEntries,
} from "../../shared/progress-store";
import { screenInsets } from "../../shared/safe-area";
import {
  colors,
  fill,
  focusRing,
  nextElevation,
  row,
} from "../../shared/theme";
import { toastMotion } from "../../shared/toast-motion";
import {
  activeToasts,
  dismissToast,
  hasToasts,
  runToastAction,
  showToast,
} from "../../shared/toast-store";
import {
  border,
  control,
  icon,
  layer,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import { KubaiIcon } from "./kubai-icon";
import { NextScroll } from "./scroll";
import { NextSpinner } from "./spinner";
import { NextText } from "./text";

const toastWidth = 356;
const progressCardWidth = 320;
const indeterminateBarWidth = 96;
const reducedBarWidth = 144;
const indeterminateTrackWidth = progressCardWidth - space[24];
const hostErrorMaxWidth = 480;
const wideBottomNotificationWidth = 1160;

function toastBadge(tone: ToastTone | undefined): {
  bg: "greenFill" | "blueFill" | "warningFill" | "redFill";
  icon: KubaiIconName;
  iconTone: "green" | "blue" | "warning" | "red";
} {
  switch (tone) {
    case "blue":
      return { bg: "blueFill", icon: "info", iconTone: "blue" };
    case "warning":
      return { bg: "warningFill", icon: "warning", iconTone: "warning" };
    case "red":
      return { bg: "redFill", icon: "warning", iconTone: "red" };
    default:
      return { bg: "greenFill", icon: "check", iconTone: "green" };
  }
}

function mapProgressIcon(name: IconName): KubaiIconName {
  switch (name) {
    case "plugins":
      return "plugins";
    case "file":
      return "file";
    case "arrowCircleUp":
      return "arrowCircleUp";
    case "refresh":
      return "refresh";
    case "terminal":
      return "terminal";
    case "folder":
      return "folder";
    case "check":
      return "check";
    case "warning":
      return "warning";
    default:
      return "download";
  }
}

/** Elevated tonal toast stack anchored top-center inside `NextNotificationHost`. */
function NextToastStack(props: { phone: () => boolean }) {
  const c = colors();
  const el = () => nextElevation(c());

  return (
    <If when={activeToasts().length > 0}>
      <View
        accessibilityLiveRegion="polite"
        style={{
          alignItems: props.phone() ? "stretch" : "center",
          gap: space[8],
          pointerEvents: "box-none",
        }}
      >
        <Each of={activeToasts()} key={(toast) => toast.id}>
          {(toast) => {
            const badge = () => toastBadge(toast().tone);
            const presence = toastMotion(toast().id);
            return (
              <View
                role="alert"
                testID="toast"
                accessibilityLabel={[toast().title, toast().body]
                  .filter(Boolean)
                  .join(". ")}
                accessibilityHint={uiText("dismiss")}
                onPress={() => dismissToast(toast().id)}
                hoverStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  alignItems: "flex-start",
                  width: props.phone() ? "100%" : toastWidth,
                  maxWidth: "100%",
                  gap: space[12],
                  paddingVertical: space[12],
                  paddingHorizontal: space[12],
                  borderRadius: radius.lg,
                  ...el().popoverStyle,
                  cursor: "pointer",
                  pointerEvents: "auto",
                  ...presence,
                }}
              >
                <View
                  testID="toast-dot"
                  style={{
                    width: control.sm,
                    height: control.sm,
                    borderRadius: radius.md,
                    backgroundColor: c()[badge().bg],
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <KubaiIcon name={badge().icon} sm tone={badge().iconTone} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                  <NextText variant="small" weight={weight.medium}>
                    {toast().title}
                  </NextText>
                  <If when={toast().body}>
                    {(body) => (
                      <NextText variant="small" tone="mutedInk">
                        {body()}
                      </NextText>
                    )}
                  </If>
                </View>
                <If when={toast().action}>
                  {(action) => (
                    <View
                      role="button"
                      accessibilityLabel={action().label}
                      onPress={() => runToastAction(toast().id)}
                      hoverStyle={{ backgroundColor: el().cardHover }}
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        alignSelf: "center",
                        height: control.sm,
                        paddingHorizontal: space[8],
                        borderRadius: radius.md,
                        ...el().cardStyle,
                        cursor: "pointer",
                        flexShrink: 0,
                      }}
                    >
                      <NextText
                        variant="caption"
                        weight={weight.strong}
                        selectable={false}
                      >
                        {action().label}
                      </NextText>
                    </View>
                  )}
                </If>
              </View>
            );
          }}
        </Each>
      </View>
    </If>
  );
}

function NextIndeterminateBar() {
  const c = colors();
  const sweep = createMotion();
  effect(() => {
    if (reduceMotion()) {
      sweep.stop();
      sweep.reset();
      return;
    }
    void sweep.play({
      keyframes: {
        translateX: [-indeterminateBarWidth, indeterminateTrackWidth],
      },
      duration: INDETERMINATE_MS,
      easing: "easeInOut",
      iterations: "infinite",
    });
  });
  cleanup(() => sweep.stop());
  return (
    <View
      role="progressbar"
      accessibilityLabel={uiText("working")}
      style={{
        height: space[4],
        width: "100%",
        borderRadius: radius.pill,
        backgroundColor: c().selected,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          height: space[4],
          width: reduceMotion() ? reducedBarWidth : indeterminateBarWidth,
          borderRadius: radius.pill,
          backgroundColor: c().blue,
          ...(reduceMotion() ? {} : sweep.style),
        }}
      />
    </View>
  );
}

function NextProgressCard(props: {
  entry: () => ProgressEntry;
  phone: () => boolean;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const hovered = signal(false);
  const closeFocused = signal(false);

  const statusLine = () => formatProgressStatusLine(props.entry());
  const canOpen = () =>
    props.entry().phase === "done" && Boolean(props.entry().onOpen);
  const showClose = () =>
    props.entry().phase !== "running" || Boolean(props.entry().onCancel);
  const closeLabel = () =>
    props.entry().phase === "running" ? uiText("cancel") : uiText("close");
  const closeVisible = () =>
    props.entry().phase !== "running" || hovered() || closeFocused();

  const badgeBg = () => {
    const phase = props.entry().phase;
    if (phase === "done") return c().greenFill;
    if (phase === "error") return c().redFill;
    return c().blueFill;
  };

  return (
    <View
      testID={`progress-notification-${props.entry().id}`}
      role={canOpen() ? "button" : undefined}
      accessibilityLabel={[
        props.entry().title,
        statusLine(),
        props.entry().slow ? uiText("takingLongerThanUsual") : undefined,
      ]
        .filter(Boolean)
        .join(". ")}
      accessibilityHint={canOpen() ? uiText("openResult") : undefined}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPress={
        canOpen()
          ? () => {
              const open = props.entry().onOpen;
              dismissProgressEntry(props.entry().id);
              open?.();
            }
          : undefined
      }
      hoverStyle={canOpen() ? { backgroundColor: el().cardHover } : undefined}
      focusVisibleStyle={canOpen() ? focusRing(c()) : undefined}
      style={{
        width: props.phone() ? "100%" : progressCardWidth,
        maxWidth: "100%",
        padding: space[12],
        gap: space[8],
        borderRadius: radius.lg,
        ...el().popoverStyle,
        cursor: canOpen() ? "pointer" : "default",
        pointerEvents: "auto",
      }}
    >
      <View style={{ ...row, alignItems: "flex-start", gap: space[12] }}>
        <View
          style={{
            width: control.lg,
            height: control.lg,
            flexShrink: 0,
            borderRadius: radius.md,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: badgeBg(),
          }}
        >
          <If
            when={props.entry().phase === "done"}
            else={
              <If
                when={props.entry().phase === "error"}
                else={
                  <If
                    when={props.entry().progress !== undefined}
                    else={<NextSpinner size={icon.md} tone="blue" />}
                  >
                    <KubaiIcon
                      name={mapProgressIcon(props.entry().icon)}
                      tone="blue"
                    />
                  </If>
                }
              >
                <KubaiIcon name="warning" tone="red" />
              </If>
            }
          >
            <KubaiIcon name="check" tone="green" />
          </If>
        </View>

        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <NextText variant="small" weight={weight.strong} lines={1}>
            {props.entry().title}
          </NextText>
          <If when={statusLine()}>
            {(line) => (
              <NextText
                variant="caption"
                tone={props.entry().phase === "error" ? "red" : "muted"}
                tabular
                lines={2}
              >
                {line()}
              </NextText>
            )}
          </If>
          <If when={props.entry().slow && props.entry().phase === "running"}>
            <NextText variant="caption" tone="warningInk">
              {uiText("takingLongerThanUsual")}
            </NextText>
          </If>
          <If when={props.entry().phase === "error" && props.entry().onRetry}>
            <View style={{ ...row, paddingTop: space[4] }}>
              <View
                role="button"
                accessibilityLabel={uiText("retry")}
                onPress={() => {
                  const retry = props.entry().onRetry;
                  dismissProgressEntry(props.entry().id);
                  retry?.();
                }}
                hoverStyle={{ backgroundColor: el().cardHover }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  ...row,
                  height: control.sm,
                  paddingHorizontal: space[8],
                  borderRadius: radius.md,
                  ...el().cardStyle,
                  cursor: "pointer",
                }}
              >
                <NextText
                  variant="caption"
                  weight={weight.strong}
                  selectable={false}
                >
                  {uiText("retry")}
                </NextText>
              </View>
            </View>
          </If>
          <If
            when={
              props.entry().phase === "done" ? props.entry().path : undefined
            }
          >
            {(path) => (
              <View style={{ gap: space[4], paddingTop: space[2] }}>
                <NextText variant="caption" tone="muted" mono>
                  {path()}
                </NextText>
                <View style={row}>
                  <View
                    role="button"
                    accessibilityLabel={uiText("artifactCopyPath")}
                    onPress={() =>
                      void Clipboard.writeText(path())
                        .then(() => showToast({ title: uiText("copied") }))
                        .catch(() => {})
                    }
                    hoverStyle={{ backgroundColor: el().cardHover }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      ...row,
                      gap: space[4],
                      height: control.sm,
                      paddingHorizontal: space[8],
                      borderRadius: radius.md,
                      ...el().cardStyle,
                      cursor: "pointer",
                    }}
                  >
                    <KubaiIcon name="copy" sm />
                    <NextText
                      variant="caption"
                      weight={weight.strong}
                      selectable={false}
                    >
                      {uiText("artifactCopyPath")}
                    </NextText>
                  </View>
                </View>
              </View>
            )}
          </If>
        </View>

        <If when={showClose()}>
          <View
            role="button"
            accessibilityLabel={closeLabel()}
            onFocus={() => closeFocused.set(true)}
            onBlur={() => closeFocused.set(false)}
            onPress={() => {
              const item = props.entry();
              if (item.phase === "running") item.onCancel?.();
              dismissProgressEntry(item.id);
            }}
            hoverStyle={{ backgroundColor: el().cardHover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.sm,
              height: control.sm,
              flexShrink: 0,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              opacity: closeVisible() ? 1 : opacity.muted,
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="close" sm />
          </View>
        </If>
      </View>

      <If when={props.entry().phase === "running"}>
        <If
          when={props.entry().progress !== undefined}
          else={<NextIndeterminateBar />}
        >
          <View
            role="progressbar"
            accessibilityLabel={props.entry().title}
            accessibilityValue={{
              min: 0,
              max: 100,
              now: Math.round((props.entry().progress ?? 0) * 100),
            }}
            style={{
              height: space[4],
              width: "100%",
              borderRadius: radius.pill,
              backgroundColor: c().selected,
              overflow: "hidden",
            }}
          >
            <View
              style={{
                height: space[4],
                width: `${Math.round((props.entry().progress ?? 0) * 100)}%`,
                borderRadius: radius.pill,
                backgroundColor: c().blue,
              }}
            />
          </View>
        </If>
      </If>
    </View>
  );
}

/** Bottom-right stack of active progress notification cards inside `NextNotificationHost`. */
function NextProgressStack(props: { phone: () => boolean }) {
  return (
    <If when={visibleProgressEntries().length > 0}>
      <View
        testID="progress-notification-layer"
        accessibilityLiveRegion="polite"
        style={{
          gap: space[8],
          pointerEvents: "box-none",
        }}
      >
        <Each of={visibleProgressEntries()} key={(entry) => entry.id}>
          {(entry) => <NextProgressCard entry={entry} phone={props.phone} />}
        </Each>
      </View>
    </If>
  );
}

function NextHostErrorAlert(props: {
  host: NonNullable<ReturnType<typeof Host>>;
  phone: () => boolean;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  effect(() => {
    syncHostErrorDetails(props.host.error(), props.host.errorDetail());
  });

  const detailsButton = () => (
    <View
      role="button"
      accessibilityLabel={
        errorDetailsOpen() ? uiText("hideDetails") : uiText("showDetails")
      }
      accessibilityState={{ expanded: errorDetailsOpen() }}
      onPress={() => errorDetailsOpen.set(!errorDetailsOpen())}
      hoverStyle={{ backgroundColor: el().cardHover }}
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        gap: space[4],
        height: control.sm,
        paddingHorizontal: space[8],
        borderRadius: radius.md,
        cursor: "pointer",
      }}
    >
      <KubaiIcon name="down" sm rotateDeg={errorDetailsOpen() ? 0 : -90} />
      <NextText
        variant="caption"
        tone="mutedInk"
        weight={weight.medium}
        selectable={false}
      >
        {errorDetailsOpen() ? uiText("hideDetails") : uiText("showDetails")}
      </NextText>
    </View>
  );

  return (
    <View
      role="alert"
      testID="host-error-banner"
      accessibilityLiveRegion="assertive"
      style={{
        width: "100%",
        maxWidth: props.phone() ? "100%" : hostErrorMaxWidth,
        borderRadius: radius.lg,
        overflow: "hidden",
        ...el().popoverStyle,
        pointerEvents: "auto",
      }}
    >
      <View
        style={{
          ...row,
          alignItems: "flex-start",
          paddingVertical: space[12],
          paddingLeft: space[12],
          paddingRight: space[8],
          gap: space[12],
        }}
      >
        <View
          style={{
            width: control.sm,
            height: control.sm,
            borderRadius: radius.md,
            flexShrink: 0,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: el().recessed,
            borderWidth: border.hair,
            borderColor: el().isDark ? el().surfaceBorder : c().border,
          }}
        >
          <KubaiIcon name="warning" sm tone="red" />
        </View>
        <View
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: control.sm,
            justifyContent: "center",
            gap: space[4],
          }}
        >
          <NextText variant="small" weight={weight.strong}>
            {props.host.error()}
          </NextText>
          <If when={props.phone() && props.host.errorDetail()}>
            <View style={{ alignSelf: "flex-start" }}>{detailsButton()}</View>
          </If>
        </View>
        <View style={{ ...row, gap: space[4], flexShrink: 0 }}>
          <If when={!props.phone() && props.host.errorDetail()}>
            {detailsButton()}
          </If>
          <View
            role="button"
            accessibilityLabel={uiText("dismissError")}
            onPress={() => {
              props.host.error.set("");
              resetHostErrorDetails();
            }}
            hoverStyle={{ backgroundColor: el().cardHover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.sm,
              height: control.sm,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
            }}
          >
            <KubaiIcon name="close" sm />
          </View>
        </View>
      </View>

      <If when={errorDetailsOpen() && props.host.errorDetail()}>
        <View
          style={{
            ...row,
            alignItems: "flex-start",
            gap: space[8],
            paddingVertical: space[8],
            paddingLeft: space[12],
            paddingRight: space[8],
            borderTopWidth: border.hair,
            borderColor: el().surfaceBorder,
            backgroundColor: el().recessed,
          }}
        >
          <NextScroll
            style={{
              flex: 1,
              minWidth: 0,
              maxHeight: Math.min(240, windowSize().height * 0.35),
            }}
          >
            <NextText
              variant="caption"
              tone="mutedInk"
              mono
              style={{ paddingVertical: space[4] }}
            >
              {props.host.errorDetail()}
            </NextText>
          </NextScroll>
          <View
            role="button"
            accessibilityLabel={uiText("copy")}
            onPress={() =>
              void Clipboard.writeText(props.host.errorDetail())
                .then(() => showToast({ title: uiText("copied") }))
                .catch(() => {})
            }
            hoverStyle={{ backgroundColor: el().cardHover }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.sm,
              height: control.sm,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <KubaiIcon name="copy" sm />
          </View>
        </View>
      </If>
    </View>
  );
}

/**
 * Next UI top-level portal for all global floating notification surfaces:
 * - Top-center `NextToastStack`
 * - Bottom-right `NextProgressStack`
 * - Bottom-center `NextHostErrorAlert`
 * Mounted at the app root and inside each Next `Modal` / `NextFullscreenOverlay` via `NotificationDepth`.
 */
export function NextNotificationHost(props: {
  phone?: boolean;
  active?: boolean;
  depth?: number;
}) {
  const surfaceInsets = screenInsets();
  const insets = () => {
    const root = safeArea();
    const surface = surfaceInsets();
    return {
      top: Math.max(root.top, surface.top),
      right: Math.max(root.right, surface.right),
      bottom: Math.max(root.bottom, surface.bottom),
      left: Math.max(root.left, surface.left),
    };
  };
  const host = Host();
  const inheritedDepth = NotificationDepth();
  const isTop = registerNotificationHost({
    active: () => props.active !== false,
    depth: () => props.depth ?? inheritedDepth(),
  });

  const phone = () => props.phone ?? windowSize().width < 600;
  const hasError = () => Boolean(host?.error());
  const hasAny = () => hasToasts() || hasVisibleProgress() || hasError();
  const stackedBottom = () =>
    phone() ||
    (hasVisibleProgress() &&
      hasError() &&
      windowSize().width - insets().left - insets().right <
        wideBottomNotificationWidth);

  return (
    <If when={isTop() && hasAny()}>
      <Overlay
        testID="next-notification-host"
        style={{ ...fill, zIndex: layer.toast, pointerEvents: "box-none" }}
      >
        <If when={hasToasts()}>
          <View
            style={{
              position: "absolute",
              top: (phone() ? space[8] : space[16]) + insets().top,
              left: (phone() ? space[12] : space[16]) + insets().left,
              right: (phone() ? space[12] : space[16]) + insets().right,
              alignItems: phone() ? "stretch" : "center",
              pointerEvents: "box-none",
            }}
          >
            <NextToastStack phone={phone} />
          </View>
        </If>

        <If when={stackedBottom() && (hasVisibleProgress() || hasError())}>
          <View
            style={{
              position: "absolute",
              bottom: (phone() ? space[12] : space[16]) + insets().bottom,
              left: (phone() ? space[12] : space[16]) + insets().left,
              right: (phone() ? space[12] : space[16]) + insets().right,
              alignItems: phone() ? "stretch" : "center",
              gap: space[8],
              pointerEvents: "box-none",
            }}
          >
            <If when={hasVisibleProgress()}>
              <View
                style={{
                  alignSelf: phone() ? "stretch" : "flex-end",
                  pointerEvents: "box-none",
                }}
              >
                <NextProgressStack phone={phone} />
              </View>
            </If>
            <If when={hasError()}>
              <NextHostErrorAlert host={host!} phone={phone} />
            </If>
          </View>
        </If>

        <If when={!stackedBottom() && hasVisibleProgress()}>
          <View
            style={{
              position: "absolute",
              bottom: space[16] + insets().bottom,
              right: space[16] + insets().right,
              pointerEvents: "box-none",
            }}
          >
            <NextProgressStack phone={phone} />
          </View>
        </If>

        <If when={!stackedBottom() && hasError()}>
          <View
            style={{
              position: "absolute",
              bottom: space[16] + insets().bottom,
              left: space[16] + insets().left,
              right: space[16] + insets().right,
              alignItems: "center",
              pointerEvents: "box-none",
            }}
          >
            <NextHostErrorAlert host={host!} phone={phone} />
          </View>
        </If>
      </Overlay>
    </If>
  );
}
