import type { SearchHit } from "@eta/client-contracts";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "xmas:sqlite";
import { AgentStore } from "../../src/agents/store";
import { ConversationStore } from "../../src/conversations/store";
import { Timeline } from "../../src/conversations/timeline";
import { applyMigrations, loadMigrations, openDatabase } from "../../src/db";
import { MachineStore } from "../../src/machines/store";
import { ProjectStore } from "../../src/projects/store";
import { SearchIndexReader } from "../../src/search/reader";
import { SearchIndexWriter } from "../../src/search/writer";

export interface SearchWorld {
  readonly dir: string;
  readonly mainPath: string;
  readonly indexPath: string;
  readonly db: Database;
  readonly timeline: Timeline;
  readonly conversations: ConversationStore;
  readonly agents: AgentStore;
  readonly projectId: string;
  group: (name: string, archived?: boolean) => string;
  captain: (name: string) => string;
  close: () => void;
}

export function searchWorld(): SearchWorld {
  const dir = mkdtempSync(join(tmpdir(), "eta-search-"));
  const mainPath = join(dir, "eta.sqlite");
  const indexPath = join(dir, "search.sqlite");
  const db = openDatabase(mainPath);
  applyMigrations(db, loadMigrations());
  const agents = new AgentStore(db);
  const conversations = new ConversationStore(db);
  const timeline = new Timeline(db);
  const machine = new MachineStore(db).ensurePrimary({
    name: "box",
    home: "/home/u",
    os: "linux",
  });
  const project = new ProjectStore(db).create({
    machineId: machine.id,
    path: "/work/a",
    name: "a",
  });
  return {
    dir,
    mainPath,
    indexPath,
    db,
    timeline,
    conversations,
    agents,
    projectId: project.id,
    group(name, archived = false) {
      const conv = conversations.create({
        projectId: project.id,
        kind: "group",
        name,
        agentIds: [],
      });
      if (archived) conversations.update(conv.id, { archived: true });
      return conv.id;
    },
    captain(name) {
      return conversations.create({
        projectId: project.id,
        kind: "captain",
        name,
        agentIds: [],
      }).id;
    },
    close() {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)]!;
}

export function between(rng: () => number, low: number, high: number): number {
  return low + Math.floor(rng() * (high - low + 1));
}

const PIECES: readonly string[] = [
  ...Array.from("搜索消息文字中汉字测试今天我们一起来做事情好的已经完成了"),
  "hello",
  "Hello",
  "HELLO",
  "world",
  "quick fox",
  "q",
  "Q",
  "qq",
  "a",
  "b",
  "ab",
  "zed",
  "x_y",
  "100%",
  "2026",
  "a_b",
  "%",
  "_",
  "\\",
  "'",
  "Ａ",
  "ｑ",
  "Ｑ",
  "ＨＥＬＬＯ",
  "，",
  "！",
  "＃",
  "０",
  "１２",
  "ﬁ",
  "ﬀ",
  "ﬁle",
  "İstanbul",
  "ẞ",
  "Σ",
  "あ",
  "カ",
  "ー",
  "ひらがな",
  "😀",
  "🎉",
  " ",
  "  ",
  "\n",
  "\t",
  "　",
  "\r\n",
  ",",
  ".",
  "，",
  "。",
  "?",
  "？",
  "-",
  "䷀",
  "䷿",
];

function randomText(rng: () => number): string {
  const shape = rng();
  const count =
    shape < 0.1
      ? 1
      : shape < 0.6
        ? between(rng, 2, 12)
        : shape < 0.9
          ? between(rng, 13, 60)
          : between(rng, 300, 900);
  let text = "";
  for (let i = 0; i < count; i++) {
    const piece =
      rng() < 0.3
        ? String.fromCodePoint(between(rng, 0x4e00, 0x4f80))
        : pick(rng, PIECES);
    text += piece;
    if (rng() < 0.2) text += " ";
  }
  return text;
}

const IN_FLIGHT_STATUSES = [
  "queued",
  "working",
  "waiting_for_input",
  "stopping",
] as const;

export function seedMessages(
  world: SearchWorld,
  rng: () => number,
  conversationIds: readonly string[],
  count: number,
): string[] {
  const replies: string[] = [];
  for (let i = 0; i < count; i++) {
    const conversationId = pick(rng, conversationIds);
    const roll = rng();
    if (roll < 0.7) {
      world.timeline.append({
        conversationId,
        kind: "message",
        author: rng() < 0.5 ? "user" : "agent",
        text: randomText(rng),
      });
    } else if (roll < 0.78) {
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "agent",
        text: "",
      });
    } else if (roll < 0.85) {
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: randomText(rng),
        data: { held: true },
      });
    } else if (roll < 0.91) {
      world.timeline.append({
        conversationId,
        kind: "message",
        author: "agent",
        status: pick(rng, IN_FLIGHT_STATUSES),
        text: randomText(rng),
      });
    } else if (roll < 0.95) {
      world.timeline.system(conversationId, randomText(rng), {
        event: "steward",
      });
    } else {
      const user = world.timeline.append({
        conversationId,
        kind: "message",
        author: "user",
        text: randomText(rng),
      });
      replies.push(world.timeline.queueReply(conversationId, "ada", user).id);
    }
  }
  return replies;
}

export function settleReplies(
  world: SearchWorld,
  rng: () => number,
  replyIds: readonly string[],
): void {
  for (const id of replyIds) {
    world.timeline.finish(id, {
      status: pick(rng, ["done", "failed", "stopped"] as const),
      text: randomText(rng),
    });
  }
}

export function openSearch(world: SearchWorld, now?: () => number) {
  const writer = new SearchIndexWriter(world.indexPath, world.mainPath);
  const reader = new SearchIndexReader(world.indexPath, world.db, now);
  return {
    writer,
    reader,
    close() {
      reader.close();
      writer.close();
    },
  };
}

export function allPages(
  reader: SearchIndexReader,
  query: string,
  limit: number,
): { hits: SearchHit[]; pages: number } {
  const hits: SearchHit[] = [];
  let cursor: string | undefined;
  let pages = 0;
  for (;;) {
    const page = reader.search({ query, limit, cursor });
    pages += 1;
    if (pages > 100000) throw new Error("paging did not end");
    hits.push(...page.hits);
    cursor = page.nextCursor;
    if (cursor === undefined) return { hits, pages };
  }
}

export function indexPagesNamed(
  indexPath: string,
  names: readonly string[],
): number[] {
  const db = new Database(indexPath, { readonly: true });
  try {
    db.run("PRAGMA busy_timeout = 5000");
    const marks = names.map(() => "?").join(", ");
    return db
      .query<{ pageno: number }, string[]>(
        `SELECT pageno FROM dbstat WHERE name IN (${marks}) AND pageno > 1 ORDER BY pageno`,
      )
      .all(...names)
      .map((row) => row.pageno);
  } finally {
    db.close();
  }
}

const DAMAGEABLE_COUNT = 1500;

export function addDamageableMessages(
  world: SearchWorld,
  conversationId: string,
): string[] {
  return world.db.transaction(() => {
    const ids: string[] = [];
    for (let i = 1; i <= DAMAGEABLE_COUNT; i++)
      ids.push(
        world.timeline.append({
          conversationId,
          kind: "message",
          author: "user",
          text: `第${i}条 damagedword lorem ipsum dolor ${i % 97} hello w${i} token${String.fromCharCode(97 + (i % 26))}${i} zz${i * 7}`,
        }).id,
      );
    return ids;
  })();
}

function walIsSettled(path: string): boolean {
  try {
    return statSync(`${path}-wal`).size === 0;
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return true;
    throw error;
  }
}

/**
 * Moves what the index's WAL holds into the index file and empties the WAL, so that bytes written
 * into the file afterwards are the bytes a reader sees. Whether the WAL is emptied when the last
 * connection closes depends on the platform and on which connection happens to close last; this
 * does not. `left` says what was in the way when it could not be done.
 */
export function settleWal(path: string): { settled: boolean; left: string } {
  const db = new Database(path);
  try {
    db.run("PRAGMA busy_timeout = 1000");
    const row = db
      .query<{ busy: number; log: number; checkpointed: number }, []>(
        "PRAGMA wal_checkpoint(TRUNCATE)",
      )
      .get();
    if (row?.busy === 0 && walIsSettled(path))
      return { settled: true, left: "" };
    return { settled: false, left: JSON.stringify(row) };
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code.startsWith("SQLITE_BUSY"))
      return { settled: false, left: code };
    throw error;
  } finally {
    db.close();
  }
}

function assertNoWal(path: string): void {
  if (!walIsSettled(path))
    throw new Error("close the index before damaging its pages");
}

export function damageIndexPages(
  indexPath: string,
  pages: readonly number[],
): void {
  assertNoWal(indexPath);
  const bytes = readFileSync(indexPath);
  const pageSize = u16be(bytes, 16);
  for (const page of pages)
    (bytes as Uint8Array).fill(
      0xff,
      (page - 1) * pageSize + 8,
      page * pageSize,
    );
  writeFileSync(indexPath, bytes);
}

export function scrambleIndexCells(indexPath: string, page: number): void {
  assertNoWal(indexPath);
  const bytes = readFileSync(indexPath);
  const pageSize = u16be(bytes, 16);
  const start = (page - 1) * pageSize;
  let seed = 7;
  for (let i = start + u16be(bytes, start + 5); i < start + pageSize; i++)
    bytes[i] =
      (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) & 0xff;
  writeFileSync(indexPath, bytes);
}

export function damageFtsVersion(indexPath: string): void {
  assertNoWal(indexPath);
  const bytes = readFileSync(indexPath);
  const needle = new Uint8Array([...new TextEncoder().encode("version"), 4]);
  const at = indexOfBytes(bytes, needle);
  if (at === -1)
    throw new Error("the FTS5 version row is not where the fixture expects it");
  bytes[at + "version".length] = 0;
  writeFileSync(indexPath, bytes);
}

export function damageMessageIndexes(world: SearchWorld): void {
  world.db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  assertNoWal(world.mainPath);
  const names = world.db
    .query<{ name: string }, []>(
      "SELECT name FROM sqlite_master WHERE tbl_name = 'message' AND type = 'index'",
    )
    .all()
    .map((row) => row.name);
  const pages = indexPagesNamed(world.mainPath, names);
  const bytes = readFileSync(world.mainPath);
  const pageSize = u16be(bytes, 16);
  for (const page of pages)
    (bytes as Uint8Array).fill(
      0xff,
      (page - 1) * pageSize + 8,
      page * pageSize,
    );
  writeFileSync(world.mainPath, bytes);
}

/** A big-endian u16 at `at` (xmas-types' Buffer has no readUInt16BE). */
function u16be(bytes: Uint8Array, at: number): number {
  return (bytes[at]! << 8) | bytes[at + 1]!;
}

/** Where `needle` first starts in `bytes`, or -1 (xmas-types' Buffer.indexOf takes a number). */
function indexOfBytes(bytes: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= bytes.length; i++) {
    for (let j = 0; j < needle.length; j++)
      if (bytes[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}
