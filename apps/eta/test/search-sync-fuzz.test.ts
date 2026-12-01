import type { SearchWorld } from "./support/search-world";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Database } from "bun:sqlite";
import { describe, expect, it, vi } from "vitest";
import { fold } from "../src/search/fold";
import {
  allPages,
  between,
  openSearch,
  pick,
  searchWorld,
  seededRandom,
} from "./support/search-world";

const CASES = [
  { seed: 21, deletes: false },
  { seed: 22, deletes: false },
  { seed: 24, deletes: false },
  { seed: 31, deletes: true },
  { seed: 32, deletes: true },
];

const ALPHABET: readonly string[] = [
  "q",
  "Q",
  "a",
  "z",
  "0",
  " ",
  "\n",
  "中",
  "文",
  "字",
  "Ａ",
  "ｑ",
  "ﬁ",
  "İ",
  "㈠",
  "⼀",
  "豈",
  "😀",
  "ab",
  "abc",
  "hello",
  "䷀",
  "䷿",
  "文字",
  "甲䷀乙",
];

const IN_FLIGHT_STATUSES: readonly string[] = [
  "queued",
  "working",
  "waiting_for_input",
  "stopping",
];

class Stop extends Error {}

interface Clock {
  now: number;
  tick: boolean;
}

interface Stats {
  syncs: number;
  interrupted: number;
  writes: number;
  deleted: number;
}

interface Harness {
  world: SearchWorld;
  search: ReturnType<typeof openSearch>;
  rng: () => number;
  deletes: boolean;
  clock: Clock;
  live: string[];
  groups: string[];
  replies: string[];
  helds: string[];
  stats: Stats;
}

function fuzzText(rng: () => number): string {
  const count = between(rng, 0, 11);
  let text = "";
  for (let i = 0; i < count; i++) text += pick(rng, ALPHABET);
  return text;
}

function fuzzQuery(rng: () => number): string {
  const count = between(rng, 2, 3);
  let query = "";
  for (let i = 0; i < count; i++) query += pick(rng, ALPHABET);
  return query;
}

function takeOne(rng: () => number, items: string[]): string {
  const index = Math.floor(rng() * items.length);
  const [item] = items.splice(index, 1);
  return item!;
}

function appendText(h: Harness, conversationId: string) {
  return h.world.timeline.append({
    conversationId,
    kind: "message",
    author: "user",
    text: fuzzText(h.rng),
  });
}

function deleteConversation(h: Harness): void {
  const id = pick(h.rng, h.live);
  h.world.db.run("DELETE FROM conversation WHERE id = ?", [id]);
  h.stats.deleted += 1;
  h.live = h.live.filter((item) => item !== id);
  if (h.groups.includes(id)) {
    h.groups = h.groups.filter((item) => item !== id);
    const replacement = h.world.group(
      `g${Math.floor(h.rng() * 1e6)}`,
      h.rng() < 0.3,
    );
    h.groups.push(replacement);
    h.live.push(replacement);
  }
}

function toggleArchive(h: Harness): void {
  const id = pick(h.rng, h.groups);
  h.world.conversations.update(id, { archived: h.rng() < 0.5 });
}

function operate(h: Harness): void {
  const roll = h.rng();
  if (h.deletes && roll < 0.004 && h.live.length > 1)
    return deleteConversation(h);
  if (roll < 0.05) return toggleArchive(h);
  const conversationId = pick(h.rng, h.live);
  if (roll < 0.6) {
    appendText(h, conversationId);
    return;
  }
  if (roll < 0.7) {
    const user = appendText(h, conversationId);
    h.replies.push(h.world.timeline.queueReply(conversationId, "ada", user).id);
    return;
  }
  if (roll < 0.8 && h.replies.length > 0) {
    h.world.timeline.finish(takeOne(h.rng, h.replies), {
      status: "done",
      text: fuzzText(h.rng),
    });
    return;
  }
  if (roll < 0.88) {
    h.helds.push(
      h.world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: fuzzText(h.rng),
        data: { held: true },
      }).id,
    );
    return;
  }
  if (roll < 0.95 && h.helds.length > 0) {
    const id = takeOne(h.rng, h.helds);
    if (h.deletes && h.rng() < 0.5) h.world.timeline.recall(id);
    else h.world.timeline.deliver(id);
    return;
  }
  h.world.timeline.system(conversationId, fuzzText(h.rng), { event: "x" });
}

function sync(h: Harness, interruptible: boolean, concurrent: boolean): void {
  const full = h.rng() < 0.15;
  const stopAfter = interruptible
    ? Math.floor(h.rng() * 6)
    : Number.POSITIVE_INFINITY;
  let calls = 0;
  h.stats.syncs += 1;
  try {
    h.search.writer.sync({
      full,
      onBatch: () => {
        if (concurrent) {
          const writes = Math.floor(h.rng() * 30);
          for (let i = 0; i < writes; i++) {
            operate(h);
            h.stats.writes += 1;
          }
        }
        calls += 1;
        if (calls > stopAfter) {
          h.stats.interrupted += 1;
          throw new Stop();
        }
      },
    });
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
  }
}

interface Scanned {
  id: string;
  folded: string;
  eligible: boolean;
}

function scan(db: Database): Scanned[] {
  return db
    .query<
      {
        id: string;
        text: string;
        status: string;
        held: unknown;
        kind: string;
      },
      []
    >(
      `SELECT m.id AS id, m.text AS text, m.status AS status,
              json_extract(m.data, '$.held') AS held, c.kind AS kind
         FROM message m JOIN conversation c ON c.id = m.conversation_id
        ORDER BY c.archived, m.rowid DESC`,
    )
    .all()
    .map((row) => ({
      id: row.id,
      folded: fold(row.text),
      eligible:
        row.kind === "group" &&
        row.text !== "" &&
        row.held === null &&
        !IN_FLIGHT_STATUSES.includes(row.status),
    }));
}

function readIndex<T>(path: string, read: (db: Database) => T): T {
  const db = new Database(path, { readonly: true });
  try {
    return read(db);
  } finally {
    db.close();
  }
}

function expectMirror(h: Harness, tag: string): void {
  const mainRows = h.world.db
    .query<{ rowid: number; conversation: string; seq: number }, []>(
      "SELECT rowid, conversation_id AS conversation, seq FROM message",
    )
    .all();
  const docs = readIndex(h.world.indexPath, (db) =>
    db
      .query<{ rowid: number; conversation: string; seq: number }, []>(
        "SELECT d.rowid AS rowid, c.id AS conversation, d.seq AS seq FROM doc d JOIN conv c ON c.n = d.conv",
      )
      .all(),
  );
  const byRowid = new Map(docs.map((doc) => [doc.rowid, doc]));
  const unmirrored = mainRows.filter((row) => {
    const doc = byRowid.get(row.rowid);
    return (
      doc === undefined ||
      doc.conversation !== row.conversation ||
      doc.seq !== row.seq
    );
  });
  expect(unmirrored.slice(0, 5), tag).toEqual([]);
}

function expectScanAgreement(h: Harness, tag: string): void {
  const scanned = scan(h.world.db);
  for (let i = 0; i < 25; i++) {
    const query = fuzzQuery(h.rng);
    if (query.trim() === "") continue;
    const needle = fold(query.trim());
    const expected = scanned
      .filter((row) => row.eligible && row.folded.includes(needle))
      .map((row) => row.id);
    h.clock.tick = h.rng() < 0.2;
    const limits = expected.length > 60 ? [7, 30, 100] : [1, 2, 7, 30, 100];
    const limit = pick(h.rng, limits);
    const got = allPages(h.search.reader, query, limit).hits.map(
      (hit) => hit.messageId,
    );
    expect(got, `${tag} query ${JSON.stringify(query)} limit ${limit}`).toEqual(
      expected,
    );
  }
}

function check(h: Harness, tag: string): void {
  h.search.writer.sync({ full: false });
  expectMirror(h, tag);
  expectScanAgreement(h, tag);
}

function seededUuids(seed: number): () => string {
  const rng = seededRandom(seed);
  return () => {
    const hex = Array.from({ length: 32 }, () =>
      Math.floor(rng() * 16).toString(16),
    ).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
  };
}

function runScenario(seed: number, deletes: boolean): void {
  const ids = vi
    .spyOn(crypto, "randomUUID")
    .mockImplementation(seededUuids(seed + 7) as typeof crypto.randomUUID);
  const world = searchWorld();
  const clock: Clock = { now: 0, tick: false };
  const search = openSearch(world, () => {
    if (clock.tick) clock.now += 13;
    return clock.now;
  });
  try {
    const groups = [
      world.group("g1"),
      world.group("g2"),
      world.group("g3", true),
    ];
    const h: Harness = {
      world,
      search,
      rng: seededRandom(seed),
      deletes,
      clock,
      live: [...groups, world.captain("c")],
      groups,
      replies: [],
      helds: [],
      stats: { syncs: 0, interrupted: 0, writes: 0, deleted: 0 },
    };
    for (let i = 0; i < 1500; i++) operate(h);
    for (let j = 0; j < 4; j++) sync(h, true, true);
    for (let round = 0; round < 16; round++) {
      const ops = between(h.rng, 0, 60);
      for (let i = 0; i < ops; i++) operate(h);
      sync(h, h.rng() < 0.5, true);
      if (round % 5 === 4) check(h, `seed ${seed} round ${round}`);
    }
    check(h, `seed ${seed} final`);
    expect(h.stats.interrupted, `seed ${seed} interrupted`).toBeGreaterThan(0);
    expect(h.stats.writes, `seed ${seed} writes`).toBeGreaterThan(0);
    if (deletes)
      expect(h.stats.deleted, `seed ${seed} deleted`).toBeGreaterThan(0);
    else expect(h.stats.deleted, `seed ${seed} deleted`).toBe(0);
  } finally {
    search.close();
    world.close();
    ids.mockRestore();
  }
}

describe("the index finds exactly what a scan finds, while the host writes between batches", () => {
  it.each(CASES)(
    "seed $seed, deletes $deletes",
    ({ seed, deletes }) => {
      runScenario(seed, deletes);
    },
    180_000,
  );
});

const RESTORE_CASES = [
  { seed: 41, deletes: false },
  { seed: 42, deletes: true },
  { seed: 43, deletes: true },
];

function runRestore(seed: number, deletes: boolean): void {
  const ids = vi
    .spyOn(crypto, "randomUUID")
    .mockImplementation(seededUuids(seed + 7) as typeof crypto.randomUUID);
  const world = searchWorld();
  const clock: Clock = { now: 0, tick: false };
  const now = (): number => {
    if (clock.tick) clock.now += 13;
    return clock.now;
  };
  let search = openSearch(world, now);
  try {
    const groups = [
      world.group("g1"),
      world.group("g2"),
      world.group("g3", true),
    ];
    const h: Harness = {
      world,
      search,
      rng: seededRandom(seed),
      deletes,
      clock,
      live: [...groups, world.captain("c")],
      groups,
      replies: [],
      helds: [],
      stats: { syncs: 0, interrupted: 0, writes: 0, deleted: 0 },
    };
    for (let i = 0; i < 600; i++) operate(h);
    sync(h, false, true);
    const snapshots: Uint8Array[] = [];
    for (let round = 0; round < 6; round++) {
      const ops = between(h.rng, 0, 80);
      for (let i = 0; i < ops; i++) operate(h);
      sync(h, h.rng() < 0.5, true);
      if (round % 2 === 0) {
        search.close();
        expect(existsSync(`${world.indexPath}-wal`), `seed ${seed} wal`).toBe(
          false,
        );
        snapshots.push(readFileSync(world.indexPath));
        search = openSearch(world, now);
        h.search = search;
      }
    }
    for (const [at, snapshot] of snapshots.entries()) {
      search.close();
      for (const suffix of ["-wal", "-shm"])
        rmSync(`${world.indexPath}${suffix}`, { force: true });
      writeFileSync(world.indexPath, snapshot);
      search = openSearch(world, now);
      h.search = search;
      search.writer.sync({ full: true });
      expectMirror(h, `seed ${seed} restored ${at}`);
      expectScanAgreement(h, `seed ${seed} restored ${at}`);
    }
  } finally {
    search.close();
    world.close();
    ids.mockRestore();
  }
}

describe("an index brought back to an earlier committed state catches up on a full sync", () => {
  it.each(RESTORE_CASES)(
    "seed $seed, deletes $deletes",
    ({ seed, deletes }) => {
      runRestore(seed, deletes);
    },
    180_000,
  );
});
