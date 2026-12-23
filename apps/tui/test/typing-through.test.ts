import type { Extension } from "../src/extensions/types";
import type { AppOptions } from "./ui-support/app";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONVERSATION_VIEW } from "../src/ext/conversation/kind";
import { LayerView } from "../src/ui/components/layer-view";
import { ID, reply, rows, scriptedWire } from "./conversation/pane";
import { callsOf, inputBox, settle, stoppedClock } from "./typing/world";
import { renderApp, TEST_URL } from "./ui-support/app";
import { testConfig } from "./ui-support/config";
import { KEYS, plain } from "./ui-support/render";

const open: { unmount: () => void }[] = [];
let later: (ms: number) => void;
beforeEach(() => {
  later = stoppedClock();
});
afterEach(() => {
  for (const app of open.splice(0)) app.unmount();
  vi.restoreAllMocks();
});

const READING_OVER_MS = 700;
const RUN_OVER_MS = 1_100;
const LETTER_MS = 40;
const paste = (text: string) => `\u001B[200~${text}\u001B[201~`;

const connecting = {
  name: "connecting",
  url: TEST_URL,
  temporary: false,
} as const;
const connected = {
  name: "connected",
  url: TEST_URL,
  temporary: false,
} as const;
const unreachable = {
  name: "unreachable",
  url: TEST_URL,
  output: undefined,
  reason: "timeout",
} as const;

const onConversation = {
  state: { tabs: [{ kind: CONVERSATION_VIEW, id: ID }], activeTab: 0 },
};
const onHome = { state: { tabs: [], activeTab: undefined } };

async function app(options: AppOptions = {}) {
  const scripted = scriptedWire({
    messages: [...rows(1, 1), reply(2, "a1", { status: "working" })],
  });
  const r = await renderApp({
    phase: connecting,
    patch: { wire: scripted.wire },
    without: ["setup"],
    columns: 80,
    rows: 24,
    ...onConversation,
    ...options,
  });
  open.push(r);
  await settle();
  const enter = async (phase: typeof connected = connected) => {
    r.controller.setPhase(phase);
    await settle(20);
  };
  const keys = async (...pressed: string[]) => {
    for (const key of pressed) await r.press(key);
  };
  const asked = () =>
    scripted.calls.filter((call) => call.op !== "conversations.read");
  return { ...r, ...scripted, enter, keys, asked };
}

describe("the first screen after connecting takes typing at once", () => {
  it("keeps a sentence typed on the home page and starts nothing", async () => {
    const r = await app(onHome);
    await r.enter();
    await r.type("first words ");
    await r.press(paste("pasted"));
    await r.press(KEYS.enter);
    await settle();
    expect(inputBox(r)).toBe("first words pasted");
    expect(r.asked()).toEqual([]);
  });

  it("keeps a sentence typed on a restored conversation and sends it only later", async () => {
    const r = await app();
    await r.enter();
    await r.type("first words ");
    await r.press(paste("pasted"));
    await r.press(KEYS.enter);
    await settle();
    expect(inputBox(r)).toBe("first words pasted");
    expect(r.asked()).toEqual([]);
    later(READING_OVER_MS);
    await settle();
    await r.press(KEYS.enter);
    await settle();
    expect(callsOf(r.calls, "conversations.send")).toHaveLength(1);
  });

  it("holds Enter and Tab for as long as a new screen does", async () => {
    const r = await app();
    await r.enter();
    await r.type("steer it");
    await r.keys("\t", KEYS.enter);
    await settle();
    expect(callsOf(r.calls, "conversations.send")).toEqual([]);
    expect(inputBox(r)).toBe("steer it");
  });

  it("puts a lone ? in the box instead of opening the key list", async () => {
    const r = await app(onHome);
    await r.enter();
    await r.type("?");
    await settle();
    expect(inputBox(r)).toBe("?");
  });

  it("lets no letter bound to an action act", async () => {
    const config = testConfig();
    const r = await app({
      ...onHome,
      config: {
        ...config,
        keybindings: {
          ...config.keybindings,
          "palette.open": [{ key: "p", ctrl: false, alt: false, shift: false }],
        },
      },
    });
    await r.enter();
    await r.type("p");
    await settle();
    expect(plain(r)).not.toContain("Go to");
    expect(inputBox(r)).not.toContain("Go to");
  });

  it("keeps a run of keys that began while connecting however long it goes on", async () => {
    const r = await app();
    await r.type("ab");
    await r.enter();
    const rest = "cdefghijklmnopqrstuvwxyz0123";
    for (const char of rest) {
      later(LETTER_MS);
      await r.press(char);
    }
    await settle();
    expect(rest.length * LETTER_MS).toBeGreaterThan(READING_OVER_MS);
    expect(inputBox(r)).toBe(rest);
  });

  it("holds Enter while a run of keys that began while connecting goes on", async () => {
    const r = await app();
    await r.type("half ");
    await r.enter();
    await r.type("a sentence");
    later(READING_OVER_MS);
    await settle();
    await r.press(KEYS.enter);
    await settle();
    expect(callsOf(r.calls, "conversations.send")).toEqual([]);
    expect(inputBox(r)).toBe("a sentence");
    later(RUN_OVER_MS);
    await settle();
    await r.press(KEYS.enter);
    await settle();
    expect(callsOf(r.calls, "conversations.send")).toHaveLength(1);
  });
});

describe("every other change of screen holds typing as before", () => {
  it("from a full screen with choices into the conversation", async () => {
    const r = await app({ phase: unreachable });
    await r.enter();
    await r.type("too soon");
    await settle();
    expect(inputBox(r)).not.toContain("too soon");
  });

  it("when the choices about a lost host come up over the conversation", async () => {
    const r = await app({ phase: connected });
    later(READING_OVER_MS);
    await settle();
    r.controller.setPhase({
      name: "reconnecting",
      url: TEST_URL,
      temporary: false,
      since: Date.now(),
      hadConnection: true,
      stillRetryingEveryMs: 5_000,
    });
    await settle(20);
    await r.type("1");
    await r.press(KEYS.enter);
    await settle();
    expect(r.controller.calls.join()).not.toContain("startTemporary");
    expect(plain(r)).toContain("Change the address");
  });

  it("when a layer closes by itself", async () => {
    let close = () => {};
    const layers: Extension = {
      id: "zz-layers",
      activate: (ctx) => {
        setTimeout(() => {
          const handle = ctx.openLayer(
            () =>
              new LayerView(ctx, {
                title: () => "Review",
                footer: () => "",
                body: () => [],
              }),
          );
          close = handle.close;
        }, 0);
        return () => {};
      },
    };
    const r = await app({ phase: connected, extensions: [layers] });
    later(READING_OVER_MS);
    await settle();
    expect(plain(r)).toContain("Review");
    close();
    await settle(20);
    await r.type("too soon");
    await settle();
    expect(inputBox(r)).not.toContain("too soon");
  });
});
