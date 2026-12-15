import { platform } from "nsh";

export const modKey =
  platform.os === "macos" || platform.os === "ios" ? "⌘" : "Ctrl+";

export const sendShortcut = `${modKey}⏎`;
