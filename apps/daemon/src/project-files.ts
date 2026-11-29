/**
 * A project's directories and files, for the file browser: one directory's children, and the
 * leading window of one file.
 *
 * This runs on the project's own machine — in the primary's process for its projects, behind the
 * `projectFiles` link call for a daemon's — with Node's filesystem, so it is the same code on
 * Linux, macOS and Windows and needs no shell there. Paths on the wire are POSIX and relative to
 * the project; whatever they name must still be inside the project once every symlink in the way is
 * resolved (`realpath`), which is the check that matters, and the one `is-path-inside` makes.
 */
import type {
  ProjectDirectoryListing,
  ProjectFileContent,
  ProjectFileEntry,
  ProjectFileRequest,
} from "@eta/client-contracts";
import type { Dirent } from "node:fs";
import { Buffer } from "node:buffer";
import { open, readdir, realpath, stat } from "node:fs/promises";
import { join, posix, win32 } from "node:path";
import isPathInside from "is-path-inside";
import { isBinaryFile } from "isbinaryfile";

export const DEFAULT_DIRECTORY_LIMIT = 500;
const MAX_DIRECTORY_LIMIT = 2000;
/** Read at most 256 KiB for inline previews so large files never stall the link or UI. */
export const MAX_PREVIEW_BYTES = 256 * 1024;

/** Directories before files; names in the order a person reads them (`file2` before `file10`). */
const byName = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

function compareEntries(a: ProjectFileEntry, b: ProjectFileEntry): number {
  if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
  return byName.compare(a.name, b.name) || (a.name < b.name ? -1 : 1);
}

/**
 * A relative POSIX path as `path.posix` normalizes it (`a/./b/` → `a/b`), or an error when it is
 * absolute on any system, uses another separator, or climbs out of the project.
 */
function relativePath(raw: string, allowEmpty: boolean): string {
  if (
    raw.includes("\0") ||
    raw.includes("\\") ||
    posix.isAbsolute(raw) ||
    win32.isAbsolute(raw)
  )
    throw new Error(`invalid project path: ${raw}`);
  const normal = posix.normalize(raw === "" ? "." : raw).replace(/\/$/, "");
  if (normal === "..") throw new Error(`invalid project path: ${raw}`);
  if (normal.startsWith("../")) throw new Error(`invalid project path: ${raw}`);
  if (normal === ".") {
    if (!allowEmpty) throw new Error("file path is required");
    return "";
  }
  return normal;
}

const missing = (error: unknown): boolean =>
  ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");

/** Where `rel` really is, refused when that is outside the project. */
async function locate(
  root: string,
  rel: string,
  notFound: string,
): Promise<string> {
  let rootReal: string;
  let real: string;
  try {
    rootReal = await realpath(root);
    real =
      rel === "" ? rootReal : await realpath(join(rootReal, ...rel.split("/")));
  } catch (error) {
    if (missing(error)) throw new Error(notFound);
    throw error;
  }
  if (real !== rootReal && !isPathInside(real, rootReal))
    throw new Error(`path is outside the project: ${rel}`);
  return real;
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

async function projectDirectory(
  root: string,
  rawPath = "",
  limit = DEFAULT_DIRECTORY_LIMIT,
): Promise<ProjectDirectoryListing> {
  const rel = relativePath(rawPath, true);
  const notFound = `no such directory: ${rel || root}`;
  const dir = await locate(root, rel, notFound);
  let children: Dirent[];
  try {
    children = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (missing(error)) throw new Error(notFound);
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
  const kept = Math.max(1, Math.min(MAX_DIRECTORY_LIMIT, Math.floor(limit)));
  return {
    path: rel,
    entries: entries.slice(0, kept),
    truncated: entries.length > kept,
  };
}

async function projectFile(
  root: string,
  rawPath: string,
): Promise<ProjectFileContent> {
  const rel = relativePath(rawPath, false);
  const file = await locate(root, rel, `no such file: ${rel}`);
  // `file` is the resolved target, so this is the size of what is read, not of a link to it.
  const info = await stat(file);
  if (!info.isFile()) throw new Error(`not a regular file: ${rel}`);
  const handle = await open(file, "r");
  let bytes: Buffer;
  try {
    const buffer = Buffer.alloc(Math.min(info.size, MAX_PREVIEW_BYTES));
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

/** One `projectFiles` call, the way the daemon serves it and the primary runs it for itself. */
export async function serveProjectFiles(request: ProjectFileRequest) {
  return request.action === "directory"
    ? await projectDirectory(request.root, request.path, request.limit)
    : await projectFile(request.root, request.path);
}
