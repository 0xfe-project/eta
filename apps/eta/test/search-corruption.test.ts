import type { SearchWorld } from "./support/search-world";
import { Database, SQLiteError } from "xmas:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "xmas:test";
import { isCorrupt, isPossiblyDamaged } from "../src/search/corruption";
import { fold } from "../src/search/fold";
import { queryTerms } from "../src/search/tokens";
import { SearchIndexWriter } from "../src/search/writer";
import {
  addDamageableMessages,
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

describe("the one judgment of a damaged index, shared by reader and writer", () => {
  it("counts the FTS5 error for a damaged data page as damage, under the extended code it really has", () => {
    const error = damagedWordsError();
    expect(sqliteCodeOf(error)).toBe("SQLITE_CORRUPT_VTAB");
    expect(isCorrupt(error)).toBe(true);
    expect(isPossiblyDamaged(error)).toBe(false);
  });
});
