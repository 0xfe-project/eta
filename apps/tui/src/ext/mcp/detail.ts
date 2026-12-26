import type {
  McpResults,
  McpServerRef,
  McpServerView,
} from "@eta/client-contracts";
import type { ShellContext } from "../../extensions/types";
import type { Part } from "../../ui/components/layer-view";
import type { HostCall } from "../kit/host-call";
import type { Screen, Screens } from "../kit/screens";
import { matchesKey } from "@earendil-works/pi-tui";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { Prompt } from "../../ui/components/prompt";
import { decisionGuard } from "../../ui/decision-guard";
import { connectionOrigin } from "../kit/connection";
import { createHostCall } from "../kit/host-call";
import { mcpMessages } from "./messages";
import { stateText } from "./state";

type Action = "connect" | "reconnect" | "login";

interface PendingLogin {
  pendingId: string;
  authorizationUrl: string;
  prompt: Prompt;
  sending: HostCall;
}

export interface DetailOptions {
  target: McpServerRef;
  server: () => McpServerView | undefined;
  onBack: () => void;
}

export interface Detail extends Screen {
  changed: () => void;
}

export function detailScreen(
  ctx: ShellContext,
  screens: Screens,
  options: DetailOptions,
): Detail {
  const t = ctx.messages(mcpMessages);
  const wire = ctx.wire;
  const { target } = options;
  const redraw = () => screens.view.redraw();
  let asked: Action = "connect";
  const call = createHostCall(
    () => ctx.locale,
    redraw,
    (error) => {
      const key = asked === "login" ? "signInFailed" : "connectFailed";
      ctx.notify(t(key, { server: target.server, error }), "error");
    },
  );
  let left = false;
  let done: string | undefined;
  let login: PendingLogin | undefined;

  const finishLogin = () => {
    if (login === undefined || options.server()?.auth !== "signed_in") return;
    login = undefined;
    ctx.notify(t("signedIn", { server: target.server }));
    redraw();
  };

  const pendingLogin = (
    pendingId: string,
    authorizationUrl: string,
  ): PendingLogin => {
    const sending = createHostCall(
      () => ctx.locale,
      redraw,
      (error) =>
        ctx.notify(
          t("signInFailed", { server: target.server, error }),
          "error",
        ),
    );
    const prompt = new Prompt(ctx, {
      label: () => t("loginLabel"),
      onSubmit: (callbackUrl) =>
        sending.run(
          async () =>
            wire.call("mcp", "completeLogin", { pendingId, callbackUrl }),
          () => {
            if (sending.left)
              ctx.notify(t("signedIn", { server: target.server }));
          },
        ),
      onCancel: () => {
        sending.leave();
        login = undefined;
        redraw();
      },
      error: () => sending.error,
      busy: () => (sending.busy ? t("loginSending") : undefined),
    });
    return { pendingId, authorizationUrl, prompt, sending };
  };

  const startLogin = () => {
    const redirectOrigin = connectionOrigin(ctx.connection);
    if (redirectOrigin === undefined) {
      call.setError(t("noOrigin"));
      return;
    }
    call.run(
      async () =>
        wire.call<McpResults["login"]>("mcp", "login", {
          ...target,
          redirectOrigin,
        }),
      ({ pendingId, authorizationUrl }) => {
        if (left) return;
        login = pendingLogin(pendingId, authorizationUrl);
        decisionGuard(ctx.tui).stepped();
        finishLogin();
        redraw();
      },
    );
  };

  const start = (action: Action) => {
    if (call.busy) return;
    asked = action;
    done = undefined;
    if (action === "login") {
      startLogin();
      return;
    }
    call.run(
      async () => wire.call<McpResults["connect"]>("mcp", action, target),
      (result) => {
        if (result.ok) done = t("connected");
        else if (call.left)
          ctx.notify(
            t("connectFailed", {
              server: target.server,
              error: result.message ?? "",
            }),
            "error",
          );
        else call.setError(result.message ?? undefined);
        redraw();
      },
    );
  };

  const actions = new List(ctx, {
    items: () => {
      const server = options.server();
      if (server === undefined) return [];
      return [
        { key: "connect", label: t("connect") },
        { key: "reconnect", label: t("reconnect") },
        ...(server.auth === "needs_login"
          ? [{ key: "login", label: t("login") }]
          : []),
      ];
    },
    empty: () => "",
    onPick: (key) => start(key as Action),
  });

  const facts = new Lines(() => {
    const { muted, warning, error } = ctx.styles;
    const server = options.server();
    if (server === undefined) return `${muted(t("gone"))}\n `;
    const status = t("status", {
      state: stateText(server.state, t),
      count: server.toolCount,
    });
    const lines = [
      t("agent", { agent: server.agentName }),
      t("source", { source: server.source }),
      t("transport", { transport: server.transport }),
      server.auth === "needs_login"
        ? `${status}${warning(` · ${t("needsLogin")}`)}`
        : status,
    ];
    if (server.error !== null)
      lines.push(error(t("error", { error: server.error })));
    return `${lines.join("\n")}\n `;
  });
  const connected = new Lines(() =>
    done === undefined ? [] : ctx.styles.success(done),
  );
  const instructions = new Lines(() => {
    const { accent, muted } = ctx.styles;
    return `${t("loginOpen")}\n${accent(login?.authorizationUrl ?? "")}\n\n${muted(t("loginPaste"))}\n `;
  });

  return {
    leave: () => {
      left = true;
      call.leave();
      login?.sending.leave();
    },
    title: () => target.server,
    footer: () => {
      if (login !== undefined)
        return t(login.sending.busy ? "loginSendingFooter" : "loginFooter");
      return t(call.busy ? "connectingFooter" : "detailFooter");
    },
    body: (): Part[] =>
      login === undefined
        ? [facts, actions, connected]
        : [instructions, login.prompt],
    waiting: () =>
      login === undefined && call.busy ? t("connecting") : undefined,
    failure: () => (login === undefined ? call.error : undefined),
    key: (data) => {
      if (login !== undefined) login.prompt.handleInput(data);
      else if (matchesKey(data, "escape")) options.onBack();
      else actions.handleInput(data);
    },
    changed: finishLogin,
  };
}
