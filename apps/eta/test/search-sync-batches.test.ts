import type { SearchWorld } from "./support/search-world";
import { Database } from "xmas:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "xmas:test";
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

function rawIndex<T>(read: (db: Database) => T): T {
  const db = new Database(world.indexPath, { readonly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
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
