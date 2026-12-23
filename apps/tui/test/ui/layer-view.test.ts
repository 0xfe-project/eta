import type { Part } from "../../src/ui/components/layer-view";
import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { LayerView } from "../../src/ui/components/layer-view";
import { Lines } from "../../src/ui/components/lines";
import { List } from "../../src/ui/components/list";
import { viewScreen } from "../ui-support/view";

const PAGE_UP = "\u001B[5~";
const PAGE_DOWN = "\u001B[6~";
const DOWN = "\u001B[B";
const UP = "\u001B[A";

const rowNames = (count: number) =>
  Array.from({ length: count }, (_, i) => `row${String(i).padStart(3, "0")}`);

function textLayer(
  screen: ReturnType<typeof viewScreen>,
  count: () => number,
  title = () => "Title",
) {
  const view = new LayerView(screen.look, {
    title,
    footer: () => "Esc to close",
    body: () => [new Lines(() => rowNames(count()))],
  });
  screen.show(view);
  return view;
}

const shownRows = (screen: ReturnType<typeof viewScreen>) =>
  screen.lines().flatMap((line) => line.match(/row\d{3}/) ?? []);

/** The rows the frame takes, from its top edge to its bottom edge. */
function frameHeight(screen: ReturnType<typeof viewScreen>): number {
  const lines = screen.lines();
  const top = lines.findIndex((line) => line.startsWith("╭"));
  const bottom = lines.findIndex((line) => line.startsWith("╰"));
  expect(top).toBe(0);
  return bottom - top + 1;
}

// Top edge, footer row and bottom edge.
const CHROME = 3;

describe("layer frame", () => {
  it("moves text without a list one row for each arrow", async () => {
    const screen = viewScreen({ columns: 80, rows: 10 });
    textLayer(screen, () => 30);
    await screen.press(DOWN);
    await screen.press(DOWN);
    expect(shownRows(screen)[0]).toBe("row002");
    await screen.press(UP);
    expect(shownRows(screen)[0]).toBe("row001");
  });

  it.each([
    { columns: 80, rows: 24 },
    { columns: 120, rows: 40 },
    { columns: 40, rows: 10 },
    { columns: 20, rows: 6 },
  ])(
    "is as tall as its content, never taller than $columns×$rows",
    async ({ columns, rows }) => {
      const room = rows - CHROME;
      for (const count of [1, room, room + 1, room * 4]) {
        const screen = viewScreen({ columns, rows });
        textLayer(screen, () => count);
        expect(frameHeight(screen)).toBe(Math.min(count, room) + CHROME);
        expect(screen.lines().length).toBeLessThanOrEqual(rows);
        for (const line of screen.lines())
          expect(visibleWidth(line)).toBeLessThanOrEqual(columns);
        expect(shownRows(screen)).toEqual(
          rowNames(count).slice(0, Math.min(count, room)),
        );
        const bottom = screen.lines()[frameHeight(screen) - 1];
        if (count > room) expect(bottom).toContain(`↓ ${count - room}`);
        else expect(bottom).not.toContain("↓");
      }
    },
  );

  it("draws rounded corners and the footer inside", () => {
    const screen = viewScreen({ columns: 40, rows: 10 });
    textLayer(screen, () => 2);
    const lines = screen.lines();
    expect(lines[0]).toMatch(/^╭─ Title ─+╮$/);
    expect(lines[1]).toMatch(/^│ row000 +│$/);
    expect(lines[3]).toMatch(/^│ Esc to close +│$/);
    expect(lines[4]).toMatch(/^╰─+╯$/);
  });

  it("scrolls with PageDown, PageUp and the wheel, and stops at both ends", async () => {
    const screen = viewScreen({ columns: 40, rows: 10 });
    textLayer(screen, () => 30);
    await screen.press(PAGE_DOWN);
    const second = shownRows(screen);
    expect(second[0]).not.toBe("row000");
    expect(second[0]! <= "row007").toBe(true);
    for (let i = 0; i < 10; i += 1) await screen.press(PAGE_DOWN);
    expect(shownRows(screen).at(-1)).toBe("row029");
    const lastBottom = screen.lines().find((line) => line.startsWith("╰"));
    expect(lastBottom).toContain("↑ 23");
    expect(lastBottom).not.toContain("↓");
    for (let i = 0; i < 10; i += 1) await screen.press(PAGE_UP);
    expect(shownRows(screen)[0]).toBe("row000");
    await screen.wheel(3);
    expect(shownRows(screen)[0]! > "row000").toBe(true);
    expect(screen.lines().find((line) => line.startsWith("╰"))).toContain("↑");
    await screen.wheel(-40);
    expect(shownRows(screen)[0]).toBe("row000");
  });

  it("follows content that grows and shrinks after it opened", () => {
    const screen = viewScreen({ columns: 40, rows: 10 });
    let count = 2;
    textLayer(screen, () => count);
    count = 30;
    screen.look.tui.requestRender();
    screen.draw();
    expect(frameHeight(screen)).toBe(10);
    count = 1;
    screen.look.tui.requestRender();
    screen.draw();
    expect(frameHeight(screen)).toBe(1 + CHROME);
    expect(shownRows(screen)).toEqual(["row000"]);
  });

  it.each([
    "A very long title that cannot fit ".repeat(4),
    "很长的标题".repeat(20),
  ])("cuts a title that does not fit: %s", (title) => {
    for (const columns of [20, 40]) {
      const screen = viewScreen({ columns, rows: 10 });
      textLayer(
        screen,
        () => 1,
        () => title,
      );
      const top = screen.lines()[0]!;
      expect(top).toMatch(/^╭─ .*…[ ─]*╮$/);
      expect(visibleWidth(top)).toBe(columns);
    }
  });

  it("keeps the selected row in view as it moves and as the window shrinks", async () => {
    const screen = viewScreen({ columns: 40, rows: 20 });
    const items = rowNames(30).map((key) => ({ key, label: key }));
    const list = new List(screen.look, {
      items: () => items,
      empty: () => "none",
      onPick: () => {},
    });
    screen.show(
      new LayerView(screen.look, {
        title: () => "Pick",
        footer: () => "Esc",
        body: () => [new Lines(() => ["one", "two", "three", "four"]), list],
        onKey: (data) => list.handleInput(data),
      }),
    );
    for (let i = 0; i < 20; i += 1) await screen.press(DOWN);
    expect(screen.text()).toContain("❯ row020");
    for (const rows of [10, 8, 6, 24, 7]) {
      screen.resize(40, rows);
      expect(screen.lines().length).toBeLessThanOrEqual(rows);
      expect(screen.text()).toContain("❯ row020");
    }
  });

  it("changes words and colours when the language and theme change", () => {
    const screen = viewScreen({ columns: 40, rows: 8 });
    textLayer(screen, () => 30);
    expect(screen.text()).toContain("↓ 25 more");
    const before = screen.raw()[0];
    screen.settings.locale = "zh";
    screen.settings.config = {
      ...screen.settings.config,
      theme: { ...screen.settings.config.theme, border: "#ff0000" },
    };
    screen.look.tui.requestRender();
    screen.draw();
    expect(screen.text()).toContain("↓ 还有 25 行");
    expect(screen.raw()[0]).not.toBe(before);
  });
});

describe("a layer with a region that does not scroll", () => {
  const ENTER = "\r";

  function pinnedLayer(
    screen: ReturnType<typeof viewScreen>,
    bodyRows: () => number,
    onKey: (data: string) => void = () => {},
    items = ["accept", "comment", "note"],
  ) {
    const list = new List(screen.look, {
      items: () => items.map((key) => ({ key, label: key })),
      empty: () => "none",
      onPick: () => {},
    });
    const view = new LayerView(screen.look, {
      title: () => "Task",
      footer: () => "Esc to close",
      body: () =>
        bodyRows() === 0 ? [] : [new Lines(() => rowNames(bodyRows()))],
      pinned: () => [list],
      onKey: (data) => {
        list.handleInput(data);
        onKey(data);
      },
    });
    screen.show(view);
    return view;
  }

  const shownItems = (screen: ReturnType<typeof viewScreen>) =>
    screen
      .lines()
      .flatMap((line) => line.match(/(accept|comment|note)\b/g) ?? []);

  it.each([
    { columns: 80, rows: 24 },
    { columns: 40, rows: 10 },
  ])(
    "keeps every action on screen under a long body at $columns×$rows while the body scrolls",
    async ({ columns, rows }) => {
      const screen = viewScreen({ columns, rows });
      pinnedLayer(screen, () => 60);
      expect(shownItems(screen)).toEqual(["accept", "comment", "note"]);
      expect(shownRows(screen)[0]).toBe("row000");
      expect(screen.lines().length).toBeLessThanOrEqual(rows);
      await screen.press(PAGE_DOWN);
      expect(shownRows(screen)[0]).not.toBe("row000");
      expect(shownItems(screen)).toEqual(["accept", "comment", "note"]);
      await screen.wheel(1, { x: 2, y: 1 });
      expect(shownItems(screen)).toEqual(["accept", "comment", "note"]);
    },
  );

  it("rules the body off from them, and counts what is out of view in the bottom edge", async () => {
    const screen = viewScreen({ columns: 40, rows: 12 });
    pinnedLayer(screen, () => 30);
    const lines = screen.lines();
    const rule = lines.findIndex((line) => /^├─+┤$/.test(line));
    expect(rule).toBeGreaterThan(lines.findIndex((l) => l.includes("row000")));
    expect(rule).toBeLessThan(lines.findIndex((l) => l.includes("accept")));
    expect(lines.at(-1)).toMatch(/^╰─ ↓ \d+ more ─*╯$/);
    await screen.press(PAGE_DOWN);
    expect(screen.lines().at(-1)).toMatch(/↑ \d+ more · ↓ \d+ more/);
  });

  it("draws no rule when there is no body, or nothing pinned", async () => {
    const screen = viewScreen({ columns: 40, rows: 12 });
    pinnedLayer(screen, () => 0);
    expect(screen.lines().some((line) => line.startsWith("├"))).toBe(false);
  });

  it("moves the list with the arrows and leaves the body still", async () => {
    const screen = viewScreen({ columns: 40, rows: 12 });
    const keys: string[] = [];
    pinnedLayer(
      screen,
      () => 30,
      (data) => keys.push(data),
    );
    await screen.press(DOWN);
    expect(screen.text()).toContain("❯ comment");
    expect(shownRows(screen)[0]).toBe("row000");
    await screen.press(ENTER);
    expect(keys).toEqual([DOWN, ENTER]);
  });

  it("lets Enter act on the pinned list however far the body was scrolled", async () => {
    const screen = viewScreen({ columns: 40, rows: 12 });
    const keys: string[] = [];
    pinnedLayer(
      screen,
      () => 30,
      (data) => keys.push(data),
    );
    await screen.press(PAGE_DOWN);
    await screen.press(ENTER);
    expect(keys).toEqual([ENTER]);
  });

  it("windows a pinned list too long for the layer", async () => {
    const items = Array.from({ length: 20 }, (_, i) => `choice${i}`);
    const screen = viewScreen({ columns: 40, rows: 10 });
    pinnedLayer(
      screen,
      () => 5,
      () => {},
      items,
    );
    expect(screen.lines().length).toBeLessThanOrEqual(10);
    for (let i = 0; i < 19; i += 1) await screen.press(DOWN);
    expect(screen.text()).toContain("❯ choice19");
    expect(screen.lines().length).toBeLessThanOrEqual(10);
  });
});

describe("text that takes one row", () => {
  it("keeps the frame whole when the title or a line holds line breaks", () => {
    const screen = viewScreen({ columns: 40, rows: 10 });
    const view = new LayerView(screen.look, {
      title: () => "one\r\ntwo\tthree",
      footer: () => "Esc to close",
      body: () => [new Lines(() => ["four\nfive"])],
    });
    screen.show(view);
    expect(screen.lines()[0]).toMatch(/^╭─ one two three ─*╮$/);
    expect(screen.lines()[1]).toMatch(/^│ four five +│$/);
    expect(frameHeight(screen)).toBe(4);
  });
});

describe("a key that acts while the cursor is out of view", () => {
  it.each([
    ["Enter", "\r"],
    ["Space", " "],
  ])(
    "%s only brings the cursor back, and the next one acts",
    async (_, key) => {
      const screen = viewScreen({ columns: 80, rows: 10 });
      const acted: string[] = [];
      const list = new List(screen.look, {
        items: () => [{ key: "a", label: "the picked one" }],
        empty: () => "",
        onPick: () => {},
      });
      screen.show(
        new LayerView(screen.look, {
          title: () => "Title",
          footer: () => "Esc to close",
          body: () => [list, new Lines(() => rowNames(30))],
          onKey: (data) => acted.push(data),
        }),
      );
      await screen.press(PAGE_DOWN);
      expect(screen.text()).not.toContain("the picked one");
      await screen.press(key);
      expect(acted).toEqual([]);
      expect(screen.text()).toContain("the picked one");
      await screen.press(key);
      expect(acted).toEqual([key]);
    },
  );
});

describe("what a part says it takes", () => {
  const part = (takes: Part["takes"]): Part => ({
    takes,
    invalidate: () => {},
    render: () => rowNames(30),
  });

  function layer(takes: Part["takes"]) {
    const screen = viewScreen({ columns: 80, rows: 10 });
    const got: string[] = [];
    screen.show(
      new LayerView(screen.look, {
        title: () => "Title",
        footer: () => "Esc to close",
        body: () => [part(takes)],
        onKey: (data) => got.push(data),
      }),
    );
    return { screen, got };
  }

  const KEYS_PRESSED = [DOWN, UP, "j", "k"];

  it.each([
    { takes: "nothing", left: [] },
    { takes: "rows", left: [DOWN, UP, "j", "k"] },
    { takes: "text", left: ["j", "k"] },
    { takes: "any", left: [DOWN, UP, "j", "k"] },
  ] as const)(
    "leaves to a layer of $takes the keys that are not for scrolling",
    async ({ takes, left }) => {
      const { screen, got } = layer(takes);
      for (const key of KEYS_PRESSED) await screen.press(key);
      expect(got).toEqual(left);
    },
  );

  it.each(["nothing", "text"] as const)(
    "scrolls a layer of %s with the arrows",
    async (takes) => {
      const { screen } = layer(takes);
      await screen.press(DOWN);
      expect(shownRows(screen)[0]).toBe("row001");
    },
  );

  it("cannot be left unsaid", () => {
    // @ts-expect-error a part that does not say which keys it takes
    const unsaid: Part = { invalidate: () => {}, render: () => [] };
    expect(unsaid.takes).toBeUndefined();
  });
});
