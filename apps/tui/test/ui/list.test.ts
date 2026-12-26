import type { ListItem, ListOptions } from "../../src/ui/components/list";
import { describe, expect, it } from "vitest";
import { List } from "../../src/ui/components/list";
import { hasBackground } from "../ui-support/sgr";
import { viewScreen } from "../ui-support/view";

const UP = "\u001B[A";
const DOWN = "\u001B[B";
const PAGE_UP = "\u001B[5~";
const PAGE_DOWN = "\u001B[6~";
const HOME = "\u001B[H";
const END = "\u001B[F";
const ENTER = "\r";

const named = (...keys: string[]): ListItem[] =>
  keys.map((key) => ({ key, label: key }));
const many = (count: number) =>
  named(...Array.from({ length: count }, (_, i) => `i${i + 100}`));

function mount(
  items: () => readonly ListItem[],
  options: Partial<ListOptions> = {},
  size: { columns?: number; rows?: number; locale?: "en" | "zh" } = {},
) {
  const screen = viewScreen({ columns: 60, rows: 12, ...size });
  const picked: string[] = [];
  const list = new List(screen.look, {
    items,
    empty: () => (screen.settings.locale === "zh" ? "空的" : "nothing here"),
    onPick: (key) => picked.push(key),
    ...options,
  });
  screen.show(list);
  const marked = () =>
    screen
      .lines()
      .find((line) => line.startsWith("❯ "))
      ?.slice(2);
  return { screen, list, picked, marked, press: screen.press };
}

describe("list", () => {
  it.each(["en", "zh"] as const)(
    "shows only its own empty text, in %s",
    async (locale) => {
      const { screen, picked, press } = mount(() => [], {}, { locale });
      expect(screen.text().trim()).toBe(
        locale === "zh" ? "空的" : "nothing here",
      );
      for (const key of [DOWN, UP, PAGE_DOWN, END, ENTER]) await press(key);
      expect(picked).toEqual([]);
    },
  );

  it("marks the only item and picks it", async () => {
    const { marked, picked, press } = mount(() => named("solo"));
    expect(marked()).toBe("solo");
    await press(DOWN);
    await press(ENTER);
    expect(picked).toEqual(["solo"]);
  });

  it("takes each of several keys read at once", async () => {
    const { marked, press } = mount(() => many(30));
    await press(DOWN.repeat(7));
    expect(marked()).toBe("i107");
    await press(DOWN + DOWN + UP);
    expect(marked()).toBe("i108");
  });

  it("goes to the ends with End and Home and by a page with PageDown and PageUp", async () => {
    const { screen, marked, press } = mount(() => many(40));
    await press(END);
    expect(marked()).toBe("i139");
    await press(HOME);
    expect(marked()).toBe("i100");
    const window = screen.lines().filter((line) => /i1\d\d/.test(line)).length;
    await press(PAGE_DOWN);
    expect(marked()).toBe(`i${100 + window}`);
    await press(PAGE_UP);
    expect(marked()).toBe("i100");
    await press(PAGE_UP);
    expect(marked()).toBe("i100");
  });

  it("shows as many items as the rows it is given allow", () => {
    const { screen, list } = mount(() => many(40));
    for (const rows of [4, 9, 20]) {
      list.fit(rows);
      screen.look.tui.requestRender();
      screen.resize(60, 30);
      expect(screen.lines().filter((line) => line !== "")).toHaveLength(rows);
    }
  });

  it.each([
    { where: "first", disabled: [0] },
    { where: "middle", disabled: [1] },
    { where: "last", disabled: [2] },
    { where: "every", disabled: [0, 1, 2] },
  ])("greys and never picks a disabled $where item", async ({ disabled }) => {
    const items: ListItem[] = ["a", "b", "c"].map((key, i) => ({
      key,
      label: key,
      ...(disabled.includes(i) ? { disabled: true, reason: `no ${key}` } : {}),
    }));
    const { screen, picked, press } = mount(() => items);
    await press(HOME);
    for (let i = 0; i < 3; i += 1) {
      await press(ENTER);
      await press(DOWN);
    }
    expect(picked).toEqual(
      ["a", "b", "c"].filter((_, i) => !disabled.includes(i)),
    );
    for (const i of disabled) {
      const key = ["a", "b", "c"][i]!;
      expect(screen.text()).toContain(`no ${key}`);
    }
  });

  it("draws the reason of a disabled item in the muted colour", () => {
    const { screen } = mount(() => [
      { key: "a", label: "a" },
      { key: "b", label: "bee", disabled: true, reason: "offline" },
    ]);
    const row = screen.raw().find((line) => line.includes("offline"))!;
    // eslint-disable-next-line no-control-regex
    expect(row).toMatch(/\u001B\[90mbee/);
  });

  it("puts the tag at the right end of the row, and cuts the label to keep it", () => {
    const { screen } = mount(
      () => [{ key: "a", label: "x".repeat(100), tag: "current" }],
      {},
      { columns: 30 },
    );
    const row = screen.lines()[0]!;
    expect(row).toMatch(/…? +current$|x +current$/);
    expect(row.length).toBeGreaterThanOrEqual(26);
    expect(row.length).toBeLessThanOrEqual(30);
  });

  it("uses the accent colour and no background for the marked item", () => {
    const { screen } = mount(() => named("a", "b"));
    expect(screen.raw()[0]).toContain("\u001B[36m");
    expect(screen.raw().some((line) => hasBackground(line))).toBe(false);
  });

  it("stays on its item when the list changes, and takes the neighbour when it goes", async () => {
    let items = named("a", "b", "c", "d");
    const { screen, marked, press } = mount(() => items);
    await press(DOWN + DOWN);
    const redraw = () => {
      screen.look.tui.requestRender();
      screen.draw();
    };
    items = named("z", "a", "b", "c", "d");
    redraw();
    expect(marked()).toBe("c");
    items = named("z", "a", "b", "d");
    redraw();
    expect(marked()).toBe("d");
    items = named("z");
    redraw();
    expect(marked()).toBe("z");
    items = [];
    redraw();
    expect(screen.text()).toContain("nothing here");
    items = named("m", "n");
    redraw();
    expect(marked()).toBe("m");
  });

  it("acts on the item as it is when the key arrives, before any redraw", async () => {
    let items = named("a", "b", "c");
    const { picked, press } = mount(() => items);
    await press(DOWN);
    items = named("x", "a", "b", "c");
    await press(ENTER);
    expect(picked).toEqual(["b"]);
  });

  it("starts on the initial item, also when it arrives later", () => {
    let items: ListItem[] = [];
    const { screen, marked } = mount(() => items, { initialKey: "c" });
    items = named("a", "b", "c");
    screen.look.tui.requestRender();
    screen.draw();
    expect(marked()).toBe("c");
  });

  it("stops at the first item under a heading when PageUp reaches the top", async () => {
    const { marked, press } = mount(() => [{ heading: "Top" }, ...many(20)]);
    await press(END);
    for (let i = 0; i < 5; i += 1) await press(PAGE_UP);
    expect(marked()).toBe("i100");
  });

  it("skips headings", async () => {
    const items: ListItem[] = [
      { heading: "First" },
      { key: "a", label: "a" },
      { heading: "Second" },
      { heading: "Third" },
      { key: "b", label: "b" },
    ];
    const { screen, marked, picked, press } = mount(() => items);
    expect(marked()).toBe("a");
    await press(DOWN);
    expect(marked()).toBe("b");
    await press(UP);
    expect(marked()).toBe("a");
    await press(UP);
    expect(marked()).toBe("b");
    await press(HOME);
    expect(marked()).toBe("a");
    await press(END);
    await press(ENTER);
    expect(picked).toEqual(["b"]);
    expect(screen.text()).toContain("Second");
    expect(screen.text()).toContain("Third");
  });

  it("ticks with Space and confirms the ticked set with Enter", async () => {
    const confirmed: string[][] = [];
    const items: ListItem[] = [
      ...named("a", "b"),
      { key: "c", label: "c", disabled: true },
    ];
    const { screen, picked, press } = mount(() => items, {
      check: {
        initial: ["b"],
        onConfirm: (set) => confirmed.push([...set].sort()),
      },
    });
    expect(screen.text()).toContain("[ ] a");
    expect(screen.text()).toContain("[x] b");
    await press(" ");
    expect(screen.text()).toContain("[x] a");
    await press(`${DOWN} ${DOWN} ${ENTER}`);
    expect(confirmed).toEqual([["a"]]);
    expect(picked).toEqual([]);
  });

  it("picks by number when numbered", async () => {
    const { screen, picked, press } = mount(() => named("yes", "no"), {
      numbered: true,
    });
    expect(screen.text()).toContain("1. yes");
    expect(screen.text()).toContain("2. no");
    await press("2");
    await press("3");
    await press("0");
    expect(picked).toEqual(["no"]);
  });

  it("says whether it used a key", () => {
    const { list } = mount(() => named("a"));
    expect(list.handleInput(DOWN)).toBe(true);
    expect(list.handleInput("a")).toBe(false);
    expect(list.handleInput("\u001B")).toBe(false);
    expect(list.selectedKey).toBe("a");
  });
});
