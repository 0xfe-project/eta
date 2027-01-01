/** Backups of the database: when they are made, what is kept beside them, and how many. */
import type { Database as Connection } from "bun:sqlite";
import { Buffer } from "node:buffer";
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  backupBeforeMigrating,
  backupDatabase,
  backupFailure,
  copyBackups,
  DailyBackups,
  listBackups,
  restoreBackup,
  setBackupSettings,
} from "../src/backups";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import { openDiagnostics } from "../src/diagnostics/store";
import { restoreCommand } from "../src/restore-command";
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

  it("keeps model and search settings without their credentials", async () => {
    const { dataDir } = await migrated();
    const provider = {
      id: "local",
      baseUrl: "https://example.org/v1",
      models: [{ id: "one" }],
    };
    const original = JSON.stringify({
      providers: [
        {
          ...provider,
          apiKey: "fake-model-key",
          headers: { "X-Custom": "fake-header" },
        },
        {
          ...provider,
          id: "other",
          baseUrl: "https://u:p@example.org/v1?key=fake",
        },
      ],
      network: {
        mode: "manual",
        proxyUrl: "http://proxy.example.org/?token=fake",
      },
      web: {
        search: {
          provider: "brave",
          apiKey: "fake-legacy-key",
          apiKeys: { brave: "fake-search-key" },
          searxngUrl: "https://example.org/search#fake",
        },
      },
    });
    const live = join(dataDir, "config.json");
    writeFileSync(live, original);
    const backup = backupDatabase(dataDir, "manual", "1.0.0")!;
    const snapshot = backup.path.replace(/\.sqlite$/, ".config.json");
    expect(JSON.parse(readFileSync(snapshot, "utf8"))).toEqual({
      providers: [provider, { ...provider, id: "other" }],
      network: { mode: "manual", proxyUrl: "http://proxy.example.org/" },
      web: {
        search: { provider: "brave", searxngUrl: "https://example.org/search" },
      },
    });
    expect(readFileSync(live, "utf8")).toBe(original);
  });

  it.each([
    { suffix: "config.json", broken: false },
    { suffix: "config.json", broken: true },
    { suffix: "json", broken: false },
  ])(
    "leaves a lone .$suffix file alone (broken config: $broken)",
    async ({ suffix, broken }) => {
      const { dataDir } = await migrated();
      const dir = join(dataDir, "backups");
      await mkdir(dir, { recursive: true });
      const old = join(dir, `manual-20261101T090000Z-1.0.0.${suffix}`);
      writeFileSync(old, '{"previous":true}');
      writeFileSync(
        join(dataDir, "config.json"),
        broken ? '{"apiKey":"fake",' : '{"providers":[]}',
      );
      const backup = backupDatabase(
        dataDir,
        "manual",
        "1.0.0",
        new Date("2026-11-01T09:00:00Z"),
      )!;
      expect(backup.name).toBe("manual-20261101T090001Z-1.0.0.sqlite");
      expect(readFileSync(old, "utf8")).toBe('{"previous":true}');
      expect(listBackups(dataDir)).toEqual([backup]);
      const snapshot = backup.path.replace(/\.sqlite$/, ".config.json");
      if (broken) expect(existsSync(snapshot)).toBe(false);
      else expect(readFileSync(snapshot, "utf8")).toBe('{"providers":[]}');
    },
  );

  it("backs up the database without copying a broken config", async () => {
    const { dataDir } = await migrated();
    writeFileSync(join(dataDir, "config.json"), '{"apiKey":"fake",');
    const backup = backupDatabase(dataDir, "migration", "1.0.0")!;
    expect(backup.check).toBe("ok");
    expect(existsSync(backup.path.replace(/\.sqlite$/, ".config.json"))).toBe(
      false,
    );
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

  it("that a host stopped in the middle of is no backup, and is cleared a day on", async () => {
    const { dataDir } = await migrated();
    backupDatabase(dataDir, "manual", "1.0.0", new Date("2026-11-01Z"));
    const part = join(
      dataDir,
      "backups",
      "manual-20261102T000000Z-1.0.0.sqlite.part",
    );
    writeFileSync(part, "half a copy");
    utimesSync(part, new Date("2026-11-02Z"), new Date("2026-11-02Z"));
    backupDatabase(dataDir, "manual", "1.0.0", new Date("2026-11-02T12:00Z"));
    expect(existsSync(part)).toBe(true);
    expect(listBackups(dataDir)).toHaveLength(2);
    backupDatabase(dataDir, "manual", "1.0.0", new Date("2026-11-04Z"));
    expect(readdirSync(join(dataDir, "backups")).join()).not.toContain(".part");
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
    return { dataDir, backups, after, kept, store };
  }

  it("are made once a day", async () => {
    const { backups, after, kept } = await daily();
    expect(await backups.look()).toMatchObject({
      reason: "daily",
      check: "ok",
    });
    expect(await after(23)).toBeUndefined();
    expect(await after(1)).toMatchObject({ reason: "daily" });
    expect(kept()).toHaveLength(2);
  });

  it("are not made while they are off", async () => {
    const { backups, kept } = await daily({ "backup.auto": false });
    expect(await backups.look()).toBeUndefined();
    expect(kept()).toEqual([]);
  });

  it("are as many as the setting keeps", async () => {
    const { backups, after, kept } = await daily({ "backup.keepDaily": 3 });
    await backups.look();
    for (const _ of [1, 2, 3, 4]) await after(24);
    expect(kept().map(({ at }) => new Date(at).getUTCDate())).toEqual([
      5, 4, 3,
    ]);
  });

  it("over the size limit lose the oldest, and the newest stays", async () => {
    const { dataDir, backups, after, kept } = await daily({
      "backup.maxBytes": 1,
    });
    backupDatabase(dataDir, "migration", "1.0.0");
    await backups.look();
    const newest = await after(24);
    expect(kept()).toEqual([newest]);
    expect(
      listBackups(dataDir).filter(({ reason }) => reason === "migration"),
    ).toHaveLength(1);
  });

  it("a copy whose file changed is found when it is read again, a week on", async () => {
    const { dataDir, backups, after } = await daily();
    const made = (await backups.look())!;
    appendFileSync(made.path, "x");
    await after(6 * 24);
    expect(listBackups(dataDir).at(-1)).toMatchObject({ check: "ok" });
    await after(24);
    expect(listBackups(dataDir).at(-1)).toMatchObject({
      name: made.name,
      check: "the file changed after the backup was made",
    });
  });

  it("a copy an older host made is checked as a database", async () => {
    const { dataDir, backups } = await daily({ "backup.auto": false });
    const old = backupDatabase(dataDir, "upgrade", "0.9.0")!;
    renameSync(old.path.replace(/\.sqlite$/, ".json"), `${old.path}.gone`);
    writeFileSync(old.path, "not a database at all, sixteen+");
    await backups.look();
    expect(listBackups(dataDir)[0]!.check).toMatch(/not a database/);
  });

  it("that fail are remembered with the reason, until one is made", async () => {
    const { dataDir, backups, after, store } = await daily();
    // A file where the directory goes: nothing can be listed or written there.
    writeFileSync(join(dataDir, "backups"), "");
    expect(await backups.look()).toBeUndefined();
    expect(backupFailure(store)).toMatchObject({
      at: Date.UTC(2026, 11, 1, 9),
      message: expect.stringContaining("backups"),
    });
    renameSync(join(dataDir, "backups"), join(dataDir, "aside"));
    expect(await after(1)).toMatchObject({ reason: "daily" });
    expect(backupFailure(store)).toBeNull();
  });
});

describe("copies to another folder", () => {
  const HOUR = 60 * 60 * 1000;

  /** Daily backups that are also copied to a folder outside the data directory. */
  async function copied(settings: Record<string, unknown> = {}) {
    const { dataDir, db } = await migrated();
    const folder = await tempDir("eta-copies-");
    const store = new SettingStore(db);
    for (const [key, value] of Object.entries(settings)) store.set(key, value);
    setBackupSettings(store, { copyTo: folder }, dataDir);
    let now = Date.UTC(2026, 11, 1, 9);
    const backups = new DailyBackups({
      dataDir,
      settings: store,
      version: "1.0.0",
      timer: false,
      now: () => now,
    });
    /** A look `hours` on, and the copying it started done. */
    const after = async (hours: number) => {
      now += hours * HOUR;
      const made = await backups.look();
      await copyBackups(dataDir, store);
      return made;
    };
    const inFolder = () => readdirSync(folder).sort();
    return { dataDir, folder, store, after, inFolder };
  }

  it("get the daily backups with their manifests, and not the ones made before a change", async () => {
    const { dataDir, after, inFolder } = await copied();
    backupDatabase(dataDir, "migration", "1.0.0");
    const made = (await after(0))!;
    expect(inFolder()).toEqual([
      made.name.replace(/sqlite$/, "json"),
      made.name,
    ]);
  });

  it("filters an older host's config on the way out, leaving its backup alone", async () => {
    const { dataDir, folder, store } = await copied();
    const backup = backupDatabase(dataDir, "manual", "0.9.0")!;
    const name = backup.name.replace(/\.sqlite$/, ".config.json");
    const local = join(dataDir, "backups", name);
    const original = '{"providers":[{"id":"old","apiKey":"fake"}]}';
    writeFileSync(local, original);
    await copyBackups(dataDir, store);
    expect(JSON.parse(readFileSync(join(folder, name), "utf8"))).toEqual({
      providers: [{ id: "old" }],
    });
    expect(readFileSync(local, "utf8")).toBe(original);
  });

  it("still copies the database and manifest if the old config cannot be parsed", async () => {
    const { dataDir, folder, store } = await copied();
    const { name, path } = backupDatabase(dataDir, "daily", "0.9.0")!;
    writeFileSync(
      path.replace(/\.sqlite$/, ".config.json"),
      '{"apiKey":"fake",',
    );
    await copyBackups(dataDir, store);
    expect(backupFailure(store, "copy")).toBeNull();
    expect(readdirSync(folder).sort()).toEqual([
      name.replace(/sqlite$/, "json"),
      name,
    ]);
  });

  it("lose what this host no longer keeps, and keep what something else put there", async () => {
    const { folder, after, inFolder } = await copied({ "backup.keepDaily": 1 });
    const others = "daily-20261101T090000Z-0.9.0.sqlite";
    writeFileSync(join(folder, others), "another computer's");
    await after(0);
    const newest = (await after(24))!;
    expect(inFolder()).toEqual([
      others,
      newest.name.replace(/sqlite$/, "json"),
      newest.name,
    ]);
  });

  it("fail without failing the backup while the folder is away, and catch up when it is back", async () => {
    const { folder, store, after, inFolder } = await copied();
    renameSync(folder, `${folder}.away`);
    const made = (await after(0))!;
    expect(made).toMatchObject({ reason: "daily", check: "ok" });
    expect(backupFailure(store, "copy")).toMatchObject({
      message: expect.stringContaining("ENOENT"),
    });
    renameSync(`${folder}.away`, folder);
    await after(1);
    expect(inFolder()).toContain(made.name);
    expect(backupFailure(store, "copy")).toBeNull();
  });

  it("go only to a folder that is there, by its full path, outside the data directory", async () => {
    const { dataDir, db } = await migrated();
    const store = new SettingStore(db);
    const to = (copyTo: string) => () =>
      setBackupSettings(store, { copyTo }, dataDir);
    expect(to(join(dataDir, "backups"))).toThrow(/inside the data directory/);
    expect(to("copies")).toThrow(/not a full path/);
    expect(to(join(dataDir, "..", "nowhere-at-all"))).toThrow(/ENOENT/);
  });
});

describe("restoring", () => {
  /** A database that says `then`, backed up, and then says `now`. */
  async function changed() {
    const dataDir = await tempDir("eta-restore-");
    const db = openDatabase(databasePath(dataDir));
    applyMigrations(db, loadMigrations());
    db.exec("CREATE TABLE said (value TEXT); INSERT INTO said VALUES ('then')");
    db.close();
    const backup = backupDatabase(dataDir, "daily", "1.0.0")!;
    const again = openDatabase(databasePath(dataDir));
    again.exec("UPDATE said SET value = 'now'");
    again.close();
    return { dataDir, backup };
  }

  const said = (path: string): unknown => {
    const db = new Database(path, { readonly: true });
    try {
      return db.query<{ value: string }, []>("SELECT value FROM said").get()
        ?.value;
    } finally {
      db.close();
    }
  };

  const build = { version: "1.0.0", migrations: loadMigrations() };

  it("puts the backup back and keeps what was there as a backup", async () => {
    const { dataDir, backup } = await changed();
    const done = restoreBackup(dataDir, backup.name, build);
    expect(said(databasePath(dataDir))).toBe("then");
    expect(done.kept).toMatchObject({ reason: "restore" });
    expect(said(done.kept!.path)).toBe("now");
    expect(done).toMatchObject({ keyChanged: false, ahead: false });
  });

  it("moves a database that cannot be read aside instead", async () => {
    const { dataDir, backup } = await changed();
    writeFileSync(databasePath(dataDir), "not a database at all, sixteen+");
    const done = restoreBackup(dataDir, backup.name, build);
    expect(done.kept).toBeUndefined();
    expect(readFileSync(done.broken!, "utf8")).toBe(
      "not a database at all, sixteen+",
    );
    expect(said(databasePath(dataDir))).toBe("then");
  });

  it("refuses a backup whose file changed since it was made", async () => {
    const { dataDir, backup } = await changed();
    appendFileSync(backup.path, "x");
    expect(() => restoreBackup(dataDir, backup.name, build)).toThrow(
      /the file changed after the backup was made/,
    );
    expect(said(databasePath(dataDir))).toBe("now");
  });

  it("says when the backup was sealed under another key", async () => {
    const { dataDir } = await changed();
    writeFileSync(join(dataDir, "secret.key"), Buffer.alloc(32, 1));
    const sealed = backupDatabase(dataDir, "daily", "1.0.0")!;
    writeFileSync(join(dataDir, "secret.key"), Buffer.alloc(32, 2));
    expect(restoreBackup(dataDir, sealed.name, build).keyChanged).toBe(true);
  });

  it("says so when the data directory has no key, as on another computer", async () => {
    const { dataDir } = await changed();
    writeFileSync(join(dataDir, "secret.key"), Buffer.alloc(32, 1));
    const sealed = backupDatabase(dataDir, "daily", "1.0.0")!;
    rmSync(join(dataDir, "secret.key"));
    expect(restoreBackup(dataDir, sealed.name, build).keyChanged).toBe(true);
  });

  it("says when the backup is ahead of this build", async () => {
    const { dataDir, backup } = await changed();
    expect(
      restoreBackup(dataDir, backup.name, { ...build, migrations: [] }).ahead,
    ).toBe(true);
  });

  describe("from the command line", () => {
    const quiet = () => {
      const lines: string[] = [];
      vi.spyOn(console, "log").mockImplementation((line: string) => {
        lines.push(line);
      });
      vi.spyOn(console, "error").mockImplementation((line: string) => {
        lines.push(line);
      });
      return lines;
    };
    afterEach(() => {
      vi.restoreAllMocks();
    });
    const none = () => Promise.resolve(undefined);

    it("lists the backups", async () => {
      const { dataDir, backup } = await changed();
      const lines = quiet();
      expect(await restoreCommand(["--json"], { dataDir, running: none })).toBe(
        0,
      );
      expect(JSON.parse(lines[0]!)).toMatchObject({
        backups: [{ name: backup.name }],
        resets: [],
      });
    });

    it("only says what it would do without --yes", async () => {
      const { dataDir, backup } = await changed();
      const lines = quiet();
      expect(
        await restoreCommand([backup.name], { dataDir, running: none }),
      ).toBe(1);
      expect(lines.join("\n")).toContain("Run again with --yes");
      expect(said(databasePath(dataDir))).toBe("now");
    });

    it("leaves the database alone while a host runs on it", async () => {
      const { dataDir, backup } = await changed();
      const lines = quiet();
      expect(
        await restoreCommand([backup.name, "--yes"], {
          dataDir,
          running: () => Promise.resolve({}),
        }),
      ).toBe(1);
      expect(lines.join("\n")).toContain("stop it first");
      expect(said(databasePath(dataDir))).toBe("now");
    });

    it("restores, and the log says so", async () => {
      const { dataDir, backup } = await changed();
      quiet();
      expect(
        await restoreCommand([backup.name, "--yes"], {
          dataDir,
          running: none,
        }),
      ).toBe(0);
      expect(said(databasePath(dataDir))).toBe("then");
      const log = openDiagnostics(dataDir);
      expect(log.logs({ search: "restored" }).entries).toMatchObject([
        { level: "warn", attributes: { backup: backup.name } },
      ]);
      log.close();
    });
  });
});
