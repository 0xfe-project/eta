import type { Edges } from "nsh";
import { keyboardFrame, platform, safeArea, safeAreaInsets } from "nsh";
import {
  isAvailable as desktopAvailable,
  titleBar,
  windowState,
} from "nsh/desktop";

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

/** Height of the background visible behind Android's status bar. */
export function androidStatusBarHeight(): number {
  return platform.os === "android" ? safeArea().top : 0;
}

/**
 * Top height reserved by the hidden macOS window title bar (native traffic lights).
 * Returns 0 off macOS, on web/mobile, in native full screen, or when the system title bar is shown.
 */
export function macTitleBarTop(): number {
  if (!desktopAvailable || platform.os !== "macos") return 0;
  if (windowState()?.mode === "fullScreen") return 0;
  return Math.max(0, titleBar().height);
}

/**
 * Safe insets for full-window overlays and modals: combines window `safeArea()`,
 * surface `screenInsets()` (including keyboard height), and reactive macOS hidden
 * `titleBar().height` without double-padding the root `<SafeArea>` workspace.
 */
export function overlaySafeInsets(): () => Edges {
  const surface = screenInsets();
  return () => {
    const root = safeArea();
    const s = surface();
    return {
      top: Math.max(root.top, s.top, macTitleBarTop()),
      right: Math.max(root.right, s.right),
      bottom: Math.max(root.bottom, s.bottom),
      left: Math.max(root.left, s.left),
    };
  };
}

/** Whether the on-screen keyboard is up. */
export const keyboardShown = () => keyboardFrame().height > 0;
