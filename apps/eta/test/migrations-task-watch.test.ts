/**
 * 0073: the `task_watch` table (#1285), with at most one active watch per task and the scan the
 * scheduler makes, on a database that already holds tasks.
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

const NEWEST = "0073-task-watch";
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

const task = (db: Database, id: string) => {
  const now = Date.now();
  db.query(
    "INSERT INTO task (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
  ).run(id, id, now, now);
};

const watch = (
  db: Database,
  id: string,
  taskId: string,
  status = "active",
  nextCheckAt = 0,
) => {
  const now = Date.now();
  db.query(
    `INSERT INTO task_watch
       (id, task_id, mode, status, summary, spec_json, current_state, next_check_at, expires_at,
        created_at, updated_at, finished_at)
     VALUES (?, ?, 'declarative', ?, 'CI', '{}', 'pending', ?, ?, ?, ?, ?)`,
  ).run(
    id,
    taskId,
    status,
    nextCheckAt,
    now + 60_000,
    now,
    now,
    status === "active" ? null : now,
  );
};

describe("0073 task watch", () => {
  it("is the newest migration, applied once", async () => {
    const db = await database();
    expect(applyMigrations(db, ALL).at(-1)).toBe(NEWEST);
    expect(applyMigrations(db, ALL)).toEqual([]);
  });

  it("applies over a database that holds tasks, which keep their rows", async () => {
    const db = await database();
    applyMigrations(db, BEFORE);
    task(db, "old");
    expect(applyMigrations(db, ALL)).toEqual([NEWEST]);
    expect(db.query("SELECT id FROM task").all()).toEqual([{ id: "old" }]);
    watch(db, "w1", "old");
    expect(
      db.query("SELECT status, vars_json, history_json FROM task_watch").get(),
    ).toEqual({ status: "active", vars_json: "{}", history_json: "[]" });
  });

  it("allows one active watch per task, and any number that ended", async () => {
    const db = await database();
    applyMigrations(db, ALL);
    task(db, "t");
    task(db, "u");
    watch(db, "w1", "t");
    expect(() => watch(db, "w2", "t")).toThrow(/UNIQUE/);
    watch(db, "w3", "t", "woken");
    watch(db, "w4", "t", "cancelled");
    watch(db, "w5", "u");
    expect(
      db
        .query("SELECT COUNT(*) AS n FROM task_watch WHERE task_id = 't'")
        .get(),
    ).toEqual({ n: 3 });
  });

  it("refuses an unknown mode or status, and an end without a finish time", async () => {
    const db = await database();
    applyMigrations(db, ALL);
    task(db, "t");
    expect(() => watch(db, "w1", "t", "sleeping")).toThrow(/CHECK/);
    const now = Date.now();
    expect(() =>
      db
        .query(
          `INSERT INTO task_watch (id, task_id, mode, summary, spec_json, current_state, next_check_at,
           expires_at, created_at, updated_at) VALUES ('w2', 't', 'shell', 's', '{}', 'a', 0, 0, ?, ?)`,
        )
        .run(now, now),
    ).toThrow(/CHECK/);
    expect(() =>
      db
        .query(
          `INSERT INTO task_watch (id, task_id, mode, status, summary, spec_json, current_state,
           next_check_at, expires_at, created_at, updated_at)
         VALUES ('w3', 't', 'esm', 'woken', 's', '{}', 'a', 0, 0, ?, ?)`,
        )
        .run(now, now),
    ).toThrow(/CHECK/);
  });

  it("goes with its task", async () => {
    const db = await database();
    applyMigrations(db, ALL);
    task(db, "t");
    watch(db, "w1", "t");
    db.query("DELETE FROM task WHERE id = 't'").run();
    expect(db.query("SELECT COUNT(*) AS n FROM task_watch").get()).toEqual({
      n: 0,
    });
  });

  it("scans the due active watches by the due index", async () => {
    const db = await database();
    applyMigrations(db, ALL);
    const plan = db
      .query<{ detail: string }, []>(
        `EXPLAIN QUERY PLAN SELECT id FROM task_watch
          WHERE status = 'active' AND next_check_at <= 0`,
      )
      .all()
      .map((row) => row.detail)
      .join("\n");
    expect(plan).toMatch(/task_watch_due/);
  });
});
