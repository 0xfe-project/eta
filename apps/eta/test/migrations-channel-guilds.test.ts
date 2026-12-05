/**
 * 0070: the `channel` table gets a `guilds` switch (server channels), off by default. A database at 0069
 * that already holds a channel keeps it, and the channel is off.
 */
import type { Database } from "xmas:sqlite";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "xmas:test";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { tempDir } from "./support/host";

const NEWEST = "0070-channel-guilds";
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

const insert = (db: Database, id: string, guilds?: number) => {
  const now = Date.now();
  const names = ["id", "platform", "name", "target_kind", "allowed_senders"];
  const values: (string | number)[] = [id, "discord", "Bot", "captain", "[]"];
  if (guilds !== undefined) {
    names.push("guilds");
    values.push(guilds);
  }
  names.push("secret", "created_at", "updated_at");
  db.query(
    `INSERT INTO channel (${names.join(", ")}) VALUES (${names.map((name) => (name === "secret" ? "x'00'" : "?")).join(", ")})`,
  ).run(...values, now, now);
};

describe("0070 channel guilds", () => {
  it("is the newest migration, applied once", async () => {
    const db = await database();
    expect(applyMigrations(db, ALL).at(-1)).toBe(NEWEST);
    expect(applyMigrations(db, ALL)).toEqual([]);
  });

  it("adds the column to a database that holds a channel, off, and leaves the channel as it was", async () => {
    const db = await database();
    applyMigrations(db, BEFORE);
    insert(db, "old");
    db.query(
      "UPDATE channel SET mirror = 1, enabled = 1 WHERE id = 'old'",
    ).run();
    expect(applyMigrations(db, ALL)).toEqual([NEWEST]);
    expect(
      db
        .query(
          "SELECT platform, name, mirror, enabled, guilds FROM channel WHERE id = 'old'",
        )
        .get(),
    ).toEqual({
      platform: "discord",
      name: "Bot",
      mirror: 1,
      enabled: 1,
      guilds: 0,
    });
  });

  it("gives a channel written without it no server channels, and holds 0 or 1", async () => {
    const db = await database();
    applyMigrations(db, ALL);
    insert(db, "plain");
    insert(db, "on", 1);
    expect(
      db.query("SELECT id, guilds FROM channel ORDER BY id").all(),
    ).toEqual([
      { id: "on", guilds: 1 },
      { id: "plain", guilds: 0 },
    ]);
    expect(() => insert(db, "bad", 2)).toThrow(/CHECK/);
  });
});
