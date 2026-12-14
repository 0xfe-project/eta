import type { Edges } from "nsh";
import { keyboardFrame, safeAreaInsets } from "nsh";

/**
 * The edges of the screen nothing interactive may sit under: the system UI
 * (status bar, notch or Dynamic Island, home indicator, and the sides in
 * landscape) and, while it is up, the on-screen keyboard.
 *
 * Call it in the component body, outside any `Overlay` it pads.
 */
export function screenInsets(): () => Edges {
  const safe = safeAreaInsets();
  return () => {
    const { top, right, bottom, left } = safe();
    return {
      top,
      right,
      left,
      bottom: Math.max(bottom, keyboardFrame().height),
    };
  };
}

/** Whether the on-screen keyboard is up. */
export const keyboardShown = () => keyboardFrame().height > 0;
