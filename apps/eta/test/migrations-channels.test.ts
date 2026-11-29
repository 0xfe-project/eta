/**
 * 0071: a channel has a gateway address, empty for the channels that exist.
 * 0069: the `channel` table is added. On an empty database it is made and starts empty; on a
 * database that already holds data (a conversation, a setting) nothing that was there changes, and
 * a channel row can be written and read back with its defaults.
 */
import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { tempDir } from "./support/host";

const NEWEST = "0069-channels";
const ALL = loadMigrations().filter((migration) => migration.id <= NEWEST);
const BEFORE = ALL.filter((migration) => migration.id < NEWEST);

const LANGUAGE = "0070-channel-language";
const WITH_LANGUAGE = loadMigrations().filter(
  (migration) => migration.id <= LANGUAGE,
);

const BASE_URL = "0071-channel-base-url";
const WITH_BASE_URL = loadMigrations().filter(
  (migration) => migration.id <= BASE_URL,
);

const open: Database[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

async function database(): Promise<Database> {
  const db = openDatabase(databasePath(join(await tempDir(), "eta.sqlite")));
  open.push(db);
  return db;
}

describe("0069 channels", () => {
  it("makes the table on an empty database", async () => {
    const db = await database();
    expect(applyMigrations(db, ALL).at(-1)).toBe(NEWEST);
    expect(db.query("SELECT COUNT(*) AS n FROM channel").get()).toEqual({
      n: 0,
    });
  });

  it("adds it to a database that holds data, and leaves the data alone", async () => {
    const db = await database();
    applyMigrations(db, BEFORE);
    const now = Date.now();
    db.query(
      "INSERT INTO setting (key, value, updated_at) VALUES ('k', '\"v\"', ?)",
    ).run(now);
    expect(applyMigrations(db, ALL)).toEqual([NEWEST]);
    expect(db.query("SELECT key, value FROM setting").all()).toEqual([
      { key: "k", value: '"v"' },
    ]);
    db.query(
      "INSERT INTO channel (id, platform, name, target_kind, allowed_senders, secret, created_at, updated_at) VALUES ('c', 'telegram', 'Bot', 'captain', '[]', x'00', ?, ?)",
    ).run(now, now);
    expect(
      db
        .query(
          "SELECT target_kind, target_group_id, enabled, cursor, last_message_at, dropped_count FROM channel",
        )
        .get(),
    ).toEqual({
      target_kind: "captain",
      target_group_id: null,
      enabled: 0,
      cursor: null,
      last_message_at: null,
      dropped_count: 0,
    });
  });

  it("keeps a group target to a group id and a Captain target to none", async () => {
    const db = await database();
    applyMigrations(db, ALL);
    const now = Date.now();
    const insert = (kind: string, group: string | null) =>
      db
        .query(
          "INSERT INTO channel (id, platform, name, target_kind, target_group_id, allowed_senders, secret, created_at, updated_at) VALUES (?, 'telegram', 'Bot', ?, ?, '[]', x'00', ?, ?)",
        )
        .run(`c-${kind}-${group}`, kind, group, now, now);
    insert("group", "g1");
    insert("captain", null);
    expect(() => insert("group", null)).toThrow(/CHECK/);
    expect(() => insert("captain", "g1")).toThrow(/CHECK/);
    expect(() => insert("room", null)).toThrow(/CHECK/);
  });

  it("is not applied twice", async () => {
    const db = await database();
    applyMigrations(db, ALL);
    expect(applyMigrations(db, ALL)).toEqual([]);
  });
});

describe("0070 channel language", () => {
  const insert = (db: Database, id: string, language?: string) => {
    const now = Date.now();
    return language === undefined
      ? db
          .query(
            "INSERT INTO channel (id, platform, name, target_kind, allowed_senders, secret, created_at, updated_at) VALUES (?, 'telegram', 'Bot', 'captain', '[]', x'00', ?, ?)",
          )
          .run(id, now, now)
      : db
          .query(
            "INSERT INTO channel (id, platform, name, target_kind, allowed_senders, language, secret, created_at, updated_at) VALUES (?, 'telegram', 'Bot', 'captain', '[]', ?, x'00', ?, ?)",
          )
          .run(id, language, now, now);
  };

  it("gives the channels that exist English, and a channel written with none English", async () => {
    const db = await database();
    applyMigrations(db, ALL);
    insert(db, "before");
    expect(applyMigrations(db, WITH_LANGUAGE)).toEqual([LANGUAGE]);
    insert(db, "after");
    expect(
      db.query("SELECT id, language FROM channel ORDER BY id").all(),
    ).toEqual([
      { id: "after", language: "en" },
      { id: "before", language: "en" },
    ]);
  });

  it("holds Chinese or English and nothing else", async () => {
    const db = await database();
    applyMigrations(db, WITH_LANGUAGE);
    insert(db, "zh", "zh");
    insert(db, "en", "en");
    expect(() => insert(db, "fr", "fr")).toThrow(/CHECK/);
    expect(() => insert(db, "empty", "")).toThrow(/CHECK/);
  });

  it("is not applied twice", async () => {
    const db = await database();
    applyMigrations(db, WITH_LANGUAGE);
    expect(applyMigrations(db, WITH_LANGUAGE)).toEqual([]);
  });
});

describe("0071 channel base url", () => {
  const insert = (db: Database, id: string, baseUrl?: string) => {
    const now = Date.now();
    return baseUrl === undefined
      ? db
          .query(
            "INSERT INTO channel (id, platform, name, target_kind, allowed_senders, secret, created_at, updated_at) VALUES (?, 'telegram', 'Bot', 'captain', '[]', x'00', ?, ?)",
          )
          .run(id, now, now)
      : db
          .query(
            "INSERT INTO channel (id, platform, name, target_kind, allowed_senders, base_url, secret, created_at, updated_at) VALUES (?, 'weixin', 'Bot', 'captain', '[]', ?, x'00', ?, ?)",
          )
          .run(id, baseUrl, now, now);
  };

  it("leaves the channels that exist without an address, and a channel written with none without one", async () => {
    const db = await database();
    applyMigrations(db, WITH_LANGUAGE);
    insert(db, "before");
    expect(applyMigrations(db, WITH_BASE_URL)).toEqual([BASE_URL]);
    insert(db, "after");
    expect(
      db.query("SELECT id, base_url FROM channel ORDER BY id").all(),
    ).toEqual([
      { id: "after", base_url: null },
      { id: "before", base_url: null },
    ]);
  });

  it("keeps the address of a channel, as it was written", async () => {
    const db = await database();
    applyMigrations(db, WITH_BASE_URL);
    insert(db, "wx", "https://ilinkai.weixin.qq.com");
    expect(
      db.query("SELECT base_url FROM channel WHERE id = 'wx'").get(),
    ).toEqual({
      base_url: "https://ilinkai.weixin.qq.com",
    });
  });

  it("is not applied twice", async () => {
    const db = await database();
    applyMigrations(db, WITH_BASE_URL);
    expect(applyMigrations(db, WITH_BASE_URL)).toEqual([]);
  });
});
