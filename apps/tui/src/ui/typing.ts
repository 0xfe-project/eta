import {
  decodePrintableKey,
  isKeyRelease,
  matchesKey,
} from "@earendil-works/pi-tui";

const PASTE_START = "\u001B[200~";

export function isTyping(data: string): boolean {
  if (isKeyRelease(data)) return false;
  return (
    data.startsWith(PASTE_START) ||
    decodePrintableKey(data) !== undefined ||
    (!data.startsWith("\u001B") && data >= " ") ||
    matchesKey(data, "enter") ||
    matchesKey(data, "shift+enter") ||
    matchesKey(data, "backspace") ||
    matchesKey(data, "delete")
  );
}
