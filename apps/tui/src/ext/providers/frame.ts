import type { LlmConnection, LlmConnector } from "@eta/client-contracts";
import type { ShellContext } from "../../extensions/types";
import type { Translate } from "../../i18n/messages";
import type { Part } from "../../ui/components/layer-view";
import type { Screen, Screens } from "../kit/screens";
import type { providersMessages } from "./messages";

export interface PanelFrame {
  ctx: ShellContext;
  screens: Screens;
  t: Translate<keyof (typeof providersMessages)["en"]>;
  title: () => string;
  heading: readonly Part[];
  connection: (picked: LlmConnection) => LlmConnection;
  connector: (id: string) => LlmConnector | undefined;
  toList: () => void;
  toAccount: (picked: LlmConnection) => void;
  toRemove: (picked: LlmConnection) => void;
  toLogin: (connector: LlmConnector) => void;
}

export function panelScreen(
  frame: PanelFrame,
  screen: Omit<Screen, "title">,
): Screen {
  return {
    ...screen,
    title: frame.title,
    body: () => [...frame.heading, ...screen.body()],
  };
}
