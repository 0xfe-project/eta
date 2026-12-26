import type { PaneOptions } from "./pane";
import { describe, expect, it } from "vitest";
import { KEYS } from "../ui-support/render";
import { pane, rows } from "./pane";

const PAGE_UP = "\u001B[5~";
const TAB = "\t";

async function filled(options: Partial<PaneOptions> = {}) {
  const p = await pane({ messages: rows(1, 40), ...options });
  const settle = async () => {
    await p.settle();
    await p.settle();
  };
  const press = async (...keys: string[]) => {
    for (const key of keys) await p.press(key);
    await settle();
  };
  const transcript = () => {
    const lines = p.lines();
    const rule = lines.findIndex((line) => /^─+$/.test(line));
    return lines.slice(0, Math.max(0, rule - 1));
  };
  return { ...p, press, settle, transcript };
}

type Filled = Awaited<ReturnType<typeof filled>>;

describe("sending while reading further up", () => {
  const bottom = async (p: Filled) => {
    await p.settle();
    expect(p.transcript().join("\n")).toContain("line 40");
  };

  it("goes back to the bottom at once", async () => {
    const p = await filled();
    await p.press(PAGE_UP, PAGE_UP);
    expect(p.transcript().join("\n")).not.toContain("line 40");
    await p.press("h", "i", KEYS.enter);
    await bottom(p);
    expect(p.lines().join("\n")).not.toContain("Ctrl+End");
  });

  it("does so for a steer too", async () => {
    const p = await filled({
      messages: [
        ...rows(1, 40).slice(0, -1),
        {
          ...rows(40, 40)[0]!,
          author: "agent",
          agentId: "a1",
          status: "working",
          text: "line 40",
        },
      ],
      members: [
        {
          agentId: "a1",
          sessionId: "s1",
          lastSeq: 0,
          status: "working",
        },
      ],
    });
    await p.press(PAGE_UP, PAGE_UP);
    await p.press("h", "i", TAB);
    expect(p.transcript().join("\n")).toContain("Replying");
  });

  it("stays put when there is no connection to send on", async () => {
    const p = await filled();
    await p.press(PAGE_UP, PAGE_UP);
    const before = p.transcript();
    p.status("reconnecting");
    await p.press("h", "i", KEYS.enter);
    expect(p.transcript().slice(0, 5)).toEqual(before.slice(0, 5));
  });
});
