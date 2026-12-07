import type { SearchResult } from "@eta/client-contracts";
import type { World } from "./support/world";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { Database } from "xmas:sqlite";
import { describe, expect, it } from "xmas:test";
import { Timeline } from "../src/conversations/timeline";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import {
  indexPagesNamed,
  scrambleIndexCells,
  settleWal,
} from "./support/search-world";
import { world } from "./support/world";

function readIndexTable<T>(
  dataDir: string,
  tableName: string,
  fallback: T,
  read: (index: Database) => T,
): T {
  const path = join(dataDir, "search.sqlite");
  if (!existsSync(path)) return fallback;
  const index = new Database(path, { readonly: true });
  try {
    index.run("PRAGMA busy_timeout = 5000");
    const table = index
      .query<{ n: number }, [string]>(
        "SELECT count(*) AS n FROM sqlite_master WHERE name = ?",
      )
      .get(tableName);
    if (table?.n !== 1) return fallback;
    return read(index);
  } finally {
    index.close();
  }
}

function indexedRows(dataDir: string): number {
  return readIndexTable(
    dataDir,
    "doc",
    0,
    (index) =>
      index
        .query<{ n: number }, []>(
          "SELECT count(*) AS n FROM doc WHERE state = 2",
        )
        .get()!.n,
  );
}

function indexBuilt(dataDir: string): boolean {
  return readIndexTable(
    dataDir,
    "meta",
    false,
    (index) =>
      index
        .query<{ value: string }, []>(
          "SELECT value FROM meta WHERE key = 'built'",
        )
        .get()?.value === "1",
  );
}

async function walSettled(indexPath: string): Promise<void> {
  let left = "";
  try {
    await until(() => {
      const outcome = settleWal(indexPath);
      const shmPresent = existsSync(`${indexPath}-shm`);
      left = outcome.settled
        ? shmPresent
          ? "shm still present"
          : ""
        : outcome.left;
      return outcome.settled && !shmPresent;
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
  it("is stopped by closing the host, so the data directory can be removed", async () => {
    const dataDir = await tempDir();
    const w = await world({ dataDir, search: { startDelayMs: 0 } });
    const group = await groupWithAgent(w);
    await w.send(group.id, "a message to index before closing");
    await until(() => indexedRows(dataDir) >= 1);
    await w.host.close();
    // A thread that closing had to terminate lets go of the index a moment after `close` returns,
    // and Windows does not remove a file that is held. A thread left running holds it for its 30
    // idle seconds, so five are enough to tell the two apart.
    let refused: unknown;
    await until(async () => {
      refused = await rm(dataDir, { recursive: true, force: true }).then(
        () => undefined,
        (error: unknown) => error,
      );
      return !existsSync(dataDir);
    }, 5_000).catch(() => {
      throw refused ?? new Error("the data directory is still there");
    });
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
    await until(() => indexBuilt(dataDir) && indexedRows(dataDir) >= 1500);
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
