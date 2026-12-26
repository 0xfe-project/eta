import type { Extension, LayerHandle } from "../../src/extensions/types";
import type { Conversation } from "../conversation/pane";
import type { AppOptions, RenderedApp } from "../ui-support/app";
import { afterEach, vi } from "vitest";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { LayerView } from "../../src/ui/components/layer-view";
import { ID, rows, scriptedWire } from "../conversation/pane";
import { renderApp } from "../ui-support/app";
import { flush, plain, realDelay } from "../ui-support/render";
import { testFeature } from "../ui-support/test-extension";

const open: { unmount: () => void }[] = [];
afterEach(() => {
  for (const app of open.splice(0)) app.unmount();
});

export const popLayer: Extension = {
  id: "zz-pop",
  commands: [
    {
      name: "pop",
      args: [],
      summary: { en: "A layer", zh: "一层" },
      examples: [],
      requiredOps: [],
      run: (ctx) => {
        ctx.openLayer((handle: LayerHandle) => {
          return new LayerView(ctx, {
            title: () => "Popped",
            footer: () => "Enter",
            body: () => [],
            onKey: (data) => {
              if (data === "\r") handle.close();
              if (data === "l") setTimeout(handle.close, 20);
              if (data === "\u001B") handle.close();
            },
          });
        });
      },
    },
  ],
};

export const replying: Conversation = {
  messages: [
    ...rows(1, 1),
    {
      ...rows(2, 2)[0]!,
      author: "agent",
      agentId: "a1",
      status: "working",
    },
  ],
};

export const quiet: Conversation = { messages: [] };

export async function typingApp(
  conversation: Conversation = quiet,
  options: AppOptions & {
    answers?: Parameters<typeof scriptedWire>[1];
  } = {},
) {
  const feature = testFeature();
  const scripted = scriptedWire(conversation, options.answers);
  const r = await renderApp({
    patch: { wire: scripted.wire },
    state: {
      tabs: [
        { kind: CONVERSATION_VIEW, id: ID },
        { kind: "chat", id: "other" },
      ],
      activeTab: 0,
    },
    without: ["setup"],
    extensions: [feature.extension, popLayer],
    columns: 80,
    rows: 24,
    ...options,
  });
  open.push(r);
  await settle();
  return { ...r, ...scripted };
}

export function stoppedClock() {
  let now = performance.now();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  return (ms: number) => {
    now += ms;
  };
}

export async function settle(ms = 60): Promise<void> {
  await realDelay(ms);
  await flush();
}

const RULE = /^─+$/u;

export function inputBox(r: Pick<RenderedApp, "lastFrame">): string {
  const lines = plain(r).split("\n");
  const rules = lines.flatMap((line, at) => (RULE.test(line) ? [at] : []));
  const [top, bottom] = rules.slice(-2);
  if (top === undefined || bottom === undefined) return "";
  return lines
    .slice(top + 1, bottom)
    .map((line) => line.trimEnd())
    .join("\n");
}

export const callsOf = (
  calls: readonly { op: string; args: Record<string, unknown> }[],
  op: string,
) => calls.filter((call) => call.op === op).map((call) => call.args);
