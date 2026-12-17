import type { ChannelResults, WeixinLoginView } from "@eta/client-contracts";
import { cleanup, Image, signal, untracked, View } from "nsh";
import qrCode from "qrcode-generator";
import { uiText } from "../../../i18n";
import { useHost } from "../../../services/host";
import {
  channelProblem,
  loginCredentials,
  loginFailureKey,
  loginRenewedLabel,
  loginStateLabel,
} from "../../../shared/channel-model";
import { row } from "../../../shared/theme";
import { space, weight } from "../../../shared/tokens";
import { NextText } from "../../ui";
import { SetButton, SetInput, SetStatusBanner } from "./settings-primitives";

/** The gateway holds a status request for up to 35 s; the wire waits longer than that. */
const STATUS_TIMEOUT_MS = 50_000;
/** A pause between two status requests, so a reply that comes at once is not asked again at once. */
const GAP_MS = 300;
const qrSize = 160; // design-value: the QR image's width and height, matching the simple shell

type Credentials = NonNullable<ReturnType<typeof loginCredentials>>;

const pause = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The QR code, drawn from the text the gateway gave. */
function qrImage(text: string): string {
  const image = qrCode(0, "M");
  image.addData(text);
  image.make();
  return `data:image/svg+xml;base64,${btoa(image.createSvgTag(4, 16))}`;
}

const qrBoxBorderColor = "rgba(0,0,0,0.15)"; // design-value: hairline around the white QR tile, theme-independent

/**
 * Adds a WeChat account by QR code: it asks the host for a code, follows the login while the
 * person scans and confirms (and types the verification code if WeChat asks for one), and hands
 * over the token. Leaving while it waits cancels it. The token goes to the form's field, not
 * anywhere else; the person still saves the channel.
 */
export function NextWeixinConnect(props: {
  onConnected: (credentials: Credentials) => void;
}) {
  const host = useHost();
  const view = signal<WeixinLoginView | undefined>(undefined);
  const image = signal("");
  const renewed = signal<Parameters<typeof uiText>[0] | undefined>(undefined);
  const starting = signal(false);
  const connected = signal(false);
  const problem = signal("");
  const code = signal("");
  /** Each follow-up of a login has a number; one that is no longer the latest stops. */
  let generation = 0;

  const cancelQuietly = (sessionId: string) =>
    void host
      .call("channels", "weixinLoginCancel", { sessionId }, { silent: true })
      .catch(() => {});

  /** Takes in what the host said; true when the login goes on by itself. */
  function apply(next: WeixinLoginView): boolean {
    if (next.state === "confirmed") {
      const credentials = loginCredentials(next);
      view.set(undefined);
      if (credentials) {
        connected.set(true);
        props.onConnected(credentials);
      } else problem.set(uiText("channelScanIncomplete"));
      return false;
    }
    if (next.state === "failed") {
      view.set(undefined);
      const key = loginFailureKey(next.reason);
      if (key) problem.set(uiText(key));
      else if (next.reason !== "cancelled" && next.message)
        problem.set(next.message);
      return false;
    }
    if (next.qrUrl && next.qrUrl !== untracked(view)?.qrUrl)
      image.set(qrImage(next.qrUrl));
    renewed.set(
      next.renewed
        ? loginRenewedLabel[next.renewed]
        : next.state === "wait"
          ? untracked(renewed)
          : undefined,
    );
    view.set(next);
    // A login that waits for a code is not asked again before it has one.
    return next.state !== "verify";
  }

  async function follow(sessionId: string, verifyCode?: string) {
    const mine = ++generation;
    let sent = verifyCode;
    for (;;) {
      let next: WeixinLoginView;
      try {
        next = await host.call<ChannelResults["weixinLoginStatus"]>(
          "channels",
          "weixinLoginStatus",
          sent ? { sessionId, verifyCode: sent } : { sessionId },
          { timeoutMs: STATUS_TIMEOUT_MS },
        );
      } catch (failure) {
        if (mine !== generation) return;
        view.set(undefined);
        problem.set(channelProblem(failure));
        cancelQuietly(sessionId);
        return;
      }
      if (mine !== generation) return;
      sent = undefined;
      if (!apply(next)) return;
      await pause(GAP_MS);
      if (mine !== generation) return;
    }
  }

  async function start() {
    if (starting() || view()) return;
    starting.set(true);
    problem.set("");
    connected.set(false);
    code.set("");
    renewed.set(undefined);
    try {
      const first = await host.call<ChannelResults["weixinLoginStart"]>(
        "channels",
        "weixinLoginStart",
        {},
      );
      apply(first);
      void follow(first.sessionId);
    } catch (failure) {
      problem.set(channelProblem(failure));
    } finally {
      starting.set(false);
    }
  }

  function cancel() {
    const now = view();
    generation++;
    view.set(undefined);
    renewed.set(undefined);
    if (now) cancelQuietly(now.sessionId);
  }

  function send() {
    const now = view();
    const typed = code().trim();
    if (!now || now.state !== "verify" || typed === "") return;
    code.set("");
    void follow(now.sessionId, typed);
  }

  cleanup(() => {
    generation++;
    const now = untracked(view);
    if (now) cancelQuietly(now.sessionId);
  });

  const state = () => {
    const now = view();
    return now && now.state in loginStateLabel
      ? loginStateLabel[now.state as keyof typeof loginStateLabel]
      : undefined;
  };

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
                onPress={() => void start()}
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
