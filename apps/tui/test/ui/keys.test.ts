import { getKeybindings } from "@earendil-works/pi-tui";
import { afterAll, describe, expect, it } from "vitest";
import { DEFAULT_CONFIG } from "../../src/config/defaults";
import { parseKeyBinding } from "../../src/config/keys";
import { applyKeybindings, matchesAction } from "../../src/ui/keys";

const defaults = DEFAULT_CONFIG.keybindings;
const bound = (text: string) => [parseKeyBinding(text)!];

afterAll(() => applyKeybindings(defaults));

describe("matchesAction", () => {
  it.each([
    ["tabs.previous", "\u001B[1;3D"],
    ["tabs.goTo2", "\u001B2"],
    ["app.quit", "\u0003"],
    ["reply.stop", "\u001B"],
    ["transcript.pageUp", "\u001B[5~"],
    ["transcript.bottom", "\u001B[1;5F"],
    ["message.steer", "\t"],
    ["message.newline", "\u001B\r"],
    ["panel.open", "\u001B[D"],
    ["review.open", "\u001Br"],
  ] as const)("%s matches its key", (action, data) => {
    expect(matchesAction(data, action, defaults)).toBe(true);
  });

  it("matches no other key, and follows rebinding", () => {
    expect(matchesAction("r", "review.open", defaults)).toBe(false);
    expect(matchesAction("\u001B[D", "tabs.previous", defaults)).toBe(false);
    const rebound = { ...defaults, "review.open": bound("ctrl+y") };
    expect(matchesAction("\u0019", "review.open", rebound)).toBe(true);
    expect(matchesAction("\u001Br", "review.open", rebound)).toBe(false);
    const unbound = { ...defaults, "review.open": [] };
    expect(matchesAction("\u001Br", "review.open", unbound)).toBe(false);
  });
});

describe("applyKeybindings", () => {
  it("gives pi-tui the settings' keys for scrolling, search and new lines", () => {
    applyKeybindings({
      ...defaults,
      "transcript.search": bound("ctrl+g"),
      "transcript.lineUp": bound("ctrl+p"),
      "message.newline": bound("ctrl+n"),
    });
    const keys = getKeybindings();
    expect(keys.getKeys("tui.altScreen.search")).toEqual(["ctrl+g"]);
    expect(keys.getKeys("tui.altScreen.lineUp")).toEqual(["ctrl+p"]);
    expect(keys.getKeys("tui.input.newLine")).toEqual(["ctrl+n"]);
    expect(keys.getKeys("tui.altScreen.pageUp")).toEqual(["pageUp"]);
    expect(keys.getKeys("tui.altScreen.top")).toEqual(["ctrl+home"]);
  });

  it("drops pi-tui's keys that would take one of eta's", () => {
    applyKeybindings(defaults);
    const keys = getKeybindings();
    expect(keys.getKeys("tui.altScreen.previousPrompt")).toEqual([]);
    expect(keys.getKeys("tui.altScreen.nextPrompt")).toEqual([]);
    expect(keys.getKeys("tui.editor.cursorRight")).toEqual(["right"]);
    expect(keys.getKeys("tui.altScreen.search")).toEqual(["ctrl+f"]);
  });
});
