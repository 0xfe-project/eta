import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LayerView } from "../../src/ui/components/layer-view";
import { reply, rows } from "../conversation/pane";
import { testConfig } from "../ui-support/config";
import { KEYS, plain } from "../ui-support/render";
import {
  callsOf,
  inputBox,
  quiet,
  replying,
  settle,
  stoppedClock,
  typingApp,
} from "./world";

const OTHER = "Chat view other";
const ALT_B = KEYS.alt("b");
const ALT_F = KEYS.alt("f");
const KITTY_ALT_B = "\u001B[98;3u";
const QUIT_HINT = "Press Ctrl+C again to quit";
const STOP_AGAIN = "Press Esc again to stop the reply";
const paste = Array.from({ length: 12 }, (_, i) => `row ${i}`).join("\n");

const rebound = (action: "tabs.previous", keys: string[]) => {
  const config = testConfig();
  return {
    ...config,
    keybindings: {
      ...config.keybindings,
      [action]: keys.map((key) => ({
        key,
        alt: true,
        ctrl: false,
        shift: false,
      })),
    },
  };
};

describe("the Alt+B and Alt+F keys", () => {
  it("move by word while the box holds text", async () => {
    const r = await typingApp();
    await r.type("alpha beta gamma");
    await r.press(ALT_B);
    await r.press(ALT_B);
    await r.type("X");
    expect(inputBox(r)).toBe("alpha Xbeta gamma");
    await r.press(ALT_F);
    await r.type("Y");
    expect(inputBox(r)).toBe("alpha XbetaY gamma");
    expect(plain(r)).not.toContain(OTHER);
  });

  it.each([
    ["Alt+B", ALT_B],
    ["Alt+F", ALT_F],
  ])("%s switches tabs while the box is empty", async (_name, key) => {
    const r = await typingApp();
    await r.press(key);
    expect(plain(r)).toContain(OTHER);
  });

  it.each([
    ["Alt+Left", KEYS.altLeft],
    ["Alt+Right", KEYS.altRight],
  ])(
    "%s sent as a CSI sequence switches tabs even with text",
    async (_name, key) => {
      const r = await typingApp();
      await r.type("half a sentence");
      await r.press(key);
      expect(plain(r)).toContain(OTHER);
      await r.press(key);
      await settle();
      expect(inputBox(r)).toBe("half a sentence");
    },
  );

  it("moves by word for the kitty protocol's own Alt+B", async () => {
    const r = await typingApp();
    await r.type("alpha beta");
    await r.press(KITTY_ALT_B);
    await r.type("X");
    expect(inputBox(r)).toBe("alpha Xbeta");
  });

  it("switches tabs with text once tabs.previous is bound to Alt+B itself", async () => {
    const r = await typingApp(quiet, {
      config: rebound("tabs.previous", ["b"]),
    });
    await r.type("alpha beta");
    await r.press(ALT_B);
    expect(plain(r)).toContain(OTHER);
  });

  it("moves by word on the home screen too, and switches from it when empty", async () => {
    const r = await typingApp(quiet, {
      state: { tabs: [{ kind: "chat", id: "other" }], activeTab: undefined },
    });
    await r.type("alpha beta");
    await r.press(ALT_B);
    await r.type("X");
    expect(inputBox(r)).toBe("alpha Xbeta");
    expect(plain(r)).not.toContain(OTHER);
  });
});

describe("ctrl+C with text in the box", () => {
  it("clears it first, without arming the exit, and Up brings it back", async () => {
    const r = await typingApp();
    await r.type("keep me");
    await r.press(KEYS.ctrlC);
    expect(inputBox(r)).not.toContain("keep me");
    expect(plain(r)).not.toContain(QUIT_HINT);
    expect(r.quits()).toBe(0);
    await r.press(KEYS.up);
    expect(inputBox(r)).toBe("keep me");
  });

  it("brings the folded paste back with it", async () => {
    const r = await typingApp();
    await r.type("see ");
    await r.press(KEYS.paste(paste));
    await r.press(KEYS.ctrlC);
    await r.press(KEYS.up);
    expect(inputBox(r)).toContain("see [paste #1 +12 lines]");
    await r.press(KEYS.enter);
    await settle();
    expect(callsOf(r.calls, "conversations.send")).toMatchObject([
      { text: `see ${paste}` },
    ]);
  });

  it("quits on two presses once the box is empty", async () => {
    const r = await typingApp();
    await r.type("x");
    await r.press(KEYS.ctrlC);
    await r.press(KEYS.ctrlC);
    expect(plain(r)).toContain(QUIT_HINT);
    expect(r.quits()).toBe(0);
    await r.press(KEYS.ctrlC);
    expect(r.quits()).toBe(1);
  });

  it("clears text typed while the exit was armed instead of leaving", async () => {
    const r = await typingApp();
    await r.press(KEYS.ctrlC);
    await r.type("x");
    await r.press(KEYS.ctrlC);
    expect(r.quits()).toBe(0);
    expect(plain(r)).not.toContain(QUIT_HINT);
  });

  it("leaves the text alone under an open layer and quits as before", async () => {
    const r = await typingApp();
    await r.type("/pop");
    await r.press(KEYS.enter);
    await r.press(KEYS.ctrlC);
    expect(plain(r)).toContain(QUIT_HINT);
    await r.press(KEYS.ctrlC);
    expect(r.quits()).toBe(1);
  });

  it("clears the home screen's box the same way", async () => {
    const r = await typingApp(quiet, {
      state: { tabs: [], activeTab: undefined },
    });
    await r.type("first words");
    await r.press(KEYS.ctrlC);
    expect(plain(r)).not.toContain(QUIT_HINT);
    expect(inputBox(r)).not.toContain("first words");
    await r.press(KEYS.up);
    expect(inputBox(r)).toBe("first words");
  });

  it("keeps the home screen's words reachable after Esc and after visiting a tab", async () => {
    const r = await typingApp(quiet, {
      state: { tabs: [{ kind: "chat", id: "other" }], activeTab: undefined },
    });
    await r.type("first words");
    await r.press(KEYS.altRight);
    await r.press(KEYS.ctrlW);
    await r.press(KEYS.up);
    expect(inputBox(r)).toBe("first words");
    await r.press(KEYS.escape);
    await r.press(KEYS.up);
    expect(inputBox(r)).toBe("first words");
  });
});

describe("esc right after a layer closed itself", () => {
  let later: (ms: number) => void;
  beforeEach(() => {
    later = stoppedClock();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const stops = (r: Awaited<ReturnType<typeof typingApp>>) =>
    callsOf(r.calls, "conversations.stop").length;

  async function popped(closeWith: string) {
    const r = await typingApp(replying);
    await r.type("/pop");
    await r.press(KEYS.enter);
    await r.press(closeWith);
    await settle();
    return r;
  }

  it.each([
    ["when the key that finished it closed it, at once", "\r", 0],
    ["when the key that finished it closed it, later", "\r", 900],
    ["when it closed on its own later, at once", "l", 0],
    ["when it closed on its own later, later", "l", 900],
  ])("asks for a second press %s", async (_name, key, wait) => {
    const r = await popped(key);
    later(wait);
    await r.press(KEYS.escape);
    await settle();
    expect(stops(r)).toBe(0);
    expect(plain(r)).toContain(STOP_AGAIN);
    await r.press(KEYS.escape);
    await settle();
    expect(stops(r)).toBe(1);
  });

  it("stops on one press two seconds later", async () => {
    const r = await popped("\r");
    later(2100);
    await r.press(KEYS.escape);
    await settle();
    expect(stops(r)).toBe(1);
  });

  it("stops on one press when the user closed the layer with Esc", async () => {
    const r = await popped(KEYS.escape);
    later(700);
    await r.press(KEYS.escape);
    await settle();
    expect(stops(r)).toBe(1);
  });

  it("stops on one press when no layer was involved", async () => {
    const r = await typingApp(replying);
    await r.press(KEYS.escape);
    await settle();
    expect(stops(r)).toBe(1);
  });
});

describe("the hint that asks for Esc again", () => {
  const HINT = "Press Esc again";
  async function asked() {
    let close = () => {};
    const r = await typingApp(
      { messages: [...rows(1, 1), reply(2, "a1", { status: "working" })] },
      {
        extensions: [
          {
            id: "zz-self-closing",
            commands: [
              {
                name: "flash",
                args: [],
                summary: { en: "A layer", zh: "一层" },
                examples: [],
                requiredOps: [],
                run: (ctx) => {
                  const handle = ctx.openLayer(
                    () =>
                      new LayerView(ctx, {
                        title: () => "Flash",
                        footer: () => "",
                        body: () => [],
                      }),
                  );
                  close = handle.close;
                },
              },
            ],
          },
        ],
      },
    );
    await r.type("/flash");
    await r.press(KEYS.enter);
    await settle();
    close();
    await settle();
    await r.press(KEYS.escape);
    await settle();
    expect(plain(r)).toContain(HINT);
    return r;
  }

  it("goes with the second Esc", async () => {
    const r = await asked();
    await settle(400);
    await r.press(KEYS.escape);
    await settle();
    expect(callsOf(r.calls, "conversations.stop")).toHaveLength(1);
    expect(plain(r)).not.toContain(HINT);
  });

  it("goes when the reply ends by itself", async () => {
    const r = await asked();
    r.push([...rows(1, 1), reply(2, "a1", { revision: 2 })]);
    await settle();
    expect(plain(r)).not.toContain(HINT);
  });
});
