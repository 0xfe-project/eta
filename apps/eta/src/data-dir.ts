import { homedir } from "node:os";
import { posix, win32 } from "node:path";
import process from "node:process";

/** Eta's state belongs to the instance; the user's tools still belong to HOME. */
export const defaultDataDir = (
  home = homedir(),
  platform = process.platform,
): string => (platform === "win32" ? win32 : posix).join(home, ".eta");

export function resolveDataDir(
  value: string | undefined,
  platform = process.platform,
  cwd?: string,
): string {
  if (value === undefined) return defaultDataDir(undefined, platform);
  if (value.trim() === "")
    throw new Error("the data directory must not be empty");
  return (platform === "win32" ? win32 : posix).resolve(cwd ?? "", value);
}
