/**
 * Minimal db test for xmas runtime - bypasses harness/node:vm dependency.
 */
import type { Database } from "xmas:sqlite";
import { mkdirSync, mkdtempSync } from "node:fs";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "xmas:test";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";

const open: Database[] = [];
const temps: string[] = [];

afterEach(() => {
  for (const db of open.splice(0)) db.close();
  for (const dir of temps.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "eta-db-"));
  temps.push(dir);
  return dir;
}

function database(): Database {
  const db = openDatabase(databasePath(join(tempDir(), "nested")));
  open.push(db);
  return db;
}

describe("openDatabase", () => {
  it("makes the data directory and opens the file", () => {
    const db = database();
    expect(db.filename).toMatch(/eta\.sqlite$/);
  });
});

describe("migration runner", () => {
  it("runs no migrations on an empty list", () => {
    const db = database();
    applyMigrations(db, []);
    const count = db
      .prepare("SELECT COUNT(*) as n FROM eta_migrations")
      .get() as { n: number };
    expect(count.n).toBe(0);
  });

  it("runs and records a migration", () => {
    const db = database();
    applyMigrations(db, [
      { id: "0001-first", sql: "CREATE TABLE test (id INTEGER);" },
    ]);
    const applied = db.prepare("SELECT id FROM eta_migrations").all() as {
      id: string;
    }[];
    expect(applied).toEqual([{ id: "0001-first" }]);
  });
});
