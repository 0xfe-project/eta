/**
 * Why a start stopped at the database, in a few kinds a person can act on: the file is not a
 * database, it is damaged, a migration failed, the disk refused, or it went back to an older state
 * that a backup holds more than. The host exits with
 * `DATABASE_EXIT` and its last line on stderr is `{"failure":"database","kind":…}`, which the
 * desktop app and the command line read.
 */
import type { Database } from "bun:sqlite";
import type { SettingStore } from "./settings/store";

/** The exit status of a host that did not start because of its database. */
export const DATABASE_EXIT = 3;

export type DatabaseFailureKind =
  | "notadb"
  | "corrupt"
  | "migration"
  | "disk"
  | "rolledback";

export class DatabaseFailure extends Error {
  readonly kind: DatabaseFailureKind;
  /** The migration that failed. */
  readonly migration: string | undefined;
  /** The copy made before the migrations ran; for `rolledback`, the backup that holds more. */
  readonly backup: string | undefined;

  constructor(
    kind: DatabaseFailureKind,
    message: string,
    options: { cause?: unknown; migration?: string; backup?: string } = {},
  ) {
    super(message, { cause: options.cause });
    this.name = "DatabaseFailure";
    this.kind = kind;
    this.migration = options.migration;
    this.backup = options.backup;
  }

  /** The line the host ends with; `program` is how to run it from a terminal (`program.ts`). */
  statusLine(program?: string, argv?: readonly string[]): string {
    return JSON.stringify({
      failure: "database",
      kind: this.kind,
      detail: this.message,
      ...(program === undefined ? {} : { program }),
      // The same as words, for an app that runs `restore` itself.
      ...(argv === undefined ? {} : { argv }),
      ...(this.migration === undefined ? {} : { migration: this.migration }),
      ...(this.backup === undefined ? {} : { backup: this.backup }),
    });
  }
}

const NOT_A_DATABASE = new Set(["SQLITE_NOTADB"]);
const DAMAGED = new Set(["SQLITE_CORRUPT", "SQLITE_CORRUPT_INDEX"]);
const DISK =
  /^(?:SQLITE_(?:FULL|IOERR|CANTOPEN|READONLY|PERM)|ENOSPC|EACCES|EPERM|EROFS)/;

/** What an error that came out of the database means, or undefined when it is not one of these. */
export function databaseFailure(error: unknown): DatabaseFailure | undefined {
  if (error instanceof DatabaseFailure) return error;
  const code = (error as { code?: unknown } | undefined)?.code;
  const message = error instanceof Error ? error.message : String(error);
  if (typeof code !== "string") return undefined;
  if (NOT_A_DATABASE.has(code))
    return new DatabaseFailure("notadb", message, { cause: error });
  if (DAMAGED.has(code))
    return new DatabaseFailure("corrupt", message, { cause: error });
  if (DISK.test(code))
    return new DatabaseFailure("disk", message, { cause: error });
  return undefined;
}

const WEEK = 7 * 24 * 60 * 60 * 1000;
const CHECKED_SETTING = "database.checkedAt";

/** When `PRAGMA quick_check` last said ok; undefined for a database that has no settings yet. */
export function checkedAt(db: Database): number | undefined {
  const settings = db
    .query("SELECT 1 FROM sqlite_master WHERE name = 'setting'")
    .get();
  if (settings === null) return undefined;
  const row = db
    .query<{ value: string }, [string]>(
      "SELECT value FROM setting WHERE key = ?",
    )
    .get(CHECKED_SETTING);
  return row === null ? undefined : Number(JSON.parse(row.value));
}

/**
 * Check the database when asked to (the host before did not stop normally) or when the last check
 * is a week old: `quick_check`, not on every start, since it reads the whole file. A database with
 * no settings yet is new and is not checked. Damage is a `corrupt` failure.
 */
export function checkDatabaseIfDue(
  db: Database,
  options: { force: boolean; now: number },
): boolean {
  const last = checkedAt(db);
  const isNew =
    db.query("SELECT 1 FROM sqlite_master WHERE name = 'setting'").get() ===
    null;
  if (isNew) return false;
  if (!options.force && last !== undefined && options.now - last < WEEK)
    return false;
  const verdict = db
    .query<{ quick_check: string }, []>("PRAGMA quick_check")
    .all()
    .map((row) => row.quick_check)
    .join("\n");
  if (verdict !== "ok")
    throw new DatabaseFailure(
      "corrupt",
      `the database is damaged: ${verdict.split("\n").slice(0, 3).join("; ")}`,
    );
  return true;
}

/** Note that the check passed, once the settings can be written. */
export function noteChecked(
  settings: Pick<SettingStore, "set">,
  now: number,
): void {
  settings.set(CHECKED_SETTING, now);
}

/** What a person reads on stderr before the line. */
export function failureHint(failure: DatabaseFailure, program: string): string {
  switch (failure.kind) {
    case "notadb":
    case "corrupt":
      return `the database is damaged (${failure.message}). \`${program} restore\` lists the backups to go back to.`;
    case "migration":
      return failure.backup === undefined
        ? `${failure.message}.`
        : `${failure.message}. The database as it was before is ${failure.backup}; \`${program} restore\` puts it back.`;
    case "disk":
      return `the database could not be written (${failure.message}): look at the free space and the permissions of the data directory.`;
    case "rolledback":
      return `${failure.message}. The backup ${failure.backup} holds more: \`${program} restore\` lists the backups and puts one back, and \`${program} restore --keep-current --yes\` starts from the database as it is.`;
  }
}
