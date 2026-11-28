/**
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
      "INSERT INTO channel (id, platform, name, allowed_senders, secret, created_at, updated_at) VALUES ('c', 'telegram', 'Bot', '[]', x'00', ?, ?)",
    ).run(now, now);
    expect(
      db
        .query(
          "SELECT conversation_id, enabled, cursor, last_message_at, dropped_count FROM channel",
        )
        .get(),
    ).toEqual({
      conversation_id: null,
      enabled: 0,
      cursor: null,
      last_message_at: null,
      dropped_count: 0,
    });
  });

  it("is not applied twice", async () => {
    const db = await database();
    applyMigrations(db, ALL);
    expect(applyMigrations(db, ALL)).toEqual([]);
  });
});
