/**
 * A project's directories and files, for the file browser: one directory's children, and the
 * leading window of one file.
 *
 * This runs on the project's own machine (in the primary's process for its projects, behind the
 * `projectDirectory` / `projectFile` link calls for a daemon's) with Node's filesystem: the same
 * code on Linux, macOS and Windows, and no shell. Paths are `pathe`'s (`/` on every system) and
 * relative to the project, and what they name has to stay inside it, as written and once resolved
 * (`realpath`): `is-path-inside` decides both.
 */
import type {
  DaemonServiceParams,
  ProjectDirectoryListing,
  ProjectFileContent,
  ProjectFileEntry,
} from "@eta/client-contracts";
import type { Dirent } from "node:fs";
import { Buffer } from "node:buffer";
import { open, readdir, realpath, stat } from "node:fs/promises";
import { PROJECT_FILE_LIMITS } from "@eta/client-contracts";
import isPathInside from "is-path-inside";
import { isBinaryFile } from "isbinaryfile";
import { join, relative, resolve } from "pathe";

/** Directories before files; names in the order a person reads them (`file2` before `file10`). */
const byName = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

function compareEntries(a: ProjectFileEntry, b: ProjectFileEntry): number {
  if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
  return byName.compare(a.name, b.name) || (a.name < b.name ? -1 : 1);
}

const missing = (error: unknown): boolean =>
  ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");

const within = (root: string, path: string): boolean =>
  path === root || isPathInside(path, root);

/**
 * `raw` inside the project: as written (`pathe` resolves it, `/` on every system, so a path that
 * is absolute or climbs out is refused before the disk is touched), then once every symlink in the
 * way is resolved. Gives the path relative to the project, as the browser names it, and where it
 * really is.
 */
async function locate(
  root: string,
  raw: string,
  notFound: (rel: string) => string,
): Promise<{ rel: string; real: string }> {
  let base: string;
  try {
    base = resolve(await realpath(root));
  } catch (error) {
    if (missing(error)) throw new Error(notFound(""));
    throw error;
  }
  const target = resolve(base, raw);
  if (!within(base, target)) throw new Error(`invalid project path: ${raw}`);
  const rel = relative(base, target);
  let real: string;
  try {
    real = resolve(await realpath(target));
  } catch (error) {
    if (missing(error)) throw new Error(notFound(rel));
    throw error;
  }
  if (!within(base, real))
    throw new Error(`path is outside the project: ${rel}`);
  return { rel, real };
}

/** A directory entry as the browser shows it: a symlink is what it points at, a broken one nothing. */
async function kindOf(
  dir: string,
  entry: Dirent,
): Promise<ProjectFileEntry["kind"] | undefined> {
  if (entry.isDirectory()) return "directory";
  if (entry.isFile()) return "file";
  if (!entry.isSymbolicLink()) return undefined;
  const target = await stat(join(dir, entry.name)).catch(() => undefined);
  if (target?.isDirectory() === true) return "directory";
  if (target?.isFile() === true) return "file";
  return undefined;
}

export async function projectDirectory({
  root,
  path = "",
  limit = PROJECT_FILE_LIMITS.directoryEntries,
}: DaemonServiceParams["projectDirectory"]): Promise<ProjectDirectoryListing> {
  const notFound = (rel: string) => `no such directory: ${rel || root}`;
  const { rel, real: dir } = await locate(root, path, notFound);
  let children: Dirent[];
  try {
    children = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (missing(error)) throw new Error(notFound(rel));
    throw error;
  }
  const entries: ProjectFileEntry[] = [];
  for (const child of children) {
    if (child.name === ".git") continue;
    const kind = await kindOf(dir, child);
    if (kind === undefined) continue;
    entries.push({
      name: child.name,
      path: rel === "" ? child.name : `${rel}/${child.name}`,
      kind,
      ...(child.name.startsWith(".") ? { hidden: true } : {}),
    });
  }
  entries.sort(compareEntries);
  const kept = Math.max(
    1,
    Math.min(PROJECT_FILE_LIMITS.maxDirectoryEntries, Math.floor(limit)),
  );
  return {
    path: rel,
    entries: entries.slice(0, kept),
    truncated: entries.length > kept,
  };
}

export async function projectFile({
  root,
  path,
}: DaemonServiceParams["projectFile"]): Promise<ProjectFileContent> {
  const { rel, real: file } = await locate(
    root,
    path,
    (rel) => `no such file: ${rel}`,
  );
  if (rel === "") throw new Error("file path is required");
  // `file` is the resolved target, so this is the size of what is read, not of a link to it.
  const info = await stat(file);
  if (!info.isFile()) throw new Error(`not a regular file: ${rel}`);
  const handle = await open(file, "r");
  let bytes: Buffer;
  try {
    const buffer = Buffer.alloc(
      Math.min(info.size, PROJECT_FILE_LIMITS.previewBytes),
    );
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    bytes = buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
  const binary = {
    kind: "binary",
    path: rel,
    size: info.size,
    reason: "binary",
  } as const;
  if (await isBinaryFile(bytes)) return binary;
  const truncated = info.size > bytes.length;
  try {
    // In streaming mode a character cut at the window's end is held back instead of refused.
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes, {
      stream: truncated,
    });
    return { kind: "text", path: rel, text, size: info.size, truncated };
  } catch {
    return binary;
  }
}
