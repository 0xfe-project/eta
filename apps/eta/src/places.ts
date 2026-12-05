/**
 * Where the host keeps what it keeps, as full paths, and showing one of them in the file manager
 * of the machine the host runs on. A page names a place by its key, never by a path: the host only
 * ever opens these.
 */
import type { Platform } from "node:process";
import type { DataPlace } from "@eta/client-contracts";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, posix } from "node:path";
import process from "node:process";
import { databasePath } from "./db";

const OPEN_MS = 5000;

export function placesOf(dataDir: string): DataPlace[] {
  return [
    { key: "data", path: dataDir, kind: "folder" },
    { key: "database", path: databasePath(dataDir), kind: "file" },
    { key: "logs", path: join(dataDir, "logs.sqlite"), kind: "file" },
    { key: "backups", path: join(dataDir, "backups"), kind: "folder" },
    { key: "worktrees", path: join(dataDir, "worktrees"), kind: "folder" },
  ];
}

/** The file manager's own command: a folder opened, a file shown selected in its folder. */
export function revealCommand(
  place: Pick<DataPlace, "path" | "kind">,
  platform: Platform = process.platform,
): string[] {
  if (platform === "darwin")
    return place.kind === "file"
      ? ["open", "-R", place.path]
      : ["open", place.path];
  if (platform === "win32")
    return place.kind === "file"
      ? ["explorer.exe", `/select,${place.path}`]
      : ["explorer.exe", place.path];
  // The desktops' openers open folders; a file is shown by its folder.
  return [
    "xdg-open",
    place.kind === "file" ? posix.dirname(place.path) : place.path,
  ];
}

/** Shows the place in the file manager of this machine. */
export async function revealPlace(dataDir: string, key: string): Promise<void> {
  const place = placesOf(dataDir).find((one) => one.key === key);
  if (place === undefined)
    throw new Error(`data.reveal: there is no place ${key}`);
  if (!existsSync(place.path))
    throw new Error(`data.reveal: ${place.path} is not there yet`);
  const [program = "", ...args] = revealCommand(place);
  const child = spawn(program, args, { stdio: "ignore" });
  const timer = setTimeout(() => child.kill(), OPEN_MS);
  try {
    const code = await new Promise<number | null>((done, fail) => {
      child.once("error", fail);
      child.once("exit", (exit) => done(exit));
    });
    // Explorer answers 1 when it did what it was asked.
    if (code !== 0 && process.platform !== "win32")
      throw new Error(
        `data.reveal: the file manager did not open ${place.path}`,
      );
  } finally {
    clearTimeout(timer);
  }
}
