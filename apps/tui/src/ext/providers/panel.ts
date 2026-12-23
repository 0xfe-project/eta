import type {
  LlmAccounts,
  LlmConnection,
  LlmConnector,
} from "@eta/client-contracts";
import type { LayerHandle, ShellContext } from "../../extensions/types";
import type { LayerView, Part } from "../../ui/components/layer-view";
import type { ListItem } from "../../ui/components/list";
import type { Screen, Screens } from "../kit/screens";
import type { PanelFrame } from "./frame";
import { matchesKey } from "@earendil-works/pi-tui";
import { LLM_PROVIDER_ID } from "@eta/client-contracts";
import { Lines } from "../../ui/components/lines";
import { List } from "../../ui/components/list";
import { usableModels } from "../kit/models";
import { reading } from "../kit/reading";
import { screenLayer } from "../kit/screens";
import { modelsSource, mountedSource, targetSource } from "../kit/wire-sources";
import { accountScreen, removeScreen } from "./account-screens";
import { stateLabel } from "./accounts";
import { apiKeyScreen } from "./api-key-login";
import { deviceScreen } from "./device-login";
import { panelScreen } from "./frame";
import { providersMessages } from "./messages";

export interface LeadingItem {
  label: () => string;
  blockedReason: () => string | undefined;
  onPick: () => void;
}

export interface PanelOptions {
  title: () => string;
  heading: readonly Part[];
  onLeave: () => void;
  leading?: LeadingItem;
}

const LEADING_KEY = "leading";
const CONNECTION = "connection:";
const CONNECTOR = "connector:";

export function providersPanel(
  ctx: ShellContext,
  screens: Screens,
  options: PanelOptions,
): { list: () => Screen } {
  const t = ctx.messages(providersMessages);
  const wire = ctx.wire;
  const view = screens.view;
  const gateway = mountedSource(wire, LLM_PROVIDER_ID);
  const llm = targetSource(wire, LLM_PROVIDER_ID);
  const models = modelsSource(wire, () => ctx.locale);
  let release: (() => void) | undefined;
  const followLlm = () => {
    const { mounted, error } = gateway.get();
    if (mounted && error === undefined)
      release ??= llm.subscribe(() => view.redraw());
    else {
      release?.();
      release = undefined;
    }
  };
  view.own(() => release?.());
  view.watch(gateway, followLlm);
  view.watch(models, () => {});

  const accounts = (): LlmAccounts | undefined => {
    const { mounted, error } = gateway.get();
    return mounted && error === undefined
      ? (llm.get()?.sections.accounts as LlmAccounts | undefined)
      : undefined;
  };
  const connectorName = (id: string) =>
    accounts()?.connectors.find((c) => c.id === id)?.name ?? id;

  let lastKey: string | undefined;

  function toList(): void {
    screens.show(list());
  }
  function toLogin(connector: LlmConnector): void {
    screens.show(login(connector));
  }

  const frame: PanelFrame = {
    ctx,
    screens,
    t,
    title: options.title,
    heading: options.heading,
    connection: (picked) =>
      accounts()?.connections.find((c) => c.id === picked.id) ?? picked,
    connector: (id) => accounts()?.connectors.find((c) => c.id === id),
    toList,
    toAccount: (picked: LlmConnection) =>
      screens.show(accountScreen(frame, picked)),
    toRemove: (picked: LlmConnection) =>
      screens.show(removeScreen(frame, picked)),
    toLogin,
  };

  function login(connector: LlmConnector): Screen {
    switch (connector.flow) {
      case "oauth_device":
        return deviceScreen(frame, connector);
      case "api_key":
        return apiKeyScreen(frame, connector);
      case "oauth_redirect":
        return desktopOnly(connector);
    }
  }

  function desktopOnly(connector: LlmConnector): Screen {
    const text = new Lines(
      () =>
        `${ctx.styles.bold(t("connect", { name: connector.name }))}\n\n${t("redirect", { name: connector.name })}`,
    );
    return panelScreen(frame, {
      footer: () => t("backFooter"),
      body: () => [text],
      key: (data) => {
        if (matchesKey(data, "escape")) frame.toList();
      },
    });
  }

  const items = (): ListItem[] => {
    const found = accounts();
    const leading: ListItem[] =
      options.leading === undefined
        ? []
        : [
            {
              key: LEADING_KEY,
              label: options.leading.label(),
              disabled: options.leading.blockedReason() !== undefined,
            },
          ];
    if (found === undefined || !found.ready) return leading;
    return [
      ...leading,
      ...found.connections.map((connection) => ({
        key: `${CONNECTION}${connection.id}`,
        label: connection.label,
        hint: [
          connectorName(connection.connector),
          stateLabel(t, connection.state),
          ...(connection.plan === undefined ? [] : [connection.plan]),
        ].join(" · "),
      })),
      ...found.connectors.map((connector) => ({
        key: `${CONNECTOR}${connector.id}`,
        label: t("connect", { name: connector.name }),
      })),
    ];
  };

  const pick = (key: string) => {
    lastKey = key;
    if (key === LEADING_KEY) {
      options.leading?.onPick();
      return;
    }
    const found = accounts();
    const connection = found?.connections.find(
      (c) => `${CONNECTION}${c.id}` === key,
    );
    if (connection !== undefined) frame.toAccount(connection);
    const connector = found?.connectors.find(
      (c) => `${CONNECTOR}${c.id}` === key,
    );
    if (connector !== undefined) frame.toLogin(connector);
  };

  const notice = (): string[] => {
    const { mounted, error } = gateway.get();
    const { muted, error: failed } = ctx.styles;
    if (!mounted) return [t("noGateway"), muted(t("configHint"))];
    if (error !== undefined) return [failed(t("gatewayFailed", { error }))];
    const found = accounts();
    return found === undefined || !found.ready
      ? [muted(t("gatewayStarting"))]
      : [];
  };

  function list(): Screen {
    const accountList = new List(ctx, {
      items,
      empty: () => "",
      initialKey: lastKey,
      onPick: pick,
    });
    const waiting = reading(ctx, ["providers"], () =>
      models.get() === undefined ? t("modelsLoading") : undefined,
    );
    const count = new Lines(() => {
      const found = models.get();
      return `${
        found === undefined
          ? waiting()
          : t("usableModels", { count: usableModels(found).length })
      }\n `;
    });
    const why = new Lines(() => notice().join("\n") || []);
    const blocked = new Lines(() => {
      const reason = options.leading?.blockedReason();
      return reason === undefined ? [] : ctx.styles.muted(reason);
    });
    return panelScreen(frame, {
      footer: () => t("listFooter"),
      body: () => [
        count,
        why,
        ...(items().length === 0 ? [] : [accountList]),
        blocked,
      ],
      key: (data) => {
        if (matchesKey(data, "escape")) options.onLeave();
        else accountList.handleInput(data);
      },
    });
  }

  return { list };
}

export function providersView(
  ctx: ShellContext,
  handle: LayerHandle,
): LayerView {
  const t = ctx.messages(providersMessages);
  const screens = screenLayer(ctx);
  const panel = providersPanel(ctx, screens, {
    title: () => t("title"),
    heading: [],
    onLeave: handle.close,
  });
  screens.show(panel.list());
  return screens.view;
}
