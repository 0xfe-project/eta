import type { SearchWorld } from "./support/search-world";
import {
  existsSync,
  mkdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Database, SQLiteError } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCorrupt, SuspectDamageError } from "../src/search/corruption";
import { SearchIndexWriter } from "../src/search/writer";
import {
  addDamageableMessages,
  allPages,
  damageFtsVersion,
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

function idsOf(query: string): string[] {
  return search.reader.search({ query }).hits.map((hit) => hit.messageId);
}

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

function sqliteCodeOf(error: unknown): string | undefined {
  if (error instanceof SQLiteError) return error.code;
  if (error instanceof Error && error.cause !== undefined)
    return sqliteCodeOf(error.cause);
  return undefined;
}

describe("opening the index file", () => {
  it("rebuilds an index file that is not a database, and indexes the messages again", () => {
    const conversationId = world.group("g");
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "损坏 brokenword",
    });
    search.close();
    writeFileSync(world.indexPath, "x".repeat(4096));

    search = openSearch(world, () => 0);
    search.writer.sync({ full: true });
    expect(idsOf("brokenword")).toHaveLength(1);
    expect(docCount(world.indexPath)).toBe(1);
  });

  it("keeps the index file when the main database is not a database", () => {
    const conversationId = world.group("g");
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "保留 keepindexword",
    });
    search.writer.sync({ full: true });
    search.close();

    const junkMain = join(world.dir, "junk.sqlite");
    writeFileSync(junkMain, "x".repeat(4096));
    expect(() => new SearchIndexWriter(world.indexPath, junkMain)).toThrow();
    expect(existsSync(world.indexPath)).toBe(true);
    expect(docCount(world.indexPath)).toBe(1);

    search = openSearch(world, () => 0);
    expect(idsOf("keepindexword")).toHaveLength(1);
  });

  it("closes the main database connection when the constructor fails", () => {
    const other = join(world.dir, "other.sqlite");
    const db = new Database(other, { create: true });
    db.run("CREATE TABLE unrelated (a TEXT)");
    db.close();

    search.close();
    expect(() => new SearchIndexWriter(world.indexPath, other)).toThrow(
      "no message table",
    );
    rmSync(other);
    expect(existsSync(other)).toBe(false);

    search = openSearch(world, () => 0);
  });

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

  it("keeps the index file, and does not rebuild it itself, when it fails to open with an SQLite error that may be damage", () => {
    search.close();
    rmSync(world.indexPath, { force: true });
    const raw = new Database(world.indexPath, { create: true });
    raw.run("CREATE TABLE meta (other TEXT)");
    raw.run("INSERT INTO meta (other) VALUES ('keep')");
    raw.close();

    const error = caught(
      () => new SearchIndexWriter(world.indexPath, world.mainPath),
    );
    expect(error).toBeInstanceOf(SuspectDamageError);
    expect((error as Error).message).toMatch(/no such column/);
    const check = new Database(world.indexPath, { readonly: true });
    expect(check.query("SELECT other FROM meta").get()).toEqual({
      other: "keep",
    });
    check.close();
    rmSync(world.indexPath, { force: true });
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

  it("fails a sync that finds the FTS5 config damaged with a suspect error, and keeps the index file as it is", () => {
    const conversationId = world.group("g");
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "配置 configword",
    });
    search.writer.sync({ full: true });
    search.close();
    damageFtsVersion(world.indexPath);
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "之后 afterconfigword",
    });

    const before = statSync(world.indexPath).ino;
    const writer = new SearchIndexWriter(world.indexPath, world.mainPath);
    const error = caught(() => writer.sync({ full: false }));
    writer.close();
    expect(error).toBeInstanceOf(SuspectDamageError);
    expect(sqliteCodeOf(error)).toBe("SQLITE_ERROR");
    expect(statSync(world.indexPath).ino).toBe(before);

    search = openSearch(world, () => 0);
    expect(docCount(world.indexPath)).toBe(1);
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
