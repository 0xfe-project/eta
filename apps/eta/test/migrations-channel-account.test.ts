import type { Database } from "bun:sqlite";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  migrationsAhead,
  openDatabase,
} from "../src/db";
import { tempDir } from "./support/host";

const NEWEST = "0079-channel-account";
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

describe("0079 channel account", () => {
  it.each(["0077", "0078"])(
    "upgrades %s-channel-account without adding the account column twice",
    async (number) => {
      const db = await database();
      applyMigrations(db, [
        ...BEFORE.filter((m) => m.id < number),
        { id: `${number}-channel-account`, sql: ALL.at(-1)!.sql },
      ]);
      db.run(
        "INSERT INTO channel(id,platform,account_id,name,target_kind,allowed_senders,secret,enabled,created_at,updated_at) VALUES ('a','kook','41','Bot','captain','[]',x'12',1,1,1)",
      );
      expect(applyMigrations(db, ALL)).toEqual(
        number === "0077"
          ? ["0077-task-watch-activity", "0078-watch-owners"]
          : ["0078-watch-owners"],
      );
      expect(applyMigrations(db, ALL)).toEqual([]);
      expect(migrationsAhead(db, ALL)).toEqual([]);
      expect(
        db.query("SELECT account_id FROM channel WHERE id='a'").get(),
      ).toEqual({ account_id: "41" });
    },
  );
  it("preserves native channels and enforces uniqueness within a platform", async () => {
    const db = await database();
    applyMigrations(db, BEFORE);
    const insert = db.query(
      `INSERT INTO channel(id, platform, name, target_kind, allowed_senders, secret, enabled, created_at,updated_at) VALUES (?, ?, 'Bot', 'captain', '[]', x'12',1,1,1)`,
    );
    for (const platform of ["telegram", "weixin", "discord"])
      insert.run(platform, platform);
    expect(applyMigrations(db, ALL)).toEqual([NEWEST]);
    expect(applyMigrations(db, ALL)).toEqual([]);
    expect(
      db
        .query(
          "SELECT count(*) AS n FROM channel WHERE platform = id AND account_id IS NULL AND secret=x'12' AND enabled=1",
        )
        .get(),
    ).toEqual({ n: 3 });
    insert.run("a", "kook");
    insert.run("b", "kook");
    db.run("UPDATE channel SET account_id='41' WHERE id='a'");
    expect(() =>
      db.run("UPDATE channel SET account_id='41' WHERE id='b'"),
    ).toThrow(/UNIQUE/);
  });
});
