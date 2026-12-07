import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import process from "node:process";

function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    if (process.platform !== "win32") accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function candidatesFor(base: string): string[] {
  if (process.platform !== "win32") return [base];
  const exts = (process.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM")
    .split(";")
    .filter(Boolean);
  const lower = base.toLowerCase();
  if (exts.some((ext) => lower.endsWith(ext.toLowerCase()))) return [base];
  return [base, ...exts.map((ext) => `${base}${ext}`)];
}

/**
 * Resolves `command` on `pathEnv` (default `process.env.PATH`), returning the first executable
 * file path or `null` when none exists.
 */
export function which(
  command: string,
  pathEnv: string = process.env.PATH ?? "",
): string | null {
  if (command === "") return null;
  if (isAbsolute(command) || command.includes("/") || command.includes("\\")) {
    for (const candidate of candidatesFor(command)) {
      if (isExecutableFile(candidate)) return candidate;
    }
    return null;
  }
  for (const dir of pathEnv.split(delimiter)) {
    if (dir === "") continue;
    const base = join(dir, command);
    for (const candidate of candidatesFor(base)) {
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return null;
}
