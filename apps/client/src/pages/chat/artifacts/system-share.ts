import { Share } from "nsh-extra";

/**
 * The system's share sheet, where the platform has one.
 * HarmonyOS packaging replaces this file: that target has no `nsh-extra` build.
 */
export async function shareAvailable(): Promise<boolean> {
  return Share.available();
}

/** Hands `files` (absolute paths) to the system's share sheet. */
export async function showShare(content: { title: string; files: string[] }) {
  return Share.show(content);
}
