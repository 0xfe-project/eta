import type {
  ClientUpdateNoticeState,
  ClientUpdatePlatform,
} from "../../shared/client-update-notice";
import { effect, signal, View } from "nsh";
import { uiText } from "../../i18n";
import { clientPlatform, clientUpdate } from "../../services/client-update";
import { useHost } from "../../services/host";
import {
  clientUpdateActionLabel,
  clientUpdateNoticeMessage,
  pressClientUpdateAction,
} from "../../shared/client-update-notice";
import { colors, focusRing, nextElevation, row } from "../../shared/theme";
import { control, opacity, radius, space, weight } from "../../shared/tokens";
import { KubaiIcon, Modal, NextText } from "../ui";

/**
 * Calm Next UI client update strip rendered along the bottom of `NextWorkspace`
 * (never cluttering the sidebar). Reuses shared client-update logic and shows a
 * Next `Modal` confirmation before desktop restart.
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
            borderTopWidth: 1,
            borderColor: c().border,
            backgroundColor: nextElevation(c()).recessed,
            gap: space[8],
          }}
        >
          <KubaiIcon name="refresh" sm tone="blue" />
          <NextText
            variant="small"
            tone={update.failure() ? "red" : "ink"}
            style={{ flex: 1, paddingVertical: space[8] }}
          >
            {clientUpdateNoticeMessage(offer(), platformKind, update)}
          </NextText>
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
            focusVisibleStyle={focusRing(c())}
            style={{
              ...row,
              height: control.sm,
              paddingHorizontal: space[12],
              borderRadius: radius.md,
              backgroundColor: c().button,
              opacity: busy() ? opacity.disabled : 1,
              cursor: busy() ? "default" : "pointer",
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
            hoverStyle={busy() ? undefined : { backgroundColor: c().selected }}
            focusVisibleStyle={focusRing(c())}
            style={{
              width: control.sm,
              height: control.sm,
              borderRadius: radius.md,
              alignItems: "center",
              justifyContent: "center",
              opacity: busy() ? opacity.disabled : 1,
              cursor: busy() ? "default" : "pointer",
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
                      hoverStyle={{ backgroundColor: c().selected }}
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
