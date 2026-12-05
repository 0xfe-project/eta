/**
 * A database that went back in time: SQLite drops a damaged write-ahead log from its first bad
 * frame on without an error, and an older copy can be put in the database's place. Either way the
 * host would start on it and what was written since would be gone without a word.
 *
 * So the host keeps a mark, a count that only goes up, in the database (`database.mark`) and beside
 * it (`database-mark.json`). The database is written first, then the file, so the file never says
 * more than a committed write. A file ahead of the database on the next start means the database
 * lost writes. A new mark is always above every mark known, so a database put back on purpose
 * starts a timeline of its own above the one it left.
 */
import type { Backup } from "./backups";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { Database } from "xmas:sqlite";
import { databasePath } from "./db";
import { SettingStore } from "./settings/store";
import { writePrivateFileSync } from "./private-file";
import { unrefTimer } from "./timers";

export interface DatabaseMark {
  count: number;
  /** Epoch milliseconds of the write that set it. */
  at: number;
}

const SETTING = "database.mark";
const FILE = "database-mark.json";

const markFilePath = (dataDir: string): string => join(dataDir, FILE);

const isMark = (value: unknown): value is DatabaseMark =>
  typeof value === "object" &&
  value !== null &&
  Number.isSafeInteger((value as DatabaseMark).count) &&
  typeof (value as DatabaseMark).at === "number";

/** The mark in the database; undefined when it has none, or no settings yet. */
export function markOf(db: Database): DatabaseMark | undefined {
  const settings = db
    .query("SELECT 1 FROM sqlite_master WHERE name = 'setting'")
    .get();
  if (settings === null) return undefined;
  const value = new SettingStore(db).get(SETTING);
  return isMark(value) ? value : undefined;
}

/** The mark beside the database; undefined when there is none or it does not read as one. */
export function readMarkFile(dataDir: string): DatabaseMark | undefined {
  const path = markFilePath(dataDir);
  if (!existsSync(path)) return undefined;
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isMark(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function writeMarkFile(dataDir: string, mark: DatabaseMark): void {
  const path = markFilePath(dataDir);
  writePrivateFileSync(`${path}.part`, `${JSON.stringify(mark)}\n`);
  renameSync(`${path}.part`, path);
}

/**
 * Set a new mark, above the database's own and `floor`: in the database, committed, then beside
 * it. The count is read and written in one transaction, so two hosts on one directory can only
 * leave the file behind the database, never ahead of it.
 */
export function advanceMark(
  db: Database,
  dataDir: string,
  options: { now: number; floor?: number },
): DatabaseMark {
  const settings = new SettingStore(db);
  const mark = db.transaction((): DatabaseMark => {
    const count = Math.max(markOf(db)?.count ?? 0, options.floor ?? 0, 0) + 1;
    const next = { count, at: options.now };
    settings.set(SETTING, next);
    return next;
  })();
  writeMarkFile(dataDir, mark);
  return mark;
}

/** The highest mark known: beside the database and in the backups' manifests. */
export function highestMark(
  dataDir: string,
  backups: readonly Pick<Backup, "mark">[],
): number {
  return Math.max(
    readMarkFile(dataDir)?.count ?? 0,
    ...backups.map((one) => one.mark?.count ?? 0),
  );
}

/**
 * Whether a backup holds more than a database with `mark`: its own mark is higher, or, made before
 * marks were kept, it was made after that mark. A copy that did not pass its check holds nothing.
 */
export function holdsMore(
  backup: Pick<Backup, "check" | "mark" | "at">,
  mark: DatabaseMark | undefined,
): boolean {
  return (
    backup.check === "ok" &&
    (backup.mark === null
      ? backup.at > (mark?.at ?? 0)
      : backup.mark.count > (mark?.count ?? 0))
  );
}

export interface Rollback {
  /** The mark the database has; undefined when it has none. */
  found: DatabaseMark | undefined;
  /** The mark the host left beside it. */
  expected: DatabaseMark;
  /**
   * The newest backup that holds more than the database does. Never for a database with no mark:
   * an older build that put a backup back leaves one just like a database that lost even its first
   * mark, and stopping on a database put back on purpose would be worse than going on.
   */
  newer: Backup | undefined;
}

/** Whether the database holds less than the host last left in it. */
export function rollbackOf(
  db: Database,
  dataDir: string,
  backups: readonly Backup[],
): Rollback | undefined {
  const expected = readMarkFile(dataDir);
  if (expected === undefined) return undefined;
  const found = markOf(db);
  if (found !== undefined && found.count >= expected.count) return undefined;
  const newer =
    found === undefined
      ? undefined
      : backups.find((one) => holdsMore(one, found));
  return { found, expected, newer };
}

/**
 * Copy the write-ahead log as it is, once for each mark that went missing: it holds what SQLite
 * dropped, and closing the last connection folds the rest in and removes it. The database itself
 * stays where it is. The path of the copy; undefined when there is no log.
 */
export function keepRolledBack(
  dataDir: string,
  expected: DatabaseMark,
): string | undefined {
  const log = `${databasePath(dataDir)}-wal`;
  if (!existsSync(log)) return undefined;
  const dir = join(dataDir, "backups");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const kept = join(dir, `rolledback-${expected.count}.sqlite-wal`);
  if (!existsSync(kept)) copyFileSync(log, kept);
  return kept;
}

/**
 * After a database was put in place on purpose: a mark above every one known, so that what it
 * left behind does not read as newer. A database with no settings has no place for a mark, and
 * then the file goes: there is nothing to compare it with.
 */
export function stampPutBack(
  dataDir: string,
  backups: readonly Pick<Backup, "mark">[],
  now: number,
): void {
  const db = new Database(databasePath(dataDir));
  try {
    const settings = db
      .query("SELECT 1 FROM sqlite_master WHERE name = 'setting'")
      .get();
    if (settings === null) rmSync(markFilePath(dataDir), { force: true });
    else
      advanceMark(db, dataDir, { now, floor: highestMark(dataDir, backups) });
  } finally {
    db.close();
  }
}

const changesOf = (db: Database): number =>
  db.query<{ n: number }, []>("SELECT total_changes() AS n").get()!.n;

/**
 * Mark the database once a minute when it was written to, and once more at `close`. Losing the
 * writes of the last minute goes unseen; losing more does not.
 */
export function keepMarking(
  db: Database,
  dataDir: string,
  every = 60_000,
): { close: () => void } {
  let seen = changesOf(db);
  const mark = (): void => {
    try {
      if (changesOf(db) === seen) return;
      advanceMark(db, dataDir, { now: Date.now() });
      seen = changesOf(db);
    } catch (error) {
      console.warn(
        `[eta] database: the mark was not set: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  const timer = setInterval(mark, every);
  unrefTimer(timer);
  return {
    close() {
      clearInterval(timer);
      mark();
    },
  };
}
