import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
/**
 * The product's database: `<dataDir>/eta.sqlite`, as `bun:sqlite` in this process.
 *
 * No server and no layer over it. Sessions stay files (the upstream store); what lives here is
 * the bookkeeping the product adds on top of them. The database is not a contract — the wire
 * protocol is — so the schema may change as long as a migration says how.
 *
 * Migrations are one flat numbered sequence of plain SQL, `src/migrations/NNNN-<name>.sql`,
 * applied in number order. A feature that needs a table adds the next number; there is no
 * per-feature directory to keep in step, and two branches that pick the same number collide
 * when they merge, not at runtime on somebody's data.
 */
import { Database } from "bun:sqlite";
import { resource, resourceNames } from "./resources";

export interface Migration {
  /** The file name without `.sql`: `0001-agents`. The number orders it, the whole name identifies it. */
  id: string;
  sql: string;
}

/** The runner's own bookkeeping; it is not part of the product's schema. */
const MIGRATION_TABLE = "eta_migrations";

const WAL_WAIT_MS = 5000;
const WAL_RETRY_MS = 10;

const MIGRATION_FILE = /^(\d{4})-[a-z0-9-]+\.sql$/;

/**
 * A migration that makes a table again which others reference says so on a line of its own. Its
 * statements then run with foreign keys off, as SQLite's own recipe for remaking a table has it:
 * dropping the old table would otherwise take every row that references it along (ON DELETE
 * CASCADE). Every reference is checked before the migration counts as done.
 */
const FOREIGN_KEYS_OFF = /^-- eta: foreign keys off$/m;

/** Where a data directory keeps its database. */
export function databasePath(dataDir: string): string {
  return join(dataDir, "eta.sqlite");
}

/**
 * Open (creating if needed) the database at `path`, with the pragmas this process wants: WAL so
 * a reader does not block the writer, foreign keys on because they are the point of having
 * them, and a busy timeout so a second process (a migration run by hand, a test) waits rather
 * than failing outright.
 */
export function openDatabase(path: string): Database {
  // `:memory:` is a connection, not a file. `dirname(":memory:")` is "." on
  // Windows, and asking mkdir to create "." fails with EEXIST instead of
  // opening the in-memory database tests use.
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, strict: true });
  db.exec("PRAGMA busy_timeout = 5000");
  moveToWal(db);
  db.exec("PRAGMA foreign_keys = ON");
  return db;
}

/**
 * Open the database at `path` to read it beside a host that may be running: read-only, so nothing
 * is written. A WAL database whose -shm is gone (a copied or restored file) does not open
 * read-only; that one is opened read-write, which makes its -shm and changes nothing else.
 */
export function openToRead(path: string): Database {
  const db = new Database(path, { readonly: true });
  try {
    db.query("SELECT 1 FROM sqlite_master LIMIT 1").get();
    return db;
  } catch (error) {
    db.close();
    if ((error as { code?: string }).code !== "SQLITE_CANTOPEN") throw error;
    return new Database(path, { readwrite: true, create: false });
  }
}

/** Moving a new database to WAL takes a lock SQLite does not wait for, whatever the timeout. */
function moveToWal(db: Database): void {
  for (const until = Date.now() + WAL_WAIT_MS; ; ) {
    try {
      db.exec("PRAGMA journal_mode = WAL");
      return;
    } catch (error) {
      if ((error as { code?: string }).code !== "SQLITE_BUSY") throw error;
      if (Date.now() >= until) throw error;
      Bun.sleepSync(WAL_RETRY_MS);
    }
  }
}

/**
 * Every migration the host carries, or those in a directory, in the order they have to run. A
 * `.sql` file that is not named `NNNN-<name>.sql`, or a number used twice, is an error: a migration
 * the runner skips silently is a table that is missing in production only. The file name is the
 * migration's id, so it is the original name, whatever the file is called inside an executable.
 */
export function loadMigrations(dir?: string): Migration[] {
  const paths =
    dir === undefined
      ? resourceNames("migrations").map((name) => ({
          file: basename(name),
          path: resource(name),
        }))
      : readdirSync(dir)
          .sort()
          .map((file) => ({ file, path: join(dir, file) }));
  const migrations: Migration[] = [];
  const numbers = new Set<string>();
  for (const { file, path } of paths) {
    if (!file.endsWith(".sql")) continue;
    const match = MIGRATION_FILE.exec(file);
    if (match === null) {
      throw new Error(`migration ${file} is not named NNNN-<name>.sql`);
    }
    const number = match[1] as string;
    if (numbers.has(number)) {
      throw new Error(`migration number ${number} is used more than once`);
    }
    numbers.add(number);
    migrations.push({
      id: file.replace(/\.sql$/, ""),
      sql: readFileSync(path, "utf8"),
    });
  }
  return migrations;
}

/**
 * A migration's statements, each with the comments before it. `Database.exec` takes a whole text,
 * but in Bun 1.4.3 a statement that fails while it runs is only reported if nothing follows it,
 * not even the newline that ends a file. The rest then runs, and the migration is recorded as done
 * with its work undone: a UNIQUE index over rows that are not, on a database with real data.
 *
 * A `;` in a string, a quoted name or a comment ends nothing. A trigger's body would be cut at its
 * first `;`, which stops the migration on the spot instead of passing unnoticed.
 */
export function statementsOf(sql: string): string[] {
  const statements: string[] = [];
  let start = 0;
  let index = 0;
  let empty = true;
  let triggerDepth = 0;
  let caseDepth = 0;
  let inTrigger = false;
  const skipPast = (end: string): void => {
    const at = sql.indexOf(end, index);
    index = at === -1 ? sql.length : at + end.length;
  };
  const isWordChar = (ch: string | undefined): boolean =>
    ch !== undefined && /[A-Za-z0-9_]/.test(ch);
  while (index < sql.length) {
    const char = sql[index]!;
    if (sql.startsWith("--", index)) skipPast("\n");
    else if (sql.startsWith("/*", index)) skipPast("*/");
    else if (char === ";") {
      if (inTrigger && triggerDepth > 0) {
        index += 1;
        continue;
      }
      if (!empty) statements.push(sql.slice(start, index + 1));
      index += 1;
      start = index;
      empty = true;
      inTrigger = false;
      triggerDepth = 0;
      caseDepth = 0;
    } else if (/\s/.test(char)) {
      index += 1;
    } else if (char === "[") {
      empty = false;
      index += 1;
      skipPast("]");
    } else if (`'"\``.includes(char)) {
      empty = false;
      index += 1;
      skipPast(char);
    } else if (/[A-Za-z_]/.test(char)) {
      empty = false;
      const wordStart = index;
      while (isWordChar(sql[index])) index += 1;
      const word = sql.slice(wordStart, index).toUpperCase();
      if (word === "TRIGGER" && !inTrigger) {
        inTrigger = true;
      } else if (inTrigger) {
        if (word === "BEGIN") triggerDepth += 1;
        else if (word === "CASE") caseDepth += 1;
        else if (word === "END") {
          if (caseDepth > 0) caseDepth -= 1;
          else if (triggerDepth > 0) triggerDepth -= 1;
        }
      }
    } else {
      empty = false;
      index += 1;
    }
  }
  if (!empty) statements.push(sql.slice(start));
  return statements;
}

/** Every row whose foreign key points at nothing, as `table row → parent`. */
function brokenReferences(db: Database): Set<string> {
  return new Set(
    db
      .query<
        { table: string; rowid: number | null; parent: string; fkid: number },
        []
      >("PRAGMA foreign_key_check")
      .all()
      .map(
        (row) =>
          `${row.table} ${row.rowid ?? "?"} → ${row.parent} (key ${row.fkid})`,
      ),
  );
}

/**
 * The migrations a migrated database has that are not among `migrations`: another build ran them,
 * a newer one or one from another branch. This build reads and writes such a database as it would
 * its own.
 */
export function migrationsAhead(
  db: Database,
  migrations: readonly Migration[],
): string[] {
  const known = new Set(migrations.map(({ id }) => id));
  return db
    .query<{ id: string }, []>(`SELECT id FROM ${MIGRATION_TABLE} ORDER BY id`)
    .all()
    .map((row) => row.id)
    .filter((id) => !known.has(id));
}

/** Apply what has not run yet. Returns the ids it applied, which is empty on a second run. */
export function applyMigrations(
  db: Database,
  migrations: readonly Migration[],
): string[] {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${MIGRATION_TABLE} (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`,
  );
  const isDone = db.query<{ id: string }, [string]>(
    `SELECT id FROM ${MIGRATION_TABLE} WHERE id = ?`,
  );
  const applied: string[] = [];
  for (const migration of migrations) {
    const keysOff = FOREIGN_KEYS_OFF.test(migration.sql);
    // Read before the transaction, and switched there too: SQLite ignores the pragma inside one.
    const keysWere =
      db.query<{ foreign_keys: number }, []>("PRAGMA foreign_keys").get()
        ?.foreign_keys === 1;
    if (keysOff && keysWere) db.exec("PRAGMA foreign_keys = OFF");
    // What was broken already is not this migration's doing: a real database can hold a reference
    // left dangling by an older build, and refusing to migrate would not mend it.
    const brokenBefore = keysOff ? brokenReferences(db) : new Set<string>();
    try {
      // One transaction per migration: a half-applied migration is a database nobody can reason
      // about, so the statements and the record of having run them land together or not at all.
      // Immediate, and asked inside it: two hosts starting on a new database take turns, and the
      // second finds the first's work done.
      db.transaction(() => {
        if (isDone.get(migration.id) !== null) return;
        // Earlier channel builds used 0077 and 0078 before upstream took those numbers.
        if (migration.id === "0079-channel-account") {
          const prior =
            isDone.get("0077-channel-account") ??
            isDone.get("0078-channel-account");
          if (prior) {
            db.query(`UPDATE ${MIGRATION_TABLE} SET id = ? WHERE id = ?`).run(
              migration.id,
              prior.id,
            );
            return;
          }
        }
        for (const statement of statementsOf(migration.sql)) db.exec(statement);
        // With the keys off nothing stopped a row from losing what it points at: the migration
        // only counts as done when every reference still holds.
        if (keysOff) {
          const broken = [...brokenReferences(db)].filter(
            (reference) => !brokenBefore.has(reference),
          );
          if (broken.length > 0)
            throw new Error(
              `migration ${migration.id} broke ${broken.length} reference(s), the first ${broken[0]}`,
            );
        }
        db.query(
          `INSERT INTO ${MIGRATION_TABLE} (id, applied_at) VALUES (?, ?)`,
        ).run(migration.id, new Date().toISOString());
        applied.push(migration.id);
      }).immediate();
    } finally {
      if (keysOff && keysWere) db.exec("PRAGMA foreign_keys = ON");
    }
  }
  return applied;
}
