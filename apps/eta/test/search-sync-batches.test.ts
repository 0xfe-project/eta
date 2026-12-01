import type { SearchWorld } from "./support/search-world";
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { allPages, openSearch, searchWorld } from "./support/search-world";

let world: SearchWorld;
let search: ReturnType<typeof openSearch>;

beforeEach(() => {
  world = searchWorld();
  search = openSearch(world, () => 0);
});

afterEach(() => {
  search.close();
  world.close();
});

function idsOf(query: string): string[] {
  return search.reader.search({ query }).hits.map((hit) => hit.messageId);
}

function rowidOf(messageId: string): number {
  return world.db
    .query<{ r: number }, [string]>(
      "SELECT rowid AS r FROM message WHERE id = ?",
    )
    .get(messageId)!.r;
}

function rawIndex<T>(read: (db: Database) => T): T {
  const db = new Database(world.indexPath, { readonly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

function docRowsFor(rowid: number): number {
  return rawIndex(
    (db) =>
      db
        .query<{ n: number }, [number]>(
          "SELECT count(*) AS n FROM doc WHERE rowid = ?",
        )
        .get(rowid)!.n,
  );
}

function indexEntriesFor(rowid: number): number {
  return rawIndex(
    (db) =>
      db
        .query<{ rowid: number }, [number]>(
          "SELECT rowid FROM f WHERE rowid = ?",
        )
        .all(rowid).length,
  );
}

function metaValue(key: string): string | null {
  return rawIndex(
    (db) =>
      db
        .query<{ value: string }, [string]>(
          "SELECT value FROM meta WHERE key = ?",
        )
        .get(key)?.value ?? null,
  );
}

function docAddressOf(
  rowid: number,
): { conversationId: string; seq: number } | null {
  return rawIndex(
    (db) =>
      db
        .query<{ conversationId: string; seq: number }, [number]>(
          "SELECT c.id AS conversationId, d.seq AS seq FROM doc d JOIN conv c ON c.n = d.conv WHERE d.rowid = ?",
        )
        .get(rowid) ?? null,
  );
}

function appendRows(
  conversationId: string,
  count: number,
  word: string,
): string[] {
  const ids: string[] = [];
  for (let i = 1; i <= count; i++)
    ids.push(
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `消息 ${word}${i}`,
      }).id,
    );
  return ids;
}

describe("a sync calls onBatch once for each batch it walks, whether or not the batch writes", () => {
  it("calls onBatch six times on a full check of a built index with nothing changed, and processes nothing", () => {
    const conversationId = world.group("g");
    appendRows(conversationId, 450, "checkword");
    search.writer.sync({ full: true });

    let calls = 0;
    const result = search.writer.sync({
      full: true,
      onBatch: () => (calls += 1),
    });
    expect(result.processed).toBe(0);
    expect(calls).toBe(6);
  });

  it("does not call onBatch on a sync that is not full when nothing has changed", () => {
    const conversationId = world.group("g");
    appendRows(conversationId, 450, "quietword");
    search.writer.sync({ full: true });

    let calls = 0;
    const result = search.writer.sync({
      full: false,
      onBatch: () => (calls += 1),
    });
    expect(result.processed).toBe(0);
    expect(calls).toBe(0);
  });

  it("passes the error of an onBatch that throws through sync unchanged, and leaves a built index whole", () => {
    const conversationId = world.group("g");
    appendRows(conversationId, 450, "keepword");
    search.writer.sync({ full: true });

    const boom = new Error("stop at the second batch");
    let calls = 0;
    let thrown: unknown;
    try {
      search.writer.sync({
        full: true,
        onBatch: () => {
          calls += 1;
          if (calls === 2) throw boom;
        },
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(boom);
    expect(calls).toBe(2);

    expect(search.writer.sync({ full: true }).processed).toBe(0);
    expect(metaValue("built")).toBe("1");
    expect(allPages(search.reader, "keepword", 100).hits).toHaveLength(450);
  });

  it("calls onBatch for every batch it walks, the ones already built as well as the ones it writes, when a sync that is not full finishes an interrupted first build", () => {
    const conversationId = world.group("g");
    appendRows(conversationId, 450, "buildword");
    expect(() =>
      search.writer.sync({
        full: true,
        onBatch: () => {
          throw new Error("interrupted");
        },
      }),
    ).toThrow("interrupted");
    expect(
      search.reader.search({ query: "buildword", limit: 100 }).indexing,
    ).toEqual({ indexed: 200, total: 450 });

    let calls = 0;
    const result = search.writer.sync({
      full: false,
      onBatch: () => (calls += 1),
    });
    expect(result.processed).toBe(250);
    expect(calls).toBe(4);
    expect(metaValue("built")).toBe("1");
    expect(allPages(search.reader, "buildword", 100).hits).toHaveLength(450);
  });

  it("calls onBatch once for each batch of a full check that reindexes a reused row and drops a deleted row, neither of them at the tail", () => {
    const first = world.group("first");
    const second = world.group("second");
    const ids = appendRows(first, 450, "reuseword");
    search.writer.sync({ full: true });
    const reusedRowid = rowidOf(ids[99]!);
    const deletedRowid = rowidOf(ids[299]!);
    const tailRowid = rowidOf(ids[449]!);

    world.db.run("DELETE FROM message WHERE id = ?", [ids[99]!]);
    world.db.run("DELETE FROM message WHERE id = ?", [ids[299]!]);
    const fresh = world.timeline.append({
      conversationId: second,
      kind: "message",
      author: "user",
      text: "新消息 freshreuse",
    });
    world.db.run("UPDATE message SET rowid = ? WHERE id = ?", [
      reusedRowid,
      fresh.id,
    ]);

    let calls = 0;
    const result = search.writer.sync({
      full: true,
      onBatch: () => (calls += 1),
    });
    expect(calls).toBe(6);
    expect(result.processed).toBe(1);
    expect(idsOf("freshreuse")).toEqual([fresh.id]);
    expect(idsOf("reuseword100")).toEqual([]);
    expect(docAddressOf(reusedRowid)).toEqual({
      conversationId: second,
      seq: fresh.seq,
    });
    expect(idsOf("reuseword300")).toEqual([]);
    expect(indexEntriesFor(deletedRowid)).toBe(0);
    expect(docRowsFor(deletedRowid)).toBe(0);
    expect(idsOf("reuseword450")).toEqual([ids[449]]);
    expect(docRowsFor(tailRowid)).toBe(1);
  });

  it("calls onBatch once for each batch that drops rows from the tail, and not for the batch that starts on a live row", () => {
    const conversationId = world.group("g");
    const ids = appendRows(conversationId, 450, "tailword");
    search.writer.sync({ full: true });
    const tail = ids.slice(447);
    const gone = tail.map((id) => rowidOf(id));
    for (const id of tail)
      world.db.run("DELETE FROM message WHERE id = ?", [id]);

    let calls = 0;
    search.writer.sync({ full: false, onBatch: () => (calls += 1) });
    expect(calls).toBe(2);
    expect(idsOf("tailword448")).toEqual([]);
    expect(idsOf("tailword449")).toEqual([]);
    expect(idsOf("tailword450")).toEqual([]);
    for (const rowid of gone) expect(docRowsFor(rowid)).toBe(0);
    expect(idsOf("tailword447")).toEqual([ids[446]!]);
  });

  it("does not call onBatch for the empty read that ends each walk, on a full check of 400 built rows whose count is a multiple of 200", () => {
    const conversationId = world.group("g");
    appendRows(conversationId, 400, "exactword");
    search.writer.sync({ full: true });

    let calls = 0;
    const result = search.writer.sync({
      full: true,
      onBatch: () => (calls += 1),
    });
    expect(result.processed).toBe(0);
    expect(calls).toBe(4);
  });

  it("passes the error of an onBatch that throws in the stale-row walk through sync unchanged, after the three batches of the mismatch walk", () => {
    const conversationId = world.group("g");
    appendRows(conversationId, 450, "walkword");
    search.writer.sync({ full: true });

    const boom = new Error("stop in the stale-row walk");
    let calls = 0;
    let thrown: unknown;
    try {
      search.writer.sync({
        full: true,
        onBatch: () => {
          calls += 1;
          if (calls === 4) throw boom;
        },
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(boom);
    expect(calls).toBe(4);
    expect(search.writer.sync({ full: true }).processed).toBe(0);
    expect(allPages(search.reader, "walkword", 100).hits).toHaveLength(450);
  });
});
