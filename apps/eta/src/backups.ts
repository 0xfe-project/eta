/**
 * Copies of the database to go back to: `<dataDir>/backups/<reason>-<time>-<version>.sqlite`.
 *
 * `VACUUM INTO` writes one consistent file, with the write-ahead log folded in, even under a
 * running host, and every copy is checked before anything depends on it. Beside each one: a
 * manifest (`.json`) that says what it is, with the hash its file is read against later, and the
 * settings from `config.json` without keys or request headers (`.config.json`).
 * `secret.key` stays where it is: the manifest keeps its fingerprint, so that a restore can tell
 * whether the values sealed in the copy still open.
 *
 * Each reason keeps its own newest few. A file of any other name is not ours to touch.
 *
 * A copy is written as `<name>.part` and takes its name once it has passed its check, so a host
 * that stops while one is being made leaves no file that looks like a backup. A running host makes
 * and reads them on a thread of its own (`backup-thread.ts`).
 *
 * The daily backups and the ones the user made can also be copied to a folder elsewhere, on
 * another disk or one that is synced: `backups/` stays what a restore reads, and the folder is for
 * when the computer is lost. `secret.key` is not copied there.
 */
import type {
  BackupFailure,
  BackupReason,
  BackupSettings,
} from "@eta/client-contracts";
import type { DatabaseMark } from "./database-mark";
import type { Migration } from "./db";
import type { SettingStore } from "./settings/store";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import {
  copyFile,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { Database } from "bun:sqlite";
import { inBackupThread } from "./backup-thread";
import { checkDatabaseIfDue, noteChecked } from "./database-failure";
import { markOf, stampPutBack } from "./database-mark";
import { databasePath } from "./db";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * How many of each reason are kept, newest first; each is as big as the database. The daily ones
 * are as many as the settings say, and the ones the user made are kept until they delete them.
 */
export const BACKUPS_KEPT: Record<
  Exclude<BackupReason, "daily" | "manual">,
  number
> = {
  upgrade: 3,
  migration: 3,
  restore: 3,
};

const MB = 1024 * 1024;

const DEFAULT_BACKUP_SETTINGS: Required<BackupSettings> = {
  auto: true,
  keepDaily: 7,
  maxBytes: 1024 * MB,
  copyTo: null,
};

const SETTING = {
  auto: "backup.auto",
  keepDaily: "backup.keepDaily",
  maxBytes: "backup.maxBytes",
  copyTo: "backup.copyTo",
} as const;

const COPY_FAILED_SETTING = "backup.copyFailed";
/** The names this host copied to the folder: what it may remove from there. */
const COPIED_SETTING = "backup.copied";

const positive = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0;

/** Why `folder` cannot take copies of the backups; undefined when it can. */
function unfit(folder: string, dataDir: string): string | undefined {
  if (!isAbsolute(folder)) return "it is not a full path";
  const inside = relative(resolve(dataDir), resolve(folder));
  if (inside === "" || (!inside.startsWith("..") && !isAbsolute(inside)))
    return "it is inside the data directory";
  try {
    if (!statSync(folder).isDirectory()) return "it is not a folder";
    accessSync(folder, constants.W_OK);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return undefined;
}

/** Change what is given; a value that is not one is an error. */
export function setBackupSettings(
  settings: Pick<SettingStore, "get" | "set">,
  change: Partial<BackupSettings>,
  dataDir: string,
): Required<BackupSettings> {
  if (typeof change.copyTo === "string") {
    const why = unfit(change.copyTo, dataDir);
    if (why !== undefined) throw new Error(`invalid_setting: copyTo: ${why}`);
  }
  if (change.keepDaily !== undefined && !positive(change.keepDaily))
    throw new Error("invalid_setting: keepDaily");
  if (
    change.maxBytes !== undefined &&
    change.maxBytes !== null &&
    !positive(change.maxBytes)
  )
    throw new Error("invalid_setting: maxBytes");
  if (change.auto !== undefined) settings.set(SETTING.auto, change.auto);
  if (change.keepDaily !== undefined)
    settings.set(SETTING.keepDaily, change.keepDaily);
  if (change.maxBytes !== undefined)
    settings.set(SETTING.maxBytes, change.maxBytes);
  if (change.copyTo !== undefined) {
    settings.set(SETTING.copyTo, change.copyTo);
    // What went wrong with another folder is not this one's.
    settings.set(COPY_FAILED_SETTING, null);
  }
  return backupSettings(settings);
}

/** The settings as stored; a value that is not one is the default. */
export function backupSettings(
  settings: Pick<SettingStore, "get">,
): Required<BackupSettings> {
  const auto = settings.get(SETTING.auto);
  const keepDaily = settings.get(SETTING.keepDaily);
  const maxBytes = settings.get(SETTING.maxBytes);
  const copyTo = settings.get(SETTING.copyTo);
  return {
    copyTo: typeof copyTo === "string" ? copyTo : null,
    auto: typeof auto === "boolean" ? auto : DEFAULT_BACKUP_SETTINGS.auto,
    keepDaily: positive(keepDaily)
      ? keepDaily
      : DEFAULT_BACKUP_SETTINGS.keepDaily,
    maxBytes:
      maxBytes === null || positive(maxBytes)
        ? maxBytes
        : DEFAULT_BACKUP_SETTINGS.maxBytes,
  };
}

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
  /** `ok`, or what is wrong with the file; null when its manifest is missing. */
  check: string | null;
  /** When the file was last read and found as `check` says; null when it never was. */
  checkedAt: number | null;
  /** The file's SHA-256 when it passed its check; null when an older host made it. */
  sha256: string | null;
  /** The fingerprint of `secret.key` when it was made; null when there was none. */
  key: string | null;
  /** The database's mark (`database-mark.ts`); null when it had none or the manifest says none. */
  mark: DatabaseMark | null;
}

type Manifest = Omit<Backup, "name" | "path">;

const BACKUP_FILE =
  /^(upgrade|migration|daily|restore|manual)-(\d{8}T\d{6}Z)-([\w.-]+)\.sqlite$/;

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

/** A header of any name can carry a key. Search keys have had both singular and plural forms. */
function configForBackup(raw: string): string | undefined {
  try {
    const config: unknown = JSON.parse(raw);
    if (!config || typeof config !== "object" || Array.isArray(config))
      return undefined;
    return JSON.stringify(config, (key, value: unknown) => {
      if (key === "apiKey" || key === "apiKeys" || key === "headers")
        return undefined;
      if (key === "baseUrl" || key === "proxyUrl" || key === "searxngUrl") {
        const url = typeof value === "string" && URL.parse(value);
        if (!url || !["http:", "https:"].includes(url.protocol))
          return undefined;
        if (url.username || url.password || url.search || url.hash)
          return url.origin + url.pathname;
      }
      return value;
    });
  } catch {
    // A broken config must neither stop the database backup nor be copied verbatim.
    return undefined;
  }
}

/** The first 16 hex digits of the key's hash; null when the data directory has no key yet. */
export function keyFingerprint(dataDir: string): string | null {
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

/** The SHA-256 of a file, read a piece at a time: a backup is as big as the database. */
function hashOf(path: string): string {
  const hash = createHash("sha256");
  const piece = Buffer.allocUnsafe(1024 * 1024);
  const file = openSync(path, "r");
  try {
    let read = readSync(file, piece);
    while (read > 0) {
      hash.update(piece.subarray(0, read));
      read = readSync(file, piece);
    }
  } finally {
    closeSync(file);
  }
  return hash.digest("hex");
}

/** The same, without holding the host while a slow disk answers. */
async function hashOfSlowly(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const piece of createReadStream(path))
    hash.update(piece as Buffer);
  return hash.digest("hex");
}

/**
 * Read a backup's file again: `ok`, or what is wrong with it. A file whose hash is the one it had
 * when it passed its check is the same file; one without a hash is checked as a database.
 */
function readBackup(backup: Pick<Backup, "path" | "sha256">): string {
  try {
    if (backup.sha256 !== null)
      return hashOf(backup.path) === backup.sha256
        ? "ok"
        : "the file changed after the backup was made";
    return checkDatabase(backup.path);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Read a backup's file again and note in its manifest what was found, and when. */
function verifyBackup(backup: Backup, now: number): Backup {
  const check = readBackup(backup);
  const { name, path, ...manifest } = backup;
  const verified: Manifest = {
    ...manifest,
    check,
    checkedAt: now,
    // An older host's copy is read against this hash from now on.
    sha256: backup.sha256 ?? (check === "ok" ? hashOf(path) : null),
  };
  writeManifest(path, verified);
  return { name, path, ...verified };
}

function writeManifest(path: string, manifest: Manifest): void {
  writeFileSync(manifestPath(path), `${JSON.stringify(manifest, null, 2)}\n`, {
    mode: 0o600,
  });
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
 * Copy the database aside, leaving the newest `keep` of `reason`. Undefined when there is none
 * yet. A copy that does not pass its check is removed, and that is an error.
 */
export function backupDatabase(
  dataDir: string,
  reason: BackupReason,
  version: string,
  now: Date = new Date(),
  keep: number = reason === "daily"
    ? DEFAULT_BACKUP_SETTINGS.keepDaily
    : reason === "manual"
      ? Number.POSITIVE_INFINITY
      : BACKUPS_KEPT[reason],
): Backup | undefined {
  if (!existsSync(databasePath(dataDir))) return undefined;
  const dir = backupDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const named = (at: Date): string =>
    `${reason}-${stampOf(at)}-${version.replace(/[^\w.-]/g, "_")}.sqlite`;
  // A manifest or config left without its database still occupies the name.
  const taken = (path: string): boolean =>
    existsSync(path) ||
    existsSync(manifestPath(path)) ||
    existsSync(configPath(path));
  let at = now;
  while (taken(join(dir, named(at)))) at = new Date(at.getTime() + 1000);
  const name = named(at);
  const path = join(dir, name);
  const part = `${path}.part`;
  // What a host that stopped in the middle left: a day on, nothing is still writing it.
  for (const file of readdirSync(dir)) {
    const left = join(dir, file);
    if (
      file.endsWith(".sqlite.part") &&
      now.getTime() - statSync(left).mtimeMs > DAY
    )
      rmSync(left, { force: true });
  }
  rmSync(part, { force: true });
  const source = new Database(databasePath(dataDir), { readonly: true });
  let migration: string | null;
  let mark: DatabaseMark | null;
  let sha256: string;
  try {
    source.run("PRAGMA busy_timeout = 5000");
    migration = migrationsOf(source).at(-1) ?? null;
    mark = markOf(source) ?? null;
    source.query("VACUUM INTO ?").run(part);
    chmodSync(part, 0o600);
    // The file is what a failed change comes back to, so it is read before anything depends on it.
    const read = checkDatabase(part);
    if (read !== "ok")
      throw new Error(`the backup ${path} is damaged: ${read}`);
    sha256 = hashOf(part);
    renameSync(part, path);
  } catch (error) {
    rmSync(part, { force: true });
    throw error;
  } finally {
    source.close();
  }
  const check = "ok";
  const manifest: Manifest = {
    reason,
    at: at.getTime(),
    version,
    migration,
    bytes: statSync(path).size,
    check,
    checkedAt: at.getTime(),
    sha256,
    key: keyFingerprint(dataDir),
    mark,
  };
  writeManifest(path, manifest);
  const config = join(dataDir, "config.json");
  if (existsSync(config)) {
    const snapshot = configForBackup(readFileSync(config, "utf8"));
    if (snapshot !== undefined)
      writeFileSync(configPath(path), snapshot, { mode: 0o600, flag: "wx" });
  }
  for (const old of listBackups(dataDir)
    .filter((one) => one.reason === reason)
    .slice(keep))
    removeBackup(old.path);
  return { name, path, ...manifest };
}

/** What the backup thread is asked to do. */
export type BackupJob =
  | {
      do: "backup";
      dataDir: string;
      reason: BackupReason;
      version: string;
      now: number;
      keep?: number;
    }
  | { do: "verify"; backup: Backup; now: number }
  | { do: "check"; dataDir: string; now: number };

/** What comes of each: the copy made, the backup as it was read, what the check said. */
export type BackupJobResult<Job extends BackupJob> = Job extends {
  do: "backup";
}
  ? Backup | undefined
  : Job extends { do: "verify" }
    ? Backup
    : { ok: true } | { ok: false; result: string };

/** Do one, on the thread this is called on. */
export function doBackupJob<Job extends BackupJob>(
  job: Job,
): BackupJobResult<Job>;
export function doBackupJob(job: BackupJob): unknown {
  if (job.do === "backup")
    return backupDatabase(
      job.dataDir,
      job.reason,
      job.version,
      new Date(job.now),
      job.keep,
    );
  if (job.do === "verify") return verifyBackup(job.backup, job.now);
  const db = new Database(databasePath(job.dataDir), { readonly: true });
  try {
    checkDatabaseIfDue(db, { force: true, now: job.now });
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      result: error instanceof Error ? error.message : String(error),
    };
  } finally {
    db.close();
  }
}

export function removeBackup(path: string): void {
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
        checkedAt: null,
        sha256: null,
        key: null,
        mark: null,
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

/**
 * Put a backup back, with nothing holding the database open. The backup stays. It gets a mark
 * above every one known: put back on purpose, it is not a database that went back.
 */
export function restoreDatabase(dataDir: string, backup: string): void {
  const target = databasePath(dataDir);
  const part = `${target}.restore`;
  copyFileSync(backup, part);
  // A write-ahead log belongs to the file it grew beside: left here, it is replayed onto the backup.
  rmSync(`${target}-wal`, { force: true });
  rmSync(`${target}-shm`, { force: true });
  renameSync(part, target);
  stampPutBack(dataDir, listBackups(dataDir), Date.now());
}

export interface Restored {
  restored: Backup;
  /** The database as it was before, as a backup of its own. */
  kept?: Backup;
  /** Where a database that could not be copied was moved instead. */
  broken?: string;
  /** The copy was sealed under another `secret.key`: what it sealed does not open. */
  keyChanged: boolean;
  /** The copy has migrations this build does not carry. */
  ahead: boolean;
}

/**
 * Put the backup named `name` back, with no host on the database. The database as it is goes
 * first: copied as a `restore` backup, or, when it cannot be read, moved aside as it is.
 */
export function restoreBackup(
  dataDir: string,
  name: string,
  build: { version: string; migrations: readonly Migration[] },
): Restored {
  const restored = listBackups(dataDir).find((one) => one.name === name);
  if (restored === undefined) throw new Error(`there is no backup ${name}`);
  const now = new Date();
  const { check } = verifyBackup(restored, now.getTime());
  if (check !== "ok")
    throw new Error(`the backup ${name} is damaged: ${check}`);
  let kept: Backup | undefined;
  let broken: string | undefined;
  try {
    kept = backupDatabase(dataDir, "restore", build.version, now);
  } catch {
    broken = join(backupDir(dataDir), `broken-${stampOf(now)}.sqlite`);
    for (const suffix of ["", "-wal", "-shm"])
      if (existsSync(`${databasePath(dataDir)}${suffix}`))
        renameSync(`${databasePath(dataDir)}${suffix}`, `${broken}${suffix}`);
  }
  restoreDatabase(dataDir, restored.path);
  const key = keyFingerprint(dataDir);
  return {
    restored,
    ...(kept === undefined ? {} : { kept }),
    ...(broken === undefined ? {} : { broken }),
    // With no key here a new one is made at the next start, and that is another key too.
    keyChanged: restored.key !== null && restored.key !== key,
    ahead:
      restored.migration !== null &&
      !build.migrations.some(({ id }) => id === restored.migration),
  };
}

/** What is left to run on a database that has been migrated before; none on a new one. */
export function migrationsToRun(
  db: Database,
  migrations: readonly Migration[],
): Migration[] {
  const applied = new Set(migrationsOf(db));
  if (applied.size === 0) return [];
  return migrations.filter((migration) => !applied.has(migration.id));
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
  if (migrationsToRun(db, migrations).length === 0) return undefined;
  return backupDatabase(dataDir, "migration", version);
}

/** How long a backup goes before its file is read again. */
const VERIFY_EVERY = 7 * DAY;
const FAILED_SETTING = "backup.failed";

/** The last daily backup that failed, until one succeeds; of `copy`, the last copy to the folder. */
export function backupFailure(
  settings: Pick<SettingStore, "get">,
  of: "daily" | "copy" = "daily",
): BackupFailure | null {
  const failed = settings.get(
    of === "daily" ? FAILED_SETTING : COPY_FAILED_SETTING,
  ) as Partial<BackupFailure> | null;
  return typeof failed?.at === "number" && typeof failed.message === "string"
    ? { at: failed.at, message: failed.message }
    : null;
}
/** The first look waits for the host to be up: a start is not held up by a copy. */
const FIRST_LOOK = 60 * 1000;

const copying = new Map<string, Promise<void>>();

/**
 * Bring the folder the settings name up to the daily backups and the ones the user made: copy
 * what it lacks, each read back against its hash, and remove what this host put there and no
 * longer keeps. One at a time for a data directory; a failure is kept until a run gets through.
 */
export function copyBackups(
  dataDir: string,
  settings: Pick<SettingStore, "get" | "set">,
  now: number = Date.now(),
): Promise<void> {
  const running = copying.get(dataDir);
  if (running !== undefined) return running;
  const run = copyOut(dataDir, settings)
    .then(() => {
      if (backupFailure(settings, "copy") !== null)
        settings.set(COPY_FAILED_SETTING, null);
    })
    .catch((error: unknown) => {
      settings.set(COPY_FAILED_SETTING, {
        at: now,
        message: error instanceof Error ? error.message : String(error),
      });
    })
    .finally(() => copying.delete(dataDir));
  copying.set(dataDir, run);
  return run;
}

/**
 * Copy `from` to `to`.part as a new file: what is at that name already, a link left there to
 * lead the write elsewhere included, is removed and never written through.
 */
async function copyAside(from: string, to: string): Promise<void> {
  await rm(`${to}.part`, { force: true });
  await copyFile(from, `${to}.part`, constants.COPYFILE_EXCL);
}

async function copyOut(
  dataDir: string,
  settings: Pick<SettingStore, "get" | "set">,
): Promise<void> {
  const folder = backupSettings(settings).copyTo;
  if (folder === null) return;
  // A folder that is away, a disk unplugged, is said as it is: nothing is taken as removed.
  await stat(folder);
  const kept = listBackups(dataDir).filter(
    (one) =>
      (one.reason === "daily" || one.reason === "manual") && one.check === "ok",
  );
  const stored = settings.get(COPIED_SETTING);
  const copied = new Set(
    Array.isArray(stored)
      ? stored.filter((name): name is string => typeof name === "string")
      : [],
  );
  const note = (): void => settings.set(COPIED_SETTING, [...copied]);
  for (const name of [...copied]) {
    if (kept.some((one) => one.name === name)) continue;
    for (const file of [name, manifestPath(name), configPath(name)])
      await rm(join(folder, file), { force: true });
    copied.delete(name);
    note();
  }
  // Oldest first: a run that is cut short has the earlier ones whole.
  for (const one of [...kept].reverse()) {
    // The manifest goes last, so a copy that has one is whole.
    if (
      copied.has(one.name) &&
      existsSync(join(folder, manifestPath(one.name)))
    )
      continue;
    const target = join(folder, one.name);
    await copyAside(one.path, target);
    if (
      one.sha256 !== null &&
      (await hashOfSlowly(`${target}.part`)) !== one.sha256
    ) {
      await rm(`${target}.part`, { force: true });
      throw new Error(
        `the copy of ${one.name} in ${folder} does not read back as written`,
      );
    }
    await rename(`${target}.part`, target);
    copied.add(one.name);
    note();
    // Older hosts saved the whole config. Filter it before even the temporary file is written.
    if (existsSync(configPath(one.path))) {
      const snapshot = configForBackup(
        await readFile(configPath(one.path), "utf8"),
      );
      if (snapshot !== undefined) {
        const part = `${configPath(target)}.part`;
        await rm(part, { force: true });
        await writeFile(part, snapshot, { mode: 0o600, flag: "wx" });
        await rename(part, configPath(target));
      }
    }
    if (existsSync(manifestPath(one.path))) {
      await copyAside(manifestPath(one.path), manifestPath(target));
      await rename(`${manifestPath(target)}.part`, manifestPath(target));
    }
  }
}

interface DailyBackupsDeps {
  dataDir: string;
  settings: Pick<SettingStore, "get" | "set">;
  version: string;
  /** False leaves the clock off; `look()` is then the only way it backs up. */
  timer?: boolean;
  now?: () => number;
  warn?: (message: string) => void;
}

/**
 * A copy a day while the host runs: looked at a minute after the start and every hour, made when
 * the newest is a day old. The settings are read on every look. Each look also reads one backup's
 * file again, the one longest unread, so that a copy that went bad is known before it is needed.
 */
export class DailyBackups {
  readonly #deps: DailyBackupsDeps;
  #looking = false;
  #timers: ReturnType<typeof setTimeout>[] = [];

  constructor(deps: DailyBackupsDeps) {
    this.#deps = deps;
  }

  start(): void {
    if (this.#deps.timer === false || this.#timers.length > 0) return;
    this.#timers = [
      setTimeout(() => void this.look(), FIRST_LOOK),
      setInterval(() => void this.look(), HOUR),
    ];
    for (const timer of this.#timers)
      (timer as { unref?: () => void }).unref?.();
  }

  stop(): void {
    for (const timer of this.#timers.splice(0)) clearTimeout(timer);
  }

  /** Back up if a day has gone by, then keep what the settings allow. The copy it made, if any. */
  async look(): Promise<Backup | undefined> {
    // A look that takes more than the hour is still the one looking.
    if (this.#looking) return undefined;
    this.#looking = true;
    const now = this.#deps.now?.() ?? Date.now();
    try {
      return await this.#backUp(now);
    } finally {
      await this.#verifyOne(now);
      this.#looking = false;
      void copyBackups(this.#deps.dataDir, this.#deps.settings, now);
    }
  }

  async #verifyOne(now: number): Promise<void> {
    try {
      const due = listBackups(this.#deps.dataDir)
        .filter(
          (one) =>
            (one.check === null || one.check === "ok") &&
            now - (one.checkedAt ?? 0) >= VERIFY_EVERY,
        )
        .sort((a, b) => (a.checkedAt ?? 0) - (b.checkedAt ?? 0))[0];
      if (due === undefined) return;
      const { check } = await inBackupThread({
        do: "verify",
        backup: due,
        now,
      });
      if (check !== "ok")
        this.#deps.warn?.(`[eta] the backup ${due.name} is damaged: ${check}`);
    } catch (error) {
      this.#deps.warn?.(
        `[eta] the backups could not be verified: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async #backUp(now: number): Promise<Backup | undefined> {
    const { dataDir, version } = this.#deps;
    const settings = backupSettings(this.#deps.settings);
    if (!settings.auto) return undefined;
    try {
      const newest = listBackups(dataDir).find((one) => one.reason === "daily");
      if (newest !== undefined && now - newest.at < DAY) return undefined;
      const made = await inBackupThread({
        do: "backup",
        dataDir,
        reason: "daily",
        version,
        now,
        keep: settings.keepDaily,
      });
      // The copy read every page and passed its check: the database is whole as of now.
      if (made !== undefined) noteChecked(this.#deps.settings, now);
      if (backupFailure(this.#deps.settings) !== null)
        this.#deps.settings.set(FAILED_SETTING, null);
      if (settings.maxBytes !== null) {
        let total = 0;
        for (const [index, one] of listBackups(dataDir)
          .filter((backup) => backup.reason === "daily")
          .entries()) {
          total += one.bytes;
          // The newest stays, however big it is.
          if (index > 0 && total > settings.maxBytes) removeBackup(one.path);
        }
      }
      return made;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.#deps.settings.set(FAILED_SETTING, { at: now, message });
      this.#deps.warn?.(`[eta] the daily database backup failed: ${message}`);
      return undefined;
    }
  }
}
