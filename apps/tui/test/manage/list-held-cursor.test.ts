import type { ListItem } from "../../src/ui/components/list";
import { describe, expect, it } from "vitest";
import { List } from "../../src/ui/components/list";
import { viewScreen } from "../ui-support/view";

const DOWN = "\u001B[B";
const PAGE_DOWN = "\u001B[6~";

describe("a list whose cursor the caller holds", () => {
  const items: ListItem[] = Array.from({ length: 30 }, (_, i) => ({
    key: `i${i}`,
    label: `i${i}`,
  }));

  function mount() {
    const screen = viewScreen({ columns: 40, rows: 24 });
    let held = "i3";
    const moves: string[] = [];
    const list = new List(screen.look, {
      items: () => items,
      empty: () => "none",
      onPick: () => {},
      cursor: {
        key: () => held,
        moved: (key) => moves.push(key),
      },
    });
    screen.show(list);
    return {
      screen,
      list,
      moves,
      hold: (key: string) => {
        held = key;
      },
    };
  }

  it("marks what the caller holds, also after the caller changes it", () => {
    const { screen, list, hold } = mount();
    expect(list.selectedKey).toBe("i3");
    hold("i7");
    screen.look.tui.requestRender();
    screen.draw();
    expect(screen.text()).toContain("❯ i7");
  });

  it("tells the caller of a move and of a page, and stays until the caller moves", async () => {
    const { screen, list, moves } = mount();
    await screen.press(DOWN);
    expect(moves).toEqual(["i4"]);
    expect(list.selectedKey).toBe("i3");
    list.fit(10);
    await screen.press(PAGE_DOWN);
    expect(moves).toHaveLength(2);
    expect(moves[1]).not.toBe("i4");
  });
});
