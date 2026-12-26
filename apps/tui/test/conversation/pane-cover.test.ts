import type { PaneOptions } from "./pane";
import { describe, expect, it } from "vitest";
import extension from "../../src/ext/conversation";
import { CONVERSATION_VIEW } from "../../src/ext/conversation/kind";
import { KEYS } from "../ui-support/render";
import { ID, pane, rows } from "./pane";

const PAGE_UP = "\u001B[5~";
const NEWLINE = "\u001B\r";
const WHEEL_UP = "\u001B[<64;10;5M";
const WHEEL_DOWN = "\u001B[<65;10;5M";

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

function covers(p: Filled, before: string[]): void {
  const now = p.transcript();
  expect(now.length).toBeLessThan(before.length);
  expect(now).toEqual(before.slice(0, now.length));
}

describe("the completion menu", () => {
  it.each([
    [80, 24],
    [120, 32],
    [40, 10],
  ])(
    "covers the bottom of the transcript at %i×%i",
    async (columns, height) => {
      const p = await filled({ columns, rows: height });
      const before = p.transcript();
      const screen = p.lines();
      await p.press("/");
      covers(p, before);
      await p.press(KEYS.escape, KEYS.backspace);
      expect(p.lines()).toEqual(screen);
    },
  );

  it("moves nothing when the screen is already away from the bottom", async () => {
    const p = await filled();
    await p.press(PAGE_UP);
    const before = p.transcript();
    await p.press("/");
    covers(p, before);
    await p.press(KEYS.escape, KEYS.backspace);
    expect(p.transcript()).toEqual(before);
  });
});

describe("scrolling while the menu is open", () => {
  it("stays where it was scrolled to when the screen is drawn again", async () => {
    const p = await filled();
    const newest = () =>
      Math.max(
        ...[
          ...p
            .transcript()
            .join("\n")
            .matchAll(/line (\d+)/g),
        ].map((found) => Number(found[1])),
      );
    await p.press("/");
    const covered = newest();
    await p.press(WHEEL_UP);
    expect(newest()).toBeLessThan(covered);
    const above = p.transcript();
    p.push(rows(1, 42));
    await p.settle();
    expect(p.transcript()).toEqual(above);
  });

  it("is covered again by the next menu once the screen is back at the bottom", async () => {
    const p = await filled();
    const before = p.transcript();
    await p.press("/");
    await p.press(WHEEL_UP);
    await p.press(WHEEL_DOWN, WHEEL_DOWN, WHEEL_DOWN);
    await p.press(KEYS.escape, KEYS.backspace);
    expect(p.transcript()).toEqual(before);
    await p.press("/");
    covers(p, before);
  });
});

describe("an error that arrives after lines went behind the menu", () => {
  it("covers none of them once the menu closes", async () => {
    const p = await filled({ columns: 40 });
    await p.press("/");
    p.push(rows(1, 46));
    await p.settle();
    p.ctx.aboveInput.fail("the host refused this because ".repeat(6), {
      kind: CONVERSATION_VIEW,
      id: ID,
    });
    await p.settle();
    await p.press(KEYS.escape);
    const shown = p.transcript().join("\n");
    expect(shown).toContain("line 46");
  });
});

describe("a view made anew with an error already up", () => {
  it("shows the newest line", async () => {
    const p = await pane({ messages: rows(1, 40), columns: 40 });
    const tab = { kind: CONVERSATION_VIEW, id: ID };
    p.ctx.aboveInput.fail("the host refused this because ".repeat(12), tab);
    const again = extension.views![0]!.create(tab, p.ctx);
    p.push(rows(1, 46));
    p.show(again);
    await p.settle();
    await p.settle();
    expect(p.text()).toContain("the host refused");
    expect(p.text()).toContain("line 46");
  });
});

describe("a draft of several lines", () => {
  it("pushes the transcript up as it grows, and gives the rows back", async () => {
    const p = await filled();
    const before = p.transcript();
    const screen = p.lines();
    await p.press("a", NEWLINE, "b", NEWLINE, "c");
    const now = p.transcript();
    expect(now.length).toBeLessThan(before.length);
    expect(now).toEqual(before.slice(before.length - now.length));
    expect(p.lines().join("\n")).not.toContain("Ctrl+End");
    await p.press(
      KEYS.backspace,
      KEYS.backspace,
      KEYS.backspace,
      KEYS.backspace,
      KEYS.backspace,
    );
    expect(p.lines()).toEqual(screen);
  });

  it("lets the transcript be scrolled under it, and stays where it was scrolled to", async () => {
    const p = await filled();
    await p.press("a", NEWLINE, "b");
    const held = p.transcript();
    await p.press(PAGE_UP);
    const above = p.transcript();
    expect(above).not.toEqual(held);
    await p.press(KEYS.backspace, KEYS.backspace, KEYS.backspace);
    expect(p.transcript().slice(0, above.length)).toEqual(above);
    expect(p.lines().join("\n")).toContain("Ctrl+End bottom");
  });
});

describe("an error of several lines", () => {
  const long = "the host refused this because ".repeat(12);

  it.each(["before the screen was ever drawn with them", "and then stays"])(
    "does not cover lines that arrived %s",
    async (when) => {
      const p = await filled({ columns: 40 });
      p.ctx.aboveInput.fail(long, { kind: CONVERSATION_VIEW, id: ID });
      p.push(rows(1, 46));
      await p.settle();
      if (when === "and then stays") {
        p.push(rows(1, 46));
        await p.settle();
      }
      expect(p.transcript().join("\n")).toContain("line 46");
    },
  );

  it("folds into three lines over the transcript, cut only past those", async () => {
    const p = await filled({ columns: 40 });
    const before = p.transcript();
    p.ctx.aboveInput.fail(long, { kind: CONVERSATION_VIEW, id: ID });
    p.push(rows(1, 40));
    await p.settle();
    const lines = p.lines();
    const rule = lines.findIndex((line) => /^─+$/.test(line));
    const said = lines.slice(rule - 3, rule);
    expect(said[0]).toMatch(/^✗ the host refused/);
    expect(said[2]).toMatch(/…$/);
    expect(lines.slice(0, rule - 3)).toEqual(before.slice(0, rule - 3));
  });
});
