/** Backups of the database: when they are made, what is kept beside them, and how many. */
import type { Database as Connection } from "bun:sqlite";
import { Buffer } from "node:buffer";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  backupBeforeMigrating,
  backupDatabase,
  DailyBackups,
  listBackups,
} from "../src/backups";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { SettingStore } from "../src/settings/store";
import { tempDir } from "./support/host";

const open: Connection[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

/** A data directory whose database has every migration this build carries. */
async function migrated(): Promise<{ dataDir: string; db: Connection }> {
  const dataDir = await tempDir("eta-backups-");
  const db = openDatabase(databasePath(dataDir));
  open.push(db);
  applyMigrations(db, loadMigrations());
  return { dataDir, db };
}

const tables = (path: string): string[] => {
  const db = new Database(path, { readonly: true });
  try {
    return db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      )
      .all()
      .map((row) => row.name);
  } finally {
    db.close();
  }
};

describe("before migrations", () => {
  it("a database with something to run is copied as it was", async () => {
    const { dataDir, db } = await migrated();
    const carried = loadMigrations();
    const later = [
      ...carried,
      { id: "9999-later", sql: "CREATE TABLE later (x TEXT);" },
    ];
    const backup = backupBeforeMigrating(dataDir, db, later, "1.2.0");
    applyMigrations(db, later);
    expect(backup).toMatchObject({
      reason: "migration",
      version: "1.2.0",
      migration: carried.at(-1)!.id,
      check: "ok",
    });
    expect(tables(backup!.path)).not.toContain("later");
    expect(listBackups(dataDir).map(({ name }) => name)).toEqual([
      backup!.name,
    ]);
  });

  it("a new database, and one with nothing to run, are left alone", async () => {
    const dataDir = await tempDir("eta-backups-");
    const db = openDatabase(databasePath(dataDir));
    open.push(db);
    const carried = loadMigrations();
    expect(backupBeforeMigrating(dataDir, db, carried, "1.2.0")).toBe(
      undefined,
    );
    applyMigrations(db, carried);
    expect(backupBeforeMigrating(dataDir, db, carried, "1.2.0")).toBe(
      undefined,
    );
    expect(existsSync(join(dataDir, "backups"))).toBe(false);
  });
});

describe("a backup", () => {
  it("says what it is, beside the config of that moment", async () => {
    const { dataDir } = await migrated();
    writeFileSync(join(dataDir, "config.json"), '{"providers":[]}');
    writeFileSync(join(dataDir, "secret.key"), Buffer.alloc(32, 7));
    const backup = backupDatabase(
      dataDir,
      "upgrade",
      "1.0.0",
      new Date("2026-11-27T06:54:35Z"),
    )!;
    expect(backup.name).toBe("upgrade-20261127T065435Z-1.0.0.sqlite");
    const manifest = JSON.parse(
      readFileSync(backup.path.replace(/\.sqlite$/, ".json"), "utf8"),
    ) as Record<string, unknown>;
    expect(manifest).toMatchObject({
      reason: "upgrade",
      at: Date.UTC(2026, 10, 27, 6, 54, 35),
      version: "1.0.0",
      check: "ok",
      key: expect.stringMatching(/^[0-9a-f]{16}$/),
    });
    expect(
      readFileSync(backup.path.replace(/\.sqlite$/, ".config.json"), "utf8"),
    ).toBe('{"providers":[]}');
    expect(listBackups(dataDir)).toEqual([backup]);
  });

  it("keeps the newest few of its own reason, and leaves the others", async () => {
    const { dataDir } = await migrated();
    backupDatabase(dataDir, "upgrade", "1.0.0", new Date("2026-11-01Z"));
    for (const day of [2, 3, 4, 5])
      backupDatabase(
        dataDir,
        "migration",
        "1.0.0",
        new Date(`2026-11-0${day}Z`),
      );
    expect(listBackups(dataDir).map(({ name }) => name)).toEqual([
      "migration-20261105T000000Z-1.0.0.sqlite",
      "migration-20261104T000000Z-1.0.0.sqlite",
      "migration-20261103T000000Z-1.0.0.sqlite",
      "upgrade-20261101T000000Z-1.0.0.sqlite",
    ]);
    expect(
      existsSync(
        join(dataDir, "backups", "migration-20261102T000000Z-1.0.0.json"),
      ),
    ).toBe(false);
  });

  it("an older host made is listed by what its name says", async () => {
    const { dataDir, db } = await migrated();
    await mkdir(join(dataDir, "backups"));
    const path = join(
      dataDir,
      "backups",
      "upgrade-20261127T065435Z-0.5.0-rc.13.sqlite",
    );
    db.query("VACUUM INTO ?").run(path);
    expect(listBackups(dataDir)).toMatchObject([
      {
        reason: "upgrade",
        at: Date.UTC(2026, 10, 27, 6, 54, 35),
        version: "0.5.0-rc.13",
        migration: null,
        check: null,
        key: null,
      },
    ]);
  });
});

describe("daily backups", () => {
  const HOUR = 60 * 60 * 1000;

  /** Daily backups on a clock the test moves. */
  async function daily(settings: Record<string, unknown> = {}) {
    const { dataDir, db } = await migrated();
    const store = new SettingStore(db);
    for (const [key, value] of Object.entries(settings)) store.set(key, value);
    let now = Date.UTC(2026, 11, 1, 9);
    const backups = new DailyBackups({
      dataDir,
      settings: store,
      version: "1.0.0",
      timer: false,
      now: () => now,
    });
    const after = (hours: number) => {
      now += hours * HOUR;
      return backups.look();
    };
    const kept = () =>
      listBackups(dataDir).filter(({ reason }) => reason === "daily");
    return { dataDir, backups, after, kept };
  }

  it("are made once a day", async () => {
    const { backups, after, kept } = await daily();
    expect(backups.look()).toMatchObject({ reason: "daily", check: "ok" });
    expect(after(23)).toBeUndefined();
    expect(after(1)).toMatchObject({ reason: "daily" });
    expect(kept()).toHaveLength(2);
  });

  it("are not made while they are off", async () => {
    const { backups, kept } = await daily({ "backup.auto": false });
    expect(backups.look()).toBeUndefined();
    expect(kept()).toEqual([]);
  });

  it("are as many as the setting keeps", async () => {
    const { backups, after, kept } = await daily({ "backup.keepDaily": 3 });
    backups.look();
    for (const _ of [1, 2, 3, 4]) after(24);
    expect(kept().map(({ at }) => new Date(at).getUTCDate())).toEqual([
      5, 4, 3,
    ]);
  });

  it("over the size limit lose the oldest, and the newest stays", async () => {
    const { dataDir, backups, after, kept } = await daily({
      "backup.maxBytes": 1,
    });
    backupDatabase(dataDir, "migration", "1.0.0");
    backups.look();
    const newest = after(24);
    expect(kept()).toEqual([newest]);
    expect(
      listBackups(dataDir).filter(({ reason }) => reason === "migration"),
    ).toHaveLength(1);
  });
});
