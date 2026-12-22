import type { KeyId } from "@earendil-works/pi-tui";
import type { ActionName, KeyBinding, TuiConfig } from "../config/types";
import {
  KeybindingsManager,
  matchesKey,
  setKeybindings,
  TUI_KEYBINDINGS,
} from "@earendil-works/pi-tui";

const PI_NAMES: Partial<Record<string, string>> = {
  pageup: "pageUp",
  pagedown: "pageDown",
};

function keyId(binding: KeyBinding): KeyId {
  const modifiers = [
    binding.ctrl ? "ctrl+" : "",
    binding.alt ? "alt+" : "",
    binding.shift ? "shift+" : "",
  ].join("");
  return `${modifiers}${PI_NAMES[binding.key] ?? binding.key}` as KeyId;
}

export function matchesAction(
  data: string,
  action: ActionName,
  keybindings: TuiConfig["keybindings"],
): boolean {
  return keybindings[action].some((binding) =>
    matchesKey(data, keyId(binding)),
  );
}

export function applyKeybindings(keybindings: TuiConfig["keybindings"]): void {
  const keys = (action: ActionName) => keybindings[action].map(keyId);
  setKeybindings(
    new KeybindingsManager(TUI_KEYBINDINGS, {
      "tui.altScreen.pageUp": keys("transcript.pageUp"),
      "tui.altScreen.pageDown": keys("transcript.pageDown"),
      "tui.altScreen.lineUp": keys("transcript.lineUp"),
      "tui.altScreen.lineDown": keys("transcript.lineDown"),
      "tui.altScreen.top": keys("transcript.top"),
      "tui.altScreen.bottom": keys("transcript.bottom"),
      "tui.altScreen.search": keys("transcript.search"),
      "tui.input.newLine": keys("message.newline"),
      "tui.altScreen.previousPrompt": [],
      "tui.altScreen.nextPrompt": [],
      "tui.editor.cursorRight": ["right"],
    }),
  );
}
