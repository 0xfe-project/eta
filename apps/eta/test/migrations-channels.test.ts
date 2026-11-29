/**
 * 0070: a channel has a language, English for the channels that exist, a gateway address, empty
 * for the channels that exist, and the names given to its senders, none for the channels that exist.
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

const COLUMNS = "0070-channel-language-base-url";
const WITH_COLUMNS = loadMigrations().filter(
  (migration) => migration.id <= COLUMNS,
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

describe("0070 channel language and base url", () => {
  const insert = (
    db: Database,
    id: string,
    columns: { language?: string; baseUrl?: string } = {},
  ) => {
    const now = Date.now();
    const { language, baseUrl } = columns;
    const names = ["id", "platform", "name", "target_kind", "allowed_senders"];
    const values: (string | number)[] = [
      id,
      "telegram",
      "Bot",
      "captain",
      "[]",
    ];
    if (language !== undefined) {
      names.push("language");
      values.push(language);
    }
    if (baseUrl !== undefined) {
      names.push("base_url");
      values.push(baseUrl);
    }
    names.push("secret", "created_at", "updated_at");
    return db
      .query(
        `INSERT INTO channel (${names.join(", ")}) VALUES (${names.map((name) => (name === "secret" ? "x'00'" : "?")).join(", ")})`,
      )
      .run(...values, now, now);
  };

  it("gives the channels that exist English and no address, and a channel written with neither the same", async () => {
    const db = await database();
    applyMigrations(db, ALL);
    insert(db, "before");
    expect(applyMigrations(db, WITH_COLUMNS)).toEqual([COLUMNS]);
    insert(db, "after");
    expect(
      db.query("SELECT id, language, base_url FROM channel ORDER BY id").all(),
    ).toEqual([
      { id: "after", language: "en", base_url: null },
      { id: "before", language: "en", base_url: null },
    ]);
  });

  it("gives the channels that exist no names for their senders, and a channel written without any the same", async () => {
    const db = await database();
    applyMigrations(db, ALL);
    insert(db, "before");
    applyMigrations(db, WITH_COLUMNS);
    insert(db, "after");
    expect(
      db.query("SELECT id, sender_names FROM channel ORDER BY id").all(),
    ).toEqual([
      { id: "after", sender_names: "{}" },
      { id: "before", sender_names: "{}" },
    ]);
  });

  it("leaves the channels that exist without mirroring, and a channel written without the column the same, and holds 0 or 1", async () => {
    const db = await database();
    applyMigrations(db, ALL);
    insert(db, "before");
    applyMigrations(db, WITH_COLUMNS);
    insert(db, "after");
    expect(
      db.query("SELECT id, mirror FROM channel ORDER BY id").all(),
    ).toEqual([
      { id: "after", mirror: 0 },
      { id: "before", mirror: 0 },
    ]);
    expect(() =>
      db.query("UPDATE channel SET mirror = 2 WHERE id = 'after'").run(),
    ).toThrow(/CHECK/);
  });

  it("holds Chinese or English and nothing else", async () => {
    const db = await database();
    applyMigrations(db, WITH_COLUMNS);
    insert(db, "zh", { language: "zh" });
    insert(db, "en", { language: "en" });
    expect(() => insert(db, "fr", { language: "fr" })).toThrow(/CHECK/);
    expect(() => insert(db, "empty", { language: "" })).toThrow(/CHECK/);
  });

  it("keeps the address of a channel, as it was written", async () => {
    const db = await database();
    applyMigrations(db, WITH_COLUMNS);
    insert(db, "wx", { baseUrl: "https://ilinkai.weixin.qq.com" });
    expect(
      db.query("SELECT base_url FROM channel WHERE id = 'wx'").get(),
    ).toEqual({
      base_url: "https://ilinkai.weixin.qq.com",
    });
  });

  it("is not applied twice", async () => {
    const db = await database();
    applyMigrations(db, WITH_COLUMNS);
    expect(applyMigrations(db, WITH_COLUMNS)).toEqual([]);
  });
});
