import {
  chmodSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { chmod, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import process from "node:process";

const PRIVATE_DIR = 0o700;
const PRIVATE_FILE = 0o600;

/**
 * Replace `file` with `text` all at once: a reader sees the old content or the new, never part
 * of it. Missing directories are made private (0700), and the file is private (0600) after every
 * write, on POSIX; Windows has no such modes. Throws what the file system threw; no temporary
 * file is left behind either way.
 */
export async function writeFileAtomically(
  file: string,
  text: string,
): Promise<void> {
  await makePrivateDirectory(dirname(file));
  const temporary = temporaryBeside(file);
  try {
    await writePrivateFile(temporary, text);
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function makePrivateDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: PRIVATE_DIR });
}

export async function writePrivateFile(
  file: string,
  text: string,
): Promise<void> {
  await writeFile(file, text, { mode: PRIVATE_FILE });
  // The mode given at creation is narrowed by the umask; this states it exactly.
  if (process.platform !== "win32") await chmod(file, PRIVATE_FILE);
}

export function temporaryBeside(file: string): string {
  return join(
    dirname(file),
    `.${basename(file)}.${process.pid}.${crypto.randomUUID()}.tmp`,
  );
}

export function writeFileAtomicallySync(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: PRIVATE_DIR });
  const temporary = temporaryBeside(file);
  try {
    writeFileSync(temporary, text, { mode: PRIVATE_FILE });
    if (process.platform !== "win32") chmodSync(temporary, PRIVATE_FILE);
    renameSync(temporary, file);
  } catch (error) {
    try {
      rmSync(temporary, { force: true });
    } catch {}
    throw error;
  }
}

/** The message of whatever was thrown, for a `SaveProblem`'s detail. */
export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
