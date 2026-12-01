import type { SearchHit } from "@eta/client-contracts";
import type { NewRow } from "../src/conversations/timeline";
import type { SearchWorld } from "./support/search-world";
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decodeCursor } from "../src/search/cursor";
import { fold } from "../src/search/fold";
import { SearchIndexReader } from "../src/search/reader";
import { ARCHIVED } from "../src/search/rules";
import {
  allPages,
  between,
  openSearch,
  pick,
  searchWorld,
  seededRandom,
  seedMessages,
  settleReplies,
} from "./support/search-world";

const IN_FLIGHT_STATUSES = [
  "queued",
  "working",
  "waiting_for_input",
  "stopping",
] as const;

const LONG_QUERY = [
  ...Array.from({ length: 100 }, (_, i) => String.fromCharCode(0x4e00 + i)),
  ...Array.from({ length: 100 }, (_, i) => String.fromCharCode(0x00c0 + i)),
].join("");

const FIXED_QUERIES: readonly string[] = [
  "文",
  "搜索",
  "搜索消息文字",
  "kindword",
  LONG_QUERY,
  "中文",
  "中 文",
  "文hello",
  "hello",
  "Hello",
  "HELLO",
  "HeLLo",
  "hello world",
  "quick fox",
  "a",
  "ab",
  "q",
  "qq",
  "Q",
  "ｑ",
  "ＨＥＬＬＯ",
  "％",
  "%",
  "_",
  "a_b",
  "100%",
  "2026",
  "ﬁ",
  "fi",
  "file",
  "ﬁle",
  "İ",
  "i̇",
  "İstanbul",
  "カ",
  "ひらがな",
  "😀",
  "🎉",
  "，",
  ",",
  "！",
  " 文 ",
  "zzz不存在的串",
  "不存在 ZZZ",
  "ẞ",
  "Σ",
  "\\",
  "'",
  "䷀",
  "䷿",
  "甲䷀",
  "䷀乙",
  "甲䷀乙",
  "a䷀",
  "䷀b",
  "a䷀b",
];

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

function seedForty(): string[] {
  const conversationId = world.group("分页");
  const ids: string[] = [];
  for (let i = 1; i <= 45; i++)
    ids.push(
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `分页 pageword${i}`,
      }).id,
    );
  search.writer.sync({ full: true });
  return ids.reverse();
}

function seedRun(count: number, word: string): void {
  const conversationId = world.group("整页");
  for (let i = 1; i <= count; i++)
    world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: `整页 ${word}${i}`,
    });
  search.writer.sync({ full: true });
}

function seedRow(
  conversationId: string,
  text: string,
  fields: Partial<NewRow> = {},
): string {
  return world.timeline.append({
    conversationId,
    kind: "message",
    author: "user",
    text,
    ...fields,
  }).id;
}

function seedCases(
  active: string,
  other: string,
  captain: string,
  archived: string,
): void {
  seedRow(active, "搜索消息文字 甲");
  seedRow(active, "搜索 乙");
  seedRow(active, LONG_QUERY);
  seedRow(active, "kindword 提及", { kind: "mention" });
  seedRow(active, "kindword 草稿", { kind: "task_draft" });
  seedRow(active, "kindword 卡片", {
    kind: "task_card",
    author: "agent",
    data: { taskId: "t-1" },
  });
  seedRow(archived, "搜索消息文字 归档");
  seedRow(other, "搜索消息文字 暂存", { data: { held: true } });
  seedRow(other, "搜索 在途", { author: "agent", status: "working" });
  seedRow(other, LONG_QUERY, { data: { held: true } });
  seedRow(other, "");
  seedRow(captain, "搜索消息文字 队长");
  seedRow(captain, LONG_QUERY);
}

describe("which messages can be found", () => {
  it("finds a message of a group, a system row, a finished reply and one in an archived group, and no other", () => {
    const group = world.group("一");
    const archived = world.group("归档", true);
    const captain = world.captain("队长");
    const archivedHit = world.timeline.append({
      conversationId: archived,
      kind: "message",
      author: "user",
      text: "资格 eligword 归档",
    }).id;
    const found = [
      world.timeline.append({
        conversationId: group,
        kind: "message",
        author: "user",
        text: "资格 eligword 正文",
      }).id,
      world.timeline.system(group, "资格 eligword 系统", { event: "steward" })
        .id,
      world.timeline.append({
        conversationId: group,
        kind: "message",
        author: "agent",
        status: "done",
        text: "资格 eligword 完成",
      }).id,
      world.timeline.append({
        conversationId: group,
        kind: "message",
        author: "agent",
        status: "failed",
        text: "资格 eligword 失败",
      }).id,
      world.timeline.append({
        conversationId: group,
        kind: "message",
        author: "agent",
        status: "stopped",
        text: "资格 eligword 停止",
      }).id,
      archivedHit,
    ];
    const notFound = [
      world.timeline.append({
        conversationId: group,
        kind: "message",
        author: "agent",
        text: "",
      }).id,
      world.timeline.append({
        conversationId: captain,
        kind: "message",
        author: "user",
        text: "资格 eligword 队长",
      }).id,
      world.timeline.append({
        conversationId: group,
        kind: "message",
        author: "user",
        text: "资格 eligword 暂存",
        data: { held: true },
      }).id,
      ...IN_FLIGHT_STATUSES.map(
        (status) =>
          world.timeline.append({
            conversationId: group,
            kind: "message",
            author: "agent",
            status,
            text: `资格 eligword ${status}`,
          }).id,
      ),
    ];
    search.writer.sync({ full: true });

    const hits = search.reader.search({ query: "eligword" }).hits;
    expect(hits.map((hit) => hit.messageId).sort()).toEqual([...found].sort());
    expect(
      hits.filter((hit) => hit.archived).map((hit) => hit.messageId),
    ).toEqual([archivedHit]);
    for (const id of notFound)
      expect(hits.map((hit) => hit.messageId)).not.toContain(id);
  });

  it("finds a mention, a task draft and a task card of a group like any other row", () => {
    const group = world.group("类型");
    const mention = world.timeline.append({
      conversationId: group,
      kind: "mention",
      author: "user",
      text: "类型 kindword 提及",
    }).id;
    const draft = world.timeline.append({
      conversationId: group,
      kind: "task_draft",
      author: "user",
      text: "类型 kindword 草稿",
    }).id;
    const card = world.timeline.append({
      conversationId: group,
      kind: "task_card",
      author: "agent",
      text: "类型 kindword 卡片",
      data: { taskId: "t-1" },
    }).id;
    search.writer.sync({ full: true });
    expect(idsOf("kindword").sort()).toEqual([mention, draft, card].sort());
  });

  it("lists the archived groups' hits after every hit of a group that is not archived, each newest first", () => {
    const active = world.group("活跃");
    const archived = world.group("归档", true);
    const a1 = world.timeline.append({
      conversationId: active,
      kind: "message",
      author: "user",
      text: "排序 orderword",
    }).id;
    const a2 = world.timeline.append({
      conversationId: active,
      kind: "message",
      author: "user",
      text: "排序 orderword",
    }).id;
    const b1 = world.timeline.append({
      conversationId: archived,
      kind: "message",
      author: "user",
      text: "排序 orderword",
    }).id;
    const b2 = world.timeline.append({
      conversationId: archived,
      kind: "message",
      author: "user",
      text: "排序 orderword",
    }).id;
    const a3 = world.timeline.append({
      conversationId: active,
      kind: "message",
      author: "user",
      text: "排序 orderword",
    }).id;
    search.writer.sync({ full: true });
    expect(idsOf("orderword")).toEqual([a3, a2, a1, b2, b1]);
  });

  it("gives a hit its conversation, sequence, author, agent, time and archived flag, and leaves the agent out when there is none", () => {
    const archived = world.group("归档", true);
    const row = world.timeline.append({
      conversationId: archived,
      kind: "message",
      author: "agent",
      agentId: "ada",
      text: "形状 shapeword",
    });
    const plain = world.timeline.append({
      conversationId: world.group("无"),
      kind: "message",
      author: "user",
      text: "无人 shapeword",
    });
    search.writer.sync({ full: true });
    const [first, second] = search.reader.search({ query: "shapeword" }).hits;
    expect(first).toStrictEqual({
      conversationId: plain.conversationId,
      messageId: plain.id,
      seq: plain.seq,
      author: "user",
      createdAt: plain.createdAt,
      archived: false,
      snippet: { text: "无人 shapeword", before: false, after: false },
    });
    expect(second).toStrictEqual({
      conversationId: archived,
      messageId: row.id,
      seq: row.seq,
      author: "agent",
      agentId: "ada",
      createdAt: row.createdAt,
      archived: true,
      snippet: { text: "形状 shapeword", before: false, after: false },
    });
  });
});

describe("pages", () => {
  it("returns 30 at a time by default, and carries a cursor while there may be more", () => {
    seedForty();
    const first = search.reader.search({ query: "pageword" });
    expect(first.hits).toHaveLength(30);
    expect(first.nextCursor).toBeDefined();
    const second = search.reader.search({
      query: "pageword",
      cursor: first.nextCursor,
    });
    expect(second.hits).toHaveLength(15);
    expect(second.nextCursor).toBeUndefined();
  });

  it("carries a cursor after a page that ends on its last hit, and the page after is empty with none", () => {
    seedRun(30, "exactword");
    const first = search.reader.search({ query: "exactword" });
    expect(first.hits).toHaveLength(30);
    expect(first.nextCursor).toBeDefined();
    expect(
      search.reader.search({ query: "exactword", cursor: first.nextCursor }),
    ).toStrictEqual({ hits: [] });
  });

  it("chains pages by cursor into the list one call gives, with no repeats and nothing missing", () => {
    const expected = seedForty();
    for (const limit of [1, 7, 100]) {
      const { hits } = allPages(search.reader, "pageword", limit);
      expect(
        hits.map((hit) => hit.messageId),
        `limit ${limit}`,
      ).toEqual(expected);
    }
    expect(
      search.reader.search({ query: "pageword", limit: 100 }),
    ).not.toHaveProperty("nextCursor");
  });

  it("moves a whole-number limit outside 1 to 100 to the nearest end, and refuses one that is not a whole number", () => {
    seedForty();
    expect(
      search.reader.search({ query: "pageword", limit: 1 }).hits,
    ).toHaveLength(1);
    expect(
      search.reader.search({ query: "pageword", limit: 100 }).hits,
    ).toHaveLength(45);
    expect(
      search.reader.search({ query: "pageword", limit: 0 }).hits,
    ).toHaveLength(1);
    expect(
      search.reader.search({ query: "pageword", limit: -7 }).hits,
    ).toHaveLength(1);
    expect(
      search.reader.search({ query: "pageword", limit: 101 }).hits,
    ).toHaveLength(45);
    expect(search.reader.search({ query: "pageword", limit: 1000 })).toEqual(
      search.reader.search({ query: "pageword", limit: 100 }),
    );
    expect(() =>
      search.reader.search({ query: "pageword", limit: 1.5 }),
    ).toThrow();
    expect(() =>
      search.reader.search({ query: "pageword", limit: Number.NaN }),
    ).toThrow();
    expect(() =>
      search.reader.search({
        query: "pageword",
        limit: Number.POSITIVE_INFINITY,
      }),
    ).toThrow();
  });

  it("refuses a cursor it did not make", () => {
    seedForty();
    expect(() =>
      search.reader.search({ query: "pageword", cursor: "not-a-cursor" }),
    ).toThrow();
  });
});

describe("the query", () => {
  it("returns no hits, and does not fail, when it is empty once its white space is taken off", () => {
    seedForty();
    expect(search.reader.search({ query: "   " })).toEqual({ hits: [] });
    expect(search.reader.search({ query: "" })).toEqual({ hits: [] });
  });

  it("takes white space off both ends before searching", () => {
    seedForty();
    expect(idsOf("  pageword  ")).toEqual(idsOf("pageword"));
  });

  it("refuses a query longer than 200 UTF-16 units once trimmed, counting a surrogate pair as two", () => {
    seedForty();
    expect(() => search.reader.search({ query: "a".repeat(201) })).toThrow();
    expect(() =>
      search.reader.search({ query: `  ${"a".repeat(200)}  ` }),
    ).not.toThrow();
    expect(() => search.reader.search({ query: "😀".repeat(101) })).toThrow();
    expect(() =>
      search.reader.search({ query: "😀".repeat(100) }),
    ).not.toThrow();
  });

  it("finds a 200-unit query whose units are all different, as one run of a message", () => {
    expect(LONG_QUERY).toHaveLength(200);
    expect(new Set(LONG_QUERY.split("")).size).toBe(200);
    const group = world.group("长查询");
    const id = world.timeline.append({
      conversationId: group,
      kind: "message",
      author: "user",
      text: `前缀 ${LONG_QUERY} 后缀`,
    }).id;
    search.writer.sync({ full: true });
    expect(idsOf(LONG_QUERY)).toEqual([id]);
  });
});

describe("a budget of 25 milliseconds on the main thread", () => {
  function clockStepping(step: number): () => number {
    let now = 0;
    return () => (now += step);
  }

  function slowFetches(
    clock: { now: number },
    cost: number,
    isSlow: (ordinal: number) => boolean,
  ) {
    return (path: string): Database => {
      const db = new Database(path, { readonly: true });
      const query = db.query.bind(db);
      let fetches = 0;
      db.query = ((sql: string) => {
        const statement = query(sql);
        if (!sql.includes(" MATCH ")) return statement;
        const all = statement.all.bind(statement);
        statement.all = (...params) => {
          const rows = all(...params);
          fetches += 1;
          if (isSlow(fetches)) clock.now += cost;
          return rows;
        };
        return statement;
      }) as Database["query"];
      return db;
    };
  }

  it("ends a page early with a cursor, and following the cursors finds every hit once", () => {
    const conversationId = world.group("预算");
    const ids: string[] = [];
    for (let i = 1; i <= 60; i++)
      ids.push(
        world.timeline.append({
          conversationId,
          kind: "message",
          author: "user",
          text: `预算 budgetword${i}`,
        }).id,
      );
    search.writer.sync({ full: true });
    const reader = new SearchIndexReader(
      world.indexPath,
      world.db,
      clockStepping(10),
    );
    try {
      const first = reader.search({ query: "budgetword", limit: 100 });
      expect(first.hits.length).toBeLessThan(60);
      expect(first.nextCursor).toBeDefined();

      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = reader.search({ query: "budgetword", limit: 100, cursor });
        seen.push(...page.hits.map((hit) => hit.messageId));
        cursor = page.nextCursor;
        pages += 1;
        expect(pages).toBeLessThan(1000);
      } while (cursor !== undefined);
      expect(seen).toEqual([...ids].reverse());
    } finally {
      reader.close();
    }
  });

  it("may end a page with no hit, and the cursor still moves past what it looked at", () => {
    const conversationId = world.group("预算");
    const older = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "旧 probeword",
    });
    const newer = world.timeline.append({
      conversationId,
      kind: "message",
      author: "user",
      text: "新 probeword",
    });
    search.writer.sync({ full: true });
    world.db.run("UPDATE message SET text = ? WHERE id = ?", [
      "已改",
      newer.id,
    ]);

    const reader = new SearchIndexReader(
      world.indexPath,
      world.db,
      clockStepping(100),
    );
    try {
      const first = reader.search({ query: "probeword" });
      expect(first.hits).toEqual([]);
      expect(first.nextCursor).toBeDefined();
      const second = reader.search({
        query: "probeword",
        cursor: first.nextCursor,
      });
      expect(second.hits.map((hit) => hit.messageId)).toEqual([older.id]);
      const rest: string[] = [];
      let cursor = second.nextCursor;
      let pages = 0;
      while (cursor !== undefined) {
        const page = reader.search({ query: "probeword", cursor });
        rest.push(...page.hits.map((hit) => hit.messageId));
        cursor = page.nextCursor;
        pages += 1;
        expect(pages).toBeLessThan(100);
      }
      expect(rest).toEqual([]);
    } finally {
      reader.close();
    }
  });

  it("never ends on the clock alone when the clock does not move", () => {
    const conversationId = world.group("预算");
    for (let i = 1; i <= 60; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `静止 stillword${i}`,
      });
    search.writer.sync({ full: true });
    const reader = new SearchIndexReader(world.indexPath, world.db, () => 0);
    try {
      const page = reader.search({ query: "stillword", limit: 100 });
      expect(page.hits).toHaveLength(60);
      expect(page.nextCursor).toBeUndefined();
    } finally {
      reader.close();
    }
  });

  it("spends one budget across the unarchived and the archived segment of one call", () => {
    const active = world.group("段活跃");
    const archived = world.group("段归档", true);
    for (let i = 1; i <= 5; i++)
      world.timeline.append({
        conversationId: active,
        kind: "message",
        author: "user",
        text: `段 crossword${i}`,
      });
    for (let i = 1; i <= 10; i++)
      world.timeline.append({
        conversationId: archived,
        kind: "message",
        author: "user",
        text: `段 crossword${i}`,
      });
    search.writer.sync({ full: true });
    const reader = new SearchIndexReader(
      world.indexPath,
      world.db,
      clockStepping(1),
    );
    try {
      const first = reader.search({ query: "crossword", limit: 100 });
      expect(first.hits.filter((hit) => hit.archived)).toHaveLength(10);
      expect(first.hits).toHaveLength(15);
      expect(first.nextCursor).toBeDefined();
      expect(decodeCursor(first.nextCursor).segment).toBe(ARCHIVED);
      expect(
        reader.search({
          query: "crossword",
          limit: 100,
          cursor: first.nextCursor,
        }),
      ).toStrictEqual({ hits: [] });
    } finally {
      reader.close();
    }
  });

  it("fills a page to its limit when the first fetch of candidates alone takes longer than the budget", () => {
    const conversationId = world.group("预算");
    const ids: string[] = [];
    for (let i = 1; i <= 60; i++)
      ids.push(
        world.timeline.append({
          conversationId,
          kind: "message",
          author: "user",
          text: `慢取 slowfirst${i}`,
        }).id,
      );
    search.writer.sync({ full: true });
    const clock = { now: 0 };
    const reader = new SearchIndexReader(
      world.indexPath,
      world.db,
      () => clock.now,
      slowFetches(clock, 1000, (ordinal) => ordinal === 1),
    );
    try {
      const page = reader.search({ query: "slowfirst", limit: 10 });
      expect(page.hits.map((hit) => hit.messageId)).toEqual(
        [...ids].reverse().slice(0, 10),
      );
      expect(page.nextCursor).toBeDefined();
    } finally {
      reader.close();
    }
  });

  it("still ends a page on the budget when confirming takes time after the first fetch", () => {
    const conversationId = world.group("预算");
    for (let i = 1; i <= 60; i++)
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: `确认 confirmword${i}`,
      });
    search.writer.sync({ full: true });
    const clock = { now: 0 };
    const reader = new SearchIndexReader(
      world.indexPath,
      world.db,
      () => (clock.now += 10),
      slowFetches(clock, 1000, (ordinal) => ordinal === 1),
    );
    try {
      const page = reader.search({ query: "confirmword", limit: 100 });
      expect(page.hits.length).toBeGreaterThan(1);
      expect(page.hits.length).toBeLessThan(60);
      expect(page.nextCursor).toBeDefined();
    } finally {
      reader.close();
    }
  });

  it("finds every hit once, in the same order, when the cursors are followed while every fetch is slow", () => {
    const active = world.group("慢取段活跃");
    const archived = world.group("慢取段归档", true);
    const activeIds: string[] = [];
    const archivedIds: string[] = [];
    for (let i = 1; i <= 230; i++)
      activeIds.push(
        world.timeline.append({
          conversationId: active,
          kind: "message",
          author: "user",
          text: `慢游 walkword${i}`,
        }).id,
      );
    for (let i = 1; i <= 40; i++)
      archivedIds.push(
        world.timeline.append({
          conversationId: archived,
          kind: "message",
          author: "user",
          text: `慢游 walkword${i}`,
        }).id,
      );
    search.writer.sync({ full: true });
    const clock = { now: 0 };
    const reader = new SearchIndexReader(
      world.indexPath,
      world.db,
      () => clock.now,
      slowFetches(clock, 1000, () => true),
    );
    try {
      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = reader.search({ query: "walkword", limit: 25, cursor });
        seen.push(...page.hits.map((hit) => hit.messageId));
        cursor = page.nextCursor;
        pages += 1;
        expect(pages).toBeLessThan(1000);
      } while (cursor !== undefined);
      expect(pages).toBeGreaterThan(1);
      expect(seen).toEqual([
        ...[...activeIds].reverse(),
        ...[...archivedIds].reverse(),
      ]);
    } finally {
      reader.close();
    }
  });

  it("reads the archived segment after a first fetch that holds only archived messages, and leaves that first fetch out of the budget", () => {
    const archived = world.group("空段归档", true);
    for (let i = 1; i <= 5; i++)
      world.timeline.append({
        conversationId: archived,
        kind: "message",
        author: "user",
        text: `空段 emptyfirst${i}`,
      });
    search.writer.sync({ full: true });
    const clock = { now: 0 };
    const reader = new SearchIndexReader(
      world.indexPath,
      world.db,
      () => clock.now,
      slowFetches(clock, 1000, (ordinal) => ordinal === 1),
    );
    try {
      const page = reader.search({ query: "emptyfirst", limit: 100 });
      expect(page.hits).toHaveLength(5);
      expect(page.hits.every((hit) => hit.archived)).toBe(true);
      expect(page.nextCursor).toBeUndefined();
    } finally {
      reader.close();
    }
  });

  it("spends the budget that the first fetch left open across both segments, the archived fetch included", () => {
    const archived = world.group("共用段归档", true);
    const ids: string[] = [];
    for (let i = 1; i <= 5; i++)
      ids.push(
        world.timeline.append({
          conversationId: archived,
          kind: "message",
          author: "user",
          text: `共用 sharedword${i}`,
        }).id,
      );
    search.writer.sync({ full: true });
    const clock = { now: 0 };
    const reader = new SearchIndexReader(
      world.indexPath,
      world.db,
      () => clock.now,
      slowFetches(clock, 1000, (ordinal) => ordinal === 2),
    );
    try {
      const first = reader.search({ query: "sharedword", limit: 100 });
      expect(first.hits).toHaveLength(1);
      expect(first.hits.every((hit) => hit.archived)).toBe(true);
      expect(first.nextCursor).toBeDefined();
      const seen = first.hits.map((hit) => hit.messageId);
      let cursor = first.nextCursor;
      let pages = 0;
      while (cursor !== undefined) {
        const page = reader.search({ query: "sharedword", limit: 100, cursor });
        seen.push(...page.hits.map((hit) => hit.messageId));
        cursor = page.nextCursor;
        pages += 1;
        expect(pages).toBeLessThan(100);
      }
      expect(seen).toEqual([...ids].reverse());
    } finally {
      reader.close();
    }
  });
});

describe("the index finds exactly what a scan of every message finds", () => {
  it("agrees on a seeded corpus written in two parts, with replies that end late, for every kind of query", () => {
    const rng = seededRandom(20261201);
    const groups = [
      world.group("一"),
      world.group("二"),
      world.group("三"),
      world.captain("队长"),
      world.group("归档", true),
    ];
    for (const text of ["䷀", "甲䷀乙", "a䷀b"])
      world.timeline.append({
        conversationId: groups[0]!,
        kind: "message",
        author: "user",
        text,
      });
    seedCases(groups[0]!, groups[1]!, groups[3]!, groups[4]!);
    const replies = seedMessages(world, rng, groups, 320);
    search.writer.sync({ full: true });
    replies.push(...seedMessages(world, rng, groups, 180));
    search.writer.sync({ full: false });
    settleReplies(world, rng, replies);
    search.writer.sync({ full: false });

    const scanned = scanEverything(world.db);
    for (const query of ["搜索", "搜索消息文字", "kindword", LONG_QUERY])
      expect(
        scanned.some((row) => row.eligible && row.folded.includes(fold(query))),
        `query ${JSON.stringify(query)} has a findable message`,
      ).toBe(true);
    const queries = [...FIXED_QUERIES, ...sampledQueries(scanned, rng, 80)];
    let answered = 0;
    for (const query of queries) {
      const needle = fold(query.trim());
      const expected = scanned.filter(
        (row) => row.eligible && row.folded.includes(needle),
      );
      const limit = pick(rng, [1, 2, 7, 30, 100]);
      const { hits } = allPages(search.reader, query, limit);
      expect(
        hits.map((hit) => hit.messageId),
        `query ${JSON.stringify(query)} limit ${limit}`,
      ).toEqual(expected.map((row) => row.id));
      expect(hits.map(shapeOfHit)).toStrictEqual(expected.map(shapeOf));
      if (expected.length > 0) answered += 1;
    }
    expect(answered).toBeGreaterThan(queries.length / 2);
    expect(search.reader.search({ query: "文" }).indexing).toBeUndefined();
  });
});

interface Scanned {
  id: string;
  conversationId: string;
  seq: number;
  author: string;
  agentId: string | null;
  createdAt: number;
  archived: boolean;
  text: string;
  folded: string;
  eligible: boolean;
}

function scanEverything(db: Database): Scanned[] {
  return db
    .query<
      {
        id: string;
        conversationId: string;
        seq: number;
        author: string;
        agentId: string | null;
        createdAt: number;
        archived: number;
        text: string;
        status: string;
        held: unknown;
        kind: string;
      },
      []
    >(
      `SELECT m.id AS id, m.conversation_id AS conversationId, m.seq AS seq, m.author AS author,
              m.agent_id AS agentId, m.created_at AS createdAt, m.text AS text, m.status AS status,
              json_extract(m.data, '$.held') AS held, c.kind AS kind, c.archived AS archived
         FROM message m JOIN conversation c ON c.id = m.conversation_id
        ORDER BY c.archived, m.rowid DESC`,
    )
    .all()
    .map((row) => ({
      id: row.id,
      conversationId: row.conversationId,
      seq: row.seq,
      author: row.author,
      agentId: row.agentId,
      createdAt: row.createdAt,
      archived: row.archived === 1,
      text: row.text,
      folded: fold(row.text),
      eligible:
        row.kind === "group" &&
        row.text !== "" &&
        row.held === null &&
        !(IN_FLIGHT_STATUSES as readonly string[]).includes(row.status),
    }));
}

function shapeOfHit(hit: SearchHit) {
  return {
    conversationId: hit.conversationId,
    messageId: hit.messageId,
    seq: hit.seq,
    author: hit.author,
    createdAt: hit.createdAt,
    archived: hit.archived,
    ...("agentId" in hit ? { agentId: hit.agentId } : {}),
  };
}

function shapeOf(row: Scanned) {
  return {
    conversationId: row.conversationId,
    messageId: row.id,
    seq: row.seq,
    author: row.author,
    createdAt: row.createdAt,
    archived: row.archived,
    ...(row.agentId === null ? {} : { agentId: row.agentId }),
  };
}

function sampledQueries(
  scanned: readonly Scanned[],
  rng: () => number,
  count: number,
): string[] {
  const out: string[] = [];
  while (out.length < count) {
    const chars = [...pick(rng, scanned).text];
    if (chars.length === 0) continue;
    const start = between(rng, 0, chars.length - 1);
    const query = chars.slice(start, start + between(rng, 1, 6)).join("");
    if (query.trim() !== "") out.push(query);
  }
  return out;
}
