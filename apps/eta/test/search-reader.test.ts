import type { SearchResult } from "@eta/client-contracts";
import type { SearchWorld } from "./support/search-world";
import {
  existsSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { Database, SQLiteError } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SearchIndexReader } from "../src/search/reader";
import { SearchIndexWriter } from "../src/search/writer";
import { trackingOpener } from "./support/search-fakes";
import {
  addDamageableMessages,
  damageFtsVersion,
  damageIndexPages,
  indexPagesNamed,
  searchWorld,
} from "./support/search-world";

const NOT_A_DATABASE = "this file is not a database. ".repeat(200);
const PAGE_BYTES = 4096;

let world: SearchWorld;
let readers: SearchIndexReader[];

beforeEach(() => {
  world = searchWorld();
  readers = [];
});

afterEach(() => {
  for (const search of readers) search.close();
  world.close();
});

function track(search: SearchIndexReader): SearchIndexReader {
  readers.push(search);
  return search;
}

function reader(): SearchIndexReader {
  return track(new SearchIndexReader(world.indexPath, world.db, () => 0));
}

function rebuild(): void {
  const writer = new SearchIndexWriter(world.indexPath, world.mainPath);
  try {
    writer.sync({ full: true });
  } finally {
    writer.close();
  }
}

function removeIndex(): void {
  for (const suffix of ["", "-wal", "-shm"])
    rmSync(`${world.indexPath}${suffix}`, { force: true });
}

function say(text: string): string {
  return world.timeline.append({
    conversationId: world.group("读取"),
    kind: "message",
    author: "user",
    text,
  }).id;
}

function messageCount(): number {
  return world.db
    .query<{ n: number }, []>("SELECT count(*) AS n FROM message")
    .get()!.n;
}

function unavailable(): SearchResult {
  return { hits: [], indexing: { indexed: 0, total: messageCount() } };
}

function hitIds(result: SearchResult): string[] {
  return result.hits.map((hit) => hit.messageId);
}

describe("a search before the index file has its tables", () => {
  it("answers no hits, with the main database's message count as progress, when there is no index file", () => {
    say("甲 readerword");
    say("乙 readerword");
    world.timeline.append({
      conversationId: world.captain("队长"),
      kind: "message",
      author: "user",
      text: "丙 readerword",
    });
    expect(reader().search({ query: "readerword" })).toEqual({
      hits: [],
      indexing: { indexed: 0, total: messageCount() },
    });
  });

  it("answers the same way when the index file is there but has no tables yet", () => {
    say("甲 readerword");
    writeFileSync(world.indexPath, "");
    expect(reader().search({ query: "readerword" })).toEqual(unavailable());
  });
});

describe("an index file that cannot be read", () => {
  it("answers as if there were no index file, for a file that is not a database, and holds nothing open on it", () => {
    say("甲 readerword");
    writeFileSync(world.indexPath, NOT_A_DATABASE);
    const search = reader();
    for (let i = 0; i < 50; i++)
      expect(search.search({ query: "readerword" })).toEqual(unavailable());
    unlinkSync(world.indexPath);
    expect(existsSync(world.indexPath)).toBe(false);
  });

  it("answers as if there were no index file, when the pages after the first are damaged", () => {
    for (let i = 1; i <= 40; i++)
      say(`第${i}条 damagedword 正文很长很长很长很长`);
    rebuild();
    const bytes = readFileSync(world.indexPath);
    bytes.fill(0xff, PAGE_BYTES);
    writeFileSync(world.indexPath, bytes);
    expect(reader().search({ query: "damagedword" })).toEqual(unavailable());
  });

  it("reads the index again on the next search, once the file has become a real index", () => {
    const sent = say("重读 rereadword");
    writeFileSync(world.indexPath, NOT_A_DATABASE);
    const search = reader();
    expect(search.search({ query: "rereadword" })).toEqual(unavailable());
    removeIndex();
    rebuild();
    expect(hitIds(search.search({ query: "rereadword" }))).toEqual([sent]);
  });
});

describe("an index file replaced while the reader is idle", () => {
  it("reads the rebuilt file on the next search, after the old file was removed", () => {
    const old = say("旧 rebuiltword");
    rebuild();
    const search = reader();
    expect(hitIds(search.search({ query: "rebuiltword" }))).toEqual([old]);
    search.close();
    removeIndex();
    const fresh = say("新 rebuiltword");
    rebuild();
    expect(hitIds(search.search({ query: "rebuiltword" }))).toEqual([
      fresh,
      old,
    ]);
  });
});

function resident() {
  const opener = trackingOpener();
  return {
    search: track(
      new SearchIndexReader(world.indexPath, world.db, () => 0, opener.open),
    ),
    opened: opener.opened,
  };
}

describe("the index connection the reader keeps between searches", () => {
  it("serves consecutive searches over one connection, without opening the file again", () => {
    const sent = say("常驻 residentword");
    rebuild();
    const { search, opened } = resident();
    expect(hitIds(search.search({ query: "residentword" }))).toEqual([sent]);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.closed).toBe(false);
    expect(hitIds(search.search({ query: "residentword" }))).toEqual([sent]);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.closed).toBe(false);
  });

  it("opens the file again on the search after close(), and reads it as it is then", () => {
    const old = say("旧 closeword");
    rebuild();
    const { search, opened } = resident();
    expect(hitIds(search.search({ query: "closeword" }))).toEqual([old]);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.closed).toBe(false);
    search.close();
    expect(opened[0]!.closed).toBe(true);
    removeIndex();
    const fresh = say("新 closeword");
    rebuild();
    expect(hitIds(search.search({ query: "closeword" }))).toEqual([fresh, old]);
    expect(opened).toHaveLength(2);
    expect(opened[1]!.closed).toBe(false);
  });

  it("can be closed before any search, and again after it was closed", () => {
    const { search, opened } = resident();
    expect(() => search.close()).not.toThrow();
    expect(() => search.close()).not.toThrow();
    expect(opened).toHaveLength(0);
  });

  it("releases the connection, and answers as if there were no index file, when the index turns unreadable under it", () => {
    say("甲 corruptword");
    rebuild();
    const { search, opened } = resident();
    expect(hitIds(search.search({ query: "corruptword" }))).toHaveLength(1);
    expect(opened).toHaveLength(1);
    expect(opened[0]!.closed).toBe(false);
    writeFileSync(world.indexPath, NOT_A_DATABASE);
    expect(search.search({ query: "corruptword" })).toEqual(unavailable());
    expect(opened[0]!.closed).toBe(true);
    expect(search.search({ query: "corruptword" })).toEqual(unavailable());
    expect(opened).toHaveLength(2);
    expect(opened[1]!.closed).toBe(true);
  });

  it("leaves no connection open after a search that finds an index file with no tables", () => {
    say("甲 notablesword");
    writeFileSync(world.indexPath, "");
    const { search, opened } = resident();
    expect(search.search({ query: "notablesword" })).toEqual(unavailable());
    expect(opened).toHaveLength(1);
    expect(opened[0]!.closed).toBe(true);
  });
});

function reportingReader() {
  const opener = trackingOpener();
  let reports = 0;
  return {
    search: track(
      new SearchIndexReader(
        world.indexPath,
        world.db,
        () => 0,
        opener.open,
        () => {
          reports += 1;
        },
      ),
    ),
    opened: opener.opened,
    damaged: () => reports,
  };
}

function suspectReader(grants: boolean[]) {
  const opener = trackingOpener();
  let asks = 0;
  let damaged = 0;
  return {
    search: track(
      new SearchIndexReader(
        world.indexPath,
        world.db,
        () => 0,
        opener.open,
        () => {
          damaged += 1;
        },
        () => {
          asks += 1;
          return grants.shift() ?? false;
        },
      ),
    ),
    opened: opener.opened,
    asks: () => asks,
    damaged: () => damaged,
  };
}

function errorOf(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
}

describe("a search that reads a damaged data page", () => {
  const DAMAGED_DATA_PAGE = 12;

  function damagedIndex(): string[] {
    const ids = addDamageableMessages(world, world.group("损坏"));
    rebuild();
    damageIndexPages(world.indexPath, [
      indexPagesNamed(world.indexPath, ["f_data"])[DAMAGED_DATA_PAGE]!,
    ]);
    return ids;
  }

  it("answers as if there were no index file, reports the damage, and releases the connection", () => {
    damagedIndex();
    const { search, opened, damaged } = reportingReader();
    expect(search.search({ query: "damagedword" })).toEqual(unavailable());
    expect(damaged()).toBe(1);
    expect(opened.at(-1)!.closed).toBe(true);
  });

  it("answers a word that does not read the damaged page with its hit, and reports nothing", () => {
    const ids = damagedIndex();
    const { search, damaged } = reportingReader();
    expect(hitIds(search.search({ query: "w1500" }))).toEqual([ids[1499]]);
    expect(damaged()).toBe(0);
  });
});

describe("an index file another connection holds locked", () => {
  it("answers as if there were no index file, without reporting damage, and reads the file again once the lock is gone", () => {
    const sent = say("甲 lockedword");
    rebuild();
    const holder = new Database(world.indexPath);
    holder.run("PRAGMA locking_mode = EXCLUSIVE");
    holder.run("BEGIN EXCLUSIVE");
    const { search, damaged } = reportingReader();
    try {
      expect(search.search({ query: "lockedword" })).toEqual(unavailable());
      expect(damaged()).toBe(0);
    } finally {
      holder.run("ROLLBACK");
      holder.close();
    }
    expect(hitIds(search.search({ query: "lockedword" }))).toEqual([sent]);
  });

  it("does not ask the claim about a lock", () => {
    say("甲 lockclaimword");
    rebuild();
    const holder = new Database(world.indexPath);
    holder.run("PRAGMA locking_mode = EXCLUSIVE");
    holder.run("BEGIN EXCLUSIVE");
    const { search, asks } = suspectReader([true]);
    try {
      expect(search.search({ query: "lockclaimword" })).toEqual(unavailable());
    } finally {
      holder.run("ROLLBACK");
      holder.close();
    }
    expect(asks()).toBe(0);
  });
});

describe("an error the reader does not know", () => {
  it("is thrown when the index opener throws it", () => {
    say("甲 openerword");
    rebuild();
    const search = track(
      new SearchIndexReader(
        world.indexPath,
        world.db,
        () => 0,
        () => {
          throw new Error("opener broke");
        },
      ),
    );
    expect(() => search.search({ query: "openerword" })).toThrow(
      "opener broke",
    );
  });

  it("answers as if there were no index file the first time an SQLite error that may be damage comes up, and throws it once the claim is spent", () => {
    say("甲 configword");
    rebuild();
    damageFtsVersion(world.indexPath);
    const { search, asks, damaged, opened } = suspectReader([true, false]);
    expect(search.search({ query: "configword" })).toEqual(unavailable());
    expect(asks()).toBe(1);
    expect(damaged()).toBe(0);
    expect(opened.at(-1)!.closed).toBe(true);

    const error = errorOf(() => search.search({ query: "configword" }));
    expect(error).toBeInstanceOf(SQLiteError);
    expect((error as SQLiteError).code).toBe("SQLITE_ERROR");
    expect(asks()).toBe(2);
    expect(damaged()).toBe(0);
  });
});
