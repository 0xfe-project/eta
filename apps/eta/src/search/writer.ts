import { rmSync } from "node:fs";
import { Database } from "bun:sqlite";
import { IN_FLIGHT } from "../conversations/timeline";
import { isCorrupt, isPossiblyDamaged, SuspectDamageError } from "./corruption";
import { fold } from "./fold";
import { messageOf } from "./protocol";
import { BATCH_ROWS, GROUP_KIND, INDEXED, PENDING, UNINDEXED } from "./rules";
import { ensureSchema, sourceOf } from "./schema";
import { IndexTokens } from "./tokens";

const DOC_WALK_SQL = `SELECT d.rowid AS rowid, d.state AS state, c.id AS conversation, d.seq AS seq
  FROM doc d
  JOIN conv c ON c.n = d.conv
 WHERE d.rowid < ?
 ORDER BY d.rowid DESC
 LIMIT ?`;

export const ADDRESS_SQL = `SELECT m.rowid AS rowid
  FROM message m
 WHERE m.conversation_id = ? AND m.seq = ?`;

export const KEYSET_SQL = `SELECT m.conversation_id AS conversation, m.seq AS seq, m.rowid AS rowid
  FROM message m
 WHERE (m.conversation_id, m.seq) > (?, ?)
 ORDER BY m.conversation_id, m.seq
 LIMIT ?`;

const NEWEST_BELOW_SQL = `SELECT m.rowid AS rowid
  FROM message m
 WHERE m.rowid < ?
 ORDER BY m.rowid DESC
 LIMIT ?`;

export interface SyncOptions {
  full: boolean;
  onBatch?: () => void;
}

export interface WriterOptions {
  rebuild?: boolean;
}

interface MainRow {
  conversation: string;
  seq: number;
  text: string;
  status: string;
  held: unknown;
  kind: string;
}

interface DocRow {
  conversation: string;
  seq: number;
  state: number;
}

interface IndexDocRow {
  rowid: number;
  state: number;
  conversation: string;
  seq: number;
}

interface DocWalkRow {
  rowid: number;
  state: number;
  live: boolean;
}

interface KeyRow {
  conversation: string;
  seq: number;
  rowid: number;
}

class MainFault extends Error {
  readonly original: unknown;

  constructor(original: unknown) {
    super(messageOf(original));
    this.original = original;
  }
}

function fromMain<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw new MainFault(error);
  }
}

function stateOf(row: MainRow): number {
  if (
    row.held !== null ||
    (IN_FLIGHT as readonly string[]).includes(row.status)
  )
    return PENDING;
  if (row.kind !== GROUP_KIND || row.text === "") return UNINDEXED;
  return INDEXED;
}

function isMismatched(row: KeyRow, doc: DocRow | null): boolean {
  return (
    doc === null || doc.seq !== row.seq || doc.conversation !== row.conversation
  );
}

function removeIndexFiles(indexPath: string): void {
  for (const suffix of ["-shm", "-wal", ""])
    rmSync(`${indexPath}${suffix}`, { force: true });
}

function openIndexFile(indexPath: string, source: string): Database {
  const index = new Database(indexPath, { create: true });
  try {
    index.run("PRAGMA journal_mode = WAL");
    index.run("PRAGMA synchronous = NORMAL");
    index.run("PRAGMA cache_size = -256");
    index.run("PRAGMA busy_timeout = 5000");
    ensureSchema(index, source);
    return index;
  } catch (error) {
    index.close();
    throw error;
  }
}

function openIndex(indexPath: string, source: string): Database {
  try {
    return openIndexFile(indexPath, source);
  } catch (error) {
    if (isCorrupt(error)) {
      removeIndexFiles(indexPath);
      return openIndexFile(indexPath, source);
    }
    if (isPossiblyDamaged(error)) throw new SuspectDamageError(error);
    throw error;
  }
}

export class SearchIndexWriter {
  #index: Database;
  readonly #indexPath: string;
  readonly #source: string;
  readonly #main: Database;
  readonly #tokens = new IndexTokens();

  constructor(
    indexPath: string,
    mainPath: string,
    options: WriterOptions = {},
  ) {
    const main = new Database(mainPath, { readonly: true });
    try {
      this.#source = sourceOf(main);
      this.#indexPath = indexPath;
      if (options.rebuild === true) removeIndexFiles(indexPath);
      this.#index = openIndex(indexPath, this.#source);
    } catch (error) {
      main.close();
      throw error;
    }
    this.#main = main;
  }

  sync(options: SyncOptions): { processed: number } {
    return this.#main
      .transaction(() => this.#syncRecovering(options))
      .deferred();
  }

  close(): void {
    this.#main.close();
    this.#index.close();
  }

  #syncRecovering(options: SyncOptions): { processed: number } {
    try {
      return this.#syncSnapshot(options);
    } catch (error) {
      if (error instanceof MainFault) throw error.original;
      if (isPossiblyDamaged(error)) throw new SuspectDamageError(error);
      if (!isCorrupt(error)) throw error;
      this.#rebuildIndex();
      return this.#syncFresh(options);
    }
  }

  #syncFresh(options: SyncOptions): { processed: number } {
    try {
      return this.#syncSnapshot(options);
    } catch (error) {
      if (error instanceof MainFault) throw error.original;
      throw error;
    }
  }

  #rebuildIndex(): void {
    this.#index.close();
    removeIndexFiles(this.#indexPath);
    this.#index = openIndexFile(this.#indexPath, this.#source);
  }

  #syncSnapshot(options: SyncOptions): { processed: number } {
    if (!this.#isBuilt())
      return { processed: this.#firstBuild(options.onBatch) };
    const checkpoint = this.#dropTail(options.onBatch);
    let processed = this.#indexAbove(checkpoint, options.onBatch);
    processed += this.#indexPending(options.onBatch);
    if (options.full) processed += this.#checkAll(options.onBatch);
    return { processed };
  }

  #firstBuild(onBatch: (() => void) | undefined): number {
    this.#dropStale(onBatch);
    const processed =
      this.#indexMissingNewestFirst(onBatch) + this.#indexPending(onBatch);
    this.#finishBuild();
    return processed;
  }

  #checkAll(onBatch: (() => void) | undefined): number {
    const processed = this.#indexMismatched(onBatch);
    this.#dropStale(onBatch);
    return processed;
  }

  #dropTail(onBatch: (() => void) | undefined): number {
    let upper = Number.MAX_SAFE_INTEGER;
    let width = 1;
    for (;;) {
      const rows = this.#docWalk(upper, width);
      if (rows.length === 0) return 0;
      const live = rows.findIndex((row) => row.live);
      this.#forgetRows(live === -1 ? rows : rows.slice(0, live), onBatch);
      if (live !== -1) return rows[live]!.rowid;
      upper = rows[rows.length - 1]!.rowid;
      width = Math.min(width * 2, BATCH_ROWS);
    }
  }

  #dropStale(onBatch: (() => void) | undefined): void {
    let upper = Number.MAX_SAFE_INTEGER;
    for (;;) {
      const rows = this.#docWalk(upper, BATCH_ROWS);
      if (rows.length === 0) return;
      this.#forgetRows(
        rows.filter((row) => !row.live),
        onBatch,
      );
      upper = rows[rows.length - 1]!.rowid;
    }
  }

  #forgetRows(
    rows: readonly DocWalkRow[],
    onBatch: (() => void) | undefined,
  ): void {
    if (rows.length === 0) return;
    this.#index
      .transaction(() => {
        for (const row of rows) this.#forget(row.rowid, row.state);
      })
      .immediate();
    onBatch?.();
  }

  #docWalk(upper: number, limit: number): DocWalkRow[] {
    return this.#index
      .query<IndexDocRow, [number, number]>(DOC_WALK_SQL)
      .all(upper, limit)
      .map((row) => ({
        rowid: row.rowid,
        state: row.state,
        live: this.#holdsAddress(row),
      }));
  }

  #holdsAddress(row: IndexDocRow): boolean {
    const found = fromMain(() =>
      this.#main
        .query<{ rowid: number }, [string, number]>(ADDRESS_SQL)
        .get(row.conversation, row.seq),
    );
    return found?.rowid === row.rowid;
  }

  #indexMissingNewestFirst(onBatch: (() => void) | undefined): number {
    let processed = 0;
    let upper = Number.MAX_SAFE_INTEGER;
    for (;;) {
      const rowids = fromMain(() =>
        this.#main
          .query<{ rowid: number }, [number, number]>(NEWEST_BELOW_SQL)
          .all(upper, BATCH_ROWS)
          .map((row) => row.rowid),
      );
      if (rowids.length === 0) return processed;
      const missing = rowids.filter((rowid) => this.#docOf(rowid) === null);
      if (missing.length > 0) processed += this.#batch(missing, onBatch);
      upper = rowids[rowids.length - 1]!;
    }
  }

  #indexAbove(checkpoint: number, onBatch: (() => void) | undefined): number {
    let processed = 0;
    let after = checkpoint;
    for (;;) {
      const rowids = fromMain(() =>
        this.#main
          .query<{ rowid: number }, [number, number]>(
            "SELECT rowid FROM message WHERE rowid > ? ORDER BY rowid LIMIT ?",
          )
          .all(after, BATCH_ROWS)
          .map((row) => row.rowid),
      );
      if (rowids.length === 0) return processed;
      processed += this.#batch(rowids, onBatch);
      after = rowids[rowids.length - 1]!;
    }
  }

  #indexMismatched(onBatch: (() => void) | undefined): number {
    let processed = 0;
    let cursor = { conversation: "", seq: -1 };
    for (;;) {
      const rows = fromMain(() =>
        this.#main
          .query<KeyRow, [string, number, number]>(KEYSET_SQL)
          .all(cursor.conversation, cursor.seq, BATCH_ROWS),
      );
      const rowids = rows
        .filter((row) => isMismatched(row, this.#docOf(row.rowid)))
        .map((row) => row.rowid)
        .sort((a, b) => a - b);
      if (rowids.length > 0) processed += this.#batch(rowids, onBatch);
      if (rows.length < BATCH_ROWS) return processed;
      const last = rows[rows.length - 1]!;
      cursor = { conversation: last.conversation, seq: last.seq };
    }
  }

  #indexPending(onBatch: (() => void) | undefined): number {
    let processed = 0;
    let after = 0;
    for (;;) {
      const rowids = this.#index
        .query<{ rowid: number }, [number, number]>(
          "SELECT rowid FROM doc WHERE state = 0 AND rowid > ? ORDER BY rowid LIMIT ?",
        )
        .all(after, BATCH_ROWS)
        .map((row) => row.rowid);
      if (rowids.length === 0) return processed;
      processed += this.#batch(rowids, onBatch);
      after = rowids[rowids.length - 1]!;
    }
  }

  #batch(rowids: readonly number[], onBatch: (() => void) | undefined): number {
    const changed = this.#index
      .transaction(() => {
        let count = 0;
        for (const rowid of rowids) if (this.#reindex(rowid)) count += 1;
        return count;
      })
      .immediate();
    onBatch?.();
    return changed;
  }

  #reindex(rowid: number): boolean {
    const doc = this.#docOf(rowid);
    const row = fromMain(() =>
      this.#main
        .query<MainRow, [number]>(
          `SELECT m.conversation_id AS conversation, m.seq AS seq, m.text AS text, m.status AS status,
                  json_extract(m.data, '$.held') AS held, c.kind AS kind
             FROM message m JOIN conversation c ON c.id = m.conversation_id
            WHERE m.rowid = ?`,
        )
        .get(rowid),
    );
    if (row === null) {
      if (doc !== null) this.#forget(rowid, doc.state);
      return false;
    }
    const state = stateOf(row);
    const sameAddress =
      doc !== null &&
      doc.conversation === row.conversation &&
      doc.seq === row.seq;
    if (sameAddress && doc.state === INDEXED && state === INDEXED) return false;
    if (doc !== null && doc.state === INDEXED)
      this.#index.query("DELETE FROM f WHERE rowid = ?").run(rowid);
    if (state === INDEXED)
      this.#index
        .query("INSERT INTO f (rowid, t) VALUES (?, ?)")
        .run(rowid, this.#tokens.tokensOf(fold(row.text)));
    if (sameAddress && doc.state === state) return false;
    this.#index
      .query(
        "INSERT OR REPLACE INTO doc (rowid, conv, seq, state) VALUES (?, ?, ?, ?)",
      )
      .run(rowid, this.#convOf(row.conversation), row.seq, state);
    return true;
  }

  #docOf(rowid: number): DocRow | null {
    return this.#index
      .query<DocRow, [number]>(
        `SELECT c.id AS conversation, d.seq AS seq, d.state AS state
           FROM doc d JOIN conv c ON c.n = d.conv
          WHERE d.rowid = ?`,
      )
      .get(rowid);
  }

  #convOf(id: string): number {
    this.#index.query("INSERT OR IGNORE INTO conv (id) VALUES (?)").run(id);
    return this.#index
      .query<{ n: number }, [string]>("SELECT n FROM conv WHERE id = ?")
      .get(id)!.n;
  }

  #forget(rowid: number, state: number): void {
    if (state === INDEXED)
      this.#index.query("DELETE FROM f WHERE rowid = ?").run(rowid);
    this.#index.query("DELETE FROM doc WHERE rowid = ?").run(rowid);
  }

  #isBuilt(): boolean {
    return (
      this.#index
        .query<{ value: string }, []>(
          "SELECT value FROM meta WHERE key = 'built'",
        )
        .get()?.value === "1"
    );
  }

  #finishBuild(): void {
    if (this.#isBuilt()) return;
    this.#index
      .transaction(() => {
        this.#index.run("INSERT INTO f (f) VALUES ('optimize')");
        this.#index.run(
          "INSERT OR REPLACE INTO meta (key, value) VALUES ('built', '1')",
        );
      })
      .immediate();
  }
}
