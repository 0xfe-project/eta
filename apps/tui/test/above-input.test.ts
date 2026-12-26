import type {
  Extension,
  NoticeTone,
  ShellContext,
} from "../src/extensions/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WireError } from "../src/connection/wire";
import { CONVERSATION_VIEW } from "../src/ext/conversation/kind";
import { ID, reply, row, rows, scriptedWire } from "./conversation/pane";
import { renderApp } from "./ui-support/app";
import { testConfig } from "./ui-support/config";
import { flush, KEYS, plain, realDelay } from "./ui-support/render";
import { testFeature } from "./ui-support/test-extension";

const open: { unmount: () => void }[] = [];
afterEach(() => {
  for (const r of open.splice(0)) r.unmount();
  vi.useRealTimers();
});

const REFUSED = "this conversation is archived";
const NOT_SENT = `✗ Not sent: ${REFUSED}`;
const PAGE_UP = "\u001B[5~";

interface Deferred {
  promise: Promise<unknown>;
  refuse: (message?: string) => void;
  accept: () => void;
}

function deferred(): Deferred {
  let refuse!: Deferred["refuse"];
  let accept!: Deferred["accept"];
  const promise = new Promise((resolve, reject) => {
    refuse = (message = REFUSED) => reject(new WireError("server", message));
    accept = () => resolve({ message: { seq: 99 } });
  });
  return { promise, refuse, accept };
}

interface Options {
  columns?: number;
  rows?: number;
  locale?: "zh";
  tabs?: "conversation" | "none";
}

async function app(options: Options = {}) {
  const sends: Deferred[] = [];
  const stops: Deferred[] = [];
  const later = (list: Deferred[]) => () => {
    const call = deferred();
    list.push(call);
    return call.promise;
  };
  const scripted = scriptedWire(
    { messages: rows(1, 30) },
    {
      "conversations.send": later(sends),
      "conversations.stop": later(stops),
    },
  );
  const feature = testFeature();
  let shell: ShellContext | undefined;
  const raw: Extension = {
    id: "zz-shell",
    activate: (ctx) => {
      shell = ctx;
      return () => {};
    },
  };
  const r = await renderApp({
    columns: options.columns ?? 80,
    rows: options.rows ?? 24,
    config: testConfig(options.locale ? { locale: options.locale } : {}),
    extensions: [feature.extension, raw],
    without: ["pending"],
    patch: { wire: scripted.wire },
    state:
      options.tabs === "none"
        ? { tabs: [], activeTab: undefined }
        : {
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
    await flush();
  };
  await settle();
  const lines = () => plain(r).split("\n");
  const above = () => {
    const all = lines();
    return all[all.findIndex((line) => /^─+$/.test(line)) - 1]!.trimEnd();
  };
  const bar = () => lines().at(-1)!;
  const send = async (text: string) => {
    await r.type(text);
    await r.press(KEYS.enter);
    await settle();
  };
  const context = () => shell!;
  const say = async (text: string, tone: NoticeTone = "info") => {
    context().notify(text, tone);
    await settle();
  };
  const press = async (key: string) => {
    await r.press(key);
    await settle();
  };
  return {
    r,
    feature,
    scripted,
    sends,
    stops,
    lines,
    above,
    bar,
    send,
    context,
    say,
    press,
    settle,
  };
}

async function refusedSend() {
  const a = await app();
  await a.send("ship it");
  a.sends[0]!.refuse();
  await a.settle();
  return a;
}

describe("an error in a conversation", () => {
  it("stands on the line above the input box, not on the tab line", async () => {
    const a = await refusedSend();
    expect(a.above()).toBe(NOT_SENT);
    expect(a.bar()).not.toContain(REFUSED);
    expect(a.lines().join("\n")).toContain("ship it");
  });

  it("is not covered by a receipt, and covers none", async () => {
    const a = await refusedSend();
    await a.say("Copied");
    expect(a.above()).toBe(NOT_SENT);
    expect(a.bar()).toContain("Copied");
  });

  it("gives way to a later error", async () => {
    const a = await refusedSend();
    await a.say("could not copy", "error");
    expect(a.above()).toBe("✗ could not copy");
  });

  it("stays past the time a notice leaves", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
    const a = await app();
    await a.say("could not copy", "error");
    await a.say("Copied");
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(a.above()).toBe("✗ could not copy");
    expect(a.bar()).not.toContain("Copied");
  });

  it("stays while the view is only scrolled and replies arrive", async () => {
    const a = await refusedSend();
    await a.press(PAGE_UP);
    a.scripted.push(rows(1, 31));
    await a.settle();
    expect(a.above()).toContain(NOT_SENT);
    expect(a.above()).toContain("Ctrl+End bottom");
  });

  it("leaves when the text in the box changes", async () => {
    const a = await refusedSend();
    await a.press(KEYS.left);
    expect(a.above()).toBe(NOT_SENT);
    await a.press("!");
    expect(a.above()).not.toContain(REFUSED);
  });

  it("leaves at the next submit", async () => {
    const a = await refusedSend();
    await a.press(KEYS.enter);
    expect(a.sends).toHaveLength(2);
    expect(a.above()).not.toContain(REFUSED);
  });

  it("keeps the error a submit itself raises", async () => {
    const a = await app();
    await a.say("could not copy", "error");
    await a.send("/open nowhere");
    expect(a.above()).toContain("✗ ");
    expect(a.above()).toContain("nowhere");
  });

  it("belongs to its conversation: told in passing elsewhere, and there on return", async () => {
    const a = await app();
    await a.send("ship it");
    await a.press(KEYS.altRight);
    a.sends[0]!.refuse();
    await a.settle();
    expect(a.bar()).toContain(`failed: Not sent: ${REFUSED}`);
    expect(a.bar()).not.toContain("✗");
    await a.press(KEYS.altLeft);
    expect(a.above()).toBe(NOT_SENT);
  });

  it("names it when its tab was closed before the failure arrived", async () => {
    const a = await app();
    await a.send("ship it");
    await a.press(KEYS.ctrlW);
    a.sends[0]!.refuse();
    await a.settle();
    expect(a.bar()).toContain(`Release notes failed: Not sent: ${REFUSED}`);
  });

  it("keeps its own error when another tab raises one", async () => {
    const a = await refusedSend();
    await a.press(KEYS.altRight);
    await a.say("the notes broke", "error");
    expect(a.bar()).toContain("✗ the notes broke");
    await a.press(KEYS.altLeft);
    expect(a.above()).toBe(NOT_SENT);
    expect(a.bar()).not.toContain("the notes broke");
  });

  it("takes its line on a screen too short to keep one empty", async () => {
    const a = await app({ rows: 10 });
    await a.say("could not copy", "error");
    expect(a.above()).toBe("✗ could not copy");
  });

  it("speaks Chinese with the rest of the interface", async () => {
    const a = await app({ locale: "zh" });
    await a.send("ship it");
    a.sends[0]!.refuse();
    await a.settle();
    expect(a.above()).toBe(`✗ 没发出去：${REFUSED}`);
  });

  it("is what a command run from the conversation raises, however late", async () => {
    const a = await app();
    await a.send("/stop");
    await a.press(KEYS.altRight);
    a.stops[0]!.refuse("nothing to stop");
    await a.settle();
    expect(a.bar()).toContain("nothing to stop");
    await a.press(KEYS.altLeft);
    expect(a.above()).toContain("✗ ");
    expect(a.above()).toContain("nothing to stop");
  });
});

describe("an error where there is no such line", () => {
  it("holds the notice position on the home screen against receipts", async () => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
    const a = await app({ tabs: "none" });
    await a.say("could not copy", "error");
    await a.say("Copied");
    await vi.advanceTimersByTimeAsync(60_000);
    await flush();
    expect(a.bar()).toContain("✗ could not copy");
    await a.press("h");
    expect(a.bar()).not.toContain("could not copy");
  });

  it("goes to the tab line while a layer covers the conversation, and with it", async () => {
    const a = await app();
    await a.send("/layer one");
    await a.say("the layer broke", "error");
    await a.say("Copied");
    expect(a.bar()).toContain("✗ the layer broke");
    a.feature.layers[0]!.close();
    await a.settle();
    expect(a.bar()).not.toContain("the layer broke");
    expect(a.lines().join("\n")).not.toContain("the layer broke");
  });

  it("outlives a layer that raises it and closes at once", async () => {
    const a = await app();
    await a.send("/layer one");
    a.context().notify("could not apply", "error");
    a.feature.layers[0]!.close();
    await a.settle();
    expect(a.above()).toBe("✗ could not apply");
  });

  it("leaves when the user switches away", async () => {
    const a = await app();
    await a.press(KEYS.altRight);
    await a.say("the notes broke", "error");
    await a.press(KEYS.altLeft);
    await a.press(KEYS.altRight);
    expect(a.bar()).not.toContain("the notes broke");
  });
});

describe("what is under way", () => {
  const fake = () =>
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await flush();
  };

  it("is written only once it has taken 150 ms, and leaves with the answer", async () => {
    fake();
    const a = await app();
    await a.send("ship it");
    await advance(100);
    expect(a.above()).not.toContain("Sending");
    await advance(60);
    expect(a.above()).toBe("Sending…");
    a.sends[0]!.accept();
    await a.settle();
    expect(a.above()).not.toContain("Sending");
  });

  it("says a stop is on its way", async () => {
    fake();
    const a = await app();
    a.scripted.push([...rows(1, 30), reply(31, "a1", { status: "working" })]);
    await a.settle();
    await a.send("/stop");
    await advance(200);
    expect(a.above()).toBe("Stopping…");
  });

  it("is taken from anywhere without the line knowing who asks", async () => {
    fake();
    const a = await app();
    const ctx = a.context();
    const first = ctx.underway("Copying the files…");
    const second = ctx.underway("Saving…");
    await advance(200);
    expect(a.above()).toBe("Saving…");
    second();
    await a.settle();
    expect(a.above()).toBe("Copying the files…");
    first();
    first();
    await a.settle();
    expect(a.above()).toBe("");
  });

  it("yields to an error", async () => {
    fake();
    const a = await app();
    const ctx = a.context();
    ctx.underway("Saving…");
    await a.say("could not copy", "error");
    await advance(200);
    expect(a.above()).toBe("✗ could not copy");
  });

  it("goes to the tab line on the home screen", async () => {
    fake();
    const a = await app({ tabs: "none" });
    const ctx = a.context();
    const done = ctx.underway("Creating…");
    await advance(200);
    expect(a.bar()).toContain("Creating…");
    done();
    await a.settle();
    expect(a.bar()).not.toContain("Creating…");
  });
});

describe("room on the line", () => {
  it("drops the hint before it cuts what stands on the left, and folds an error", async () => {
    const a = await app({ columns: 40 });
    await a.press(PAGE_UP);
    expect(a.above()).toContain("Ctrl+End bottom");
    await a.say("the disk is nearly full now", "error");
    expect(a.above()).toBe("✗ the disk is nearly full now");
    await a.say("could not save: the disk is full and more words", "error");
    expect(a.lines().join("\n")).toContain(
      "✗ could not save: the disk is full",
    );
    expect(a.above()).toContain("more words");
  });
});

describe("what is under way has visibly happened before its answer", () => {
  const fake = () =>
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"],
    });
  const advance = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    await flush();
  };
  const clientId = (calls: { op: string; args: Record<string, unknown> }[]) =>
    calls.find((call) => call.op === "conversations.send")!.args
      .clientId as string;

  it.each([["rows"], ["held"]])(
    "stops saying Sending once the message is among the %s",
    async (where) => {
      fake();
      const a = await app();
      await a.send("ship it");
      await advance(200);
      expect(a.above()).toBe("Sending…");
      const arrived = row(31, {
        id: clientId(a.scripted.calls),
        text: "ship it",
      });
      if (where === "rows") a.scripted.push([...rows(1, 30), arrived]);
      else a.scripted.push(rows(1, 30), [{ ...arrived, status: "queued" }]);
      await a.settle();
      await advance(100);
      expect(a.above()).not.toContain("Sending");
    },
  );

  it("writes nothing when the message arrives within 150 ms", async () => {
    fake();
    const a = await app();
    await a.send("ship it");
    a.scripted.push([
      ...rows(1, 30),
      row(31, { id: clientId(a.scripted.calls), text: "ship it" }),
    ]);
    await advance(400);
    expect(a.above()).not.toContain("Sending");
  });

  it("stops saying Stopping once nothing is replying", async () => {
    fake();
    const a = await app();
    a.scripted.push([...rows(1, 30), reply(31, "a1", { status: "working" })]);
    await a.settle();
    await a.press(KEYS.escape);
    await advance(200);
    expect(a.above()).toBe("Stopping…");
    a.scripted.push([
      ...rows(1, 30),
      reply(31, "a1", { status: "stopped", revision: 2 }),
    ]);
    await a.settle();
    await advance(100);
    expect(a.above()).not.toContain("Stopping");
  });
});
