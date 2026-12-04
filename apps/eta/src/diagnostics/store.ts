/**
 * The host's log: `<dataDir>/logs.sqlite`.
 *
 * A file of its own, apart from the product's database: it is written all the time, bounded by age
 * and by rows, left out of the backups an upgrade makes, and can be deleted while no host runs.
 *
 * Nothing here throws at whoever writes. An entry that cannot be kept is said once on stderr,
 * since the log itself is what is not working.
 */
import type {
  DiagnosticAttributes,
  LogEntry,
  LogLevel,
  LogPage,
  LogQuery,
  ProblemGroup,
} from "@eta/client-contracts";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { LOG_LEVELS } from "@eta/client-contracts";
import { Database } from "bun:sqlite";
import { scrub } from "./scrub";

export const KEEP_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The most rows of each table. */
const MAX_ROWS = 50_000;
/** How many rows are written between two looks at what has to go. */
const PRUNE_EVERY = 1000;
const MAX_MESSAGE = 4000;
const MAX_DETAIL = 16_000;
/** What is looked at of a longer text: more than is kept, so that no credential is cut in two. */
const MAX_RAW = 2 * MAX_DETAIL;
const MAX_ATTRIBUTE = 1000;
const MAX_PAGE = 200;

const TABLES = ["log"] as const;
type DiagnosticsTable = (typeof TABLES)[number];

export interface LogInput {
  level: LogLevel;
  source: string;
  message: string;
  detail?: string | undefined;
  traceId?: string | undefined;
  spanId?: string | undefined;
  attributes?: DiagnosticAttributes | undefined;
}

/** What a running host notes of itself. */
interface Alive {
  pid: number;
  at: number;
  rss: number;
}

interface LogRow {
  id: number;
  at: number;
  level: number;
  source: string;
  message: string;
  detail: string | null;
  fingerprint: string;
  trace_id: string | null;
  span_id: string | null;
  attributes: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  level INTEGER NOT NULL,
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  detail TEXT,
  fingerprint TEXT NOT NULL,
  trace_id TEXT,
  span_id TEXT,
  attributes TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS log_fingerprint ON log (fingerprint, id);
CREATE INDEX IF NOT EXISTS log_at ON log (at);
CREATE INDEX IF NOT EXISTS log_trace ON log (trace_id) WHERE trace_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const severity = (level: LogLevel): number => LOG_LEVELS.indexOf(level);
const levelOf = (value: number): LogLevel => LOG_LEVELS[value] ?? "info";

const logOf = (row: LogRow): LogEntry => ({
  id: row.id,
  at: row.at,
  level: levelOf(row.level),
  source: row.source,
  message: row.message,
  detail: row.detail,
  fingerprint: row.fingerprint,
  traceId: row.trace_id,
  attributes: JSON.parse(row.attributes) as DiagnosticAttributes,
});

/** What an entry says, with the parts that differ between two of the same taken out. */
function fingerprintOf(
  level: LogLevel,
  source: string,
  message: string,
): string {
  const shape = message
    .replace(/https?:\/\/[^\s"'`)]+/g, "<url>")
    .replace(/"[^"]*"|`[^`]*`/g, "<text>")
    .replace(/(?:[a-z]:)?(?:[\\/][\w.@~-]+){2,}/gi, "<path>")
    .replace(/\b(?=[a-z_-]*\d)[\w-]{12,}\b/gi, "<id>")
    .replace(/\d+/g, "<n>");
  return Bun.hash(`${level}\n${source}\n${shape}`).toString(36);
}

const iso = (at: number): string => new Date(at).toISOString();

const clip = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text;

const cleanAttributes = (
  attributes: DiagnosticAttributes,
  secrets: readonly string[],
): DiagnosticAttributes =>
  Object.fromEntries(
    Object.entries(attributes).map(([key, value]) => [
      key,
      typeof value === "string"
        ? clip(scrub(clip(value, MAX_RAW), secrets), MAX_ATTRIBUTE)
        : value,
    ]),
  );

const pageSize = (asked: number | undefined, usual: number): number =>
  Math.min(Math.max(asked ?? usual, 1), MAX_PAGE);

export class DiagnosticsStore {
  readonly #db: Database;
  readonly #now: () => number;
  readonly #listeners = new Set<() => void>();
  #readSecrets: () => readonly string[] = () => [];
  /** What `#readSecrets` last answered. */
  #knownSecrets: readonly string[] = [];
  #writing = false;
  #sincePrune = 0;
  #complained = false;
  #closed = false;
  /** Which process is writing, while it has not said that it stops. */
  #process: string | undefined;

  constructor(path: string, now: () => number = Date.now) {
    this.#now = now;
    this.#db = new Database(path, { create: true, strict: true });
    this.#db.exec("PRAGMA busy_timeout = 1000");
    this.#db.exec("PRAGMA journal_mode = WAL");
    this.#db.exec("PRAGMA synchronous = NORMAL");
    this.#db.exec(SCHEMA);
    this.prune();
  }

  /** What to take out of every entry, asked as each is written. */
  setSecrets(secrets: () => readonly string[]): void {
    this.#readSecrets = secrets;
  }

  /** Told after something was written or cleared. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  log(input: LogInput): void {
    this.#write(() => {
      const secrets = this.#secrets();
      const clean = (text: string): string =>
        scrub(clip(text, MAX_RAW), secrets);
      const [first = "", ...rest] = clean(input.message).trim().split("\n");
      const detail = [
        ...rest,
        ...(input.detail === undefined ? [] : [clean(input.detail)]),
      ].join("\n");
      const message = clip(first, MAX_MESSAGE);
      this.#db
        .query(
          `INSERT INTO log (at, level, source, message, detail, fingerprint, trace_id, span_id, attributes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          this.#now(),
          severity(input.level),
          input.source,
          message,
          detail === "" ? null : clip(detail, MAX_DETAIL),
          fingerprintOf(input.level, input.source, message),
          input.traceId ?? null,
          input.spanId ?? null,
          JSON.stringify(cleanAttributes(input.attributes ?? {}, secrets)),
        );
    });
  }

  /**
   * A host starts writing here. One before it that did not stop normally is an entry: a process that
   * is killed says nothing itself.
   */
  begin(
    crashReport: (pid: number, aliveAt: number) => string | undefined = () =>
      undefined,
  ): void {
    this.#guard(() => {
      const before = this.#meta("process");
      this.#process = randomUUID();
      this.#setMeta("process", this.#process);
      if (before !== undefined) {
        const last = this.#db
          .query<{ at: number }, []>(
            "SELECT at FROM log ORDER BY id DESC LIMIT 1",
          )
          .get();
        const alive = this.#lastAlive();
        const report =
          alive === undefined ? undefined : crashReport(alive.pid, alive.at);
        this.log({
          level: "warn",
          source: "host",
          message: [
            "the host before this one did not stop normally",
            last === null
              ? "it left no entries"
              : `its last entry is from ${iso(last.at)}`,
            ...(alive === undefined
              ? []
              : [`it was last alive at ${iso(alive.at)}`]),
          ].join("; "),
          attributes: {
            ...(alive === undefined
              ? {}
              : { pid: alive.pid, rssMb: Math.round(alive.rss / 1024 / 1024) }),
            ...(report === undefined ? {} : { crashReport: report }),
          },
        });
      }
    });
  }

  /** The host that began still runs. One row, written over. */
  alive(rss: number): void {
    this.#guard(() => {
      if (this.#process === undefined) return;
      const note: Alive = { pid: process.pid, at: this.#now(), rss };
      this.#setMeta("alive", JSON.stringify(note));
    });
  }

  /** The host that began stops, as it was told to. */
  end(): void {
    this.#guard(() => {
      if (this.#process === undefined) return;
      this.#db
        .query("DELETE FROM meta WHERE key = 'process' AND value = ?")
        .run(this.#process);
      this.#process = undefined;
    });
  }

  logs(query: LogQuery): LogPage {
    const limit = pageSize(query.limit, 100);
    const where = ["level >= ?"];
    const values: (string | number)[] = [severity(query.level ?? "debug")];
    const search = query.search?.trim().toLowerCase();
    if (search) {
      where.push(
        "instr(lower(source || char(10) || message || char(10) || coalesce(detail, '')), ?) > 0",
      );
      values.push(search);
    }
    if (query.fingerprint !== undefined) {
      where.push("fingerprint = ?");
      values.push(query.fingerprint);
    }
    if (query.before !== undefined) {
      where.push("id < ?");
      values.push(query.before);
    }
    const rows = this.#db
      .query<LogRow, (string | number)[]>(
        `SELECT * FROM log WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`,
      )
      .all(...values, limit + 1);
    return {
      entries: rows.slice(0, limit).map(logOf),
      more: rows.length > limit,
    };
  }

  /** What the host said of itself starting, stopping and being alive, the latest first. */
  lifecycle(limit: number): LogEntry[] {
    return this.#db
      .query<LogRow, [number]>(
        "SELECT * FROM log WHERE source = 'host' ORDER BY id DESC LIMIT ?",
      )
      .all(limit)
      .map(logOf);
  }

  /** Warnings and errors, those that say the same thing as one, the latest first. */
  problems(): ProblemGroup[] {
    return this.#db
      .query<
        {
          fingerprint: string;
          level: number;
          source: string;
          message: string;
          count: number;
          firstAt: number;
          lastAt: number;
        },
        [number]
      >(
        `SELECT log.fingerprint, level, source, message, count, firstAt, lastAt
         FROM log JOIN (
           SELECT MAX(id) AS latest, COUNT(*) AS count, MIN(at) AS firstAt, MAX(at) AS lastAt
           FROM log WHERE level >= ? GROUP BY fingerprint
         ) ON id = latest
         ORDER BY id DESC LIMIT 200`,
      )
      .all(severity("warn"))
      .map(
        ({ fingerprint, level, source, message, count, firstAt, lastAt }) => ({
          fingerprint,
          level: levelOf(level),
          source,
          message,
          count,
          firstAt,
          lastAt,
        }),
      );
  }

  /** The newest id there has been: clearing does not bring old ones back. */
  lastId(table: DiagnosticsTable): number {
    return (
      this.#db
        .query<{ seq: number }, [string]>(
          "SELECT seq FROM sqlite_sequence WHERE name = ?",
        )
        .get(table)?.seq ?? 0
    );
  }

  /** Different errors since `since`. */
  errorsSince(since: number): number {
    return this.#db
      .query<{ n: number }, [number, number]>(
        "SELECT COUNT(DISTINCT fingerprint) AS n FROM log WHERE at >= ? AND level >= ?",
      )
      .get(since, severity("error"))!.n;
  }

  bytes(): number {
    return this.#db
      .query<{ n: number }, []>(
        `SELECT (pages.page_count - free.freelist_count) * size.page_size AS n
         FROM pragma_page_count pages, pragma_freelist_count free, pragma_page_size size`,
      )
      .get()!.n;
  }

  clear(): void {
    for (const table of TABLES) this.#db.exec(`DELETE FROM ${table}`);
    this.#db.exec("VACUUM");
    this.#changed();
  }

  prune(): void {
    const oldest = this.#now() - KEEP_DAYS * DAY_MS;
    this.#db.query("DELETE FROM log WHERE at < ?").run(oldest);
    for (const table of TABLES)
      this.#db
        .query(
          `DELETE FROM ${table} WHERE id <= (SELECT MAX(id) FROM ${table}) - ?`,
        )
        .run(MAX_ROWS);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#listeners.clear();
    this.#db.close();
  }

  /** `text` without the credentials the host knows, or that look like one: for text kept elsewhere. */
  scrub(text: string): string {
    return scrub(text, this.#secrets());
  }

  /** Read anew each time; the ones known so far once the host's database has closed. */
  #secrets(): readonly string[] {
    try {
      this.#knownSecrets = this.#readSecrets();
    } catch {
      // What a stopping host, or one that failed to start, still says has to be kept.
    }
    return this.#knownSecrets;
  }

  #lastAlive(): Alive | undefined {
    const note = this.#meta("alive");
    return note === undefined ? undefined : (JSON.parse(note) as Alive);
  }

  #meta(key: string): string | undefined {
    return this.#db
      .query<{ value: string }, [string]>(
        "SELECT value FROM meta WHERE key = ?",
      )
      .get(key)?.value;
  }

  #setMeta(key: string, value: string): void {
    this.#db
      .query(
        "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
      )
      .run(key, value);
  }

  #changed(): void {
    for (const listener of this.#listeners) listener();
  }

  /**
   * One write. What is written while one is going (a listener or the secrets warning about
   * something) is not kept: it would go round for ever.
   */
  #write(work: () => void): void {
    if (this.#writing) return;
    this.#writing = true;
    this.#guard(() => {
      work();
      this.#sincePrune += 1;
      if (this.#sincePrune >= PRUNE_EVERY) {
        this.#sincePrune = 0;
        this.prune();
      }
      this.#changed();
    });
    this.#writing = false;
  }

  /** Does it, unless the log is closed; what goes wrong is said once and stays here. */
  #guard(work: () => void): void {
    if (this.#closed) return;
    try {
      work();
    } catch (error) {
      if (this.#complained) return;
      this.#complained = true;
      process.stderr.write(`[eta] the log cannot be kept: ${String(error)}\n`);
    }
  }
}

/**
 * The log of a data directory. One that does not open (a damaged file, a full disk) is said on
 * stderr and this run's log is kept in memory: it must not keep the host from starting.
 */
export function openDiagnostics(dataDir: string): DiagnosticsStore {
  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, "logs.sqlite");
  try {
    return new DiagnosticsStore(path);
  } catch (error) {
    process.stderr.write(
      `[eta] ${path} does not open, so this run's log is lost when it stops: ${String(error)}\n`,
    );
    return new DiagnosticsStore(":memory:");
  }
}
