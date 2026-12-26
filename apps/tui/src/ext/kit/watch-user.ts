import type { ShellContext } from "../../extensions/types";
import { TuiAltScreen } from "@earendil-works/pi-tui";
import { isTyping } from "../../ui/typing";

export function watchUser(ctx: ShellContext): () => boolean {
  const { tui } = ctx;
  const inFront = () =>
    tui instanceof TuiAltScreen ? tui.getFocusedComponent() : null;
  const focused = inFront();
  let typed = false;
  const stopListening = tui.addInputListener((data) => {
    typed ||= isTyping(data);
    return undefined;
  });
  return () => {
    stopListening();
    return typed || inFront() !== focused;
  };
}
