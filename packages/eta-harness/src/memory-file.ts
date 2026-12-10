/**
 * Reading and writing a MEMORY.md: the filesystem the memory code goes
 * through, and the single way a change reaches the file.
 *
 * Every writer (the end-of-run extraction, the realm's `eta:{layer}:memory`,
 * Captain) goes through `updateMemoryFile`, which makes a change a
 * read-modify-write on the file as it is now, one at a time:
 *
 * - inside one process, changes to one path wait their turn;
 * - between processes (two eta hosts, a daemon and a host), a `<file>.lock`
 *   beside it is held for the change; one older than 30 s belongs to a writer
 *   that died and is taken over;
 * - the file is replaced whole (temp file + rename), so a crash mid-write
 *   leaves the old file, never half of the new one.
 */

import {
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname } from "node:path";
import process from "node:process";
import { MemoryDocument } from "./memory-document";

/**
 * The little filesystem memory needs. Narrow on purpose: a test (or a GUI's
 * sandbox) can supply it without a real disk. `nodeMemoryFs` is the local one.
 */
export interface MemoryFs {
  /** undefined when the path doesn't exist. */
  readFile: (path: string) => Promise<string | undefined>;
  /** undefined when the path doesn't exist. */
  mtime: (path: string) => Promise<number | undefined>;
  /** Replaces the whole file; a reader sees the old content or the new, nothing between. */
  writeFile: (path: string, content: string) => Promise<void>;
  listFileNames: (dir: string) => Promise<string[]>;
  /** Holds `path` against other processes until the returned release is called. */
  lock?: (path: string) => Promise<() => Promise<void>>;
}

const queues = new Map<string, Promise<unknown>>();

function inTurn<T>(path: string, task: () => Promise<T>): Promise<T> {
  const run = (queues.get(path) ?? Promise.resolve()).then(task, task);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  queues.set(path, settled);
  // Drop the entry once nothing else is queued behind this change.
  void settled.then(() => {
    if (queues.get(path) === settled) queues.delete(path);
  });
  return run;
}

/**
 * Runs `task` inside the per-path in-process queue and cross-process `.lock`
 * file. Shared by `updateMemoryFile` and multi-file `MemoryStore` operations
 * so concurrent writes serialize cleanly without lock re-entrancy deadlocks.
 */
export function withMemoryFileLock<T>(
  fs: MemoryFs,
  path: string,
  task: () => Promise<T>,
): Promise<T> {
  return inTurn(path, async () => {
    const release = await fs.lock?.(path);
    try {
      return await task();
    } finally {
      await release?.();
    }
  });
}

/**
 * Applies `change` to the file's document and writes it back if it changed
 * anything. A missing file is an empty document. Returns what `change` returned.
 */
export function updateMemoryFile<T>(
  fs: MemoryFs,
  path: string,
  change: (document: MemoryDocument) => T,
): Promise<T> {
  return withMemoryFileLock(fs, path, async () => {
    const document = MemoryDocument.parse((await fs.readFile(path)) ?? "");
    const result = change(document);
    if (document.changed) await fs.writeFile(path, document.render());
    return result;
  });
}

const LOCK_RETRY_MS = 100;
const LOCK_ATTEMPTS = 50;
const LOCK_STALE_MS = 30_000;

async function lockFile(path: string): Promise<() => Promise<void>> {
  const lockPath = `${path}.lock`;
  await mkdir(dirname(lockPath), { recursive: true });
  for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt++) {
    try {
      await writeFile(lockPath, `${process.pid}\n`, { flag: "wx" });
      return () => rm(lockPath, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const age = await stat(lockPath).then(
      (s) => Date.now() - s.mtimeMs,
      () => undefined,
    );
    // Gone already: try again at once. Old: its writer died holding it.
    if (age === undefined) continue;
    if (age > LOCK_STALE_MS) {
      await rm(lockPath, { force: true });
      continue;
    }
    await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
  }
  throw new Error(
    `memory file ${path} is locked by ${lockPath}; gave up after ${(LOCK_ATTEMPTS * LOCK_RETRY_MS) / 1000}s`,
  );
}

let tmpSeq = 0;

/** Memory on the local disk, through `node:fs`. Missing files read as undefined. */
export function nodeMemoryFs(): MemoryFs {
  const missing = (error: unknown): boolean => {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR";
  };
  return {
    async readFile(path) {
      try {
        return await readFile(path, "utf8");
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    async mtime(path) {
      try {
        return (await stat(path)).mtimeMs;
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    async writeFile(path, content) {
      await mkdir(dirname(path), { recursive: true });
      const tmp = `${path}.${process.pid}.${tmpSeq++}.tmp`;
      try {
        await writeFile(tmp, content, "utf8");
        // Windows NTFS / antivirus can briefly hold a handle on the destination
        // file during rapid atomic renames, surfacing transient EPERM/EBUSY.
        for (let attempt = 0; ; attempt += 1) {
          try {
            await rename(tmp, path);
            break;
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            const retryable =
              code === "EPERM" || code === "EBUSY" || code === "EACCES";
            if (!retryable || attempt >= 5) throw error;
            await new Promise((resolve) =>
              setTimeout(resolve, 20 * (attempt + 1)),
            );
          }
        }
      } catch (error) {
        await rm(tmp, { force: true });
        throw error;
      }
    },
    lock: lockFile,
    async listFileNames(dir) {
      try {
        return await readdir(dir);
      } catch (error) {
        if (missing(error)) return [];
        throw error;
      }
    },
  };
}
