/**
 * Starting over without losing anything. A reset moves what it takes away into
 * `<dataDir>/backups/reset-<time>[-factory]/`, renamed on the same disk, so it is instant and takes
 * no room; the archive can be put back whole, and is gone only when it is deleted.
 *
 * Two kinds. Resetting the data takes the user's content: the database, `config.json`, sessions,
 * agents, attachments, artifacts, plugins, routines, and anything else not named below. The access
 * token and `secret.key` stay: phones and browsers keep connecting with the same token, and what is
 * sealed opens. Machines added as daemons are rows of the database, so they are added again. A
 * factory reset takes those two as well.
 *
 * What stays either way: the backups and the log, the hosts' and daemons' programs and their
 * caches, the task worktrees (they belong to the user's repositories), and the files a running or
 * upgrading host writes about itself.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { claimHostProfile, PROFILE_ID_FILE } from "./host-profile";

const KEPT = new Set([
  PROFILE_ID_FILE,
  "backups",
  "logs.sqlite",
  "logs.sqlite-wal",
  "logs.sqlite-shm",
  "worktrees",
  "desktop",
  "bin",
  "daemon",
  "service",
  "unpacked",
  "run",
  "running-host.json",
  "upgrade.json",
  "upgrade-status.json",
  "upgrade.lock",
  "maintenance-status.json",
  "host-output.log",
]);

/** What lets phones and browsers in, and opens what the host sealed: kept by a data reset. */
const PAIRING = new Set(["access-token", "secret.key"]);

const MANIFEST = "reset.json";
const RESET_DIR = /^reset-(\d{8}T\d{6}Z)(-factory)?$/;

export interface ResetArchive {
  /** The directory's name in `backups/`. */
  name: string;
  path: string;
  /** Epoch milliseconds. */
  at: number;
  factory: boolean;
  /** What it holds, as it was named in the data directory. */
  entries: string[];
}

const stampOf = (at: Date): string =>
  at.toISOString().replace(/[-:]|\.\d+/g, "");

/** Move what a reset of this kind takes into a new archive. */
export function resetData(
  dataDir: string,
  options: { factory: boolean; now?: Date },
): ResetArchive {
  claimHostProfile(dataDir);
  const backups = join(dataDir, "backups");
  mkdirSync(backups, { recursive: true, mode: 0o700 });
  let at = options.now ?? new Date();
  const named = (when: Date): string =>
    `reset-${stampOf(when)}${options.factory ? "-factory" : ""}`;
  // Names go by the second: one taken already moves this one on.
  while (existsSync(join(backups, named(at))))
    at = new Date(at.getTime() + 1000);
  const name = named(at);
  const path = join(backups, name);
  mkdirSync(path, { mode: 0o700 });
  const entries = existsSync(dataDir)
    ? readdirSync(dataDir).filter(
        (entry) => !KEPT.has(entry) && (options.factory || !PAIRING.has(entry)),
      )
    : [];
  const archive: ResetArchive = {
    name,
    path,
    at: at.getTime(),
    factory: options.factory,
    entries,
  };
  // The manifest first: an archive cut short by a crash still says what it is.
  writeFileSync(
    join(path, MANIFEST),
    `${JSON.stringify({ at: archive.at, factory: archive.factory, entries }, null, 2)}\n`,
    { mode: 0o600 },
  );
  for (const entry of entries)
    renameSync(join(dataDir, entry), join(path, entry));
  return archive;
}

/** Every reset archive, newest first. */
export function listResets(dataDir: string): ResetArchive[] {
  const backups = join(dataDir, "backups");
  if (!existsSync(backups)) return [];
  return readdirSync(backups)
    .flatMap((name): ResetArchive[] => {
      const match = RESET_DIR.exec(name);
      if (match === null) return [];
      const path = join(backups, name);
      const manifest = JSON.parse(
        readFileSync(join(path, MANIFEST), "utf8"),
      ) as { at: number; factory: boolean; entries: string[] };
      return [{ name, path, ...manifest }];
    })
    .sort((a, b) => b.at - a.at);
}

/**
 * Put an archive back as the data directory, with no host on it. What is there now goes into an
 * archive of its own first, of the same kind, so this can be undone the same way.
 */
export function restoreReset(
  dataDir: string,
  name: string,
): { restored: ResetArchive; kept: ResetArchive } {
  const restored = listResets(dataDir).find((one) => one.name === name);
  if (restored === undefined) throw new Error(`there is no reset ${name}`);
  const kept = resetData(dataDir, { factory: restored.factory });
  for (const entry of restored.entries)
    if (existsSync(join(restored.path, entry)))
      renameSync(join(restored.path, entry), join(dataDir, entry));
  rmSync(join(restored.path, MANIFEST));
  rmdirSync(restored.path);
  return { restored, kept };
}

/** Delete an archive for good. */
export function removeReset(path: string): void {
  rmSync(path, { recursive: true, force: true });
}
