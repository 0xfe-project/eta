/**
 * Replacing the file of a program that may be running, which the daemon and the host both do.
 *
 * The new build is staged beside the executable (`<exe>.next`), so the swap is a rename on one
 * filesystem; it is run once (`tryBuild`) to see that it starts and says what it should; then
 * `swapIn` keeps the file as `<exe>.prev` and renames the new one over it. The name always holds a
 * whole program: a running process keeps the file it started from, and a start finds either build,
 * never neither. Where a hard link cannot be made (a filesystem without them, a file owned by
 * someone else) the old file is moved aside instead, and for a moment the name is empty.
 *
 * It is always a new file under the name, never a write into the old one: on macOS arm64 a page of
 * a signed program that changes under a running process kills it.
 *
 * Windows keeps a running program's file open: it can be given another name, but not be deleted or
 * replaced, and that holds for every name it has. So there the file is always moved aside, whoever
 * is still running it (`eta-host upgrade` following a worker is), and a `.prev` something still
 * runs is moved out of the way to go when that process has (`sweepPrevious`). The same goes for a
 * build being rolled back.
 */
import type { ErrnoException } from "node:fs";
import { readdirSync, rmSync } from "node:fs";
import { chmod, link, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { execFileAsync } from "./service";

interface SwapDeps {
  link?: (existingPath: string, newPath: string) => Promise<void>;
  rm?: (
    path: string,
    options?: { recursive?: boolean; force?: boolean },
  ) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = async (ms: number): Promise<void> => {
  await sleep(ms);
};

/** A first run of a large new file on Windows waits for its antivirus to read all of it. */
const TRIAL_TIMEOUT_MS = process.platform === "win32" ? 120_000 : 20_000;
/** An antivirus reading a new file holds it for a moment, and Windows refuses a rename meanwhile. */
const RENAME_TRIES = process.platform === "win32" ? 25 : 1;
const RENAME_RETRY_MS = 200;
/**
 * What Windows says while something holds a file. Anything else (above all a name that is not
 * there) is the same on every try, so waiting the 4.8 s out would only delay the error.
 */
const HELD = new Set(["EPERM", "EACCES", "EBUSY"]);

async function move(
  from: string,
  to: string,
  wait: (ms: number) => Promise<void> = defaultSleep,
): Promise<void> {
  for (let tries = 1; ; tries += 1) {
    try {
      await rename(from, to);
      return;
    } catch (error) {
      const code = (error as ErrnoException).code ?? "";
      if (tries === RENAME_TRIES || !HELD.has(code)) throw error;
      await wait(RENAME_RETRY_MS);
    }
  }
}

export const stagedPath = (execPath: string): string => `${execPath}.next`;
export const previousPath = (execPath: string): string => `${execPath}.prev`;

/**
 * Deletes a staged build that is not going in; whether it is gone. Never throws: what failed before
 * this is what the caller has to say. On Windows a program that has just exited is still held for a
 * moment (its process object, a console, an antivirus or a crash reporter reading it), and a
 * delete is refused meanwhile; one still held after that is left for the next download to replace.
 */
export async function dropStaged(
  execPath: string,
  deps?: SwapDeps,
): Promise<boolean> {
  const remove = deps?.rm ?? rm;
  const wait = deps?.sleep ?? defaultSleep;
  for (let tries = 1; ; tries += 1) {
    try {
      await remove(stagedPath(execPath), { force: true });
      return true;
    } catch {
      if (tries >= RENAME_TRIES) return false;
      await wait(RENAME_RETRY_MS);
    }
  }
}

/** Run a staged build once; what it printed. A build that cannot start is an error here. */
export async function tryBuild(
  staged: string,
  args: readonly string[],
): Promise<string> {
  await chmod(staged, 0o755);
  const { stdout } = await execFileAsync(staged, args, {
    timeout: TRIAL_TIMEOUT_MS,
  });
  return stdout.trim();
}

/** The staged build takes the executable's name; the old file stays as `<exe>.prev`. */
export async function swapIn(
  execPath: string,
  windows: boolean = process.platform === "win32",
  deps?: SwapDeps,
): Promise<void> {
  const hardLink = deps?.link ?? link;
  const remove = deps?.rm ?? rm;
  const wait = deps?.sleep ?? defaultSleep;
  const previous = previousPath(execPath);
  await remove(previous, { force: true }).catch(async (error: unknown) => {
    if (!windows) throw error;
    await rename(previous, `${previous}.${process.pid}.old`);
  });
  const linked =
    !windows &&
    (await hardLink(execPath, previous).then(
      () => true,
      () => false,
    ));
  if (!linked) await move(execPath, previous, wait);
  try {
    await move(stagedPath(execPath), execPath, wait);
  } catch (error) {
    if (linked) await remove(previous, { force: true });
    else await move(previous, execPath, wait);
    throw error;
  }
}

/** What `swapIn` moved aside on Windows and whatever ran it has let go of by now. */
export function sweepPrevious(execPath: string): void {
  const dir = dirname(execPath);
  const stale = `${basename(previousPath(execPath))}.`;
  for (const file of readdirSync(dir)) {
    if (!file.startsWith(stale) || !file.endsWith(".old")) continue;
    try {
      rmSync(join(dir, file), { force: true });
    } catch {
      // Still running: the next upgrade looks again.
    }
  }
}

/**
 * `<exe>.prev` takes the executable's name again. On Windows the failed build goes first: something
 * can hold a file that has just run for longer than is worth waiting, and being moved out of the
 * way, unlike being replaced, is what a held file allows.
 */
export async function swapBack(
  execPath: string,
  windows: boolean = process.platform === "win32",
  deps?: SwapDeps,
): Promise<void> {
  const wait = deps?.sleep ?? defaultSleep;
  const previous = previousPath(execPath);
  if (windows)
    await move(execPath, `${previous}.${process.pid}.failed.old`, wait);
  await move(previous, execPath, wait);
}
