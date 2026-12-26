import type { LlmConnection } from "@eta/client-contracts";
import type { ListItem } from "../../ui/components/list";
import type { Screen } from "../kit/screens";
import type { PanelFrame } from "./frame";
import { matchesKey } from "@earendil-works/pi-tui";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { decisionGuard } from "../../ui/decision-guard";
import { llmProblemText } from "../kit/errors";
import { createHostCall } from "../kit/host-call";
import { needsSignIn, stateLabel } from "./accounts";
import { panelScreen } from "./frame";

function hostAction(
  frame: PanelFrame,
  failed: "accountFailed" | "removeFailed",
  account: string,
) {
  return createHostCall(
    () => frame.ctx.locale,
    () => frame.screens.view.redraw(),
    (error) => frame.ctx.notify(frame.t(failed, { account, error }), "error"),
  );
}

export function accountScreen(
  frame: PanelFrame,
  picked: LlmConnection,
): Screen {
  const { ctx, t } = frame;
  const wire = ctx.wire;
  const call = hostAction(frame, "accountFailed", picked.label);
  const current = () => frame.connection(picked);
  const disabled = () => current().state === "disabled";

  const actions = (): ListItem[] => [
    { key: "toggle", label: disabled() ? t("enable") : t("disable") },
    ...(needsSignIn(current().state)
      ? [{ key: "relogin", label: t("relogin") }]
      : []),
    { key: "remove", label: t("remove") },
  ];

  const pick = (key: string) => {
    if (call.busy) return;
    const connection = current();
    const connector = frame.connector(connection.connector);
    if (key === "relogin") {
      if (connector !== undefined) frame.toLogin(connector);
    } else if (key === "remove") frame.toRemove(connection);
    else
      call.run(
        async () =>
          wire.call("llm", "setEnabled", {
            id: connection.id,
            enabled: disabled(),
          }),
        () => {
          if (!call.left) frame.toList();
        },
      );
  };

  const list = new List(ctx, {
    items: actions,
    empty: () => "",
    onPick: pick,
  });
  const about = new Lines(() => {
    const { bold, muted } = ctx.styles;
    const connection = current();
    const connector = frame.connector(connection.connector);
    const details = [
      connector?.name ?? connection.connector,
      stateLabel(t, connection.state),
    ];
    if (connection.plan !== undefined) details.push(connection.plan);
    const lines = [bold(connection.label), muted(details.join(" · "))];
    if (connection.error !== undefined && !disabled())
      lines.push(muted(llmProblemText(connection.error, ctx.locale)));
    return `${lines.join("\n")}\n `;
  });

  return panelScreen(frame, {
    leave: () => call.leave(),
    footer: () => t(call.busy ? "accountBusyFooter" : "menuFooter"),
    body: () => [about, list],
    waiting: () => (call.busy ? t("working") : undefined),
    failure: () => call.error,
    key: (data) => {
      if (matchesKey(data, "escape")) frame.toList();
      else if (call.busy) decisionGuard(ctx.tui).unheard(data);
      else list.handleInput(data);
    },
  });
}

export function removeScreen(frame: PanelFrame, picked: LlmConnection): Screen {
  const { ctx, t } = frame;
  const wire = ctx.wire;
  const call = hostAction(frame, "removeFailed", picked.label);
  const question = new Lines(
    () =>
      `${ctx.styles.bold(t("confirmRemove", { account: picked.label }))}\n\n${t("removeNotice")}`,
  );
  return panelScreen(frame, {
    leave: () => call.leave(),
    footer: () => t(call.busy ? "backFooter" : "confirmFooter"),
    body: () => [question],
    waiting: () => (call.busy ? t("working") : undefined),
    failure: () => call.error,
    key: (data) => {
      if (matchesKey(data, "escape")) {
        if (call.busy) frame.toList();
        else frame.toAccount(picked);
      } else if (
        !call.busy &&
        matchesKey(data, "enter") &&
        decisionGuard(ctx.tui).takes()
      )
        call.run(
          async () => wire.call("llm", "remove", { id: picked.id }),
          () => {
            ctx.notify(t("removed", { account: picked.label }));
            if (!call.left) frame.toList();
          },
        );
    },
  });
}
