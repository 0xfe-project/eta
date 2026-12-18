import { FileDialogs } from "nsh-file-dialogs";

/**
 * The system's save dialog and file manager, on desktops.
 * HarmonyOS packaging replaces this file: that target has no `nsh-file-dialogs` build.
 */

/** Whether the system file dialogs module is available on this platform. */
export function fileDialogsAvailable(): boolean {
  try {
    return FileDialogs.available();
  } catch {
    return false;
  }
}

/** Whether saves here ask where, in the system's save dialog. */
export async function hasSaveDialog(): Promise<boolean> {
  try {
    return await FileDialogs.available();
  } catch {
    return false;
  }
}

/** Asks where to save `name` and writes it there: the path, or null when the user cancelled. */
export async function saveWithDialog(
  name: string,
  contents: string | Uint8Array,
  options: {
    directory?: string;
    filters?: { name: string; extensions: string[] }[];
  },
): Promise<string | null> {
  return await FileDialogs.save(name, contents, options);
}

/** Shows `path` selected in Finder, File Explorer or the desktop's file manager. */
export async function revealSaved(path: string): Promise<void> {
  await FileDialogs.reveal(path);
}
