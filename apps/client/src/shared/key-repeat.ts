import type { KeyEvent } from "nsh";
import type { ChangeDetails } from "nsh-ui-sdk";

export function fromHeldKey(details: ChangeDetails) {
  return (details.event as Partial<KeyEvent> | undefined)?.repeat === true;
}

export function isActivation(event: KeyEvent) {
  return !event.repeat && (event.key === "Enter" || event.key === " ");
}
