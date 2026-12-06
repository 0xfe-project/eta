import type { Database } from "xmas:sqlite";
import { createHash } from "node:crypto";
import { FORMAT } from "./rules";

export function sourceOf(main: Database): string {
  const row = main
    .query<{ sql: string }, []>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'message'",
    )
    .get();
  if (row === null) throw new Error("the main database has no message table");
  return createHash("sha256").update(row.sql).digest("hex");
}

export function hasSchema(index: Database): boolean {
  return (
    index
      .query<{ n: number }, []>(
        "SELECT count(*) AS n FROM sqlite_master WHERE name IN ('f', 'conv', 'doc', 'meta')",
      )
      .get()!.n === 4
  );
}

function createTables(index: Database): void {
  index.run(
    `CREATE VIRTUAL TABLE IF NOT EXISTS f USING fts5(t, content='', contentless_delete=1, detail=none, tokenize="unicode61 remove_diacritics 0")`,
  );
  index.run(
    "CREATE TABLE IF NOT EXISTS conv (n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE)",
  );
  index.run(
    "CREATE TABLE IF NOT EXISTS doc (rowid INTEGER PRIMARY KEY, conv INTEGER NOT NULL, seq INTEGER NOT NULL, state INTEGER NOT NULL)",
  );
  index.run(
    "CREATE INDEX IF NOT EXISTS doc_pending ON doc (rowid) WHERE state = 0",
  );
  index.run(
    "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
  );
}

function dropTables(index: Database): void {
  for (const table of ["f", "conv", "doc", "meta"])
    index.run(`DROP TABLE IF EXISTS ${table}`);
}

export function ensureSchema(index: Database, source: string): void {
  index
    .transaction(() => {
      createTables(index);
      const meta = new Map(
        index
          .query<{ key: string; value: string }, []>(
            "SELECT key, value FROM meta",
          )
          .all()
          .map((row) => [row.key, row.value]),
      );
      if (
        meta.get("format") === String(FORMAT) &&
        meta.get("source") === source
      )
        return;
      dropTables(index);
      createTables(index);
      index.run(
        "INSERT INTO meta (key, value) VALUES ('format', ?), ('source', ?)",
        [String(FORMAT), source],
      );
    })
    .immediate();
}
