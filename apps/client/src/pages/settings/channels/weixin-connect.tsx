import { Image, View } from "nsh";
import { Button, colors, Field, Label, row } from "../../../components";
import { control, space, weight } from "../../../components/tokens";
import { uiText } from "../../../i18n";
import { useWeixinLogin } from "../../../shared/use-weixin-login";
import { WarningLine } from "../section";

const qrSize = { phone: 180, wide: 160 } as const;

/**
 * Adds a WeChat account by QR code: it asks the host for a code, follows the login while the
 * person scans and confirms (and types the verification code if WeChat asks for one), and hands
 * over the token. Leaving while it waits cancels it. The token goes to the form's field, not
 * anywhere else; the person still saves the channel.
 */
export function WeixinConnect(props: {
  phone: boolean;
  onConnected: Parameters<typeof useWeixinLogin>[0];
}) {
  const c = colors();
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

  const size = props.phone ? control.touch : control.md;
  return (
    <View style={{ gap: space[8] }}>
      <Label variant="small" weight={weight.strong}>
        {uiText("channelScanTitle")}
      </Label>
      <If
        when={view()}
        else={
          <View style={{ gap: space[8] }}>
            <If when={!connected()}>
              <Label variant="small" tone="muted">
                {uiText("channelScanHint")}
              </Label>
            </If>
            <If when={connected()}>
              <Label variant="small" tone="muted">
                {uiText("channelScanDone")}
              </Label>
            </If>
            <If when={problem()}>
              <WarningLine text={problem()} />
            </If>
            <View style={{ ...row, justifyContent: "flex-start" }}>
              <Button
                label={
                  starting()
                    ? uiText("channelScanStarting")
                    : problem() || connected()
                      ? uiText("channelScanRetry")
                      : uiText("channelScanStart")
                }
                icon="plus"
                size={size}
                disabled={starting()}
                onPress={start}
              />
            </View>
          </View>
        }
      >
        <View style={{ gap: space[8] }}>
          <If when={renewed()}>
            {(key) => (
              <Label variant="small" tone="muted">
                {uiText(key())}
              </Label>
            )}
          </If>
          <View
            style={{
              alignSelf: "center",
              backgroundColor: "#ffffff", // design-value: a QR code is read black on white in either theme
              borderWidth: 1,
              borderColor: c().border,
              padding: space[12],
            }}
          >
            <Image
              src={image()}
              style={
                props.phone
                  ? { width: qrSize.phone, height: qrSize.phone }
                  : { width: qrSize.wide, height: qrSize.wide }
              }
              fadeDuration={0}
              accessibilityLabel={uiText("channelScanQr")}
            />
          </View>
          <If when={state()}>
            {(key) => <Label variant="small">{uiText(key())}</Label>}
          </If>
          <If when={view()?.state === "verify"}>
            <If when={view()?.wrongCode}>
              <WarningLine text={uiText("channelScanWrongCode")} />
            </If>
            <View style={{ ...row, gap: space[8] }}>
              <Field
                label={uiText("channelScanCode")}
                value={code()}
                compact
                autoFocus
                style={{
                  flex: 1,
                  minWidth: 0,
                  ...(props.phone
                    ? { height: control.touch, paddingHorizontal: space[12] }
                    : {}),
                }}
                onChange={code.set}
                onSubmit={send}
              />
              <Button
                label={uiText("channelScanCodeSend")}
                size={size}
                disabled={code().trim() === ""}
                onPress={send}
              />
            </View>
          </If>
          <View style={{ ...row, justifyContent: "flex-start" }}>
            <Button
              label={uiText("channelScanCancel")}
              size={size}
              onPress={cancel}
            />
          </View>
        </View>
      </If>
    </View>
  );
}
