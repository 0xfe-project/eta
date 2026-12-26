import { describe, expect, it } from "vitest";
import { List } from "../../src/ui/components/list";
import { viewScreen } from "../ui-support/view";

const SPACE = " ";
const DOWN = "\u001B[B";
const ENTER = "\r";

describe("a list whose ticks the caller holds", () => {
  function mount(refuse = false) {
    const screen = viewScreen({ columns: 40, rows: 12 });
    const held = new Set(["a"]);
    const toggled: [string, boolean][] = [];
    const confirmed: string[][] = [];
    const list = new List(screen.look, {
      items: () => ["a", "b"].map((key) => ({ key, label: key })),
      empty: () => "",
      onPick: () => {},
      check: {
        checked: () => held,
        onToggle: (key, next) => {
          toggled.push([key, next]);
          if (refuse) return;
          if (next) held.add(key);
          else held.delete(key);
        },
        onConfirm: (checked) => confirmed.push([...checked].sort()),
      },
    });
    screen.show(list);
    return { screen, toggled, confirmed, press: screen.press };
  }

  it("draws the caller's set, asks for each change and confirms what the caller holds", async () => {
    const { screen, toggled, confirmed, press } = mount();
    expect(screen.text()).toContain("❯ [x] a");
    expect(screen.text()).toContain("[ ] b");
    await press(SPACE);
    await press(DOWN);
    await press(SPACE);
    await press(ENTER);
    expect(toggled).toEqual([
      ["a", false],
      ["b", true],
    ]);
    expect(confirmed).toEqual([["b"]]);
  });

  it("does not tick what the caller refused", async () => {
    const { screen, confirmed, press } = mount(true);
    await press(DOWN);
    await press(SPACE);
    await press(ENTER);
    expect(screen.text()).toContain("[ ] b");
    expect(confirmed).toEqual([["a"]]);
  });
});
