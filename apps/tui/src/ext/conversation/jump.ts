import type { WireClient } from "../../connection/types";
import type { FindTarget } from "./transcript/ui";
import { feedFor } from "./feed/store";

export function jumpToMessage(
  wire: WireClient,
  conversationId: string,
  target: FindTarget,
): void {
  feedFor(wire, conversationId).setUi({ find: target });
}
