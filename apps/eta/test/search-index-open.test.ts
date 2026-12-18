import type { SearchResult } from "@eta/client-contracts";
import type { SearchWorld } from "./support/search-world";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCorrupt, SuspectDamageError } from "../src/search/corruption";
import { SearchIndexReader } from "../src/search/reader";
import { SearchIndexWriter } from "../src/search/writer";
import { trackingOpener } from "./support/search-fakes";
import {
  addDamageableMessages,
  allPages,
  damageIndexPages,
  damageMessageIndexes,
  indexPagesNamed,
  openSearch,
  searchWorld,
} from "./support/search-world";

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

function docCount(indexPath: string): number {
  const db = new Database(indexPath, { readonly: true });
  try {
    return db.query<{ n: number }, []>("SELECT count(*) AS n FROM doc").get()!
      .n;
  } finally {
    db.close();
  }
}

function caught(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
}

describe("opening the index file", () => {
  it("does not delete the index path when it fails to open for a reason other than corruption", () => {
    search.close();
    rmSync(world.indexPath, { force: true });
    mkdirSync(world.indexPath);

    expect(
      () => new SearchIndexWriter(world.indexPath, world.mainPath),
    ).toThrow();
    expect(statSync(world.indexPath).isDirectory()).toBe(true);

    rmSync(world.indexPath, { recursive: true, force: true });
    search = openSearch(world, () => 0);
  });

  it("opens the index with synchronous NORMAL, so a power loss can cost the last commits but not damage the file", () => {
    search.close();
    const run = vi.spyOn(Database.prototype, "run");
    let writer: SearchIndexWriter | undefined;
    let connection: Database | undefined;
    try {
      writer = new SearchIndexWriter(world.indexPath, world.mainPath);
      const at = run.mock.calls.findIndex(([sql]) =>
        String(sql).startsWith("PRAGMA synchronous"),
      );
      expect(at).toBeGreaterThanOrEqual(0);
      connection = run.mock.contexts[at] as Database;
    } finally {
      run.mockRestore();
    }
    expect(connection!.query("PRAGMA synchronous").get()).toEqual({
      synchronous: 1,
    });
    writer!.close();
    search = openSearch(world, () => 0);
  });

  it("finishes the sync that finds a damaged data page with a rebuilt index, and indexes the messages written after the damage", () => {
    const conversationId = world.group("g");
    for (let i = 1; i <= 1500; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `损坏 writerword${i} lorem ipsum dolor ${i % 97} zz${i * 7}`,
      });
    search.writer.sync({ full: true });
    search.close();
    const pages = indexPagesNamed(world.indexPath, ["f_data"]);
    damageIndexPages(
      world.indexPath,
      pages.slice(Math.floor(pages.length / 2)),
    );
    for (let i = 1; i <= 300; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `之后 afterdamageword${i}`,
      });

    const writer = new SearchIndexWriter(world.indexPath, world.mainPath);
    try {
      expect(() => writer.sync({ full: false })).not.toThrow();
    } finally {
      writer.close();
    }
    search = openSearch(world, () => 0);
    expect(allPages(search.reader, "afterdamageword", 100).hits).toHaveLength(
      300,
    );
    expect(allPages(search.reader, "lorem", 100).hits).toHaveLength(1500);
    expect(docCount(world.indexPath)).toBe(1800);
  });
});

describe("a writer that meets an error it cannot judge", () => {
  it("rebuilds a damaged index it is asked to rebuild, even when its own sync never reaches the damaged page", () => {
    addDamageableMessages(world, world.group("损坏"));
    search.writer.sync({ full: true });
    search.close();
    damageIndexPages(world.indexPath, [
      indexPagesNamed(world.indexPath, ["f_data"])[12]!,
    ]);

    const writer = new SearchIndexWriter(world.indexPath, world.mainPath, {
      rebuild: true,
    });
    try {
      expect(() => writer.sync({ full: true })).not.toThrow();
    } finally {
      writer.close();
    }
    search = openSearch(world, () => 0);
    expect(allPages(search.reader, "damagedword", 100).hits).toHaveLength(1500);
    expect(docCount(world.indexPath)).toBe(1500);
  });

  it("fails a sync that reads a damaged message index of the main database without a suspect marker, and keeps the index file", () => {
    const conversationId = world.group("g");
    for (let i = 1; i <= 300; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `主库 mainword${i}`,
      });
    search.writer.sync({ full: true });
    search.close();
    damageMessageIndexes(world);

    const before = statSync(world.indexPath).ino;
    const writer = new SearchIndexWriter(world.indexPath, world.mainPath);
    const error = caught(() => writer.sync({ full: false }));
    writer.close();
    expect(error).not.toBeInstanceOf(SuspectDamageError);
    expect(isCorrupt(error)).toBe(true);
    expect(statSync(world.indexPath).ino).toBe(before);

    search = openSearch(world, () => 0);
    expect(allPages(search.reader, "mainword", 100).hits).toHaveLength(300);
  });
});

describe("search reader lock & opener error handling", () => {
  it("answers as if there were no index file while locked, without reporting damage, and reads again once unlocked", () => {
    const readers: SearchIndexReader[] = [];
    const sent = world.timeline.append({
      conversationId: world.group("读取"),
      kind: "message",
      author: "user",
      text: "甲 lockedword",
    }).id;
    search.writer.sync({ full: true });
    search.close();

    const opener = trackingOpener();
    let reports = 0;
    const reader = new SearchIndexReader(
      world.indexPath,
      world.db,
      () => 0,
      opener.open,
      () => {
        reports += 1;
      },
    );
    readers.push(reader);

    const holder = new Database(world.indexPath);
    holder.run("PRAGMA locking_mode = EXCLUSIVE");
    holder.run("BEGIN EXCLUSIVE");
    try {
      const total = world.db
        .query<{ n: number }, []>("SELECT count(*) AS n FROM message")
        .get()!.n;
      const expected: SearchResult = {
        hits: [],
        indexing: { indexed: 0, total },
      };
      expect(reader.search({ query: "lockedword" })).toEqual(expected);
      expect(reports).toBe(0);
    } finally {
      try {
        holder.run("ROLLBACK");
      } catch {
        // already rolled back
      }
      holder.close();
    }
    try {
      expect(
        reader.search({ query: "lockedword" }).hits.map((h) => h.messageId),
      ).toEqual([sent]);
    } finally {
      for (const r of readers) r.close();
    }
  });

  it("throws when the index opener throws an unknown error", () => {
    world.timeline.append({
      conversationId: world.group("读取"),
      kind: "message",
      author: "user",
      text: "甲 openerword",
    });
    search.writer.sync({ full: true });
    search.close();

    const reader = new SearchIndexReader(
      world.indexPath,
      world.db,
      () => 0,
      () => {
        throw new Error("opener broke");
      },
    );
    try {
      expect(() => reader.search({ query: "openerword" })).toThrow(
        "opener broke",
      );
    } finally {
      reader.close();
    }
  });
});
