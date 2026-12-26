import type { LlmConnector, LlmLogin } from "@eta/client-contracts";
import type { Screen } from "../kit/screens";
import type { PanelFrame } from "./frame";
import { matchesKey } from "@earendil-works/pi-tui";
import { Lines } from "../../ui/components/lines";
import { callErrorText, llmProblemText } from "../kit/errors";
import { remainingText } from "./accounts";
import { panelScreen } from "./frame";

const POLL_MS = 1_500;
const TICK_MS = 1_000;

interface Attempt {
  stopped: boolean;
  pause: ReturnType<typeof setTimeout> | undefined;
  tick: ReturnType<typeof setInterval> | undefined;
  waiting: LlmLogin | undefined;
}

export function deviceScreen(
  frame: PanelFrame,
  connector: LlmConnector,
): Screen {
  const { ctx, t } = frame;
  const wire = ctx.wire;
  const redraw = () => frame.screens.view.redraw();
  let login: LlmLogin | undefined;
  let error: string | undefined;

  const cancel = (id: string) =>
    ctx.reportFailure(wire.call("llm", "loginCancel", { id }));

  const end = (attempt: Attempt) => {
    attempt.stopped = true;
    clearTimeout(attempt.pause);
    clearInterval(attempt.tick);
    const { waiting } = attempt;
    attempt.waiting = undefined;
    if (waiting !== undefined) cancel(waiting.id);
  };

  const follow = async (attempt: Attempt) => {
    let started = false;
    try {
      let { login: current } = await wire.call<{ login: LlmLogin }>(
        "llm",
        "loginStart",
        { connector: connector.id },
      );
      started = true;
      if (attempt.stopped) {
        if (current.status === "pending") cancel(current.id);
        return;
      }
      while (current.status === "pending") {
        attempt.waiting = current;
        login = current;
        attempt.tick ??= setInterval(redraw, TICK_MS);
        redraw();
        await new Promise<void>((resolve) => {
          attempt.pause = setTimeout(resolve, POLL_MS);
        });
        if (attempt.stopped) return;
        ({ login: current } = await wire.call<{ login: LlmLogin }>(
          "llm",
          "loginPoll",
          { id: current.id },
        ));
        if (attempt.stopped) return;
      }
      attempt.waiting = undefined;
      clearInterval(attempt.tick);
      login = current;
      if (current.status === "succeeded") {
        ctx.notify(t("connected", { name: connector.name }));
        frame.toList();
        return;
      }
      error =
        current.error === undefined
          ? t("loginFailed")
          : llmProblemText(current.error, ctx.locale);
    } catch (cause) {
      if (attempt.stopped) {
        if (!started)
          ctx.notify(
            t("deviceFailed", {
              name: connector.name,
              error: callErrorText(cause, ctx.locale),
            }),
            "error",
          );
        return;
      }
      attempt.waiting = undefined;
      clearInterval(attempt.tick);
      error = callErrorText(cause, ctx.locale);
    }
    redraw();
  };

  let attempt: Attempt;
  const start = () => {
    login = undefined;
    error = undefined;
    attempt = {
      stopped: false,
      pause: undefined,
      tick: undefined,
      waiting: undefined,
    };
    ctx.reportFailure(follow(attempt));
  };

  const code = new Lines(() => {
    const { bold, muted } = ctx.styles;
    const heading = bold(t("connect", { name: connector.name }));
    if (error !== undefined || login === undefined) return `${heading}\n `;
    const lines = [heading, "", t("deviceInstructions")];
    if (login.url !== undefined)
      lines.push(t("deviceAddress", { url: login.url }));
    if (login.userCode !== undefined)
      lines.push(bold(t("deviceCode", { code: login.userCode })));
    lines.push(
      muted(
        t("deviceExpires", {
          time: remainingText(login.expiresAt, Date.now()),
        }),
      ),
    );
    return lines.join("\n");
  });

  start();
  return panelScreen(frame, {
    footer: () => (error === undefined ? t("deviceFooter") : t("retryFooter")),
    body: () => [code],
    waiting: () =>
      login === undefined && error === undefined ? t("codeLoading") : undefined,
    failure: () => error,
    key: (data) => {
      if (matchesKey(data, "escape")) frame.toList();
      else if (error !== undefined && matchesKey(data, "enter")) start();
    },
    leave: () => end(attempt),
  });
}
