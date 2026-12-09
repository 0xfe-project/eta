/** A start that stops at the database says which kind of trouble it is, and how to get out. */
import type { ChildProcess } from "node:child_process";
import { Buffer } from "node:buffer";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  closeSync,
  existsSync,
  openSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { DATABASE_EXIT } from "../src/database-failure";
import { databasePath, openDatabase } from "../src/db";
import { claimHostProfile } from "../src/host-profile";
import { SettingStore } from "../src/settings/store";
import { tempDir, testHost } from "./support/host";

const DAY = 24 * 60 * 60 * 1000;
const LAST = "0072-usage-sources";

/** A data directory whose database a host has migrated, and that no host holds now. */
async function migrated(): Promise<string> {
  const dataDir = await tempDir("eta-db-");
  await (await testHost({ dataDir })).close();
  return dataDir;
}

/** Writes over a page of a table the host never reads, so the database opens and migrates. */
function damage(dataDir: string): void {
  const db = openDatabase(databasePath(dataDir));
  db.exec(
    "CREATE TABLE filler (id INTEGER PRIMARY KEY, v TEXT); CREATE INDEX filler_v ON filler (v);",
  );
  const insert = db.prepare("INSERT INTO filler (v) VALUES (?)");
  for (let i = 0; i < 2000; i++) insert.run(`value ${i} ${"x".repeat(50)}`);
  // A statement left open keeps the file open past `close()`, and Windows will not delete it.
  insert.finalize();
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  const size = statSync(databasePath(dataDir)).size;
  const file = openSync(databasePath(dataDir), "r+");
  writeSync(file, Buffer.alloc(200, 0xab), 0, 200, size - 4 * 4096 + 1000);
  closeSync(file);
}

function setCheckedAt(dataDir: string, at: number): void {
  const db = openDatabase(databasePath(dataDir));
  new SettingStore(db).set("database.checkedAt", at);
  db.close();
}

describe("a start", () => {
  it("on a file that is not a database stops as notadb", async () => {
    const dataDir = await tempDir("eta-db-");
    writeFileSync(databasePath(dataDir), "not a database at all, sixteen+");
    await expect(testHost({ dataDir })).rejects.toMatchObject({
      name: "DatabaseFailure",
      kind: "notadb",
    });
  });

  it("whose migration fails names it, and the copy made before it", async () => {
    const dataDir = await migrated();
    const db = openDatabase(databasePath(dataDir));
    db.query("DELETE FROM eta_migrations WHERE id = ?").run(LAST);
    db.close();
    const failure = await testHost({ dataDir }).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ kind: "migration", migration: LAST });
    expect(existsSync((failure as { backup: string }).backup)).toBe(true);
  });

  it("after a host that did not stop normally finds a damaged database", async () => {
    const dataDir = await migrated();
    damage(dataDir);
    await expect(
      testHost({ dataDir, checkDatabase: true }),
    ).rejects.toMatchObject({ kind: "corrupt" });
  });

  it("checks once a week otherwise, and notes when it did", async () => {
    const dataDir = await migrated();
    damage(dataDir);
    setCheckedAt(dataDir, Date.now() - DAY);
    await (await testHost({ dataDir })).close();
    setCheckedAt(dataDir, Date.now() - 8 * DAY);
    await expect(testHost({ dataDir })).rejects.toMatchObject({
      kind: "corrupt",
    });
  });

  it("that passes its check notes when", async () => {
    const dataDir = await migrated();
    const before = Date.now();
    await (await testHost({ dataDir, checkDatabase: true })).close();
    const db = openDatabase(databasePath(dataDir));
    expect(
      new SettingStore(db).get("database.checkedAt"),
    ).toBeGreaterThanOrEqual(before);
    db.close();
  });
});

const children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) child.kill("SIGKILL");
});

// A copied recovery command must find this instance without its launch environment.
it.skipIf(process.platform === "win32")(
  "the host process ends with its status and the line for the app",
  async () => {
    const home = await tempDir("eta-db-home-");
    const profile = join(home, "profile");
    claimHostProfile(profile);
    writeFileSync(join(profile, "eta.sqlite"), "not a database at all, x");
    const child = spawn(
      process.execPath,
      [
        fileURLToPath(new URL("../src/main.ts", import.meta.url)),
        "--port",
        "0",
        "--no-llm",
        "--no-web",
      ],
      {
        stdio: ["ignore", "ignore", "pipe"],
        env: {
          ...process.env,
          HOME: home,
          ETA_DATA_DIR: profile,
          ETA_TOKEN: "",
        },
      },
    );
    children.push(child);
    let stderr = "";
    child.stderr.on("data", (chunk: unknown) => (stderr += String(chunk)));
    // Once its pipes are read to the end: an exit can come before the last of stderr has.
    const [code] = (await once(child, "close")) as [number | null];
    expect(code).toBe(DATABASE_EXIT);
    const lines = stderr.trim().split("\n");
    const said = JSON.parse(lines.at(-1)!) as { argv: string[] };
    expect(said).toMatchObject({ failure: "database", kind: "notadb" });
    expect(lines.at(-2)).toContain(`--data-dir ${profile}`);
    // The words it gave run its own restore, as the desktop app does with them.
    const [program, ...words] = said.argv;
    const listed = spawnSync(program!, [...words, "restore", "--json"], {
      encoding: "utf8",
      env: { ...process.env, HOME: home, ETA_TOKEN: "" },
    });
    expect(listed.status).toBe(0);
    expect(JSON.parse(listed.stdout)).toEqual({ backups: [], resets: [] });
    expect(words.slice(-2)).toEqual(["--data-dir", profile]);
  },
  60_000,
);
