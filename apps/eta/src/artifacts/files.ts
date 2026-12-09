/**
 * What an artifact is made of: a list of files.
 *
 * They are read out of a directory on the disk of the machine the session runs on (here, or a
 * daemon that sends them), judged here, and only then stored. The
 * rules here hold for every kind of artifact: every path a clean relative path, no links, within
 * limits. What else makes them a site is the kind's (`kinds/`). Files that fail any rule are
 * refused whole, with a message that says what to fix: an artifact that is half there looks like a
 * working site, and that is worse than none.
 */
import type { TreeLimits } from "@eta/places";
import {
  listTree,
  mib,
  portableTreeName,
  privateTreeName,
  readTreeFile,
  TreeError,
} from "@eta/places";
import { zipSync } from "fflate";

/** What a site may hold. */
export interface SiteLimits {
  /** Files in it (directories do not count). */
  files: number;
  /** Their total size in bytes. */
  bytes: number;
}

export const DEFAULT_LIMITS: SiteLimits = {
  files: 5000,
  bytes: 100 * 1024 * 1024,
};

/** A refusal a person can act on: the site is not one, the artifact is not theirs, and so on. */
export class ArtifactError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArtifactError";
  }
}

export interface SiteFile {
  /** A clean relative path with `/` separators. */
  name: string;
  bytes: Uint8Array;
}

/** How a site is named in a refusal, and what a path that is not a directory should be. */
export const SITE_TREE = {
  label: "a site",
  hint: "publish a directory that has index.html at its root",
} as const;

export const DOCUMENT_FILE = { label: "a document", singleFile: true } as const;

/**
 * Read a directory on this machine as a site (`listTree` in `@eta/places` holds the rules: no
 * links, `.git` and `node_modules` left out, limits checked before a byte is read). A relative
 * `path` is taken against `cwd`.
 */
export async function collectFiles(
  cwd: string,
  path: string,
  limits: TreeLimits,
  signal?: AbortSignal,
): Promise<SiteFile[]> {
  try {
    const entries = await listTree(cwd, path, limits, signal);
    const files: SiteFile[] = [];
    for (const entry of entries)
      files.push({
        name: entry.name,
        bytes: await readTreeFile(entry, signal),
      });
    return files;
  } catch (error) {
    if (error instanceof TreeError) throw new ArtifactError(error.message);
    throw error;
  }
}

/** A clean relative path under the site's root, the same on every system. */
function checkName(name: string): void {
  if (name === "" || name.length > 1024)
    throw new ArtifactError(`not a usable path: ${JSON.stringify(name)}`);
  if (/[\\\0:]/.test(name)) {
    throw new ArtifactError(
      `a path may not have a backslash, a colon or a NUL: ${JSON.stringify(name)}`,
    );
  }
  for (const part of name.split("/")) {
    if (part === "" || part === "." || part === ".." || part.length > 255)
      throw new ArtifactError(
        `a path must be a clean path under the root: ${JSON.stringify(name)}`,
      );
    if (privateTreeName(part))
      throw new ArtifactError(`private files cannot be published: ${name}`);
    if (!portableTreeName(part))
      throw new ArtifactError(`not a portable file name: ${part}`);
  }
}

/**
 * Judge the files, whole, before a byte of them is stored. Throws an `ArtifactError` saying what to
 * fix; returns their total size.
 */
export function checkFiles(
  files: readonly SiteFile[],
  limits: SiteLimits,
): number {
  if (files.length > limits.files)
    throw new ArtifactError(`a site may have at most ${limits.files} files`);
  const seen = new Set<string>();
  let total = 0;
  for (const file of files) {
    checkName(file.name);
    // The daemon, host and machine extracting the ZIP may disagree on case or Unicode normalization.
    const key = file.name.normalize("NFC").toLowerCase();
    if (seen.has(key))
      throw new ArtifactError(`the same file twice: ${file.name}`);
    seen.add(key);
    total += file.bytes.byteLength;
  }
  if (total > limits.bytes)
    throw new ArtifactError(
      `a site may be at most ${mib(limits.bytes)} in all`,
    );
  return total;
}

/** The ZIP of a site: what the user downloads. */
export function packSite(files: readonly SiteFile[]): Uint8Array {
  return zipSync(Object.fromEntries(files.map((f) => [f.name, f.bytes])));
}
