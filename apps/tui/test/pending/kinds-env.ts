import type { WireState } from "../../src/connection/types";
import type { ItemEnv, SendOptions } from "../../src/ext/pending/kinds/types";
import { pendingMessages } from "../../src/ext/pending/messages";
import { translatorFor } from "../../src/i18n/messages";

export function sections(
  targets: Record<string, Record<string, unknown>>,
): WireState {
  return {
    status: "open",
    ops: [],
    mounted: [],
    targets: Object.fromEntries(
      Object.entries(targets).map(([name, value]) => [
        name,
        { sections: value, revisions: {}, version: 1 },
      ]),
    ),
    missing: {},
    error: undefined,
  };
}

export function env(
  initial: WireState,
  options: { lacking?: string[]; locale?: "en" | "zh" } = {},
) {
  let state = initial;
  const sent: { op: string; args: unknown; options: SendOptions }[] = [];
  const noticed: { text: string; tone: string }[] = [];
  const value: ItemEnv = {
    t: translatorFor(pendingMessages, options.locale ?? "en"),
    state: () => state,
    can: (op) => !(options.lacking ?? []).includes(op),
    send: (op, args, sendOptions) =>
      sent.push({ op, args, options: sendOptions }),
    call: () => new Promise(() => {}),
    ask: () => {},
    notify: (text, tone) => noticed.push({ text, tone }),
    changed: () => {},
    alive: () => true,
    webAddress: () => "http://host.example",
  };
  return {
    env: value,
    sent,
    noticed,
    set: (next: WireState) => {
      state = next;
    },
  };
}

export const NOTHING = { checked: new Set<number>(), text: "" };
