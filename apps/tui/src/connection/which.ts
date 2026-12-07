import type { Platform } from "node:process";
import { accessSync, constants, statSync } from "node:fs";
import { posix, win32 } from "node:path";
import process from "node:process";

function isExecutableFile(path: string, platform: Platform): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    if (platform !== "win32") accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function candidatesFor(
  base: string,
  platform: Platform,
  pathext?: string,
): string[] {
  if (platform !== "win32") return [base];
  const exts = (pathext ?? process.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM")
    .split(";")
    .filter(Boolean);
  const lower = base.toLowerCase();
  if (exts.some((ext) => lower.endsWith(ext.toLowerCase()))) return [base];
  return exts.map((ext) => `${base}${ext}`);
}

/**
 * Resolves `command` on `options.path` (default `process.env.PATH`), returning the first
 * executable file path or `null` when none exists.
 */
export function which(
  command: string,
  options?: { path?: string; platform?: Platform; pathext?: string },
): string | null {
  const platform = options?.platform ?? process.platform;
  if (command === "") return null;
  const pathOps = platform === "win32" ? win32 : posix;
  if (
    command.includes("/") ||
    command.includes("\\") ||
    pathOps.isAbsolute(command)
  ) {
    for (const candidate of candidatesFor(
      command,
      platform,
      options?.pathext,
    )) {
      if (isExecutableFile(candidate, platform)) return candidate;
    }
    return null;
  }
  const pathEnv = options?.path ?? process.env.PATH ?? "";
  const separator = platform === "win32" ? ";" : ":";
  for (const dir of pathEnv.split(separator)) {
    if (dir === "") continue;
    const base = pathOps.join(dir, command);
    for (const candidate of candidatesFor(base, platform, options?.pathext)) {
      if (isExecutableFile(candidate, platform)) return candidate;
    }
  }
  return null;
}
