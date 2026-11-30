/**
 * Minimal sqlite test for xmas runtime - no dependencies on resources, harness, or node:vm.
 * Tests that xmas:sqlite alias works and basic Database operations function.
 */
import { Database } from "xmas:sqlite";
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "xmas:test";

const dbs: Database[] = [];
const temps: string[] = [];

afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
  for (const dir of temps.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

function tempDb(): Database {
  const dir = join(
    tmpdir(),
    `xmas-sqlite-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  mkdirSync(dir, { recursive: true });
  temps.push(dir);
  const db = new Database(join(dir, "test.db"));
  dbs.push(db);
  return db;
}

describe("xmas:sqlite basic", () => {
  it("opens a database", () => {
    const db = tempDb();
    expect(db.filename).toMatch(/test\.db$/);
  });

  it("creates a table and inserts rows", () => {
    const db = tempDb();
    db.exec("CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)");
    db.run("INSERT INTO users (name) VALUES (?)", ["Alice"]);
    db.run("INSERT INTO users (name) VALUES (?)", ["Bob"]);

    const count = db.prepare("SELECT COUNT(*) as n FROM users").get() as {
      n: number;
    };
    expect(count.n).toBe(2);
  });

  it("queries with prepare/all", () => {
    const db = tempDb();
    db.exec("CREATE TABLE items (id INTEGER, label TEXT)");
    const stmt = db.prepare("INSERT INTO items VALUES (?, ?)");
    stmt.run(1, "first");
    stmt.run(2, "second");

    const rows = db.query("SELECT * FROM items ORDER BY id").all();
    expect(rows).toEqual([
      { id: 1, label: "first" },
      { id: 2, label: "second" },
    ]);
  });

  it("handles transactions", () => {
    const db = tempDb();
    db.exec("CREATE TABLE log (msg TEXT)");

    const trans = db.transaction((msg: string) => {
      db.run("INSERT INTO log VALUES (?)", [msg]);
    });

    trans("hello");
    trans("world");

    const all = db.query("SELECT * FROM log").all();
    expect(all.length).toBe(2);
  });

  it("supports bigint with safeIntegers", () => {
    const db = new Database(":memory:", { safeIntegers: true });
    dbs.push(db);
    db.exec("CREATE TABLE nums (val INTEGER)");
    db.run("INSERT INTO nums VALUES (?)", [9007199254740992n]);

    const row = db.query("SELECT val FROM nums").get() as { val: bigint };
    expect(typeof row.val).toBe("bigint");
    expect(row.val).toBe(9007199254740992n);
  });
});
