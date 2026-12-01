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

function setMeta(key: string, value: string): void {
  const db = new Database(world.indexPath);
  try {
    db.run("UPDATE meta SET value = ? WHERE key = ?", [value, key]);
  } finally {
    db.close();
  }
}

function indexExec(sql: string, params: (string | number)[]): void {
  const db = new Database(world.indexPath);
  try {
    db.run(sql, params);
  } finally {
    db.close();
  }
}

interface DocRowShape {
  rowid: number;
  conv: number;
  seq: number;
  state: number;
}

function docRowsSnapshot(): DocRowShape[] {
  return rawIndex((db) =>
    db
      .query<DocRowShape, []>(
        "SELECT rowid, conv, seq, state FROM doc ORDER BY rowid",
      )
      .all(),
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
  it("finds a new row after the next sync", () => {
    const conversationId = world.group("g");
    const row = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "新消息 findme",
    });
    search.writer.sync({ full: false });
    expect(idsOf("findme")).toEqual([row.id]);
  });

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

  it("does not find a held row, and finds it on the sync after its mark is taken off", () => {
    const conversationId = world.group("g");
    const row = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "暂存 heldword",
      data: { held: true },
    });
    search.writer.sync({ full: false });
    expect(idsOf("heldword")).toEqual([]);

    world.timeline.deliver(row.id);
    search.writer.sync({ full: false });
    expect(idsOf("heldword")).toEqual([row.id]);
  });

  it("leaves no doc row behind for a held row that is taken back before it is delivered", () => {
    const conversationId = world.group("g");
    const row = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "拉回 recallword",
      data: { held: true },
    });
    const rowid = rowidOf(row.id);
    search.writer.sync({ full: false });
    expect(docRowsFor(rowid)).toBe(1);

    expect(world.timeline.recall(row.id)).toBe(true);
    search.writer.sync({ full: false });
    expect(docRowsFor(rowid)).toBe(0);
    expect(idsOf("recallword")).toEqual([]);
  });

  it("removes the index entry and the doc row of the newest deleted message", () => {
    const conversationId = world.group("g");
    const row = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "待删除 gonewords",
    });
    search.writer.sync({ full: true });
    const rowid = rowidOf(row.id);
    expect(idsOf("gonewords")).toEqual([row.id]);
    expect(indexEntriesFor(rowid)).toBe(1);

    world.db.run("DELETE FROM message WHERE id = ?", [row.id]);
    search.writer.sync({ full: true });
    expect(idsOf("gonewords")).toEqual([]);
    expect(indexEntriesFor(rowid)).toBe(0);
    expect(docRowsFor(rowid)).toBe(0);
  });

  it("indexes a row that took the row number of a deleted message in another conversation, at the tail", () => {
    const first = world.group("first");
    const second = world.group("second");
    const old = world.timeline.append({
      conversationId: first,
      kind: "message",
      author: "user",
      text: "旧消息 reusedword",
    });
    search.writer.sync({ full: true });
    const rowid = rowidOf(old.id);
    expect(idsOf("reusedword")).toEqual([old.id]);

    world.db.run("DELETE FROM message WHERE id = ?", [old.id]);
    const fresh = world.timeline.append({
      conversationId: second,
      kind: "message",
      author: "user",
      text: "新消息 freshword",
    });
    world.db.run("UPDATE message SET rowid = ? WHERE id = ?", [
      rowid,
      fresh.id,
    ]);

    search.writer.sync({ full: true });
    expect(idsOf("reusedword")).toEqual([]);
    expect(idsOf("freshword")).toEqual([fresh.id]);
    expect(rowidOf(fresh.id)).toBe(rowid);
    expect(docRowsFor(rowid)).toBe(1);
  });

  it("does nothing on the second sync", () => {
    const conversationId = world.group("g");
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "一",
    });
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "二",
    });
    expect(search.writer.sync({ full: true }).processed).toBe(2);
    expect(search.writer.sync({ full: false }).processed).toBe(0);
    expect(search.writer.sync({ full: true }).processed).toBe(0);
  });

  it("calls onBatch once for each batch of 200 rows, and processes every row", () => {
    const conversationId = world.group("g");
    for (let i = 1; i <= 450; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `批次 batchword${i}`,
      });
    let calls = 0;
    const result = search.writer.sync({
      full: true,
      onBatch: () => (calls += 1),
    });
    expect(result.processed).toBe(450);
    expect(calls).toBe(3);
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

  it("forgets the doc row of a held message taken back while it is not at the tail", () => {
    const first = world.group("first");
    const second = world.group("second");
    const held = world.timeline.append({
      conversationId: first,
      kind: "message",
      author: "user",
      text: "暂存 heldmiddle",
      data: { held: true },
    });
    const heldRow = rowidOf(held.id);
    world.timeline.append({
      conversationId: second,
      kind: "message",
      author: "user",
      text: "之后 laterword",
    });
    search.writer.sync({ full: false });
    expect(docRowsFor(heldRow)).toBe(1);

    expect(world.timeline.recall(held.id)).toBe(true);
    search.writer.sync({ full: false });
    expect(docRowsFor(heldRow)).toBe(0);
    expect(idsOf("heldmiddle")).toEqual([]);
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

  it("finds a new message that took the row number of a held message taken back", () => {
    const conversationId = world.group("g");
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "先行 earlyword",
    });
    search.writer.sync({ full: true });
    const held = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "暂存 heldtail",
      data: { held: true },
    });
    const heldRow = rowidOf(held.id);
    search.writer.sync({ full: false });

    expect(world.timeline.recall(held.id)).toBe(true);
    const fresh = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "新消息 freshtail",
    });
    expect(rowidOf(fresh.id)).toBe(heldRow);
    search.writer.sync({ full: false });
    expect(idsOf("freshtail")).toEqual([fresh.id]);
    expect(idsOf("heldtail")).toEqual([]);
  });

  it("marks the index built once the first sync is complete, and says so only until then", () => {
    const conversationId = world.group("g");
    for (let i = 1; i <= 3; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `首次 buildword${i}`,
      });
    expect(search.reader.search({ query: "buildword" }).indexing).toEqual({
      indexed: 0,
      total: 3,
    });
    search.writer.sync({ full: true });
    expect(metaValue("built")).toBe("1");
    expect(search.reader.search({ query: "buildword" })).not.toHaveProperty(
      "indexing",
    );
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

  it("forgets the doc row of a message deleted while the first build was interrupted, when a sync that is not full finishes the build", () => {
    const conversationId = world.group("g");
    const ids: string[] = [];
    for (let i = 1; i <= 450; i++)
      ids.push(
        world.timeline.append({
          conversationId,
          kind: "message",
          author: "user",
          text: `删后 deletedword${i}`,
        }).id,
      );
    expect(() =>
      search.writer.sync({
        full: true,
        onBatch: () => {
          throw new Error("interrupted");
        },
      }),
    ).toThrow("interrupted");
    const deleted = rowidOf(ids[449]!);
    expect(docRowsFor(deleted)).toBe(1);
    world.db.run("DELETE FROM message WHERE id = ?", [ids[449]!]);

    search.writer.sync({ full: false });
    expect(metaValue("built")).toBe("1");
    expect(docRowsFor(deleted)).toBe(0);
    expect(indexEntriesFor(deleted)).toBe(0);
  });

  it("clears the index on open when its format does not match, and rebuilds it", () => {
    const conversationId = world.group("g");
    for (let i = 1; i <= 3; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `格式 formatword${i}`,
      });
    search.writer.sync({ full: true });
    expect(idsOf("formatword")).toHaveLength(3);

    search.close();
    setMeta("format", "0");
    search = openSearch(world, () => 0);
    expect(
      rawIndex(
        (db) =>
          db.query<{ n: number }, []>("SELECT count(*) AS n FROM doc").get()!.n,
      ),
    ).toBe(0);
    expect(metaValue("built")).toBeNull();
    expect(search.reader.search({ query: "formatword" })).toEqual({
      hits: [],
      indexing: { indexed: 0, total: 3 },
    });

    search.writer.sync({ full: true });
    expect(idsOf("formatword")).toHaveLength(3);
  });

  it("clears the index on open when its source does not match, and rebuilds it", () => {
    const conversationId = world.group("g");
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "来源 sourceword",
    });
    search.writer.sync({ full: true });

    search.close();
    setMeta("source", "not-the-table");
    search = openSearch(world, () => 0);
    expect(
      rawIndex(
        (db) =>
          db.query<{ n: number }, []>("SELECT count(*) AS n FROM doc").get()!.n,
      ),
    ).toBe(0);
    expect(idsOf("sourceword")).toEqual([]);

    search.writer.sync({ full: true });
    expect(idsOf("sourceword")).toHaveLength(1);
  });

  it("does not return an indexed row that has since been held or put in flight", () => {
    const conversationId = world.group("g");
    const held = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "过期 heldstale",
    });
    const busy = world.timeline.append({
      conversationId,
      kind: "message",
      author: "agent",
      text: "过期 busystale",
    });
    search.writer.sync({ full: true });
    expect(idsOf("heldstale")).toEqual([held.id]);
    expect(idsOf("busystale")).toEqual([busy.id]);

    world.db.run(
      "UPDATE message SET data = json_set(data, '$.held', json('true')) WHERE id = ?",
      [held.id],
    );
    world.db.run("UPDATE message SET status = 'working' WHERE id = ?", [
      busy.id,
    ]);
    expect(idsOf("heldstale")).toEqual([]);
    expect(idsOf("busystale")).toEqual([]);
  });

  it("does not return a row whose index entry is there but whose text no longer has the query", () => {
    const conversationId = world.group("g");
    const row = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "过期 staleword",
    });
    search.writer.sync({ full: true });
    expect(idsOf("staleword")).toEqual([row.id]);

    world.db.run("UPDATE message SET text = ? WHERE id = ?", [
      "changed",
      row.id,
    ]);
    expect(idsOf("staleword")).toEqual([]);
    expect(indexEntriesFor(rowidOf(row.id))).toBe(1);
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

  it("indexes a row that took the row number of a deleted message in another conversation at the tail, on a sync that is not full", () => {
    const first = world.group("first");
    const second = world.group("second");
    const old = world.timeline.append({
      conversationId: first,
      kind: "message",
      author: "user",
      text: "旧消息 tailreuse",
    });
    search.writer.sync({ full: true });
    const rowid = rowidOf(old.id);
    expect(idsOf("tailreuse")).toEqual([old.id]);

    world.db.run("DELETE FROM message WHERE id = ?", [old.id]);
    const fresh = world.timeline.append({
      conversationId: second,
      kind: "message",
      author: "user",
      text: "新消息 tailfresh",
    });
    world.db.run("UPDATE message SET rowid = ? WHERE id = ?", [
      rowid,
      fresh.id,
    ]);
    expect(fresh.seq).toBe(old.seq);

    search.writer.sync({ full: false });
    expect(idsOf("tailreuse")).toEqual([]);
    expect(idsOf("tailfresh")).toEqual([fresh.id]);
    expect(docAddressOf(rowid)).toEqual({
      conversationId: second,
      seq: fresh.seq,
    });
  });

  it("deletes no doc row on a sync that is not full when nothing has changed at the tail", () => {
    const conversationId = world.group("g");
    for (let i = 1; i <= 3; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `尾部 tailkeep${i}`,
      });
    search.writer.sync({ full: true });
    const before = docRowsSnapshot();
    expect(search.writer.sync({ full: false }).processed).toBe(0);
    expect(docRowsSnapshot()).toEqual(before);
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

  it("removes the index entry and the doc row of a deleted message in the middle, on a full sync", () => {
    const conversationId = world.group("g");
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "前面 keepfirstword",
    });
    const gone = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "中间 middlegone",
    });
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "后面 keeplastword",
    });
    search.writer.sync({ full: true });
    const rowid = rowidOf(gone.id);
    expect(indexEntriesFor(rowid)).toBe(1);

    world.db.run("DELETE FROM message WHERE id = ?", [gone.id]);
    search.writer.sync({ full: true });
    expect(idsOf("middlegone")).toEqual([]);
    expect(indexEntriesFor(rowid)).toBe(0);
    expect(docRowsFor(rowid)).toBe(0);
    expect(idsOf("keeplastword")).toHaveLength(1);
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

  it("replaces a middle row whose row number a message in another conversation took, on a full sync", () => {
    const first = world.group("first");
    const second = world.group("second");
    world.timeline.append({
      conversationId: first,
      kind: "message",
      author: "user",
      text: "前一 beforeword",
    });
    const old = world.timeline.append({
      conversationId: first,
      kind: "message",
      author: "user",
      text: "旧消息 oldmiddleword",
    });
    world.timeline.append({
      conversationId: first,
      kind: "message",
      author: "user",
      text: "后一 afterword",
    });
    search.writer.sync({ full: true });
    const rowid = rowidOf(old.id);
    world.db.run("DELETE FROM message WHERE id = ?", [old.id]);
    const fresh = world.timeline.append({
      conversationId: second,
      kind: "message",
      author: "user",
      text: "新消息 freshmiddle",
    });
    world.db.run("UPDATE message SET rowid = ? WHERE id = ?", [
      rowid,
      fresh.id,
    ]);

    search.writer.sync({ full: true });
    expect(idsOf("oldmiddleword")).toEqual([]);
    expect(idsOf("freshmiddle")).toEqual([fresh.id]);
    expect(docAddressOf(rowid)).toEqual({
      conversationId: second,
      seq: fresh.seq,
    });
  });
});
