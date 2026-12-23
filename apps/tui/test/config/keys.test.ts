import type { KeyBinding } from "../../src/config/types";
import { describe, expect, it } from "vitest";
import { formatKeyBinding, parseKeyBinding } from "../../src/config/keys";
import { NAMED_KEYS } from "../../src/config/types";

const key = (
  name: string,
  mods: Partial<Pick<KeyBinding, "ctrl" | "alt" | "shift">> = {},
): KeyBinding => ({
  key: name,
  ctrl: mods.ctrl ?? false,
  alt: mods.alt ?? false,
  shift: mods.shift ?? false,
});

describe("parseKeyBinding", () => {
  it("reads a named key with modifiers", () => {
    expect(parseKeyBinding("alt+left")).toEqual(key("left", { alt: true }));
    expect(parseKeyBinding("ctrl+c")).toEqual(key("c", { ctrl: true }));
    expect(parseKeyBinding("escape")).toEqual(key("escape"));
  });

  it("takes up to three modifiers in any order", () => {
    const all = key("left", { ctrl: true, alt: true, shift: true });
    expect(parseKeyBinding("shift+alt+ctrl+left")).toEqual(all);
    expect(parseKeyBinding("alt+shift+ctrl+left")).toEqual(all);
    expect(parseKeyBinding("ctrl+alt+shift+left")).toEqual(all);
  });

  it("ignores case and lower-cases letters", () => {
    expect(parseKeyBinding("CTRL+Alt+LEFT")).toEqual(
      key("left", { ctrl: true, alt: true }),
    );
    expect(parseKeyBinding("Shift+R")).toEqual(key("r", { shift: true }));
    expect(parseKeyBinding("Q")).toEqual(key("q"));
  });

  it("accepts every named key", () => {
    for (const name of NAMED_KEYS)
      expect(parseKeyBinding(name)).toEqual(key(name));
  });

  it("accepts a printable character, including punctuation and the plus sign", () => {
    expect(parseKeyBinding("alt+1")).toEqual(key("1", { alt: true }));
    expect(parseKeyBinding("ctrl+/")).toEqual(key("/", { ctrl: true }));
    expect(parseKeyBinding("é")).toEqual(key("é"));
    expect(parseKeyBinding("+")).toEqual(key("+"));
    expect(parseKeyBinding("ctrl++")).toEqual(key("+", { ctrl: true }));
  });

  it("refuses what is not a binding", () => {
    for (const text of [
      "",
      "ctrl+ctrl+c",
      "alt+shift+alt+x",
      "ctrl",
      "ctrl+alt",
      "a+b",
      "left+right",
      "alt+lfet",
      "esc",
      " ",
      "alt+ ",
      "alt+\t",
      "ctrl+",
      "+a",
      "ctrl++a",
      " alt+left",
      "\u0007",
    ]) {
      expect(parseKeyBinding(text), JSON.stringify(text)).toBeUndefined();
    }
  });
});

describe("formatKeyBinding", () => {
  it.each([
    [key("left", { shift: true, alt: true, ctrl: true }), "Ctrl+Alt+Shift+←"],
    [key("p", { ctrl: true }), "Ctrl+P"],
    [key("o", { alt: true }), "Alt+O"],
    [key("tab", { shift: true }), "Shift+Tab"],
    [key("escape"), "Esc"],
    [key("tab"), "Tab"],
    [key("pageup"), "PgUp"],
    [key("pagedown", { ctrl: true }), "Ctrl+PgDn"],
    [key("y"), "y"],
    [key("←"), "←"],
  ])("names %o as a key cap: %s", (binding, shown) => {
    expect(formatKeyBinding(binding)).toBe(shown);
  });
});
