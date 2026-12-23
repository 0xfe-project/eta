import type { KeyEvent } from "nsh";
import type { ChangeDetails } from "nsh-ui-sdk";

export function fromHeldKey(details: ChangeDetails) {
  if (details.reason !== "keyboard") return false;
  return (details.event as KeyEvent | undefined)?.repeat === true;
}
