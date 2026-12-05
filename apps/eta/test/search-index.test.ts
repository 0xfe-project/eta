import type { SearchWorld } from "./support/search-world";
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADDRESS_SQL, KEYSET_SQL } from "../src/search/writer";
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

function indexExec(sql: string, params: (string | number)[]): void {
  const db = new Database(world.indexPath);
  try {
    db.run(sql, params);
  } finally {
    db.close();
  }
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

function uniqueIndexOn(db: Database, columns: readonly string[]): string {
  const indexes = db
    .query<{ name: string }, []>(
      `SELECT name FROM pragma_index_list('message') WHERE "unique" = 1`,
    )
    .all();
  const match = indexes.find(
    (index) =>
      db
        .query<{ name: string }, [string]>(
          "SELECT name FROM pragma_index_info(?) ORDER BY seqno",
        )
        .all(index.name)
        .map((column) => column.name)
        .join(",") === columns.join(","),
  );
  if (match === undefined) throw new Error("no unique index on those columns");
  return match.name;
}

describe("a sync brings the index up to the main database", () => {
  it("does not find a reply in flight, and finds it on the sync after it ends", () => {
    const conversationId = world.group("g");
    const user = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "问",
    });
    const reply = world.timeline.queueReply(conversationId, "ada", user);
    world.timeline.transition(reply.id, ["queued"], "working");
    search.writer.sync({ full: false });
    expect(idsOf("回答内容")).toEqual([]);

    world.timeline.finish(reply.id, { status: "done", text: "回答内容" });
    search.writer.sync({ full: false });
    expect(idsOf("回答内容")).toEqual([reply.id]);
  });

  it("indexes only the rows that were in the main database when the sync began", () => {
    const conversationId = world.group("g");
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "起始 snapstart",
    });
    search.writer.sync({ full: true });
    for (let i = 1; i <= 450; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `快照 snapword${i}`,
      });
    let late: string | undefined;
    const result = search.writer.sync({
      full: false,
      onBatch: () => {
        late ??= world.timeline.append({
          conversationId,
          kind: "message",
          author: "user",
          text: "同步中 latewrite",
        }).id;
      },
    });
    expect(late).toBeDefined();
    expect(result.processed).toBe(450);
    expect(idsOf("latewrite")).toEqual([]);
    expect(search.writer.sync({ full: false }).processed).toBe(1);
    expect(idsOf("latewrite")).toEqual([late]);
  });

  it("rebuilds the index when the structure of the message table changes", () => {
    const conversationId = world.group("g");
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "结构 structword",
    });
    search.writer.sync({ full: true });
    expect(idsOf("structword")).toHaveLength(1);

    search.close();
    world.db.run("ALTER TABLE message ADD COLUMN probe_column TEXT");
    search = openSearch(world, () => 0);
    expect(
      rawIndex(
        (db) =>
          db.query<{ n: number }, []>("SELECT count(*) AS n FROM doc").get()!.n,
      ),
    ).toBe(0);
    expect(metaValue("built")).toBeNull();

    search.writer.sync({ full: true });
    expect(idsOf("structword")).toHaveLength(1);
  });

  it("answers from the part already built while the first build is unfinished", () => {
    const conversationId = world.group("g");
    for (let i = 1; i <= 450; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `共享 sharedword${i}`,
      });
    expect(() =>
      search.writer.sync({
        full: true,
        onBatch: () => {
          throw new Error("interrupted");
        },
      }),
    ).toThrow("interrupted");
    const page = search.reader.search({ query: "sharedword", limit: 100 });
    expect(page.indexing).toEqual({ indexed: 200, total: 450 });
    expect(page.hits).toHaveLength(100);
    expect(page.hits.every((hit) => hit.seq > 250)).toBe(true);

    search.writer.sync({ full: true });
    expect(metaValue("built")).toBe("1");
    expect(
      search.reader.search({ query: "sharedword", limit: 100 }),
    ).not.toHaveProperty("indexing");
  });

  it("completes an interrupted first build on a sync that is not full, and only then says it is built", () => {
    const conversationId = world.group("g");
    for (let i = 1; i <= 450; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `续建 resumeword${i}`,
      });
    expect(() =>
      search.writer.sync({
        full: true,
        onBatch: () => {
          throw new Error("interrupted");
        },
      }),
    ).toThrow("interrupted");
    expect(metaValue("built")).toBeNull();

    expect(search.writer.sync({ full: false }).processed).toBe(250);
    expect(metaValue("built")).toBe("1");
    expect(allPages(search.reader, "resumeword", 100).hits).toHaveLength(450);
  });
});

describe("a sync that is not full catches up with the tail of the main database", () => {
  it("replaces the index of confirmed messages deleted from the tail, and finds the messages that took their row numbers", () => {
    const conversationId = world.group("g");
    const keep = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "保留 keepword",
    });
    const gone = [1, 2, 3].map((i) =>
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `旧消息 goneword${i}`,
      }),
    );
    search.writer.sync({ full: true });
    const goneRows = gone.map((message) => rowidOf(message.id));
    for (const message of gone)
      world.db.run("DELETE FROM message WHERE id = ?", [message.id]);

    const fresh = [1, 2, 3].map((i) =>
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `新消息 freshtail${i}`,
      }),
    );
    expect(fresh.map((message) => rowidOf(message.id))).toEqual(goneRows);
    search.writer.sync({ full: false });

    expect(idsOf("goneword")).toEqual([]);
    expect(idsOf("freshtail")).toEqual(
      fresh.map((message) => message.id).reverse(),
    );
    expect(idsOf("keepword")).toEqual([keep.id]);
    fresh.forEach((message, index) => {
      expect(docAddressOf(goneRows[index]!)).toEqual({
        conversationId,
        seq: message.seq,
      });
    });
    expect(docRowsFor(goneRows[0]!)).toBe(1);
  });

  it("catches up with a sync that was interrupted among the new rows, lowest row numbers first", () => {
    const conversationId = world.group("g");
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "起始 startword",
    });
    search.writer.sync({ full: true });
    for (let i = 1; i <= 450; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `增量 incword${i}`,
      });
    expect(() =>
      search.writer.sync({
        full: false,
        onBatch: () => {
          throw new Error("interrupted");
        },
      }),
    ).toThrow("interrupted");

    const partial = allPages(search.reader, "incword", 100).hits;
    expect(partial).toHaveLength(200);
    expect(Math.max(...partial.map((hit) => hit.seq))).toBe(201);

    expect(search.writer.sync({ full: false }).processed).toBe(250);
    expect(allPages(search.reader, "incword", 100).hits).toHaveLength(450);
  });
});

describe("a full sync on a built index checks the rows through the unique index", () => {
  it("plans each read of the main database through the covering index, never a table scan", () => {
    const conversationId = world.group("计划");
    for (let i = 1; i <= 3; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `计划 planword${i}`,
      });
    search.writer.sync({ full: true });

    const main = new Database(world.mainPath, { readonly: true });
    try {
      const unique = uniqueIndexOn(main, ["conversation_id", "seq"]);
      const queries: [string, string, (string | number)[]][] = [
        ["address", ADDRESS_SQL, ["", 1]],
        ["keyset", KEYSET_SQL, ["", -1, 200]],
      ];
      for (const [name, sql, params] of queries) {
        const plan = main
          .query<{ detail: string }, (string | number)[]>(
            `EXPLAIN QUERY PLAN ${sql}`,
          )
          .all(...params)
          .map((row) => row.detail)
          .filter((line) => /^(?:SCAN|SEARCH) m\b/.test(line));
        expect(plan, name).toHaveLength(1);
        expect(plan[0], name).toContain(`COVERING INDEX ${unique}`);
      }
    } finally {
      main.close();
    }
  });

  it("indexes a row the index has lost in the middle of the table, on a full sync", () => {
    const conversationId = world.group("g");
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "左侧 leftword",
    });
    const lost = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "遗失 lostword",
    });
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "右侧 rightword",
    });
    search.writer.sync({ full: true });
    const rowid = rowidOf(lost.id);
    indexExec("DELETE FROM f WHERE rowid = ?", [rowid]);
    indexExec("DELETE FROM doc WHERE rowid = ?", [rowid]);
    expect(idsOf("lostword")).toEqual([]);

    expect(search.writer.sync({ full: true }).processed).toBe(1);
    expect(idsOf("lostword")).toEqual([lost.id]);
    expect(docRowsFor(rowid)).toBe(1);
  });

  it("replaces a row whose row number a message in another conversation with the same sequence number took, on a full sync", () => {
    const first = world.group("first");
    const second = world.group("second");
    const old = world.timeline.append({
      conversationId: first,
      kind: "message",
      author: "user",
      text: "旧消息 samesequence",
    });
    world.timeline.append({
      conversationId: first,
      kind: "message",
      author: "user",
      text: "尾部 tailsame",
    });
    search.writer.sync({ full: true });
    const rowid = rowidOf(old.id);

    world.db.run("DELETE FROM message WHERE id = ?", [old.id]);
    const fresh = world.timeline.append({
      conversationId: second,
      kind: "message",
      author: "user",
      text: "新消息 freshsame",
    });
    world.db.run("UPDATE message SET rowid = ? WHERE id = ?", [
      rowid,
      fresh.id,
    ]);
    expect(fresh.seq).toBe(old.seq);

    search.writer.sync({ full: true });
    expect(idsOf("samesequence")).toEqual([]);
    expect(idsOf("freshsame")).toEqual([fresh.id]);
    expect(docAddressOf(rowid)).toEqual({
      conversationId: second,
      seq: fresh.seq,
    });
  });
});
