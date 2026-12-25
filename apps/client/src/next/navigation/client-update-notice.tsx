import type {
  ClientUpdateNoticeState,
  ClientUpdatePlatform,
} from "../../shared/client-update-notice";
import { MIN_DESKTOP } from "@eta/client-contracts/desktop";
import { cleanup, createMotion, effect, reduceMotion, signal, View } from "nsh";
import { uiText } from "../../i18n";
import { clientPlatform, clientUpdate } from "../../services/client-update";
import { useHost } from "../../services/host";
import {
  clientUpdateActionLabel,
  clientUpdateNoticeMessage,
  pressClientUpdateAction,
} from "../../shared/client-update-notice";
import { INDETERMINATE_MS } from "../../shared/progress-store";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import {
  border,
  control,
  icon,
  opacity,
  radius,
  space,
  weight,
} from "../../shared/tokens";
import {
  KubaiIcon,
  Modal,
  NextSpinner,
  NextStatusBanner,
  NextText,
} from "../ui";

const inlineProgressWidth = 128;
const inlineSweepWidth = 40;

function InlineUpdateProgressBar(props: {
  percentage: number | undefined;
  label: string;
}) {
  const c = colors();
  const sweep = createMotion();
  effect(() => {
    if (props.percentage !== undefined || reduceMotion()) {
      sweep.stop();
      sweep.reset();
      return;
    }
    void sweep.play({
      keyframes: {
        translateX: [-inlineSweepWidth, inlineProgressWidth],
      },
      duration: INDETERMINATE_MS,
      easing: "easeInOut",
      iterations: "infinite",
    });
  });
  cleanup(() => sweep.stop());

  return (
    <View
      testID="next-client-update-progress"
      style={{ ...row, gap: space[8], flexShrink: 0 }}
    >
      <View
        role="progressbar"
        accessibilityLabel={props.label}
        accessibilityValue={
          props.percentage === undefined
            ? undefined
            : { min: 0, max: 100, now: props.percentage }
        }
        style={{
          width: inlineProgressWidth,
          height: space[4],
          borderRadius: radius.pill,
          backgroundColor: c().selected,
          overflow: "hidden",
        }}
      >
        <If
          when={props.percentage !== undefined}
          else={
            <View
              style={{
                height: space[4],
                width: inlineSweepWidth,
                borderRadius: radius.pill,
                backgroundColor: c().blue,
                ...(reduceMotion() ? {} : sweep.style),
              }}
            />
          }
        >
          <View
            style={{
              height: space[4],
              width: `${props.percentage ?? 0}%`,
              borderRadius: radius.pill,
              backgroundColor: c().blue,
            }}
          />
        </If>
      </View>
      <If when={props.percentage !== undefined}>
        <NextText variant="caption" tone="mutedInk" mono tabular>
          {`${props.percentage ?? 0}%`}
        </NextText>
      </If>
    </View>
  );
}

/**
 * Calm Next UI client update strip rendered along the bottom of the app window.
 * Reuses shared client-update logic, shows live determinate/indeterminate download
 * progress, and opens a Next `Modal` confirmation before desktop restart.
 */
export function NextClientUpdateNotice(
  props: {
    platformKind?: ClientUpdatePlatform;
    update?: ClientUpdateNoticeState & {
      restart?: () => Promise<void>;
    };
  } = {},
) {
  const c = colors();
  const el = () => nextElevation(c());
  const host = useHost();
  const update = props.update ?? clientUpdate;
  const platformKind = props.platformKind ?? clientPlatform;
  const confirm = signal(false);

  const local = () => Boolean(host.address()?.local);
  const hostUpdating = () => local() && host.upgrade()?.state === "running";

  effect(() => {
    if (
      confirm() &&
      local() &&
      host.state().status === "open" &&
      host.can("upgrade.check")
    ) {
      void host.checkUpgrade().catch(() => {});
    }
  });

  const busy = () => update.downloading() || update.restarting();
  const active = () => busy() || Boolean(update.checking?.());

  return (
    <If when={update.notice()}>
      {(offer) => (
        <View
          testID="next-client-update-notice"
          accessibilityLiveRegion="polite"
          style={{
            ...row,
            flexShrink: 0,
            minHeight: space[40],
            paddingLeft: space[16],
            paddingRight: space[8],
            borderTopWidth: border.hair,
            borderColor: el().railBorder,
            backgroundColor: el().recessed,
            gap: space[8],
          }}
        >
          <If
            when={active()}
            else={<KubaiIcon name="refresh" sm tone="blue" />}
          >
            <NextSpinner size={icon.sm} tone="blue" />
          </If>
          <NextText
            variant="small"
            tone={update.failure() ? "red" : "ink"}
            style={{ flex: 1, minWidth: 0, paddingVertical: space[8] }}
          >
            {clientUpdateNoticeMessage(offer(), platformKind, update)}
          </NextText>
          <If when={busy()}>
            <InlineUpdateProgressBar
              percentage={update.restarting() ? undefined : update.percentage()}
              label={
                update.restarting()
                  ? uiText("restarting")
                  : uiText("downloading")
              }
            />
          </If>
          <View
            testID="next-client-update-action-btn"
            role="button"
            accessibilityLabel={clientUpdateActionLabel(
              offer(),
              platformKind,
              update,
            )}
            accessibilityState={{ disabled: busy() }}
            onPress={() =>
              busy()
                ? undefined
                : pressClientUpdateAction(() => confirm.set(true), update)
            }
            hoverStyle={busy() ? undefined : { opacity: opacity.hover }}
            activeStyle={busy() ? undefined : { opacity: opacity.muted }}
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              height: control.sm,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().button,
              opacity: busy() ? opacity.disabled : 1,
              cursor: busy() ? "default" : "pointer",
              flexShrink: 0,
            }}
          >
            <NextText variant="caption" tone="buttonInk" weight={weight.strong}>
              {clientUpdateActionLabel(offer(), platformKind, update)}
            </NextText>
          </View>
          <View
            testID="next-client-update-dismiss-btn"
            role="button"
            accessibilityLabel={uiText("dismissAppUpdate")}
            accessibilityState={{ disabled: busy() }}
            onPress={() => (busy() ? undefined : update.dismiss())}
            hoverStyle={
              busy() ? undefined : { backgroundColor: el().cardHover }
            }
            activeStyle={
              busy()
                ? undefined
                : { backgroundColor: el().cardHover, opacity: opacity.hover }
            }
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.sm,
              height: control.sm,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              opacity: busy() ? opacity.disabled : 1,
              cursor: busy() ? "default" : "pointer",
              flexShrink: 0,
            }}
          >
            <KubaiIcon name="close" sm />
          </View>

          <If when={confirm()}>
            <Modal
              testID="next-client-update-confirm-modal"
              title={uiText("updateTheDesktopAppTo", {
                version: offer().version,
              })}
              dismissible={!update.restarting()}
              onClose={() => confirm.set(false)}
              footer={
                <>
                  <View />
                  <View style={{ ...row, gap: space[8] }}>
                    <View
                      role="button"
                      accessibilityLabel={uiText("cancel")}
                      onPress={() =>
                        update.restarting() ? undefined : confirm.set(false)
                      }
                      hoverStyle={{ backgroundColor: el().cardHover }}
                      activeStyle={
                        update.restarting()
                          ? undefined
                          : {
                              backgroundColor: el().cardHover,
                              opacity: opacity.hover,
                            }
                      }
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        cursor: "pointer",
                      }}
                    >
                      <NextText variant="small" tone="mutedInk">
                        {uiText("cancel")}
                      </NextText>
                    </View>
                    <View
                      testID="next-client-update-restart-btn"
                      role="button"
                      accessibilityLabel={uiText("restartToUpdate")}
                      accessibilityState={{
                        disabled: update.restarting() || hostUpdating(),
                      }}
                      onPress={() => {
                        if (update.restarting() || hostUpdating()) return;
                        void update.restart?.();
                      }}
                      hoverStyle={
                        update.restarting() || hostUpdating()
                          ? undefined
                          : { opacity: opacity.hover }
                      }
                      activeStyle={
                        update.restarting() || hostUpdating()
                          ? undefined
                          : { opacity: opacity.muted }
                      }
                      focusVisibleStyle={focusRing(c())}
                      style={{
                        ...row,
                        height: control.md,
                        paddingHorizontal: space[12],
                        borderRadius: radius.md,
                        backgroundColor: c().button,
                        opacity:
                          update.restarting() || hostUpdating()
                            ? opacity.disabled
                            : 1,
                        cursor:
                          update.restarting() || hostUpdating()
                            ? "default"
                            : "pointer",
                      }}
                    >
                      <NextText
                        variant="small"
                        tone="buttonInk"
                        weight={weight.strong}
                      >
                        {update.restarting()
                          ? uiText("restarting")
                          : uiText("restartToUpdate")}
                      </NextText>
                    </View>
                  </View>
                </>
              }
            >
              <View style={{ gap: space[8] }}>
                <NextText variant="small" tone="mutedInk">
                  {local()
                    ? uiText("etaQuitsSwapsInTheNew")
                    : uiText("etaQuitsSwapsInTheNewVersion")}
                </NextText>
                <If when={hostUpdating()}>
                  <NextText variant="small" tone="warning">
                    {uiText("waitForHostUpdateBeforeRestart")}
                  </NextText>
                </If>
                <If when={update.failure()}>
                  <NextText variant="small" tone="red">
                    {update.failure()}
                  </NextText>
                </If>
              </View>
            </Modal>
          </If>
        </View>
      )}
    </If>
  );
}

/**
 * Next UI bottom compatibility warning banner shown when the desktop shell is
 * older than the connected host requires (`MIN_DESKTOP`).
 */
export function NextDesktopCompatibilityNotice(props: {
  applicationVersion?: string;
  onDismiss: () => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());

  return (
    <NextStatusBanner
      role="alert"
      testID="next-desktop-compatibility-notice"
      accessibilityLiveRegion="polite"
      tone="warning"
      flush="top"
      message={uiText("thisHostNeedsTheEtaDesktop", {
        MIN_DESKTOP,
        applicationVersion: props.applicationVersion,
      })}
      style={{
        flexShrink: 0,
        minHeight: space[40],
        paddingVertical: space[4],
        paddingLeft: space[16],
        paddingRight: space[8],
        justifyContent: "center",
      }}
      trailing={
        <View
          testID="next-desktop-compatibility-dismiss-btn"
          role="button"
          accessibilityLabel={uiText("dismissCompatibilityWarning")}
          onPress={props.onDismiss}
          hoverStyle={{ backgroundColor: el().cardHover }}
          activeStyle={{
            backgroundColor: el().cardHover,
            opacity: opacity.hover,
          }}
          focusVisibleStyle={focusRing(c())}
          style={{
            width: control.sm,
            height: control.sm,
            borderRadius: radius.md,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            cursor: "pointer",
          }}
        >
          <KubaiIcon name="close" sm />
        </View>
      }
    />
  );
}
