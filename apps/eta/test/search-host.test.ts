import type { SearchResult } from "@eta/client-contracts";
import type { World } from "./support/world";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { describe, expect, it } from "vitest";
import { Timeline } from "../src/conversations/timeline";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import {
  damageFtsVersion,
  damageIndexPages,
  indexPagesNamed,
  scrambleIndexCells,
  settleWal,
} from "./support/search-world";
import { world } from "./support/world";

function indexedRows(dataDir: string): number {
  const path = join(dataDir, "search.sqlite");
  if (!existsSync(path)) return 0;
  const index = new Database(path, { readonly: true });
  try {
    index.run("PRAGMA busy_timeout = 5000");
    const table = index
      .query<{ n: number }, []>(
        "SELECT count(*) AS n FROM sqlite_master WHERE name = 'doc'",
      )
      .get();
    if (table?.n !== 1) return 0;
    return index
      .query<{ n: number }, []>("SELECT count(*) AS n FROM doc WHERE state = 2")
      .get()!.n;
  } finally {
    index.close();
  }
}

async function walSettled(indexPath: string): Promise<void> {
  let left = "";
  try {
    await until(() => {
      const outcome = settleWal(indexPath);
      left = outcome.left;
      return outcome.settled;
    });
  } catch (error) {
    throw new Error(`the index's WAL was not emptied: ${left}`, {
      cause: error,
    });
  }
}

function search(
  w: World,
  args: { query: string; cursor?: string; limit?: number },
) {
  return w.client.call(
    "conversations",
    "search",
    args,
  ) as Promise<SearchResult>;
}

async function groupWithAgent(w: World) {
  const ada = await w.agent("Ada");
  const project = await w.project();
  const group = await w.group(project.id, [ada.id]);
  await w.watch(group.id);
  return group;
}

describe("a message in a group", () => {
  it("reaches the index without any search asking for it", async () => {
    const dataDir = await tempDir();
    const w = await world({ dataDir, search: { startDelayMs: 0 } });
    const group = await groupWithAgent(w);
    await w.send(group.id, "a message that no one searches for");
    await until(() => indexedRows(dataDir) >= 1);
  });

  it("is found by a search for its words, once the thread has caught up", async () => {
    const w = await world({ search: { startDelayMs: 0 } });
    const group = await groupWithAgent(w);
    const sent = await w.send(group.id, "the quarterly kettle report");
    await until(async () =>
      (await search(w, { query: "kettle" })).hits.some(
        (hit) => hit.messageId === sent.message.id,
      ),
    );
  });
});

describe("conversations.search", () => {
  it("needs a query", async () => {
    const w = await world();
    await expect(w.client.call("conversations", "search", {})).rejects.toThrow(
      /needs query/,
    );
  });

  it("refuses a query that is not text", async () => {
    const w = await world();
    await expect(
      w.client.call("conversations", "search", { query: 5 }),
    ).rejects.toThrow(/query must be a string/);
  });

  it("passes the query, the limit and the cursor through, and pages to the older hits", async () => {
    const w = await world({ search: { startDelayMs: 0 } });
    const group = await groupWithAgent(w);
    const ids: string[] = [];
    for (const text of ["needle one", "needle two", "needle three"]) {
      ids.push((await w.send(group.id, text)).message.id);
    }
    await until(
      async () => (await search(w, { query: "needle" })).hits.length === 3,
    );

    const first = await search(w, { query: "needle", limit: 2 });
    expect(first.hits.map((hit) => hit.messageId)).toEqual([ids[2], ids[1]]);
    expect(first.nextCursor).toEqual(expect.any(String));

    const second = await search(w, {
      query: "needle",
      limit: 2,
      cursor: first.nextCursor,
    });
    expect(second.hits.map((hit) => hit.messageId)).toEqual([ids[0]]);
    expect(second.nextCursor).toBeUndefined();
  });

  it("says what is still being indexed while the first build is not done", async () => {
    const w = await world({ search: { startDelayMs: 60_000 } });
    const group = await groupWithAgent(w);
    await w.send(group.id, "needle waiting to be indexed");
    const total = w.host.db
      .query<{ n: number }, []>("SELECT count(*) AS n FROM message")
      .get()!.n;
    const result = await search(w, { query: "needle" });
    expect(result.hits).toEqual([]);
    expect(result.indexing).toEqual({ indexed: 0, total });
  });
});

describe("the search thread in a host", () => {
  it("is not started by a host that closes before its delay is over", async () => {
    const dataDir = await tempDir();
    const w = await world({ dataDir, search: { startDelayMs: 60_000 } });
    await w.host.close();
    expect(existsSync(join(dataDir, "search.sqlite"))).toBe(false);
  });

  it("is stopped by closing the host, so the data directory can be removed at once", async () => {
    const dataDir = await tempDir();
    const w = await world({ dataDir, search: { startDelayMs: 0 } });
    const group = await groupWithAgent(w);
    await w.send(group.id, "a message to index before closing");
    await until(() => indexedRows(dataDir) >= 1);
    await w.host.close();
    await rm(dataDir, { recursive: true, force: true });
    expect(existsSync(dataDir)).toBe(false);
  });
});

async function allHits(w: World, query: string): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await search(w, { query, cursor, limit: 100 });
    ids.push(...page.hits.map((hit) => hit.messageId));
    cursor = page.nextCursor;
    if (cursor === undefined) return ids;
  }
}

async function findsOnceBuilt(w: World, query: string): Promise<boolean> {
  const page = await search(w, { query });
  return page.hits.length === 1 && page.indexing === undefined;
}

function scanHits(w: World, query: string): string[] {
  return w.host.db
    .query<{ id: string }, [string]>(
      `SELECT m.id AS id
         FROM message m JOIN conversation c ON c.id = m.conversation_id
        WHERE c.kind = 'group' AND m.text <> '' AND json_extract(m.data, '$.held') IS NULL
          AND m.status NOT IN ('queued', 'working', 'waiting_for_input', 'stopping')
          AND instr(lower(m.text), ?) > 0
        ORDER BY c.archived, m.rowid DESC`,
    )
    .all(query)
    .map((row) => row.id);
}

describe("a damaged index in a running host", () => {
  it("answers every search without an error, and finds the messages written meanwhile once the index is rebuilt", async () => {
    const dataDir = await tempDir();
    const indexPath = join(dataDir, "search.sqlite");
    const w = await world({
      dataDir,
      search: { startDelayMs: 0, idleMs: 100 },
    });
    const group = await groupWithAgent(w);
    const timeline = new Timeline(w.host.db);
    for (let i = 1; i <= 300; i++)
      timeline.append({
        conversationId: group.id,
        kind: "message",
        author: "user",
        text: `第${i}条 damagedword lorem ipsum dolor ${i % 97} hello w${i} zz${i * 7}`,
      });
    await w.send(group.id, "a message that starts the first sync");
    await until(() => indexedRows(dataDir) >= 300);
    await walSettled(indexPath);

    const pages = indexPagesNamed(indexPath, ["f_data"]);
    damageIndexPages(indexPath, pages.slice(Math.floor(pages.length / 2)));
    await w.send(group.id, "afterdamage zebrafish");

    await until(() => findsOnceBuilt(w, "zebrafish"));
    expect(await allHits(w, "damagedword")).toEqual(scanHits(w, "damagedword"));
  });

  it("answers every search through an FTS5 config damage, and finds the messages written meanwhile once rebuilt", async () => {
    const dataDir = await tempDir();
    const indexPath = join(dataDir, "search.sqlite");
    const w = await world({
      dataDir,
      search: { startDelayMs: 0, idleMs: 100 },
    });
    const group = await groupWithAgent(w);
    const timeline = new Timeline(w.host.db);
    for (let i = 1; i <= 300; i++)
      timeline.append({
        conversationId: group.id,
        kind: "message",
        author: "user",
        text: `第${i}条 damagedword lorem ipsum dolor ${i % 97} hello w${i} zz${i * 7}`,
      });
    await w.send(group.id, "a message that starts the first sync");
    await until(() => indexedRows(dataDir) >= 300);
    await walSettled(indexPath);

    damageFtsVersion(indexPath);
    await w.send(group.id, "afterdamage zebrafish");

    await until(() => findsOnceBuilt(w, "zebrafish"));
    expect(await allHits(w, "damagedword")).toEqual(scanHits(w, "damagedword"));
  });

  it("rebuilds a damaged data page that only a search reads before any write reaches it, and finds the messages written after the rebuild", async () => {
    const dataDir = await tempDir();
    const indexPath = join(dataDir, "search.sqlite");
    const w = await world({
      dataDir,
      search: { startDelayMs: 0, idleMs: 100 },
    });
    const group = await groupWithAgent(w);
    const timeline = new Timeline(w.host.db);
    w.host.db.transaction(() => {
      for (let i = 1; i <= 1500; i++)
        timeline.append({
          conversationId: group.id,
          kind: "message",
          author: "user",
          text: `第${i}条 damagedword lorem ipsum dolor ${i % 97} hello w${i} zz${i * 7}`,
        });
    })();
    await w.send(group.id, "a message that starts the first sync");
    await until(() => indexedRows(dataDir) >= 1500);
    await walSettled(indexPath);

    scrambleIndexCells(indexPath, indexPagesNamed(indexPath, ["f_data"])[12]!);
    await search(w, { query: "zebrafish" });
    await until(
      async () =>
        (await search(w, { query: "zebrafish" })).indexing === undefined,
    );

    await w.send(group.id, "afterdamage zebrafish");
    await until(async () => (await allHits(w, "zebrafish")).length === 1);
    expect(await allHits(w, "damagedword")).toEqual(scanHits(w, "damagedword"));
  });
});

describe("closing the host during a sync with batches left", () => {
  it("stops the sync between two batches, so the rows left over are not indexed", async () => {
    const dataDir = await tempDir();
    const w = await world({ dataDir, search: { startDelayMs: 0 } });
    const group = await groupWithAgent(w);
    await w.send(group.id, "a message that starts the first sync");
    await until(() => indexedRows(dataDir) >= 1);
    const timeline = new Timeline(w.host.db);
    w.host.db.transaction(() => {
      for (let i = 1; i <= 3000; i++)
        timeline.append({
          conversationId: group.id,
          kind: "message",
          author: "user",
          text: `批次 batchword${i}`,
        });
    })();
    await w.send(group.id, "a message that asks for the rest");
    await until(() => indexedRows(dataDir) >= 200);
    await w.host.close();
    expect(indexedRows(dataDir)).toBeLessThan(3000);
  });
});
