import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** The project root memory scanning uses: the nearest git checkout, or cwd outside one. */
export function projectRootOf(cwd: string): string {
  const start = resolve(cwd);
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}

/** The project's `AGENTS.md`, as an absolute path, when it is a file. */
export function agentsFileOf(cwd: string): string | undefined {
  const path = join(projectRootOf(cwd), "AGENTS.md");
  try {
    return statSync(path).isFile() ? path : undefined;
  } catch {
    return undefined;
  }
}
