import type { ProgressEntry } from "../shared/progress-store";
import {
  cleanup,
  Clipboard,
  createMotion,
  effect,
  reduceMotion,
  signal,
  View,
} from "nsh";
import { uiText } from "../i18n";
import {
  dismissProgressEntry,
  formatProgressStatusLine,
  INDETERMINATE_MS,
  visibleProgressEntries,
} from "../shared/progress-store";
import { canHover, touchScreen } from "./menu";
import { ChromeText, Icon, Label } from "./text";
import { colors, focusRing, row } from "./theme";
import { showToast } from "./toast";
import {
  border,
  control,
  icon,
  opacity,
  shadow,
  space,
  weight,
} from "./tokens";

export {
  formatRemaining,
  hasVisibleProgress,
  type ProgressHandle,
  startProgress,
} from "../shared/progress-store";

const progressCardWidth = 320;
const indeterminateBarWidth = 96;
const reducedBarWidth = 144;
const indeterminateTrackWidth = progressCardWidth - space[32];

function IndeterminateBar() {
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
        backgroundColor: c().selected,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          height: space[4],
          width: reduceMotion() ? reducedBarWidth : indeterminateBarWidth,
          backgroundColor: c().ink,
          ...(reduceMotion() ? {} : sweep.style),
        }}
      />
    </View>
  );
}

function ProgressCard(props: {
  entry: () => ProgressEntry;
  phone: () => boolean;
}) {
  const c = colors();
  const hovered = signal(false);
  const closeFocused = signal(false);

  const statusLine = () => formatProgressStatusLine(props.entry());

  const canOpen = () =>
    props.entry().phase === "done" && Boolean(props.entry().onOpen);

  const showClose = () => {
    const item = props.entry();
    if (item.phase === "running") return Boolean(item.onCancel);
    return true;
  };

  const closeLabel = () =>
    props.entry().phase === "running" ? uiText("cancel") : uiText("close");

  const closeVisible = () =>
    props.entry().phase !== "running" ||
    hovered() ||
    closeFocused() ||
    touchScreen;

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
      onMouseEnter={() => hovered.set(canHover)}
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
      hoverStyle={canOpen() ? { backgroundColor: c().surface } : undefined}
      focusVisibleStyle={canOpen() ? focusRing(c()) : undefined}
      style={{
        width: props.phone() ? "100%" : progressCardWidth,
        maxWidth: "100%",
        padding: space[12],
        gap: space[8],
        borderWidth: 1,
        borderLeftWidth: props.entry().phase === "error" ? border.thick : 1,
        borderColor: c().border,
        borderLeftColor: props.entry().phase === "error" ? c().red : c().border,
        backgroundColor: c().canvas,
        boxShadow: [shadow.float],
        cursor: canOpen() ? "pointer" : "default",
        pointerEvents: "auto",
      }}
    >
      <View style={{ ...row, alignItems: "flex-start", gap: space[12] }}>
        {/* Square icon tile: neutral while running, solid green + check when done, soft red fill on error. */}
        <View
          style={{
            width: control.lg,
            height: control.lg,
            flexShrink: 0,
            alignItems: "center",
            justifyContent: "center",
            borderWidth:
              props.entry().phase === "done" || props.entry().phase === "error"
                ? 0
                : 1,
            borderColor: c().border,
            backgroundColor:
              props.entry().phase === "done"
                ? c().green
                : props.entry().phase === "error"
                  ? c().redFill
                  : c().selected,
          }}
        >
          <Icon
            name={
              props.entry().phase === "done"
                ? "check"
                : props.entry().phase === "error"
                  ? "warning"
                  : props.entry().icon
            }
            size={icon.md}
            tone={
              props.entry().phase === "done"
                ? "buttonInk"
                : props.entry().phase === "error"
                  ? "red"
                  : "ink"
            }
          />
        </View>

        <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
          <Label variant="small" weight={weight.strong} lines={1}>
            {props.entry().title}
          </Label>
          <If when={statusLine()}>
            {(line) => (
              <Label
                variant="caption"
                tone={props.entry().phase === "error" ? "mutedInk" : "muted"}
                lines={2}
              >
                {line()}
              </Label>
            )}
          </If>
          <If when={props.entry().slow && props.entry().phase === "running"}>
            <Label variant="caption" tone="warningInk">
              {uiText("takingLongerThanUsual")}
            </Label>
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
                hoverStyle={{ backgroundColor: c().selected }}
                focusVisibleStyle={focusRing(c())}
                style={{
                  paddingHorizontal: space[8],
                  paddingVertical: space[2],
                  borderWidth: 1,
                  borderColor: c().strong,
                  cursor: "pointer",
                }}
              >
                <ChromeText>
                  <Label variant="caption" weight={weight.strong}>
                    {uiText("retry")}
                  </Label>
                </ChromeText>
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
                <Label variant="caption" tone="muted" mono>
                  {path()}
                </Label>
                <View style={row}>
                  <View
                    role="button"
                    accessibilityLabel={uiText("artifactCopyPath")}
                    onPress={() =>
                      void Clipboard.writeText(path())
                        .then(() => showToast({ title: uiText("copied") }))
                        .catch(() => {})
                    }
                    hoverStyle={{ backgroundColor: c().selected }}
                    focusVisibleStyle={focusRing(c())}
                    style={{
                      paddingHorizontal: space[8],
                      paddingVertical: space[2],
                      borderWidth: 1,
                      borderColor: c().strong,
                      cursor: "pointer",
                    }}
                  >
                    <ChromeText>
                      <Label variant="caption" weight={weight.strong}>
                        {uiText("artifactCopyPath")}
                      </Label>
                    </ChromeText>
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
            hoverStyle={{ backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.sm,
              height: control.sm,
              flexShrink: 0,
              alignItems: "center",
              justifyContent: "center",
              opacity: closeVisible() ? 1 : opacity.disabled,
              cursor: "pointer",
            }}
          >
            <Icon name="close" size={icon.sm} tone="muted" />
          </View>
        </If>
      </View>

      {/* 4px progress bar while running; folds away in-place on completion or error. */}
      <If when={props.entry().phase === "running"}>
        <If
          when={props.entry().progress !== undefined}
          else={<IndeterminateBar />}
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
              backgroundColor: c().selected,
            }}
          >
            <View
              style={{
                height: space[4],
                width: "100%",
                transformOrigin: "left center",
                transform: [
                  {
                    scaleX: Math.min(
                      1,
                      Math.max(0, props.entry().progress ?? 0),
                    ),
                  },
                ],
                backgroundColor: c().ink,
              }}
            />
          </View>
        </If>
      </If>
    </View>
  );
}

/**
 * Pure presentational stack of revealed progress notifications, positioned by `NotificationHost`.
 */
export function ProgressStack(props: { phone: () => boolean }) {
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
          {(entry) => <ProgressCard entry={entry} phone={props.phone} />}
        </Each>
      </View>
    </If>
  );
}
