import type { Part } from "../../src/ui/components/layer-view";
import { describe, expect, it } from "vitest";
import { LayerView } from "../../src/ui/components/layer-view";
import { List } from "../../src/ui/components/list";
import { Prompt } from "../../src/ui/components/prompt";
import { viewScreen } from "../ui-support/view";

const CTRL_N = "\u000E";
const CTRL_P = "\u0010";
const CTRL_J = "\n";
const CTRL_J_KITTY = "\u001B[106;5u";
const CTRL_K = "\u000B";
const ENTER = "\r";

function listLayer() {
  const screen = viewScreen({ columns: 60, rows: 20 });
  const picked: string[] = [];
  const list = new List(screen.look, {
    items: () => ["one", "two", "three"].map((key) => ({ key, label: key })),
    empty: () => "",
    onPick: (key) => picked.push(key),
  });
  screen.show(
    new LayerView(screen.look, {
      title: () => "t",
      footer: () => "f",
      body: () => [list],
      onKey: (data) => list.handleInput(data),
    }),
  );
  const marked = () => /❯ (\w+)/.exec(screen.text())?.[1];
  return { screen, picked, marked, press: screen.press };
}

describe("a list in a layer", () => {
  it.each([
    ["Ctrl+N", CTRL_N],
    ["Ctrl+J", CTRL_J],
    ["Ctrl+J with the Kitty protocol's sequence", CTRL_J_KITTY],
    ["j", "j"],
  ])("moves down with %s", async (_name, key) => {
    const { marked, picked, press } = listLayer();
    await press(key);
    expect(marked()).toBe("two");
    expect(picked).toEqual([]);
  });

  it.each([
    ["Ctrl+P", CTRL_P],
    ["Ctrl+K", CTRL_K],
    ["k", "k"],
  ])("moves up with %s", async (_name, key) => {
    const { marked, press } = listLayer();
    await press(CTRL_N);
    await press(CTRL_N);
    await press(key);
    expect(marked()).toBe("two");
  });

  it("still picks with Enter", async () => {
    const { picked, press } = listLayer();
    await press("j");
    await press(ENTER);
    expect(picked).toEqual(["two"]);
  });
});

describe("a layer that only takes text", () => {
  function promptLayer() {
    const screen = viewScreen({ columns: 60, rows: 20 });
    const submitted: string[] = [];
    const prompt = new Prompt(screen.look, {
      label: () => "name",
      onSubmit: (value) => submitted.push(value),
      onCancel: () => {},
      initialValue: "",
    });
    screen.show(
      new LayerView(screen.look, {
        title: () => "t",
        footer: () => "f",
        body: () => [prompt as Part],
        onKey: (data) => prompt.handleInput(data),
      }),
    );
    return { screen, submitted };
  }

  it("keeps j, k and Ctrl+K for the text", async () => {
    const { screen, submitted } = promptLayer();
    for (const key of ["j", "k", "a", "b"]) await screen.press(key);
    await screen.press("\u001B[D");
    await screen.press("\u001B[D");
    await screen.press(CTRL_K);
    await screen.press(ENTER);
    expect(submitted).toEqual(["jk"]);
  });
});
