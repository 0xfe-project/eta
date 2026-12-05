import type {
  SearchArgs,
  SearchHit,
  SearchResult,
} from "@eta/client-contracts";
import type { Position } from "./cursor";
import { existsSync } from "node:fs";
import { Database } from "xmas:sqlite";
import {
  isCorrupt,
  isLocked,
  isMissing,
  isPossiblyDamaged,
} from "./corruption";
import { decodeCursor, encodeCursor } from "./cursor";
import { fold, foldMapped } from "./fold";
import {
  ARCHIVED,
  BUDGET_MS,
  CANDIDATE_BATCH,
  DEFAULT_LIMIT,
  GROUP_KIND,
  IN_FLIGHT_SQL,
  MAX_LIMIT,
  MAX_QUERY_UNITS,
  MIN_LIMIT,
} from "./rules";
import { hasSchema } from "./schema";
import { endOfCodePoint, snippetAt } from "./snippet";
import { queryTerms } from "./tokens";

interface CandidateRow {
  id: string;
  conversationId: string;
  seq: number;
  author: SearchHit["author"];
  agentId: string | null;
  createdAt: number;
  text: string;
}

function snippetBeforeOf(before: number | undefined): number | undefined {
  if (before === undefined) return undefined;
  if (!Number.isInteger(before))
    throw new Error("snippetBefore must be a whole number");
  return before;
}

function limitOf(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_LIMIT;
  if (!Number.isInteger(limit)) throw new Error("limit must be a whole number");
  return Math.min(MAX_LIMIT, Math.max(MIN_LIMIT, limit));
}

class DamagedIndex extends Error {}

class UnreadableIndex extends Error {}

class SuspectIndex extends Error {
  readonly original: unknown;

  constructor(original: unknown) {
    super();
    this.original = original;
  }
}

function readIndex<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (isCorrupt(error)) throw new DamagedIndex();
    if (isLocked(error) || isMissing(error)) throw new UnreadableIndex();
    if (isPossiblyDamaged(error)) throw new SuspectIndex(error);
    throw error;
  }
}

export type IndexOpener = (path: string) => Database;

const openReadonly: IndexOpener = (path) =>
  new Database(path, { readonly: true });

export class SearchIndexReader {
  readonly #indexPath: string;
  readonly #main: Database;
  readonly #now: () => number;
  readonly #openIndex: IndexOpener;
  readonly #onDamaged: () => void;
  readonly #claimSuspect: () => boolean;
  #index: Database | undefined;
  #suspended = false;

  constructor(
    indexPath: string,
    main: Database,
    now: () => number = () => performance.now(),
    openIndex: IndexOpener = openReadonly,
    onDamaged: () => void = () => {},
    claimSuspect: () => boolean = () => false,
  ) {
    this.#indexPath = indexPath;
    this.#main = main;
    this.#now = now;
    this.#openIndex = openIndex;
    this.#onDamaged = onDamaged;
    this.#claimSuspect = claimSuspect;
  }

  suspend(): void {
    this.close();
    this.#suspended = true;
  }

  resume(): void {
    this.#suspended = false;
  }

  search(args: SearchArgs): SearchResult {
    const query = args.query.trim();
    if (query.length > MAX_QUERY_UNITS)
      throw new Error(
        `a search query is at most ${MAX_QUERY_UNITS} UTF-16 units`,
      );
    const limit = limitOf(args.limit);
    const before = snippetBeforeOf(args.snippetBefore);
    const start = decodeCursor(args.cursor);
    if (query.length === 0) return { hits: [] };
    const index = this.#open();
    if (index === undefined) return this.#finish([], undefined, undefined);
    try {
      const needle = fold(query);
      const scan = this.#scan(
        index,
        queryTerms(needle),
        needle,
        start,
        limit,
        before,
      );
      return this.#finish(scan.hits, scan.nextCursor, index);
    } catch (error) {
      if (error instanceof DamagedIndex) {
        this.close();
        this.#onDamaged();
        return this.#finish([], undefined, undefined);
      }
      if (error instanceof SuspectIndex) {
        if (!this.#claimSuspect()) throw error.original;
        this.close();
        return this.#finish([], undefined, undefined);
      }
      if (error instanceof UnreadableIndex) {
        this.close();
        return this.#finish([], undefined, undefined);
      }
      throw error;
    }
  }

  close(): void {
    this.#index?.close();
    this.#index = undefined;
  }

  #scan(
    index: Database,
    terms: string,
    needle: string,
    start: Position,
    limit: number,
    before: number | undefined,
  ): { hits: SearchHit[]; nextCursor?: string } {
    const hits: SearchHit[] = [];
    let deadline: number | undefined;
    let segment = start.segment;
    let upper = start.upper;
    for (; segment <= ARCHIVED; segment += 1, upper = Number.MAX_SAFE_INTEGER) {
      // The index's numbers of the segment's groups: the candidates are only their rows, so the rows
      // of the other segment (a large archived group's, newest of all) are never read one by one.
      const groups = this.#groupsIn(index, segment);
      for (;;) {
        const candidates = this.#candidates(index, terms, upper, groups);
        deadline ??= this.#now() + BUDGET_MS;
        if (candidates.length === 0) break;
        for (const rowid of candidates) {
          upper = rowid;
          const hit = this.#confirm(rowid, segment, needle, before);
          if (hit !== undefined) hits.push(hit);
          if (hits.length === limit || this.#now() >= deadline)
            return { hits, nextCursor: encodeCursor({ segment, upper }) };
        }
      }
    }
    return { hits };
  }

  /** The index's numbers for the groups archived (or not) now, as a JSON array. */
  #groupsIn(index: Database, segment: number): string {
    const ids = this.#main
      .query<{ id: string }, [number]>(
        `SELECT id FROM conversation WHERE kind = '${GROUP_KIND}' AND archived = ?`,
      )
      .all(segment)
      .map((row) => row.id);
    return JSON.stringify(
      readIndex(() =>
        index
          .query<{ n: number }, [string]>(
            "SELECT n FROM conv WHERE id IN (SELECT value FROM json_each(?))",
          )
          .all(JSON.stringify(ids))
          .map((row) => row.n),
      ),
    );
  }

  #candidates(
    index: Database,
    terms: string,
    upper: number,
    groups: string,
  ): number[] {
    return readIndex(() =>
      index
        .query<{ rowid: number }, [string, number, string, number]>(
          `SELECT f.rowid AS rowid FROM f JOIN doc d ON d.rowid = f.rowid
            WHERE f MATCH ? AND f.rowid < ?
              AND d.conv IN (SELECT value FROM json_each(?))
            ORDER BY f.rowid DESC LIMIT ?`,
        )
        .all(terms, upper, groups, CANDIDATE_BATCH)
        .map((row) => row.rowid),
    );
  }

  #confirm(
    rowid: number,
    segment: number,
    needle: string,
    before: number | undefined,
  ): SearchHit | undefined {
    const row = this.#main
      .query<CandidateRow, [number, number]>(
        `SELECT m.id AS id, m.conversation_id AS conversationId, m.seq AS seq, m.author AS author,
                m.agent_id AS agentId, m.created_at AS createdAt, m.text AS text
           FROM message m JOIN conversation c ON c.id = m.conversation_id
          WHERE m.rowid = ? AND c.kind = '${GROUP_KIND}' AND c.archived = ?
            AND m.text <> '' AND json_extract(m.data, '$.held') IS NULL
            AND m.status NOT IN (${IN_FLIGHT_SQL})`,
      )
      .get(rowid, segment);
    if (row === null) return undefined;
    const folded = foldMapped(row.text);
    const at = folded.text.indexOf(needle);
    if (at === -1) return undefined;
    return {
      conversationId: row.conversationId,
      messageId: row.id,
      seq: row.seq,
      author: row.author,
      ...(row.agentId === null ? {} : { agentId: row.agentId }),
      createdAt: row.createdAt,
      archived: segment === ARCHIVED,
      snippet: snippetAt(
        row.text,
        folded.originalOffsetOf(at),
        endOfCodePoint(
          row.text,
          folded.originalOffsetOf(at + needle.length - 1),
        ),
        before,
      ),
    };
  }

  #open(): Database | undefined {
    if (this.#suspended) return undefined;
    if (this.#index !== undefined) return this.#index;
    if (!existsSync(this.#indexPath)) return undefined;
    let index: Database | undefined;
    try {
      index = this.#openIndex(this.#indexPath);
      if (hasSchema(index)) {
        this.#index = index;
        return index;
      }
    } catch (error) {
      index?.close();
      if (isCorrupt(error)) {
        this.#onDamaged();
        return undefined;
      }
      if (isLocked(error) || isMissing(error)) return undefined;
      if (isPossiblyDamaged(error) && this.#claimSuspect()) return undefined;
      throw error;
    }
    index?.close();
    return undefined;
  }

  #finish(
    hits: SearchHit[],
    nextCursor: string | undefined,
    index: Database | undefined,
  ): SearchResult {
    const result: SearchResult = { hits };
    if (nextCursor !== undefined) result.nextCursor = nextCursor;
    if (!this.#built(index)) result.indexing = this.#progress(index);
    return result;
  }

  #built(index: Database | undefined): boolean {
    if (index === undefined) return false;
    return readIndex(
      () =>
        index
          .query<{ value: string }, []>(
            "SELECT value FROM meta WHERE key = 'built'",
          )
          .get()?.value === "1",
    );
  }

  #progress(index: Database | undefined): { indexed: number; total: number } {
    const total = this.#main
      .query<{ n: number }, []>("SELECT count(*) AS n FROM message")
      .get()!.n;
    const indexed =
      index === undefined
        ? 0
        : readIndex(
            () =>
              index
                .query<{ n: number }, []>("SELECT count(*) AS n FROM doc")
                .get()!.n,
          );
    return { indexed, total };
  }
}
