import { afterEach, describe, expect, it, vi } from "vitest";
import { loaded, testConfig } from "../ui-support/config";
import { flush, KEYS, plain } from "../ui-support/render";
import {
  attention,
  bellsIn,
  FOCUS_IN,
  FOCUS_OUT,
  noticesIn,
  question,
  summary,
} from "./world";

const list = (...rows: ReturnType<typeof summary>[]) => ({
  conversations: { list: rows },
});
const inbox = (...ids: string[]) => ({
  inbox: { list: ids.map((id) => question(id)) },
});

const idle = {
  ...list(summary("c1", "Plans"), summary("c2", "Bugs")),
  ...inbox(),
};

async function watching(
  notify: "off" | "bell" | "desktop",
  focus: "unknown" | "focused" | "blurred" = "blurred",
  open = ["c1"],
) {
  const t = await attention({ sections: idle, open, notify });
  if (focus !== "unknown")
    await t.input(focus === "focused" ? FOCUS_IN : FOCUS_OUT);
  t.mark();
  return {
    ...t,
    bells: () => bellsIn(t.since()),
    notices: () => noticesIn(t.since()),
  };
}

describe("notify", () => {
  it.each([
    ["off", "blurred", 0, 0],
    ["off", "unknown", 0, 0],
    ["off", "focused", 0, 0],
    ["bell", "blurred", 1, 0],
    ["bell", "unknown", 1, 0],
    ["bell", "focused", 0, 0],
    ["desktop", "blurred", 0, 1],
    ["desktop", "unknown", 0, 0],
    ["desktop", "focused", 0, 0],
  ] as const)(
    "%s with the terminal %s rings %i and sends %i",
    async (mode, focus, bells, notices) => {
      const t = await watching(mode, focus);
      await t.push(inbox("q1"));
      expect(t.bells()).toBe(bells);
      expect(t.notices()).toHaveLength(notices);
    },
  );

  it("says what waits in the desktop notification", async () => {
    const t = await watching("desktop");
    await t.push({ inbox: { list: [question("q1", "Which colour?")] } });
    expect(t.notices()[0]).toMatch(/^eta: waiting for you: .*Which colour\?/);
  });

  it("sends outside text as one short line without control characters", async () => {
    const t = await watching("desktop");
    await t.push({
      inbox: {
        list: [
          question("q1", `a\tb\u0007\u001B]52;c;eA==\u0007 ${"x".repeat(500)}`),
        ],
      },
    });
    const sent = t.since();
    expect(sent).not.toContain("\u001B]52;");
    const [notice = ""] = t.notices();
    expect(notice).not.toMatch(/\p{Cc}/u);
    expect(notice.length).toBeLessThanOrEqual(100);
  });

  it("wraps the desktop notification for tmux", async () => {
    vi.stubEnv("TMUX", "/tmp/tmux,1,0");
    const t = await watching("desktop");
    await t.push(inbox("q1"));
    vi.unstubAllEnvs();
    expect(t.since()).toContain("\u001BPtmux;\u001B\u001B]9;eta: ");
    expect(t.since()).toContain("\u0007\u001B\\");
  });

  it("rings once for one thing, however often the host says it again", async () => {
    const t = await watching("bell");
    await t.push(inbox("q1"));
    await t.push(inbox("q1"));
    await t.push({ ...inbox("q1"), ...list(summary("c1", "Plans")) });
    expect(t.bells()).toBe(1);
    await t.push(inbox("q1", "q2"));
    expect(t.bells()).toBe(2);
  });

  it("rings once when several things appear together", async () => {
    const t = await watching("bell");
    await t.push(inbox("q1", "q2", "q3"));
    expect(t.bells()).toBe(1);
  });

  it("rings once when a question shows both in the inbox and on the member", async () => {
    const t = await watching("bell");
    await t.push(list(summary("c1", "Plans", { ada: "working" })));
    await t.push(inbox("q1"));
    await t.push(list(summary("c1", "Plans", { ada: "waiting_for_input" })));
    expect(t.bells()).toBe(1);
  });

  it("does not ring for what was already there at the start", async () => {
    const t = await attention({
      sections: { ...idle, ...inbox("q1") },
      notify: "bell",
    });
    expect(bellsIn(t.r.terminal.written)).toBe(0);
  });

  it("does not ring for a list that arrives after the start", async () => {
    const t = await watching("bell");
    await t.push({
      routines: {
        list: [{ id: "r1", name: "Daily", unseenFailures: 1, runs: [] }],
      },
    });
    expect(t.bells()).toBe(0);
  });

  it("does not ring for what appeared while disconnected", async () => {
    const t = await watching("bell");
    await t.push(list(summary("c1", "Plans", { ada: "working" })));
    await t.drop();
    await t.greet({ ...inbox("q1"), ...list(summary("c1", "Plans")) });
    expect(t.bells()).toBe(0);
    await t.push(inbox("q1", "q2"));
    expect(t.bells()).toBe(1);
  });

  it("waits for a list that is still the old one after reconnecting", async () => {
    const t = await watching("bell");
    await t.push({ tasks: { list: [], drafts: [] } });
    await t.drop();
    await t.greet(inbox());
    await t.push({
      tasks: {
        list: [{ id: "t1", status: "blocked", number: 1, updatedAt: 1 }],
        drafts: [],
      },
    });
    expect(t.bells()).toBe(0);
  });

  it("rings when a reply ends in an open conversation, the active one or not", async () => {
    const t = await watching("desktop", "blurred", ["c1", "c2"]);
    await t.push(
      list(summary("c1", "Plans"), summary("c2", "Bugs", { ada: "working" })),
    );
    expect(t.notices()).toHaveLength(0);
    await t.push(list(summary("c1", "Plans"), summary("c2", "Bugs")));
    expect(t.notices()).toEqual(["eta: reply finished in Bugs"]);
  });

  it("does not ring for a reply in a conversation that is not open", async () => {
    const t = await watching("bell");
    await t.push(
      list(summary("c1", "Plans"), summary("c2", "Bugs", { ada: "working" })),
    );
    await t.push(list(summary("c1", "Plans"), summary("c2", "Bugs")));
    expect(t.bells()).toBe(0);
  });

  it("does not take a question, a queued turn or a removed member for the end of a reply", async () => {
    const t = await watching("bell");
    for (const status of [
      "queued",
      "working",
      "waiting_for_input",
      "working",
      "stopping",
    ] as const)
      await t.push(list(summary("c1", "Plans", { ada: status })));
    await t.push(list(summary("c1", "Plans", {})));
    expect(t.bells()).toBe(0);
  });

  it("follows the conversation's own target when the list leaves it out", async () => {
    const members = (status: "working" | "idle") => ({
      "conversations.cap": {
        info: { id: "cap", name: "Captain", kind: "captain" },
        members: [{ agentId: "ada", status, sessionId: null }],
      },
    });
    const t = await watching("bell", "blurred", ["cap"]);
    await t.push(members("working"));
    await t.push(members("idle"));
    expect(t.bells()).toBe(1);
  });

  it("applies what /config changes without a restart", async () => {
    let notify: "off" | "bell" = "off";
    const t = await attention({
      sections: idle,
      open: ["c1"],
      active: undefined,
      app: {
        loadConfig: async () => loaded(testConfig({ notify })),
        env: { EDITOR: "vi" },
      },
    });
    await t.input(FOCUS_OUT);
    await t.push(inbox("q1"));
    expect(bellsIn(t.r.terminal.written)).toBe(0);
    notify = "bell";
    await t.r.type("/config");
    await t.r.press(KEYS.enter);
    await flush();
    expect(t.r.launches).toHaveLength(1);
    await t.input(FOCUS_OUT);
    t.mark();
    await t.push(inbox("q1", "q2"));
    expect(bellsIn(t.since())).toBe(1);
  });
});

describe("someone typing at the terminal", () => {
  const MOUSE_MOVE = "\u001B[<35;10;5M";
  const later = (ms: number) => {
    const real = performance.now.bind(performance);
    vi.spyOn(performance, "now").mockImplementation(() => real() + ms);
  };
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is not rung by a terminal that has never reported focus, just after a key", async () => {
    const t = await watching("bell", "unknown");
    await t.r.type("hello");
    later(9_000);
    await t.push(inbox("q1"));
    expect(t.bells()).toBe(0);
  });

  it("is rung by such a terminal once no key has come for ten seconds", async () => {
    const t = await watching("bell", "unknown");
    await t.r.type("hello");
    later(10_500);
    await t.push(inbox("q1"));
    expect(t.bells()).toBe(1);
  });

  it.each(["bell", "desktop"] as const)(
    "counts as in front for %s until focus is reported lost again",
    async (mode) => {
      const t = await watching(mode, "blurred");
      await t.r.type("x");
      later(60_000);
      await t.push(inbox("q1"));
      expect([t.bells(), t.notices().length]).toEqual([0, 0]);
      await t.input(FOCUS_OUT);
      await t.push(inbox("q1", "q2"));
      expect(t.bells() + t.notices().length).toBe(1);
    },
  );

  it.each(["unknown", "blurred"] as const)(
    "is not what a moving mouse means, with focus %s",
    async (focus) => {
      const t = await watching("bell", focus);
      await t.input(MOUSE_MOVE);
      await t.push(inbox("q1"));
      expect(t.bells()).toBe(1);
    },
  );
});

describe("focus reports", () => {
  const MOUSE_OFF = { mouse: false };
  const ENABLE = "\u001B[?1004h";
  const DISABLE = "\u001B[?1004l";

  it("are asked for when notify is on and the mouse is off, and given up on leaving", async () => {
    const t = await attention({ notify: "bell", config: MOUSE_OFF });
    expect(t.r.terminal.written).toContain(ENABLE);
    t.mark();
    t.r.screen.end();
    expect(t.since()).toContain(DISABLE);
  });

  it("are not asked for when both notify and the mouse are off", async () => {
    const t = await attention({ config: MOUSE_OFF });
    expect(t.r.terminal.written).not.toContain(ENABLE);
  });

  it("are asked for again after another program had the terminal", async () => {
    const t = await attention({ notify: "desktop", config: MOUSE_OFF });
    t.mark();
    await t.r.screen.handOver(async () => {
      expect(t.since()).toContain(DISABLE);
      t.mark();
    });
    expect(t.since()).toContain(ENABLE);
  });

  it.each([
    ["whole", [FOCUS_IN, FOCUS_OUT]],
    ["split after the bracket", ["\u001B[", "I", "\u001B[", "O"]],
    ["split after the escape", ["\u001B", "[I", "\u001B", "[O"]],
    ["read together with typing", [`a${FOCUS_IN}b${FOCUS_OUT}`]],
  ])("are not typed, %s", async (_case, pieces) => {
    const t = await attention({ sections: idle, open: ["c1"], notify: "bell" });
    const seen: string[] = [];
    t.r.screen.addInputListener((data) => {
      seen.push(data);
      return undefined;
    });
    for (const piece of pieces) await t.input(piece);
    expect(plain(t.r)).not.toMatch(/\[[IO]/);
    expect(seen.filter((data) => data !== "a" && data !== "b")).toEqual([]);
    t.mark();
    await t.push(inbox("q1"));
    expect(bellsIn(t.since())).toBe(1);
  });

  it("are heard behind the reconnecting cover", async () => {
    const t = await attention({ sections: idle, notify: "bell" });
    await t.input(FOCUS_OUT);
    t.r.controller.setPhase({
      name: "reconnecting",
      url: "http://127.0.0.1:9",
      temporary: false,
      since: Date.now(),
      hadConnection: true,
      stillRetryingEveryMs: undefined,
    });
    await t.input(FOCUS_IN);
    t.r.controller.setPhase({
      name: "connected",
      url: "http://127.0.0.1:9",
      temporary: false,
    });
    await flush();
    t.mark();
    await t.push(inbox("q1"));
    expect(bellsIn(t.since())).toBe(0);
  });

  it("do not stand for the quit key or end the wait for its second press", async () => {
    const t = await attention();
    await t.input(KEYS.ctrlC);
    await t.input(FOCUS_OUT);
    await t.input(KEYS.ctrlC);
    expect(t.r.quits()).toBe(1);
  });
});
