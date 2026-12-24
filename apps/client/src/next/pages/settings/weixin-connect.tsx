import { Image, View } from "nsh";
import { uiText } from "../../../i18n";
import { row } from "../../../shared/theme";
import { space, weight } from "../../../shared/tokens";
import { useWeixinLogin } from "../../../shared/use-weixin-login";
import { NextText } from "../../ui";
import { SetButton, SetInput, SetStatusBanner } from "./settings-primitives";

const qrSize = 160; // design-value: the QR image's width and height, matching the simple shell

const qrBoxBorderColor = "rgba(0,0,0,0.15)"; // design-value: hairline around the white QR tile, theme-independent

/**
 * Adds a WeChat account by QR code: it asks the host for a code, follows the login while the
 * person scans and confirms (and types the verification code if WeChat asks for one), and hands
 * over the token. Leaving while it waits cancels it. The token goes to the form's field, not
 * anywhere else; the person still saves the channel.
 */
export function NextWeixinConnect(props: {
  onConnected: Parameters<typeof useWeixinLogin>[0];
}) {
  const {
    view,
    image,
    renewed,
    state,
    starting,
    connected,
    problem,
    code,
    start,
    cancel,
    send,
  } = useWeixinLogin(props.onConnected);

  return (
    <View style={{ gap: space[8] }}>
      <NextText variant="small" weight={weight.medium}>
        {uiText("channelScanTitle")}
      </NextText>
      <If
        when={view()}
        else={
          <View style={{ gap: space[8] }}>
            <NextText variant="caption" tone="muted">
              {connected()
                ? uiText("channelScanDone")
                : uiText("channelScanHint")}
            </NextText>
            <If when={problem()}>
              {(msg) => <SetStatusBanner tone="red" text={msg()} />}
            </If>
            <View style={{ ...row }}>
              <SetButton
                testID="next-channel-scan-start"
                label={
                  starting()
                    ? uiText("channelScanStarting")
                    : problem() || connected()
                      ? uiText("channelScanRetry")
                      : uiText("channelScanStart")
                }
                icon="plus"
                disabled={starting()}
                onPress={start}
              />
            </View>
          </View>
        }
      >
        {(now) => (
          <View style={{ gap: space[8] }}>
            <If when={renewed()}>
              {(key) => (
                <NextText variant="caption" tone="muted">
                  {uiText(key())}
                </NextText>
              )}
            </If>
            <View
              style={{
                alignSelf: "center",
                backgroundColor: "#ffffff", // design-value: a QR code is read black on white in either theme
                borderWidth: 1,
                borderColor: qrBoxBorderColor,
                padding: space[12],
              }}
            >
              <Image
                src={image()}
                style={{ width: qrSize, height: qrSize }}
                fadeDuration={0}
                accessibilityLabel={uiText("channelScanQr")}
              />
            </View>
            <If when={state()}>
              {(key) => <NextText variant="caption">{uiText(key())}</NextText>}
            </If>
            <If when={now().state === "verify"}>
              <View style={{ gap: space[8] }}>
                <If when={now().wrongCode}>
                  <SetStatusBanner
                    tone="red"
                    text={uiText("channelScanWrongCode")}
                  />
                </If>
                <View style={{ ...row, gap: space[8] }}>
                  <SetInput
                    testID="next-channel-scan-code"
                    label={uiText("channelScanCode")}
                    value={code()}
                    autoFocus
                    onChange={code.set}
                    onSubmit={() => send()}
                    style={{ flex: 1, minWidth: 0 }}
                  />
                  <SetButton
                    testID="next-channel-scan-code-send"
                    label={uiText("channelScanCodeSend")}
                    disabled={code().trim() === ""}
                    onPress={() => send()}
                  />
                </View>
              </View>
            </If>
            <View style={{ ...row }}>
              <SetButton
                testID="next-channel-scan-cancel"
                label={uiText("channelScanCancel")}
                onPress={() => cancel()}
              />
            </View>
          </View>
        )}
      </If>
    </View>
  );
}
