import type { ChannelResults, WeixinLoginView } from "@eta/client-contracts";
import { cleanup, signal, untracked } from "nsh";
import qrCode from "qrcode-generator";
import { channelsApi } from "../api/domains/channels";
import { useSubmit } from "../api/use-submit";
import { uiText } from "../i18n";
import { useHost } from "../services/host";
import {
  channelProblem,
  loginCredentials,
  loginFailureKey,
  loginRenewedLabel,
  loginStateLabel,
} from "./channel-model";

/** The gateway holds a status request for up to 35 s; the wire waits longer than that. */
const STATUS_TIMEOUT_MS = 50_000;
/** A pause between two status requests, so a reply that comes at once is not asked again at once. */
const GAP_MS = 300;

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

/**
 * Adds a WeChat account by QR code: it asks the host for a code, follows the login while the
 * person scans and confirms (and types the verification code if WeChat asks for one), and hands
 * over the token. Leaving while it waits cancels it.
 */
export function useWeixinLogin(
  onConnected: (credentials: Credentials) => void,
) {
  const host = useHost();
  const view = signal<WeixinLoginView | undefined>(undefined);
  const image = signal("");
  const renewed = signal<Parameters<typeof uiText>[0] | undefined>(undefined);
  const login = useSubmit(channelsApi.mutations.weixinLoginStart, {
    errorPolicy: "inline",
  });
  const starting = () => login.pending();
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
        onConnected(credentials);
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

  function start() {
    if (starting() || view()) return;
    problem.set("");
    connected.set(false);
    code.set("");
    renewed.set(undefined);
    const fail = (failure: unknown) => problem.set(channelProblem(failure));
    void login.run(
      {},
      {
        onSuccess: (first) => {
          try {
            apply(first);
          } catch (failure) {
            fail(failure);
            return;
          }
          void follow(first.sessionId);
        },
        onError: fail,
      },
    );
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

  return {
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
  };
}
