import type { KeyId } from "@earendil-works/pi-tui";
import type { ActionName, KeyBinding, TuiConfig } from "../config/types";
import {
  decodePrintableKey,
  isKittyProtocolActive,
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

const LEGACY_ALT_ARROWS: Readonly<Record<string, string>> = {
  "\u001Bb": "left",
  "\u001Bf": "right",
};

export function movesByWord(
  data: string,
  action: ActionName,
  keybindings: TuiConfig["keybindings"],
): boolean {
  const arrow = LEGACY_ALT_ARROWS[data];
  return (
    arrow !== undefined &&
    keybindings[action]
      .filter((binding) => matchesKey(data, keyId(binding)))
      .every((binding) => binding.alt && binding.key === arrow)
  );
}

export type Step = -1 | 1;

export function controlStep(data: string): Step | undefined {
  if (data === "\n" && isKittyProtocolActive()) return undefined;
  if (matchesKey(data, "ctrl+n") || matchesKey(data, "ctrl+j")) return 1;
  if (matchesKey(data, "ctrl+p") || matchesKey(data, "ctrl+k")) return -1;
  return undefined;
}

export function letterStep(data: string): Step | undefined {
  const letter = decodePrintableKey(data) ?? data;
  if (letter === "j") return 1;
  return letter === "k" ? -1 : undefined;
}

export const ARROW: Record<Step, string> = {
  [-1]: "\u001B[A",
  1: "\u001B[B",
};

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
