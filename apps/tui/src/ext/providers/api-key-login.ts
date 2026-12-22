import type { LlmConnector, LlmLogin } from "@eta/client-contracts";
import type { Screen } from "../kit/screens";
import type { PanelFrame } from "./frame";
import { Prompt } from "../../ui/components/prompt";
import { callErrorText, llmProblemText } from "../kit/errors";
import { keyPage } from "./accounts";
import { panelScreen } from "./frame";

const SUBMIT_TIMEOUT_MS = 60_000;

const redact = (text: string, secret: string) => text.replaceAll(secret, "***");

export function apiKeyScreen(
  frame: PanelFrame,
  connector: LlmConnector,
): Screen {
  const { ctx, t } = frame;
  const wire = ctx.wire;
  const page = keyPage(connector.id);
  let left = false;
  let checking = false;
  let error: string | undefined;

  const failureOf = async (apiKey: string) => {
    try {
      const { login } = await wire.call<{ login: LlmLogin }>(
        "llm",
        "loginStart",
        { connector: connector.id },
      );
      const { login: done } = await wire.call<{ login: LlmLogin }>(
        "llm",
        "loginSubmit",
        { id: login.id, apiKey },
        { timeoutMs: SUBMIT_TIMEOUT_MS },
      );
      if (done.status === "succeeded") return undefined;
      return done.error === undefined
        ? t("loginFailed")
        : llmProblemText(done.error, ctx.locale);
    } catch (cause) {
      return callErrorText(cause, ctx.locale);
    }
  };

  const check = async (apiKey: string) => {
    checking = true;
    error = undefined;
    const failure = await failureOf(apiKey);
    checking = false;
    if (failure !== undefined) {
      const shown = redact(failure, apiKey);
      if (left) {
        ctx.notify(
          t("keyFailed", { name: connector.name, error: shown }),
          "error",
        );
        return;
      }
      error = shown;
      frame.screens.view.redraw();
      return;
    }
    ctx.notify(t("connected", { name: connector.name }));
    if (!left) frame.toList();
  };

  const prompt = new Prompt(ctx, {
    label: () => t("keyLabel", { name: connector.name }),
    masked: true,
    help: () =>
      page === undefined ? t("keyHelp") : t("keyHelpAt", { url: page }),
    error: () => error,
    busy: () => (checking ? t("keyChecking") : undefined),
    onSubmit: (value) => ctx.reportFailure(check(value)),
    onCancel: () => frame.toList(),
  });

  return panelScreen(frame, {
    leave: () => {
      left = true;
    },
    footer: () => t(checking ? "keyCheckingFooter" : "keyFooter"),
    body: () => [prompt],
    key: (data) => prompt.handleInput(data),
  });
}
