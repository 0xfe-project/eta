/**
 * Copies of the database to go back to: `<dataDir>/backups/<reason>-<time>-<version>.sqlite`.
 *
 * `VACUUM INTO` writes one consistent file, with the write-ahead log folded in, even under a
 * running host, and every copy is checked before anything depends on it. Beside each one: a
 * manifest (`.json`) that says what it is, and the `config.json` of that moment (`.config.json`).
 * `secret.key` stays where it is: the manifest keeps its fingerprint, so that a restore can tell
 * whether the values sealed in the copy still open.
 *
 * Each reason keeps its own newest few. A file of any other name is not ours to touch.
 */
import type { Migration } from "./db";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { databasePath } from "./db";

export type BackupReason = "upgrade" | "migration";

/** How many of each reason are kept, newest first; each is as big as the database. */
export const BACKUPS_KEPT: Record<BackupReason, number> = {
  upgrade: 3,
  migration: 3,
};

export interface Backup {
  /** The database file's name in `backups/`. */
  name: string;
  path: string;
  reason: BackupReason;
  /** Epoch milliseconds. */
  at: number;
  /** The host's version that made it. */
  version: string;
  /** The last migration the copy has; null when its manifest is missing. */
  migration: string | null;
  bytes: number;
  /** What `PRAGMA quick_check` said of the copy; null when its manifest is missing. */
  check: string | null;
  /** The fingerprint of `secret.key` when it was made; null when there was none. */
  key: string | null;
}

type Manifest = Omit<Backup, "name" | "path">;

const BACKUP_FILE = /^(upgrade|migration)-(\d{8}T\d{6}Z)-([\w.-]+)\.sqlite$/;

const backupDir = (dataDir: string): string => join(dataDir, "backups");

const stampOf = (at: Date): string =>
  at.toISOString().replace(/[-:]|\.\d+/g, "");

/** `20261127T065435Z` as epoch milliseconds. */
const timeOf = (stamp: string): number =>
  Date.parse(
    stamp.replace(
      /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/,
      "$1-$2-$3T$4:$5:$6Z",
    ),
  );

const manifestPath = (path: string): string =>
  path.replace(/\.sqlite$/, ".json");
const configPath = (path: string): string =>
  path.replace(/\.sqlite$/, ".config.json");

/** The first 16 hex digits of the key's hash; null when the data directory has no key yet. */
function keyFingerprint(dataDir: string): string | null {
  const path = join(dataDir, "secret.key");
  if (!existsSync(path)) return null;
  return createHash("sha256")
    .update(readFileSync(path))
    .digest("hex")
    .slice(0, 16);
}

/** What `PRAGMA quick_check` says of a database file. */
function checkDatabase(path: string): string {
  const db = new Database(path, { readonly: true });
  try {
    return (
      db.query<{ quick_check: string }, []>("PRAGMA quick_check").get()
        ?.quick_check ?? "no answer"
    );
  } finally {
    db.close();
  }
}

/** The migrations that have run on `db`; none when it has never been migrated. */
function migrationsOf(db: Database): string[] {
  const known = db
    .query("SELECT 1 FROM sqlite_master WHERE name = 'eta_migrations'")
    .get();
  if (known === null) return [];
  return db
    .query<{ id: string }, []>("SELECT id FROM eta_migrations ORDER BY id")
    .all()
    .map((row) => row.id);
}

/**
 * Copy the database aside, leaving the newest few of `reason`. Undefined when there is none yet.
 * A copy that does not pass its check is removed, and that is an error.
 */
export function backupDatabase(
  dataDir: string,
  reason: BackupReason,
  version: string,
  now: Date = new Date(),
): Backup | undefined {
  if (!existsSync(databasePath(dataDir))) return undefined;
  const dir = backupDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const named = (at: Date): string =>
    `${reason}-${stampOf(at)}-${version.replace(/[^\w.-]/g, "_")}.sqlite`;
  // Names go by the second: one taken already moves this one on.
  let at = now;
  while (existsSync(join(dir, named(at)))) at = new Date(at.getTime() + 1000);
  const name = named(at);
  const path = join(dir, name);
  const source = new Database(databasePath(dataDir), { readonly: true });
  let migration: string | null;
  try {
    source.run("PRAGMA busy_timeout = 5000");
    migration = migrationsOf(source).at(-1) ?? null;
    source.query("VACUUM INTO ?").run(path);
  } finally {
    source.close();
  }
  chmodSync(path, 0o600);
  // The file is what a failed change comes back to, so it is read before anything depends on it.
  const check = checkDatabase(path);
  if (check !== "ok") {
    removeBackup(path);
    throw new Error(`the backup ${path} is damaged: ${check}`);
  }
  const manifest: Manifest = {
    reason,
    at: at.getTime(),
    version,
    migration,
    bytes: statSync(path).size,
    check,
    key: keyFingerprint(dataDir),
  };
  writeFileSync(manifestPath(path), `${JSON.stringify(manifest, null, 2)}\n`, {
    mode: 0o600,
  });
  const config = join(dataDir, "config.json");
  if (existsSync(config)) {
    copyFileSync(config, configPath(path));
    chmodSync(configPath(path), 0o600);
  }
  for (const old of listBackups(dataDir)
    .filter((one) => one.reason === reason)
    .slice(BACKUPS_KEPT[reason]))
    removeBackup(old.path);
  return { name, path, ...manifest };
}

function removeBackup(path: string): void {
  for (const file of [path, manifestPath(path), configPath(path)])
    rmSync(file, { force: true });
}

/** Every backup, newest first. One without a manifest (an older host's) is what its name says. */
export function listBackups(dataDir: string): Backup[] {
  const dir = backupDir(dataDir);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .flatMap((name): Backup[] => {
      const match = BACKUP_FILE.exec(name);
      if (match === null) return [];
      const path = join(dir, name);
      const named: Manifest = {
        reason: match[1] as BackupReason,
        at: timeOf(match[2]!),
        version: match[3]!,
        migration: null,
        bytes: statSync(path).size,
        check: null,
        key: null,
      };
      return [{ name, path, ...named, ...readManifest(path) }];
    })
    .sort((a, b) => b.at - a.at || b.name.localeCompare(a.name));
}

function readManifest(path: string): Partial<Manifest> {
  if (!existsSync(manifestPath(path))) return {};
  return JSON.parse(
    readFileSync(manifestPath(path), "utf8"),
  ) as Partial<Manifest>;
}

/** Put a backup back, with nothing holding the database open. The backup stays. */
export function restoreDatabase(dataDir: string, backup: string): void {
  const target = databasePath(dataDir);
  const part = `${target}.restore`;
  copyFileSync(backup, part);
  // A write-ahead log belongs to the file it grew beside: left here, it is replayed onto the backup.
  rmSync(`${target}-wal`, { force: true });
  rmSync(`${target}-shm`, { force: true });
  renameSync(part, target);
}

/**
 * Before migrations change a database that has been migrated before, a copy of it as it was. A new
 * database, or one with nothing to run, is left alone.
 */
export function backupBeforeMigrating(
  dataDir: string,
  db: Database,
  migrations: readonly Migration[],
  version: string,
): Backup | undefined {
  const applied = new Set(migrationsOf(db));
  if (applied.size === 0) return undefined;
  if (migrations.every((migration) => applied.has(migration.id)))
    return undefined;
  return backupDatabase(dataDir, "migration", version);
}
