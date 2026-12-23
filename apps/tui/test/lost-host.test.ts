import type { TuiConfig } from "../src/config/types";
import type { ConnectionPhase } from "../src/connection/types";
import type { Extension, ShellContext } from "../src/extensions/types";
import { visibleWidth } from "@earendil-works/pi-tui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WireError } from "../src/connection/wire";
import { CONVERSATION_VIEW } from "../src/ext/conversation/kind";
import { LayerView } from "../src/ui/components/layer-view";
import { ID, rows, scriptedWire } from "./conversation/pane";
import { renderApp, TEST_URL } from "./ui-support/app";
import { testConfig } from "./ui-support/config";
import { fakeWire } from "./ui-support/fake-wire";
import { flush, KEYS, plain, realDelay } from "./ui-support/render";
import { testFeature } from "./ui-support/test-extension";

const open: { unmount: () => void }[] = [];
afterEach(() => {
  for (const r of open.splice(0)) r.unmount();
  vi.useRealTimers();
});

const PAGE_UP = "\u001B[5~";
const OPTIONS_KEY = "\u001Bh";
const READ_MS = 700;
const WORD_GAP_OVER_MS = 320;

const connected: ConnectionPhase = {
  name: "connected",
  url: TEST_URL,
  temporary: false,
};

function reconnecting(
  patch: Partial<Extract<ConnectionPhase, { name: "reconnecting" }>> = {},
): ConnectionPhase {
  return {
    name: "reconnecting",
    url: TEST_URL,
    temporary: false,
    since: Date.now(),
    hadConnection: true,
    stillRetryingEveryMs: undefined,
    ...patch,
  };
}

const later = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await flush();
};

async function app(
  options: {
    columns?: number;
    rows?: number;
    extensions?: Extension[];
    config?: TuiConfig;
  } = {},
) {
  vi.useFakeTimers({
    toFake: ["performance", "setTimeout", "clearTimeout"],
  });
  const scripted = scriptedWire(
    { messages: rows(1, 40) },
    {
      "conversations.stop": () => {
        throw new WireError("disconnected", "not connected");
      },
    },
  );
  const feature = testFeature();
  const r = await renderApp({
    columns: options.columns ?? 80,
    rows: options.rows ?? 24,
    extensions: [feature.extension, ...(options.extensions ?? [])],
    without: ["pending"],
    config: options.config,
    patch: { wire: scripted.wire },
    state: {
      tabs: [
        { kind: CONVERSATION_VIEW, id: ID },
        { kind: "chat", id: "notes" },
      ],
      activeTab: 0,
    },
  });
  open.push(r);
  const settle = async () => {
    await realDelay(20);
    await later(20);
  };
  await settle();
  const lines = () => plain(r).split("\n");
  const above = () => {
    const all = lines();
    return all[all.findIndex((line) => /^─+$/.test(line)) - 1]!.trimEnd();
  };
  const press = async (key: string) => {
    await r.press(key);
    await settle();
  };
  const go = async (phase: ConnectionPhase) => {
    scripted.status(phase.name === "connected" ? "open" : "reconnecting");
    r.controller.setPhase(phase);
    await settle();
  };
  const drop = () => go(reconnecting());
  const overdue = () => go(reconnecting({ stillRetryingEveryMs: 5_000 }));
  const back = () => go(connected);
  return {
    r,
    feature,
    scripted,
    lines,
    above,
    press,
    drop,
    overdue,
    back,
    go,
    settle,
  };
}

const sends = (calls: { op: string }[]) =>
  calls.filter((call) => call.op === "conversations.send");

describe("the connection drops", () => {
  it("leaves the conversation on screen, saying so on the line above the box", async () => {
    const a = await app();
    const before = a.lines();
    await a.drop();
    expect(a.above()).toBe("Connection lost, reconnecting");
    const after = a.lines();
    expect(after.slice(0, 5)).toEqual(before.slice(0, 5));
    expect(after.at(-1)).toContain("1:Release notes");
  });

  it("still scrolls, takes a draft and switches tabs", async () => {
    const a = await app();
    await a.drop();
    await a.press(PAGE_UP);
    expect(a.lines().join("\n")).not.toContain("line 40");
    await a.r.type("half a thought");
    expect(plain(a.r)).toContain("half a thought");
    await a.press(KEYS.altRight);
    expect(plain(a.r)).toContain("Chat view notes");
    expect(a.lines().at(-1)).toContain("Connection lost, reconnecting");
    await a.press(KEYS.altLeft);
    expect(plain(a.r)).toContain("half a thought");
  });

  it("keeps what Enter would send in the box, says why, and asks nothing", async () => {
    const a = await app();
    await a.drop();
    await a.r.type("ship it");
    await a.press(KEYS.enter);
    expect(plain(a.r)).toContain("ship it");
    expect(a.lines().at(-1)).toContain("Not sent: no connection");
    expect(sends(a.scripted.calls)).toEqual([]);
    await a.back();
    await a.press(KEYS.enter);
    expect(sends(a.scripted.calls)).toHaveLength(1);
  });

  it("says there is no connection to a command that asks the host", async () => {
    const a = await app();
    await a.drop();
    await a.r.type("/stop");
    await a.press(KEYS.enter);
    expect(a.lines().at(-1)).toContain("No connection to the host");
    await a.back();
    expect(a.above()).not.toContain("✗");
  });
});

describe("the grace period passes", () => {
  it("offers the three choices over the conversation, and says it is still retrying", async () => {
    const a = await app();
    await a.drop();
    await a.overdue();
    const text = plain(a.r);
    expect(text).toContain("Cannot connect");
    expect(text).toContain("Retrying every 5s");
    expect(text).toContain("1. Use a temporary host");
    expect(text).toContain("2. Change the address");
    expect(text).toContain("3. Quit");
  });

  it("closes them by itself when the host answers, on the screen as it was", async () => {
    const a = await app();
    await a.press(PAGE_UP);
    await a.r.type("draft");
    const before = a.lines();
    await a.drop();
    await a.overdue();
    await a.back();
    expect(a.lines()).toEqual(before);
  });

  it("closes on Esc, names the key that brings them back, and does not return by itself", async () => {
    const a = await app();
    await a.drop();
    await a.overdue();
    await later(READ_MS);
    await a.press(KEYS.escape);
    expect(plain(a.r)).not.toContain("Change the address");
    expect(a.above()).toBe("Connection lost, reconnecting · Alt+H options");
    await a.overdue();
    expect(plain(a.r)).not.toContain("Change the address");
    await a.press(OPTIONS_KEY);
    expect(plain(a.r)).toContain("Change the address");
  });

  it("offers them again for the next loss", async () => {
    const a = await app();
    await a.drop();
    await a.overdue();
    await later(READ_MS);
    await a.press(KEYS.escape);
    await a.back();
    await a.drop();
    await a.overdue();
    expect(plain(a.r)).toContain("Change the address");
  });

  it("does not let a key already on its way choose", async () => {
    const a = await app();
    await a.drop();
    await a.r.type("abc");
    a.r.controller.setPhase(reconnecting({ stillRetryingEveryMs: 5_000 }));
    await a.r.press(KEYS.enter);
    await a.r.press("1");
    await a.settle();
    expect(a.r.controller.calls).toEqual([]);
    expect(plain(a.r)).toContain("Change the address");
  });

  it("chooses once it has been readable", async () => {
    const a = await app();
    await a.drop();
    await a.overdue();
    await later(READ_MS);
    await a.press("1");
    await later(WORD_GAP_OVER_MS);
    expect(a.r.controller.calls).toEqual(["startTemporary persist=false"]);
  });

  it("does not take the address form from someone typing in it", async () => {
    const a = await app();
    await a.drop();
    await a.overdue();
    await later(READ_MS);
    await a.press("2");
    await later(WORD_GAP_OVER_MS);
    await a.r.type("9");
    await a.back();
    expect(plain(a.r)).toContain(`${TEST_URL}9`);
    expect(plain(a.r)).toContain("Connected again · Esc returns");
    await later(READ_MS);
    await a.press(KEYS.escape);
    expect(plain(a.r)).not.toContain("Host address");
    expect(plain(a.r)).toContain("line 40");
  });

  it("speaks Chinese, and fits forty columns by ten rows", async () => {
    const a = await app({
      columns: 40,
      rows: 10,
      config: { ...testConfig(), locale: "zh" },
    });
    await a.drop();
    await a.overdue();
    expect(plain(a.r)).toContain("无法连接");
    expect(plain(a.r)).toContain("改用临时 host");
    const framed = a.lines().filter((line) => line.startsWith("│"));
    expect(framed.length).toBeGreaterThan(0);
    for (const line of framed) expect(line.trimEnd()).toMatch(/│$/);
    for (const line of a.lines())
      expect(visibleWidth(line)).toBeLessThanOrEqual(40);
  });
});

describe("no connection was ever made", () => {
  const never = (stillRetryingEveryMs?: number): ConnectionPhase => ({
    name: "unreachable",
    url: TEST_URL,
    reason: "timeout",
    output: undefined,
    stillRetryingEveryMs,
  });

  it("covers the screen while the first attempts run", async () => {
    const r = await renderApp({
      phase: reconnecting({ hadConnection: false }),
      state: {
        tabs: [{ kind: CONVERSATION_VIEW, id: ID }],
        activeTab: 0,
      },
    });
    open.push(r);
    expect(plain(r)).toContain("Reconnecting");
  });

  it("says on the full screen that it goes on retrying", async () => {
    const r = await renderApp({ phase: never(5_000) });
    open.push(r);
    expect(plain(r)).toContain("Retrying every 5s");
    expect(plain(r)).toContain("Use a temporary host");
  });

  it("goes in once the host answers, but not from under a typed address", async () => {
    const r = await renderApp({
      phase: never(5_000),
      patch: { wire: fakeWire() },
    });
    open.push(r);
    await r.press("2");
    await r.type("7");
    r.controller.setPhase(connected);
    await flush();
    expect(plain(r)).toContain(`${TEST_URL}7`);
    expect(plain(r)).toContain("Connected again · Esc returns");
    await r.press(KEYS.escape);
    expect(plain(r)).not.toContain("Host address");
    expect(plain(r)).toContain("/help");
  });
});

describe("moving among the three choices", () => {
  async function offered(options: { columns?: number; rows?: number } = {}) {
    const a = await app(options);
    const temporary = vi
      .spyOn(a.r.controller, "startTemporary")
      .mockResolvedValue(undefined);
    await a.drop();
    await a.overdue();
    await later(READ_MS);
    const marked = () =>
      a
        .lines()
        .find((line) => line.includes("› "))
        ?.replace(/│/g, "")
        .trim();
    return { ...a, temporary, marked };
  }

  it.each([
    ["the arrows", KEYS.down, KEYS.up],
    ["j and k", "j", "k"],
  ])("moves the mark with %s", async (_name, down, up) => {
    const a = await offered();
    expect(a.marked()).toBe("› 1. Use a temporary host");
    await a.press(down);
    expect(a.marked()).toBe("› 2. Change the address");
    await a.press(down);
    expect(a.marked()).toBe("› 3. Quit");
    await a.press(up);
    expect(a.marked()).toBe("› 2. Change the address");
  });

  it("chooses the marked one with Enter, not the first", async () => {
    const a = await offered();
    await a.press(KEYS.down);
    await a.press(KEYS.enter);
    expect(a.temporary).not.toHaveBeenCalled();
    expect(plain(a.r)).toContain("Host address");
  });

  it("types j and k into the address and the token", async () => {
    const a = await offered();
    await a.press(KEYS.down);
    await a.press(KEYS.enter);
    await a.r.type("jk");
    expect(plain(a.r)).toContain(`${TEST_URL}jk`);
    await a.press(KEYS.tab);
    await a.r.type("jk");
    expect(plain(a.r)).toContain("Token: **");
  });

  it("keeps every line inside the frame in forty columns", async () => {
    const a = await offered({ columns: 40, rows: 10 });
    const framed = a.lines().filter((line) => line.startsWith("│"));
    expect(framed.length).toBeGreaterThan(0);
    for (const line of framed) expect(line.trimEnd()).toMatch(/│$/);
  });

  it("brings the marked choice into a short terminal", async () => {
    const a = await offered({ columns: 40, rows: 10 });
    await a.press(KEYS.down);
    await a.press(KEYS.down);
    expect(a.marked()).toBe("› 3. Quit");
  });
});

describe("a digit on the three choices", () => {
  async function offered() {
    const a = await app();
    const temporary = vi
      .spyOn(a.r.controller, "startTemporary")
      .mockResolvedValue(undefined);
    await a.drop();
    await a.overdue();
    await later(READ_MS);
    return { ...a, temporary };
  }

  it("acts after a short wait, saying it was received", async () => {
    const a = await offered();
    await a.r.press("1");
    await flush();
    expect(a.temporary).not.toHaveBeenCalled();
    await later(30);
    expect(plain(a.r)).toContain("1 received");
    await later(WORD_GAP_OVER_MS);
    expect(a.temporary).toHaveBeenCalledTimes(1);
  });

  it("does nothing when it was the start of what was being typed, and says so", async () => {
    const a = await offered();
    await a.r.press("1");
    await a.r.type(" more reviewer");
    await later(WORD_GAP_OVER_MS);
    await a.settle();
    expect(a.temporary).not.toHaveBeenCalled();
    expect(plain(a.r)).not.toContain("1 received");
    expect(plain(a.r)).toContain("Change the address");
    expect(plain(a.r)).toContain("Not chosen: you typed on after 1");
  });

  it("is dropped by a key that moves away", async () => {
    const a = await offered();
    await a.r.press("1");
    await a.press(KEYS.down);
    await later(WORD_GAP_OVER_MS);
    expect(a.temporary).not.toHaveBeenCalled();
    expect(plain(a.r)).toContain("› 2. Change the address");
  });

  it("is taken at once by an Enter that follows it", async () => {
    const a = await offered();
    await a.r.press("1");
    await a.r.press(KEYS.enter);
    await flush();
    expect(a.temporary).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the host answers during the wait", async () => {
    const a = await offered();
    await a.r.press("1");
    await a.back();
    await later(WORD_GAP_OVER_MS);
    expect(a.temporary).not.toHaveBeenCalled();
    expect(plain(a.r)).not.toContain("Change the address");
  });
});

describe("the choices brought back by their key", () => {
  it.each([
    ["Enter", KEYS.enter],
    ["a digit", "1"],
  ])("take no %s that comes before they can be read", async (_name, key) => {
    const a = await app();
    const temporary = vi
      .spyOn(a.r.controller, "startTemporary")
      .mockResolvedValue(undefined);
    await a.drop();
    await a.overdue();
    await later(READ_MS);
    await a.press(KEYS.escape);
    await later(READ_MS);
    await a.r.press(OPTIONS_KEY);
    await a.r.press(key);
    await later(WORD_GAP_OVER_MS);
    expect(temporary).not.toHaveBeenCalled();
    expect(plain(a.r)).toContain("Change the address");
  });
});

describe("the line at the bottom about the lost connection", () => {
  const LOST = "Connection lost, reconnecting";
  const bottom = (a: Awaited<ReturnType<typeof app>>) => a.lines().at(-1);

  it("is left unsaid while the options are in front", async () => {
    const a = await app();
    await a.drop();
    await a.overdue();
    expect(plain(a.r)).toContain("Cannot connect");
    expect(bottom(a)).not.toContain(LOST);
    await later(READ_MS);
    await a.press(KEYS.down);
    await a.press(KEYS.enter);
    expect(plain(a.r)).toContain("Host address");
    expect(bottom(a)).not.toContain(LOST);
  });

  it("is said again under another layer that covers them", async () => {
    let shell: ShellContext | undefined;
    const a = await app({
      extensions: [
        {
          id: "zz-shell",
          activate: (ctx) => {
            shell = ctx;
            return () => {};
          },
        },
      ],
    });
    await a.drop();
    await a.overdue();
    shell!.openLayer(
      () =>
        new LayerView(shell!, {
          title: () => "Another",
          footer: () => "",
          body: () => [],
        }),
    );
    await a.settle();
    expect(plain(a.r)).toContain("Another");
    expect(bottom(a)).toContain(LOST);
  });
});
