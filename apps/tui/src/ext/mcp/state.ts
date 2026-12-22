import type { McpConnectionState } from "@eta/client-contracts";
import type { Translate } from "../../i18n/messages";
import type { mcpMessages } from "./messages";

const STATE_KEYS = {
  connected: "stateConnected",
  cached: "stateCached",
  "not-connected": "stateNotConnected",
  failed: "stateFailed",
  "needs-auth": "stateNeedsAuth",
  disabled: "stateDisabled",
} as const satisfies Record<McpConnectionState, string>;

export function stateText(
  state: McpConnectionState,
  t: Translate<keyof (typeof mcpMessages)["en"]>,
): string {
  return t(STATE_KEYS[state]);
}
