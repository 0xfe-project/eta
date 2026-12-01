import type { SearchWorld } from "./support/search-world";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Database, SQLiteError } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  isCorrupt,
  isLocked,
  isMissing,
  isPossiblyDamaged,
} from "../src/search/corruption";
import { fold } from "../src/search/fold";
import { queryTerms } from "../src/search/tokens";
import { SearchIndexWriter } from "../src/search/writer";
import {
  addDamageableMessages,
  damageFtsVersion,
  indexPagesNamed,
  scrambleIndexCells,
  searchWorld,
} from "./support/search-world";

let world: SearchWorld;

beforeEach(() => {
  world = searchWorld();
});

afterEach(() => {
  world.close();
});

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
}

function sqliteCodeOf(error: unknown): string | undefined {
  if (error instanceof SQLiteError) return error.code;
  if (error instanceof Error && error.cause !== undefined)
    return sqliteCodeOf(error.cause);
  return undefined;
}

function errorOfQuery(path: string, sql: string): unknown {
  return caught(() => {
    const db = new Database(path, { readonly: true });
    try {
      db.query(sql).get();
    } finally {
      db.close();
    }
  });
}

function rebuildWithDamagedWords(): void {
  addDamageableMessages(world, world.group("损坏"));
  const writer = new SearchIndexWriter(world.indexPath, world.mainPath);
  try {
    writer.sync({ full: true });
  } finally {
    writer.close();
  }
  scrambleIndexCells(
    world.indexPath,
    indexPagesNamed(world.indexPath, ["f_data"])[12]!,
  );
}

function damagedWordsError(): unknown {
  rebuildWithDamagedWords();
  const db = new Database(world.indexPath, { readonly: true });
  try {
    return caught(() =>
      db
        .query("SELECT rowid FROM f WHERE f MATCH ?")
        .all(queryTerms(fold("damagedword"))),
    );
  } finally {
    db.close();
  }
}

function damagedConfigReaderError(): unknown {
  const conversationId = world.group("配置");
  world.timeline.append({
    conversationId,
    kind: "message",
    author: "user",
    text: "配置 configword",
  });
  const writer = new SearchIndexWriter(world.indexPath, world.mainPath);
  try {
    writer.sync({ full: true });
  } finally {
    writer.close();
  }
  damageFtsVersion(world.indexPath);
  const db = new Database(world.indexPath, { readonly: true });
  try {
    return caught(() =>
      db
        .query("SELECT rowid FROM f WHERE f MATCH ?")
        .all(queryTerms(fold("configword"))),
    );
  } finally {
    db.close();
  }
}

describe("the one judgment of a damaged index, shared by reader and writer", () => {
  it("counts a file that is not a database as damage", () => {
    const junk = join(world.dir, "junk.sqlite");
    writeFileSync(junk, "x".repeat(4096));
    const error = caught(() => {
      const db = new Database(junk, { readonly: true });
      try {
        db.query("SELECT count(*) FROM sqlite_master").get();
      } finally {
        db.close();
      }
    });
    expect(isCorrupt(error)).toBe(true);
    expect(isLocked(error)).toBe(false);
    expect(isMissing(error)).toBe(false);
  });

  it("counts the FTS5 error for a damaged data page as damage, under the extended code it really has", () => {
    const error = damagedWordsError();
    expect(sqliteCodeOf(error)).toBe("SQLITE_CORRUPT_VTAB");
    expect(isCorrupt(error)).toBe(true);
    expect(isPossiblyDamaged(error)).toBe(false);
  });

  it("does not count a lock held by another connection as damage", () => {
    rebuildWithDamagedWords();
    const holder = new Database(world.indexPath);
    holder.run("PRAGMA locking_mode = EXCLUSIVE");
    holder.run("BEGIN EXCLUSIVE");
    const error = caught(() => {
      const reader = new Database(world.indexPath, { readonly: true });
      try {
        reader.query("SELECT count(*) AS n FROM sqlite_master").get();
      } finally {
        reader.close();
      }
    });
    holder.run("ROLLBACK");
    holder.close();
    expect(isLocked(error)).toBe(true);
    expect(isCorrupt(error)).toBe(false);
  });

  it("does not count a file that cannot be opened as damage", () => {
    const error = caught(
      () =>
        new Database(join(world.dir, "missing", "x.sqlite"), {
          readonly: true,
        }),
    );
    expect(isMissing(error)).toBe(true);
    expect(isCorrupt(error)).toBe(false);
  });

  it("does not count a constraint violation as damage", () => {
    const db = new Database(join(world.dir, "constraint.sqlite"));
    db.run("CREATE TABLE t (a INTEGER PRIMARY KEY)");
    db.run("INSERT INTO t (a) VALUES (1)");
    const error = caught(() => db.run("INSERT INTO t (a) VALUES (1)"));
    db.close();
    expect(isCorrupt(error)).toBe(false);
    expect(isLocked(error)).toBe(false);
    expect(isMissing(error)).toBe(false);
  });

  it("does not count an error that is not from SQLite as damage", () => {
    const error = new Error("corrupt in the words only");
    expect(isCorrupt(error)).toBe(false);
    expect(isLocked(error)).toBe(false);
    expect(isMissing(error)).toBe(false);
  });
});

describe("an error that may be damage", () => {
  it("counts an SQLite error that is neither damage, a lock nor a missing file as possibly damaged", () => {
    const error = damagedConfigReaderError();
    expect(isPossiblyDamaged(error)).toBe(true);
    expect(isCorrupt(error)).toBe(false);
    expect(isLocked(error)).toBe(false);
    expect(isMissing(error)).toBe(false);
  });

  it("does not count damage, a lock or a missing file as possibly damaged", () => {
    const junk = join(world.dir, "junk.sqlite");
    writeFileSync(junk, "x".repeat(4096));
    const notADatabase = errorOfQuery(
      junk,
      "SELECT count(*) FROM sqlite_master",
    );
    const missing = errorOfQuery(
      join(world.dir, "missing", "x.sqlite"),
      "SELECT 1",
    );
    const damaged = damagedWordsError();
    const holder = new Database(world.indexPath);
    holder.run("PRAGMA locking_mode = EXCLUSIVE");
    holder.run("BEGIN EXCLUSIVE");
    const locked = errorOfQuery(
      world.indexPath,
      "SELECT count(*) AS n FROM sqlite_master",
    );
    holder.run("ROLLBACK");
    holder.close();
    for (const error of [notADatabase, missing, damaged, locked])
      expect(isPossiblyDamaged(error)).toBe(false);
  });

  it("does not count an error that is not from SQLite as possibly damaged, even with the words of one", () => {
    expect(isPossiblyDamaged(new Error("invalid fts5 file format"))).toBe(
      false,
    );
  });

  it("finds the FTS5 config damage an SQLITE_ERROR on the reader and on the writer, and no damage code", () => {
    const readerError = damagedConfigReaderError();
    expect(sqliteCodeOf(readerError)).toBe("SQLITE_ERROR");
    expect(isCorrupt(readerError)).toBe(false);

    world.timeline.append({
      conversationId: world.group("配置"),
      kind: "message",
      author: "user",
      text: "之后 afterconfigword",
    });
    const writer = new SearchIndexWriter(world.indexPath, world.mainPath);
    const writerError = caught(() => writer.sync({ full: false }));
    writer.close();
    expect(sqliteCodeOf(writerError)).toBe("SQLITE_ERROR");
    expect(isCorrupt(writerError)).toBe(false);
  });
});
