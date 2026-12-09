/**
 * A directory handed over whole: every file under it, with its path relative to the directory.
 *
 * `publish_artifact` reads the directory it publishes with this, on the machine its session runs
 * on: the host for its own sessions, a daemon for the sessions it holds (which then sends the
 * files to the host). The rules are the same on both, so a directory is refused for the same
 * reasons wherever it is: symbolic links are refused rather than followed, since a tree that has
 * one is a tree whose contents depend on where it was read; `.git`, `node_modules` and
 * `.DS_Store` are someone's tooling and left out; and the limits are checked against the sizes the
 * filesystem reports before anything is read, so a huge tree is refused without being loaded.
 */
import type { PathFlavor } from "@eta/client-contracts";
import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import process from "node:process";
import isValidFilename from "valid-filename";
import { flavorOf, pathModule } from "./rules";

/** What a directory may hold, and how a refusal names it ("a site"). */
export interface TreeLimits {
  /** Files in it (directories do not count). */
  files: number;
  /** Their total size in bytes, as stored, not as encoded for a wire. */
  bytes: number;
  /** What the directory is, as a refusal says it: "a site may have at most 5000 files". */
  label: string;
  /** Said after "<path> is not a directory: ". */
  hint?: string | undefined;
  /** Select exactly the named regular file, without listing its directory. */
  singleFile?: boolean;
}

/** A refusal the caller can act on: what is wrong with the directory, said plainly. */
export class TreeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TreeError";
  }
}

/** Preflight on the executing place, before reading a file or sending an upload. */
export function artifactSelectionProblem(args: {
  file?: unknown;
  path?: unknown;
  entry?: unknown;
  spa?: unknown;
}): string | undefined {
  if (
    (args.file === undefined) === (args.path === undefined) ||
    typeof (args.file ?? args.path) !== "string"
  )
    return "choose exactly one file or bundle path to deliver";
  if (args.file !== undefined && args.entry !== undefined)
    return "entry is only for a directory bundle";
  if (
    (args.file !== undefined || args.entry !== undefined) &&
    args.spa === true
  )
    return "spa is only for a site with index.html";
  return undefined;
}

/** A file found under the directory, not read yet. */
export interface TreeEntry {
  /** A relative path with `/` separators. */
  name: string;
  /** Where it is on this machine. */
  path: string;
  /** Its size as the filesystem reported it. */
  size: number;
  dev: number;
  ino: number;
}

/** Only known tooling is silently omitted. Refuse suspicious material rather than silently breaking a bundle. */
const tooling = (name: string): boolean =>
  name === ".git" ||
  name === "node_modules" ||
  name === "__pycache__" ||
  name === ".DS_Store" ||
  name.endsWith(".tsbuildinfo");
export const privateTreeName = (name: string): boolean =>
  tooling(name) ||
  name.startsWith(".") ||
  /^(?:credentials?|secrets?|auth|tokens?|service[-_]account)(?:\.(?:env|json|ya?ml|toml|ini|txt|csv))?$|^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$|\.(?:pem|key|p12|pfx)$/i.test(
    name,
  );

// Windows strips trailing spaces and dots. Do not let two distinct members alias one file.
export const portableTreeName = (name: string): boolean =>
  isValidFilename(name) && !/[. ]$/.test(name);

/** Resolve only by the reading machine's rules. Return native components for its filesystem. */
export function selectedTreePath(
  cwd: string,
  path: string,
  flavor: PathFlavor,
): string {
  const p = pathModule(flavor);
  const root = p.parse(path).root;
  if (
    !path.trim() ||
    path.includes("\0") ||
    (flavor === "posix" &&
      (/^[a-z]:/i.test(path) ||
        path.includes("\\") ||
        path.startsWith("//"))) ||
    (flavor === "win32" &&
      root !== "" &&
      (!p.isAbsolute(path) ||
        root.length <= 1 ||
        /^[/\\]{2}[.?][/\\]/.test(path)))
  )
    throw new TreeError("use a path on the machine running this session");
  const selected = p.relative(cwd, p.resolve(cwd, path));
  if (
    !selected ||
    p.isAbsolute(selected) ||
    selected
      .split(p.sep)
      .some((part) => privateTreeName(part) || !portableTreeName(part))
  )
    throw new TreeError(
      "select a deliverable below the working directory, not the workspace or a private path",
    );
  return selected;
}

export const mib = (bytes: number): string =>
  `${Math.round((bytes / 1024 / 1024) * 10) / 10} MiB`;

/** A filesystem failure, said as a refusal. */
async function ask<T>(what: string, pending: Promise<T>): Promise<T> {
  try {
    return await pending;
  } catch (error) {
    throw new TreeError(
      `${what}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * Only an explicitly selected file or bundle below the session's working directory. Never
 * walk the working directory itself or follow a link in the selection.
 */
export async function listTree(
  cwd: string,
  path: string,
  limits: TreeLimits,
  signal?: AbortSignal,
): Promise<TreeEntry[]> {
  const selected = selectedTreePath(cwd, path, flavorOf(process.platform));
  const workspace = await ask(`cannot read ${cwd}`, realpath(cwd));
  const root = join(workspace, selected);
  if (relative(root, await ask(`cannot read ${path}`, realpath(root))) !== "")
    throw new TreeError(`symbolic links cannot be published: ${path}`);
  const found: TreeEntry[] = [];
  let declared = 0;
  const add = async (full: string, name: string): Promise<void> => {
    const info = await ask(`cannot read ${name}`, lstat(full));
    if (!info.isFile()) throw new TreeError(`${name} is not a regular file`);
    if (found.length >= limits.files)
      throw new TreeError(
        `${limits.label} may have at most ${limits.files} files`,
      );
    declared += info.size;
    if (declared > limits.bytes)
      throw new TreeError(
        `${limits.label} may be at most ${mib(limits.bytes)} in all`,
      );
    found.push({
      name,
      path: full,
      size: info.size,
      dev: info.dev,
      ino: info.ino,
    });
  };
  if (limits.singleFile) {
    await add(root, basename(root));
    return found;
  }
  if (!(await ask(`cannot read ${path}`, lstat(root))).isDirectory())
    throw new TreeError(
      `${path} is not a directory${limits.hint ? `: ${limits.hint}` : ""}`,
    );
  const walk = async (directory: string, prefix: string): Promise<void> => {
    signal?.throwIfAborted();
    const entries = await ask(
      `cannot read ${prefix === "" ? path : prefix}`,
      readdir(directory, { withFileTypes: true }),
    );
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (tooling(entry.name)) continue;
      if (privateTreeName(entry.name))
        throw new TreeError(
          `remove private file from the delivery bundle: ${prefix}${entry.name}`,
        );
      if (!portableTreeName(entry.name))
        throw new TreeError(`not a portable file name: ${entry.name}`);
      const name = `${prefix}${entry.name}`;
      const full = join(directory, entry.name);
      if (entry.isSymbolicLink())
        throw new TreeError(`symbolic links cannot be published: ${name}`);
      if (entry.isDirectory()) {
        await walk(full, `${name}/`);
        continue;
      }
      await add(full, name);
    }
  };
  await walk(root, "");
  return found;
}

/** One file of a listed tree, read. */
export async function readTreeFile(
  entry: TreeEntry,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  signal?.throwIfAborted();
  const file = await ask(
    `cannot read ${entry.name}`,
    open(
      entry.path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    ),
  );
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.dev !== entry.dev ||
      info.ino !== entry.ino ||
      info.size !== entry.size ||
      relative(entry.path, await realpath(entry.path)) !== ""
    )
      throw new TreeError(`${entry.name} changed before it could be published`);
    // Do not follow a growing file past the size charged against the bundle's limit.
    const bytes = new Uint8Array(entry.size);
    for (let offset = 0; offset < bytes.length; ) {
      signal?.throwIfAborted();
      const { bytesRead } = await file.read(
        bytes,
        offset,
        bytes.length - offset,
      );
      if (bytesRead === 0)
        throw new TreeError(`${entry.name} changed while being read`);
      offset += bytesRead;
    }
    return bytes;
  } finally {
    await file.close();
  }
}
