import { constants, Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  opendirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  relative,
  resolve,
  sep,
} from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { defaultDataDir } from "./data-dir";
import { databasePath } from "./db";

/** Stays across database restores and factory resets; task branches belong to this instance. */
export const PROFILE_ID_FILE = "host-profile-id";
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A pre-marker profile has Eta's migration ledger, not merely a file called eta.sqlite. */
function hasEtaDatabase(dir: string): boolean {
  const path = databasePath(dir);
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return false;
  let db: Database | undefined;
  try {
    // A plain read-only WAL connection may still create -shm in the directory we're
    // inspecting. Probe only the checkpointed database; never change a foreign directory.
    const uri = pathToFileURL(path);
    const file = uri.hostname
      ? `file:////${uri.hostname}${uri.pathname}`
      : uri.href;
    db = new Database(
      `${file}?immutable=1`,
      constants.SQLITE_OPEN_URI | constants.SQLITE_OPEN_READONLY,
    );
    return (
      db
        .query(
          "SELECT 1 FROM eta_migrations WHERE id = '0001-agents' AND EXISTS (SELECT 1 FROM sqlite_schema WHERE type='table' AND name='agent')",
        )
        .get() !== null
    );
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

/** Resolve existing links/junctions without creating any missing part of the path. */
function physicalPath(dir: string): string {
  const path = resolve(dir);
  let existing = path;
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) break;
    existing = parent;
  }
  const physical = realpathSync.native(existing);
  return existing === path
    ? physical
    : join(physical, relative(existing, path));
}

/** Before the CLI writes its first file, and before moving a whole directory aside. */
export function claimHostProfile(dir: string): string | undefined {
  const root = physicalPath(dir);
  const home = homedir();
  const toHome = relative(root, physicalPath(home));
  if (
    root === parse(root).root ||
    (!isAbsolute(toHome) &&
      toHome !== ".." &&
      !toHome.startsWith(`..${sep}`)) ||
    basename(root).toLowerCase() === ".git" ||
    lstatSync(join(root, ".git"), { throwIfNoEntry: false }) ||
    (existsSync(join(root, "HEAD")) && existsSync(join(root, "objects")))
  ) {
    throw new Error(
      `Not a dedicated Eta data directory: ${dir}. Choose a separate empty directory.`,
    );
  }
  const defaultRoot = physicalPath(defaultDataDir(home));
  const foldedDefault =
    process.platform === "darwin" || process.platform === "win32"
      ? defaultRoot.toLowerCase()
      : undefined;
  const isDefault = (path: string): boolean => {
    if (path === defaultRoot) return true;
    if (foldedDefault === undefined || path.toLowerCase() !== foldedDefault)
      return false;
    // Case-only names on these systems may be aliases. Reserve the ambiguous name
    // until creation; on a case-sensitive volume, honor demonstrably distinct roots.
    const a = lstatSync(defaultRoot, { bigint: true, throwIfNoEntry: false });
    const b = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    return a && b ? a.dev === b.dev && a.ino === b.ino : !a && !b;
  };
  // Reset moves whole subtrees. A child instance would disappear with its parent's
  // reset even if it were running. Inspect only the ancestors, never the subtree.
  for (let parent = dirname(root); ; parent = dirname(parent)) {
    if (
      isDefault(parent) ||
      lstatSync(join(parent, PROFILE_ID_FILE), { throwIfNoEntry: false }) ||
      hasEtaDatabase(parent)
    )
      throw new Error(
        `Not a dedicated Eta data directory: ${dir} is inside another Eta data directory (${parent}). Choose a separate directory.`,
      );
    if (dirname(parent) === parent) break;
  }
  mkdirSync(root, { recursive: true, mode: 0o700 });
  if (isDefault(root)) return undefined;

  const marker = join(root, PROFILE_ID_FILE);
  const file = lstatSync(marker, { throwIfNoEntry: false });
  if (file) {
    const id =
      file.isFile() && file.size <= 38
        ? readFileSync(marker, "utf8").trim()
        : "";
    if (!UUID.test(id))
      throw new Error(
        `Invalid Eta profile marker in ${dir}; leaving its contents untouched.`,
      );
    return id;
  }
  const entries = opendirSync(root);
  try {
    if (entries.readSync() && !hasEtaDatabase(root))
      throw new Error(
        `Not a dedicated Eta data directory: ${dir} is neither empty nor an existing Eta profile. Nothing was moved.`,
      );
  } finally {
    entries.closeSync();
  }
  const id = randomUUID();
  writeFileSync(marker, `${id}\n`, { mode: 0o600, flag: "wx" });
  return id;
}
