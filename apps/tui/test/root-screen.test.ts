import type { Extension, ShellContext, View } from "../src/extensions/types";
import type { AppOptions } from "./ui-support/app";
import process from "node:process";
import { stripVTControlCharacters } from "node:util";
import {
  Editor,
  ScrollView,
  TuiAltScreen,
  VStack,
} from "@earendil-works/pi-tui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { constant } from "../src/extensions/source";
import { applyKeybindings } from "../src/ui/keys";
import { renderApp, TEST_URL } from "./ui-support/app";
import { loaded, testConfig } from "./ui-support/config";
import { flush, KEYS, plain, realDelay } from "./ui-support/render";
import { FakeTerminal, TestScreen } from "./ui-support/screen";
import { testFeature } from "./ui-support/test-extension";

const open: { unmount: () => void }[] = [];
async function app(options: AppOptions = {}) {
  const r = await renderApp(options);
  open.push(r);
  return r;
}
afterEach(() => {
  for (const r of open.splice(0)) r.unmount();
  vi.restoreAllMocks();
});

const SEARCH = "\u0006";
const MOUSE_ON = "\u001B[?1002h";
const lines = (text: string) => text.split("\n");

function heldProcess() {
  let finish: () => void = () => {};
  const done = new Promise<number>((resolve) => {
    finish = () => resolve(0);
  });
  return { run: () => done, finish: () => finish() };
}

describe("a screen below 20x6", () => {
  it.each([
    [19, 30],
    [100, 5],
  ])("at %ix%i says so instead of the interface", async (columns, rows) => {
    const r = await app({ columns, rows });
    expect(plain(r).replace(/\s+/g, " ")).toContain("20×6");
    expect(plain(r)).not.toContain("Pending");
    r.resize(100, 30);
    await flush();
    expect(plain(r)).toContain("Pending");
  });
});

describe("handing the terminal over", () => {
  async function handedOver() {
    const held = heldProcess();
    const feature = testFeature();
    const r = await app({
      extensions: [feature.extension],
      runProcess: held.run,
    });
    await r.type("half typed");
    return { r, held };
  }

  it("keeps the draft and draws at the new size on the way back", async () => {
    const { r, held } = await handedOver();
    void r.screen.handOver(held.run);
    await realDelay(120);
    const written = r.terminal.written.length;
    r.terminal.columns = 60;
    r.terminal.rows = 20;
    r.controller.setPhase({
      name: "connected",
      url: TEST_URL,
      temporary: true,
    });
    await realDelay(60);
    expect(r.terminal.written.length).toBe(written);
    held.finish();
    await realDelay(60);
    await flush();
    expect(plain(r)).toContain("half typed");
    expect(lines(plain(r))).toHaveLength(20);
    expect(
      stripVTControlCharacters(r.terminal.written.slice(written)),
    ).toContain("half typed");
  });

  it("comes back when the program could not start", async () => {
    const r = await app();
    await expect(
      r.screen.handOver(() => Promise.reject(new Error("ENOENT"))),
    ).rejects.toThrow("ENOENT");
    expect(r.terminal.running).toBe(true);
    await r.type("still");
    expect(plain(r)).toContain("still");
  });

  it("lends it to one program at a time, the next starting when the one before ends", async () => {
    const r = await app();
    const first = heldProcess();
    const second = heldProcess();
    const events: string[] = [];
    const lend = (name: string, program: ReturnType<typeof heldProcess>) =>
      r.screen.handOver(async () => {
        events.push(`${name} starts, eta draws: ${r.terminal.running}`);
        await program.run();
        events.push(`${name} ends`);
      });
    const one = lend("first", first);
    const two = lend("second", second);
    await realDelay(20);
    expect(events).toEqual(["first starts, eta draws: false"]);
    first.finish();
    await realDelay(20);
    expect(events).toEqual([
      "first starts, eta draws: false",
      "first ends",
      "second starts, eta draws: false",
    ]);
    second.finish();
    await Promise.all([one, two]);
    expect(r.terminal.running).toBe(true);
  });

  it("goes on to the next program when the one before failed", async () => {
    const r = await app();
    const failed = r.screen.handOver(() => Promise.reject(new Error("ENOENT")));
    const next = r.screen.handOver(async () => "ran");
    await expect(failed).rejects.toThrow("ENOENT");
    expect(await next).toBe("ran");
    expect(r.terminal.running).toBe(true);
  });
});

describe("leaving the screen when that fails", () => {
  it("still pops the keyboard mode on the alternate screen, before leaving it", async () => {
    const r = await app();
    vi.spyOn(
      r.screen as unknown as { beforeTerminalStop: () => void },
      "beforeTerminalStop",
    ).mockImplementationOnce(() => {
      throw new Error("could not leave");
    });
    const mark = r.terminal.written.length;
    expect(() => r.screen.end()).toThrow("could not leave");
    const written = r.terminal.written.slice(mark);
    const keyboard = written.indexOf("\u001B[?2004l");
    const leave = written.indexOf("\u001B[?1049l");
    expect(keyboard).toBeGreaterThan(written.indexOf("\u001B[?1000l"));
    expect(written.indexOf("\u001B[?1000l")).toBeGreaterThanOrEqual(0);
    expect(leave).toBeGreaterThan(keyboard);
    expect(r.terminal.running).toBe(false);
  });
});

describe("the mouse", () => {
  it("is not reported when the setting is off", async () => {
    const r = await app({ config: testConfig({ mouse: false }) });
    expect(r.terminal.written).not.toContain(MOUSE_ON);
  });

  it("follows the setting as soon as it is reloaded", async () => {
    const feature = testFeature();
    const r = await app({
      extensions: [feature.extension],
      loadConfig: async () => loaded(testConfig({ mouse: false })),
    });
    expect(r.terminal.written).toContain(MOUSE_ON);
    await r.type("/grab");
    await r.press(KEYS.enter);
    const written = r.terminal.written.length;
    await feature.ctx().reloadConfig();
    await flush();
    const after = r.terminal.written.slice(written);
    expect(after).toContain("\u001B[?1000l");
    expect(after).not.toContain(MOUSE_ON);
  });

  it("leaves the keys with the view after a click on the input", async () => {
    const r = await app();
    await r.type("draft");
    const row = lines(plain(r)).findIndex((line) => line === "draft") + 1;
    await r.press(`\u001B[<0;2;${row}M`);
    await r.press(`\u001B[<0;2;${row}m`);
    await r.press(KEYS.escape);
    expect(plain(r)).not.toContain("draft");
  });
});

describe("a terminal that also reports a key let go", () => {
  const CTRL_C_DOWN = "\u001B[99;5u";
  const CTRL_C_UP = "\u001B[99;5:3u";

  it("counts each press of the quit key once", async () => {
    const r = await app();
    await r.press(CTRL_C_DOWN);
    await r.press(CTRL_C_UP);
    expect(r.quits()).toBe(0);
    expect(plain(r)).toContain("Ctrl+C again to quit");
    await r.press(CTRL_C_DOWN);
    expect(r.quits()).toBe(1);
  });
});

describe("the tab bar setting", () => {
  it("moves the bar to the top as soon as it is reloaded", async () => {
    const feature = testFeature();
    const config = testConfig();
    const r = await app({
      extensions: [feature.extension],
      loadConfig: async () => loaded({ ...config, layout: { tabBar: "top" } }),
    });
    expect(lines(plain(r)).at(-1)).toContain("Pending");
    await r.type("/grab");
    await r.press(KEYS.enter);
    await feature.ctx().reloadConfig();
    await flush();
    expect(lines(plain(r))[0]).toContain("Pending");
    expect(lines(plain(r)).at(-1)).not.toContain("Pending");
  });
});

describe("redraws", () => {
  it("draws a key at once", async () => {
    const r = await app();
    await r.type("a");
    const written = r.terminal.written.length;
    r.terminal.input("b");
    await new Promise<void>((resolve) => process.nextTick(resolve));
    expect(
      stripVTControlCharacters(r.terminal.written.slice(written)),
    ).toContain("b");
  });

  it("writes nothing while nothing moves", async () => {
    const r = await app();
    await realDelay(100);
    const written = r.terminal.written.length;
    await realDelay(300);
    expect(r.terminal.written.length).toBe(written);
  });

  it("are no more than 30 a second", async () => {
    const terminal = new FakeTerminal(80, 24);
    const screen = new TestScreen(terminal, false);
    open.push({ unmount: () => screen.end() });
    let renders = 0;
    screen.setLayoutRoot({
      render: () => [`frame ${(renders += 1)}`],
      invalidate: () => {},
    });
    screen.take();
    await realDelay(100);
    renders = 0;
    const until = Date.now() + 500;
    while (Date.now() < until) {
      TuiAltScreen.prototype.requestRender.call(screen);
      await realDelay(2);
    }
    expect(renders).toBeGreaterThan(3);
    expect(renders).toBeLessThanOrEqual(16);
  });
});

describe("pi-tui's search panel", () => {
  beforeEach(() => applyKeybindings(testConfig().keybindings));

  async function searching(phrases: { placeholder: string; none: string }) {
    const terminal = new FakeTerminal(80, 12);
    const screen = new TestScreen(terminal, true);
    open.push({ unmount: () => screen.end() });
    screen.delegate = {
      ...screen.delegate,
      searchPlaceholder: () => phrases.placeholder,
      noMatches: () => phrases.none,
    };
    const content = new VStack();
    content.addChild(
      new ScrollView({ render: () => ["alpha", "beta"], invalidate: () => {} }),
      { basis: 0, grow: 1 },
    );
    screen.setLayoutRoot(content);
    screen.take();
    screen.renderNow();
    const press = async (data: string) => {
      terminal.input(data);
      await flush();
    };
    await press(SEARCH);
    return {
      text: () => stripVTControlCharacters(screen.text()),
      press,
    };
  }

  it("still draws the two phrases eta translates", async () => {
    const terminal = new FakeTerminal(80, 12);
    const pi = new TuiAltScreen(terminal, true, undefined, { mouse: true });
    open.push({ unmount: () => pi.stop() });
    pi.setLayoutRoot(
      new ScrollView({ render: () => ["alpha"], invalidate: () => {} }),
    );
    pi.start();
    terminal.input(SEARCH);
    pi.renderNow();
    const text = () => stripVTControlCharacters(pi.getScreenLines().join("\n"));
    expect(text()).toContain("Find in transcript");
    for (const char of "zzz") terminal.input(char);
    pi.renderNow();
    expect(text()).toContain("No matches");
  });

  it("has them in the interface's language", async () => {
    const r = await searching({ placeholder: "在对话里查找", none: "无匹配" });
    expect(r.text()).toContain("在对话里查找");
    expect(r.text()).not.toContain("Find in transcript");
    for (const char of "zzz") await r.press(char);
    expect(r.text()).toContain("无匹配");
    expect(r.text()).not.toContain("No matches");
  });
});

describe("the pi-tui internals eta reaches into", () => {
  const made = () => new TestScreen(new FakeTerminal(), true);

  it.each(["mouseEnabled", "getRenderInterval", "closeSearch"])(
    "still has TuiAltScreen's %s",
    (name) => {
      const screen = new TuiAltScreen(new FakeTerminal(), true, undefined, {
        mouse: true,
      });
      expect(name in screen).toBe(true);
    },
  );

  it.each([
    "pastes",
    "pasteCounter",
    "historyIndex",
    "autocompleteList",
    "updateAutocomplete",
    "tryTriggerAutocomplete",
    "submitValue",
    "history",
    "historyDraft",
    "navigateHistory",
  ])("still has Editor's %s", (name) => {
    const editor = new Editor(made(), {
      borderColor: (text) => text,
      selectList: {
        selectedPrefix: (text) => text,
        selectedText: (text) => text,
        description: (text) => text,
        scrollInfo: (text) => text,
        noMatch: (text) => text,
      },
    });
    expect(name in editor).toBe(true);
  });

  it.each(["followingEnd", "currentScrollTop"])(
    "still has ScrollView's %s",
    (name) => {
      const scroll = new ScrollView({
        render: () => [],
        invalidate: () => {},
      });
      expect(name in scroll).toBe(true);
    },
  );
});

describe("a drag over the screen", () => {
  async function drag(write: () => boolean) {
    const r = await app();
    vi.spyOn(process.stdout, "write").mockImplementation(write);
    await r.press("\u001B[<0;1;1M");
    await r.press("\u001B[<32;6;1M");
    await r.press("\u001B[<0;6;1m");
    await realDelay(20);
    await flush();
    return r;
  }

  it("says Copied! once the text is out", async () => {
    const r = await drag(() => true);
    expect(plain(r)).toContain("Copied!");
  });

  it("does not say it copied when nothing took the text", async () => {
    const r = await drag(() => {
      throw new Error("EPIPE");
    });
    expect(plain(r)).not.toContain("Copied");
    expect(plain(r)).toContain("Could not copy to the clipboard");
  });
});

function pagedFeature() {
  let shell: ShellContext | undefined;

  class Page extends VStack implements View {
    constructor(ctx: ShellContext, name: string) {
      super();
      let drawn: string | undefined;
      const content = {
        render: () => [(drawn ??= ctx.styles.accent(`page ${name}`))],
        invalidate: () => {
          drawn = undefined;
        },
      };
      this.addChild(new ScrollView(content, { primary: true }), {
        basis: 0,
        grow: 1,
      });
    }

    dispose(): void {}
  }

  const extension: Extension = {
    id: "zz-paged",
    views: [
      {
        kind: "page",
        create: (tab, ctx) => new Page(ctx, tab.id),
        title: (tab) => constant(tab.id),
      },
    ],
    activate: (ctx) => {
      shell = ctx;
      return () => {};
    },
  };
  const ctx = () => {
    if (!shell) throw new Error("no shell");
    return shell;
  };
  return {
    extension,
    ctx,
    cover: () => ctx().openLayer(() => new Page(ctx(), "cover")),
  };
}

async function paged(options: AppOptions = {}) {
  const feature = pagedFeature();
  const r = await app({
    extensions: [feature.extension],
    state: {
      tabs: [
        { kind: "page", id: "one" },
        { kind: "page", id: "two" },
      ],
      activeTab: 0,
    },
    ...options,
  });
  return { r, ...feature };
}

describe("the search panel over a page", () => {
  const PANEL = "Find in transcript";

  it("keeps the keys that switch and close tabs", async () => {
    const { r } = await paged();
    await r.press(SEARCH);
    expect(plain(r)).toContain(PANEL);
    await r.press(KEYS.altRight);
    expect(plain(r)).toContain("page one");
    expect(plain(r)).not.toContain("page two");
  });

  it("goes away with the page it was searching", async () => {
    const { r, cover } = await paged();
    await r.press(SEARCH);
    cover();
    await flush();
    expect(plain(r)).toContain("page cover");
    expect(plain(r)).not.toContain(PANEL);
  });
});

describe("settings reloaded while eta runs", () => {
  const CTRL_G = "\u0007";

  it("moves the search key and redraws the pages in the new colours", async () => {
    const config = testConfig();
    const { r, ctx } = await paged({
      loadConfig: async () =>
        loaded({
          ...config,
          theme: { ...config.theme, accent: "magenta" },
          keybindings: {
            ...config.keybindings,
            "transcript.search": [
              { key: "g", ctrl: true, alt: false, shift: false },
            ],
          },
        }),
    });
    const line = () =>
      lines(r.lastFrame()).find((each) => each.includes("page one"));
    expect(line()).toContain("\u001B[36m");
    await ctx().reloadConfig();
    await flush();
    expect(line()).toContain("\u001B[35m");
    await r.press(SEARCH);
    expect(plain(r)).not.toContain("Find in transcript");
    await r.press(CTRL_G);
    expect(plain(r)).toContain("Find in transcript");
  });
});

describe("the screen shown while reconnecting", () => {
  it("stops counting the seconds once the connection is back", async () => {
    const counting = new Set<unknown>();
    const start = globalThis.setInterval;
    const stop = globalThis.clearInterval;
    vi.spyOn(globalThis, "setInterval").mockImplementation(((
      ...args: Parameters<typeof setInterval>
    ) => {
      const timer = start(...args);
      if (args[1] === 1_000) counting.add(timer);
      return timer;
    }) as typeof setInterval);
    vi.spyOn(globalThis, "clearInterval").mockImplementation((timer) => {
      counting.delete(timer);
      stop(timer);
    });
    const { r } = await paged();
    for (let round = 0; round < 3; round += 1) {
      r.controller.setPhase({
        name: "reconnecting",
        url: TEST_URL,
        temporary: false,
        since: Date.now(),
        hadConnection: false,
        stillRetryingEveryMs: undefined,
      });
      await flush();
      expect(counting.size).toBe(1);
      r.controller.setPhase({
        name: "connected",
        url: TEST_URL,
        temporary: false,
      });
      await flush();
      expect(counting.size).toBe(0);
    }
  });
});
