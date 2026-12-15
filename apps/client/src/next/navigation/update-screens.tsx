import type { UpgradeStatusView } from "@eta/client-contracts";
import type { createClientUpdate } from "../../services/client-update";
import type { HostRestartStepState } from "../../shared/host-restart-state";
import { cleanup, createMotion, effect, reduceMotion, View } from "nsh";
import { uiText } from "../../i18n";
import { clientUpdate } from "../../services/client-update";
import { useHost } from "../../services/host";
import {
  buildHostRestartSteps,
  formatUpgradeElapsed,
  hostRestartProgressFraction,
  useHostRestartController,
} from "../../shared/host-restart-state";
import { INDETERMINATE_MS } from "../../shared/progress-store";
import { screenInsets } from "../../shared/safe-area";
import {
  colors,
  fill,
  focusRing,
  nextElevation,
  row,
} from "../../shared/theme";
import {
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import { KubaiIcon, NextFullscreenOverlay, NextSpinner, NextText } from "../ui";

const restartCardWidth = 480;
const todoDotSize = 8;
const sweepWidth = 120;
const sweepTravel = restartCardWidth - space[48];
// design-value: full-window upgrade screens sit above open modals (layer.modal = 100) and under notifications (layer.toast = 1000)
const overlayZIndex = 500;

function OverlayIndeterminateTrack(props: { label: string }) {
  const c = colors();
  const sweep = createMotion();
  effect(() => {
    if (reduceMotion()) {
      sweep.stop();
      sweep.reset();
      return;
    }
    void sweep.play({
      keyframes: { translateX: [-sweepWidth, sweepTravel] },
      duration: INDETERMINATE_MS,
      easing: "easeInOut",
      iterations: "infinite",
    });
  });
  cleanup(() => sweep.stop());

  return (
    <View
      role="progressbar"
      accessibilityLabel={props.label}
      style={{
        width: "100%",
        height: space[4],
        borderRadius: radius.pill,
        backgroundColor: c().selected,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          height: space[4],
          width: sweepWidth,
          borderRadius: radius.pill,
          backgroundColor: c().blue,
          ...(reduceMotion() ? {} : sweep.style),
        }}
      />
    </View>
  );
}

function StepMark(props: { state: HostRestartStepState }) {
  const c = colors();
  if (props.state === "done") return <KubaiIcon name="check" sm tone="green" />;
  if (props.state === "failed")
    return <KubaiIcon name="warning" sm tone="red" />;
  if (props.state === "restoring")
    return <NextSpinner size={icon.sm} tone="warning" />;
  if (props.state === "current")
    return <NextSpinner size={icon.sm} tone="blue" />;
  return (
    <View
      style={{
        width: todoDotSize,
        height: todoDotSize,
        borderRadius: radius.pill,
        backgroundColor: c().border,
      }}
    />
  );
}

function OverlayButton(props: {
  label: string;
  tone?: "primary" | "secondary";
  onPress: () => void;
  testID?: string;
}) {
  const c = colors();
  const el = () => nextElevation(c());
  const primary = () => props.tone === "primary";
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      hoverStyle={
        primary()
          ? { opacity: opacity.hover }
          : { backgroundColor: el().cardHover }
      }
      focusVisibleStyle={focusRing(c())}
      style={{
        ...row,
        height: control.lg,
        paddingHorizontal: space[16],
        borderRadius: radius.md,
        ...(primary()
          ? { backgroundColor: c().button, boxShadow: [...el().shadow.primary] }
          : el().cardStyle),
        cursor: "pointer",
      }}
    >
      <NextText
        variant="small"
        tone={primary() ? "buttonInk" : "ink"}
        weight={primary() ? weight.strong : weight.medium}
      >
        {props.label}
      </NextText>
    </View>
  );
}

/**
 * Full-window Next UI overlay shown when the host service goes down to apply an
 * upgrade ("running", "reconnecting", "rolled-back", and "broken" states).
 */
export function NextHostRestartScreen(props: { onConnect: () => void }) {
  const host = useHost();
  const c = colors();
  const el = () => nextElevation(c());
  const insets = screenInsets();
  const ctrl = useHostRestartController(host);

  const stepList = (shown: UpgradeStatusView) => (
    <View
      testID="next-update-screen-steps"
      style={{
        ...el().surfaceStyle,
        borderRadius: radius.md,
        padding: space[12],
        gap: space[8],
      }}
    >
      <Each
        of={buildHostRestartSteps(shown, ctrl.downloaded())}
        key={(step) => step.text}
      >
        {(step) => (
          <View style={{ ...row, gap: space[8] }}>
            <View
              style={{
                width: space[16],
                height: space[16],
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <StepMark state={step().state} />
            </View>
            <NextText
              variant="small"
              tone={
                step().state === "current" || step().state === "restoring"
                  ? "ink"
                  : step().state === "failed"
                    ? "red"
                    : step().state === "todo"
                      ? "faint"
                      : "muted"
              }
              weight={
                step().state === "current" || step().state === "restoring"
                  ? weight.medium
                  : weight.regular
              }
            >
              {step().text}
            </NextText>
          </View>
        )}
      </Each>
    </View>
  );

  const progressTrack = (shown: UpgradeStatusView) => {
    const pct = Math.round(hostRestartProgressFraction(shown) * 100);
    const fillTone =
      shown.state === "done"
        ? c().green
        : shown.phase === "rolling-back"
          ? c().warning
          : c().blue;
    return (
      <View
        role="progressbar"
        accessibilityLabel={uiText("hostUpdateInProgress")}
        accessibilityValue={{ min: 0, max: 100, now: pct }}
        style={{
          width: "100%",
          height: space[4],
          borderRadius: radius.pill,
          backgroundColor: c().selected,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            height: space[4],
            width: `${pct}%`,
            borderRadius: radius.pill,
            backgroundColor: fillTone,
          }}
        />
      </View>
    );
  };

  return (
    <If when={ctrl.shown()}>
      {(current) => (
        <NextFullscreenOverlay zIndex={overlayZIndex}>
          <View
            role="alert"
            testID="next-host-updating"
            accessibilityLabel={uiText("hostUpdateInProgress")}
            style={{
              ...fill,
              backgroundColor: el().isDark ? c().canvas : el().recessed,
              justifyContent: "center",
              alignItems: "center",
              paddingTop: insets().top,
              paddingBottom: insets().bottom,
              paddingHorizontal: space[24],
            }}
          >
            <View
              style={{
                width: restartCardWidth,
                maxWidth: "100%",
                ...el().popoverStyle,
                borderRadius: radius.lg,
                padding: space[24],
                gap: space[16],
              }}
            >
              <If when={ctrl.running()}>
                <View
                  style={{ ...row, alignItems: "flex-start", gap: space[12] }}
                >
                  <View
                    style={{
                      width: control.lg,
                      height: control.lg,
                      borderRadius: radius.md,
                      backgroundColor:
                        current().phase === "rolling-back"
                          ? c().warningFill
                          : c().blueFill,
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <NextSpinner
                      size={icon.md}
                      tone={
                        current().phase === "rolling-back" ? "warning" : "blue"
                      }
                    />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                    <NextText variant="subtitle" weight={weight.strong}>
                      {current().to
                        ? uiText("updateScreenTitle", { version: current().to })
                        : uiText("updatingTheHost")}
                    </NextText>
                    <NextText variant="small" tone="mutedInk">
                      {ctrl.slow()
                        ? uiText("updateScreenSlowSub")
                        : current().phase === "rolling-back"
                          ? uiText("updateScreenRollingBack", {
                              version: current().from,
                            })
                          : uiText("updateScreenSub")}
                    </NextText>
                  </View>
                </View>
                {progressTrack(current())}
                {stepList(current())}
                <If
                  when={ctrl.slow()}
                  else={
                    <NextText variant="small" tone="muted" tabular>
                      {uiText("updateScreenFoot", {
                        elapsed: formatUpgradeElapsed(ctrl.elapsedMs()),
                      })}
                    </NextText>
                  }
                >
                  <View testID="next-update-slow" style={{ gap: space[12] }}>
                    <View
                      style={{
                        ...row,
                        alignItems: "flex-start",
                        gap: space[8],
                        paddingVertical: space[12],
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        backgroundColor: c().warningFill,
                      }}
                    >
                      <KubaiIcon name="warning" sm tone="warning" />
                      <View style={{ flex: 1, minWidth: 0, gap: space[2] }}>
                        <NextText
                          variant="small"
                          tone="warningInk"
                          weight={weight.medium}
                        >
                          {uiText("updateSlowTitle")}
                        </NextText>
                        <NextText variant="small" tone="mutedInk">
                          {uiText("updateSlowBody")}
                        </NextText>
                      </View>
                    </View>
                    <View style={{ ...row, gap: space[8], flexWrap: "wrap" }}>
                      <OverlayButton
                        label={uiText("changeHost")}
                        onPress={props.onConnect}
                      />
                      <NextText variant="small" tone="muted" tabular>
                        {uiText("updateStillTrying", {
                          elapsed: formatUpgradeElapsed(ctrl.elapsedMs()),
                        })}
                      </NextText>
                    </View>
                  </View>
                </If>
              </If>

              <If when={current().state === "done"}>
                <View
                  style={{ ...row, alignItems: "flex-start", gap: space[12] }}
                >
                  <View
                    style={{
                      width: control.lg,
                      height: control.lg,
                      borderRadius: radius.md,
                      backgroundColor: c().greenFill,
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <KubaiIcon name="check" tone="green" />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                    <NextText variant="subtitle" weight={weight.strong}>
                      {uiText("updateDoneTitle", {
                        version: current().to ?? "",
                      })}
                    </NextText>
                    <View style={{ ...row, gap: space[8] }}>
                      <NextSpinner size={icon.sm} tone="blue" />
                      <NextText variant="small" tone="mutedInk">
                        {uiText("updateScreenReconnecting")}
                      </NextText>
                    </View>
                  </View>
                </View>
                {progressTrack(current())}
                {stepList(current())}
                <NextText variant="small" tone="muted">
                  {uiText("updateScreenBackSoon")}
                </NextText>
              </If>

              <If when={current().state === "rolled-back"}>
                <View
                  style={{ ...row, alignItems: "flex-start", gap: space[12] }}
                >
                  <View
                    style={{
                      width: control.lg,
                      height: control.lg,
                      borderRadius: radius.md,
                      backgroundColor: c().warningFill,
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <KubaiIcon name="warning" tone="warning" />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                    <NextText variant="subtitle" weight={weight.strong}>
                      {uiText("updateRolledBackScreenTitle", {
                        version: current().to ?? "",
                      })}
                    </NextText>
                    <NextText variant="small" tone="mutedInk">
                      {uiText("updateRolledBackScreenBody", {
                        from: current().from,
                      })}
                    </NextText>
                  </View>
                </View>
                <If when={current().error}>
                  {(error) => (
                    <View
                      style={{
                        ...row,
                        alignItems: "flex-start",
                        gap: space[8],
                        padding: space[12],
                        borderRadius: radius.md,
                        backgroundColor: c().warningFill,
                      }}
                    >
                      <KubaiIcon name="warning" sm tone="warning" />
                      <NextText
                        variant="small"
                        tone="warningInk"
                        style={{ flex: 1 }}
                      >
                        {error()}
                      </NextText>
                    </View>
                  )}
                </If>
                <View style={row}>
                  <OverlayButton
                    label={uiText("backToEta")}
                    tone="primary"
                    onPress={() => ctrl.dismiss(current().id)}
                  />
                </View>
              </If>

              <If when={current().state === "broken"}>
                <View
                  style={{ ...row, alignItems: "flex-start", gap: space[12] }}
                >
                  <View
                    style={{
                      width: control.lg,
                      height: control.lg,
                      borderRadius: radius.md,
                      backgroundColor: c().redFill,
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <KubaiIcon name="warning" tone="red" />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                    <NextText variant="subtitle" weight={weight.strong}>
                      {uiText("updateBrokenTitle")}
                    </NextText>
                    <NextText variant="small" tone="mutedInk">
                      {uiText("updateBrokenBody", {
                        to: current().to ?? "",
                        from: current().from,
                      })}
                    </NextText>
                  </View>
                </View>
                <If when={current().error}>
                  {(error) => (
                    <View
                      style={{
                        ...row,
                        alignItems: "flex-start",
                        gap: space[8],
                        padding: space[12],
                        borderRadius: radius.md,
                        backgroundColor: c().redFill,
                      }}
                    >
                      <KubaiIcon name="warning" sm tone="red" />
                      <NextText variant="small" tone="red" style={{ flex: 1 }}>
                        {error()}
                      </NextText>
                    </View>
                  )}
                </If>
                <View
                  style={{
                    ...el().surfaceStyle,
                    borderRadius: radius.md,
                    padding: space[12],
                    gap: space[4],
                  }}
                >
                  <NextText variant="small" weight={weight.medium}>
                    {uiText("updateWhatToDo")}
                  </NextText>
                  <NextText variant="small" tone="mutedInk">
                    {uiText("updateBrokenNext")}
                  </NextText>
                </View>
                <View style={{ ...row, gap: space[8] }}>
                  <OverlayButton
                    label={uiText("reconnect")}
                    tone="primary"
                    onPress={() => {
                      ctrl.dismiss(current().id);
                      host.retry();
                    }}
                  />
                  <OverlayButton
                    label={uiText("changeHost")}
                    onPress={props.onConnect}
                  />
                </View>
              </If>
            </View>
          </View>
        </NextFullscreenOverlay>
      )}
    </If>
  );
}

/**
 * Full-window Next UI overlay shown while the desktop app swaps in a new client
 * binary and restarts.
 */
export function NextClientUpdateScreen(
  props: {
    update?: Pick<
      ReturnType<typeof createClientUpdate>,
      "restarting" | "offer"
    >;
  } = {},
) {
  const c = colors();
  const el = () => nextElevation(c());
  const insets = screenInsets();
  const update = props.update ?? clientUpdate;

  const title = () => {
    const version = update.offer()?.version;
    return version === undefined
      ? uiText("appUpdateScreenTitle")
      : uiText("appUpdateScreenTitleVersion", { version });
  };

  return (
    <If when={update.restarting()}>
      <NextFullscreenOverlay zIndex={overlayZIndex}>
        <View
          role="alert"
          testID="next-app-updating"
          accessibilityLabel={uiText("appUpdateInProgress")}
          style={{
            ...fill,
            backgroundColor: el().isDark ? c().canvas : el().recessed,
            justifyContent: "center",
            alignItems: "center",
            paddingTop: insets().top,
            paddingBottom: insets().bottom,
            paddingHorizontal: space[24],
          }}
        >
          <View
            style={{
              width: restartCardWidth,
              maxWidth: "100%",
              ...el().popoverStyle,
              borderRadius: radius.lg,
              padding: space[24],
              gap: space[16],
            }}
          >
            <View style={{ ...row, alignItems: "flex-start", gap: space[12] }}>
              <View
                style={{
                  width: control.lg,
                  height: control.lg,
                  borderRadius: radius.md,
                  backgroundColor: c().blueFill,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <NextSpinner size={icon.md} tone="blue" />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: space[4] }}>
                <NextText variant="subtitle" weight={weight.strong}>
                  {title()}
                </NextText>
                <NextText variant="small" tone="mutedInk">
                  {uiText("appUpdateScreenSub")}
                </NextText>
              </View>
            </View>
            <OverlayIndeterminateTrack label={uiText("appUpdateInProgress")} />
            <NextText variant="small" tone="muted">
              {uiText("appUpdateScreenFoot")}
            </NextText>
          </View>
        </View>
      </NextFullscreenOverlay>
    </If>
  );
}
