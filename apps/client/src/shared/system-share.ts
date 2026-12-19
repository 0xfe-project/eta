import type { ViewRef } from "nsh";
import { signal } from "nsh";
import { Share } from "nsh-extra";

const available = signal(false);
let confirmed = false;
let pending: Promise<boolean> | undefined;

/**
 * The system's share sheet, where the platform has one.
 * HarmonyOS packaging replaces this file: that target has no `nsh-extra` build.
 */
export async function shareAvailable(): Promise<boolean> {
  try {
    const ok = await Share.available();
    available.set(ok);
    if (ok) confirmed = true;
    return ok;
  } catch {
    available.set(false);
    return false;
  }
}

/** Reactive availability getter for native share UI; probes once per session once confirmed true. */
export function useShareAvailable(): () => boolean {
  if (!confirmed && !pending) {
    pending = shareAvailable().finally(() => {
      pending = undefined;
    });
  }
  return available;
}

/** Hands non-empty text, link, and/or local file paths to the system's share sheet, anchored to `anchor` on iPad/macOS. */
export async function showShare(content: {
  title?: string;
  text?: string;
  url?: string;
  files?: string[];
  anchor?: ViewRef | null;
}): Promise<{ action: "shared" | "dismissed"; target?: string | null }> {
  const payload: {
    title?: string;
    text?: string;
    url?: string;
    files?: string[];
    anchor?: ViewRef;
  } = {};
  if (content.title?.trim()) payload.title = content.title.trim();
  if (content.text && content.text.trim() !== "") payload.text = content.text;
  if (content.url?.trim()) payload.url = content.url.trim();
  if (content.files && content.files.length > 0) payload.files = content.files;
  if (content.anchor) payload.anchor = content.anchor;
  return Share.show(payload);
}
