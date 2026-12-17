/**
 * 0078: generalize `task_watch` to host-level owners (`owner_kind`, `owner_id`, `agent_id`,
 * `dedupe_key`, `notify_on_timeout`) while preserving 100% compatibility with existing task rows.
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

const NEWEST = "0078-watch-owners";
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

describe("0078 watch owners", () => {
  it("migrates existing task_watch rows cleanly with owner_kind='task' and notify_on_timeout=1", async () => {
    const db = await database();
    applyMigrations(db, BEFORE);
    const now = Date.now();
    db.query(
      "INSERT INTO task (id, title, created_at, updated_at) VALUES ('t1', 't1', ?, ?)",
    ).run(now, now);
    db.query(
      `INSERT INTO task_watch
         (id, task_id, mode, status, summary, handoff, spec_json, current_state,
          next_check_at, expires_at, created_at, updated_at, finished_at)
       VALUES ('w1', 't1', 'declarative', 'active', 'CI', 'go', '{}', 'pending', 10, 100, ?, ?, NULL)`,
    ).run(now, now);

    expect(applyMigrations(db, ALL)).toEqual([NEWEST]);

    expect(
      db.query("SELECT * FROM task_watch WHERE id = 'w1'").get(),
    ).toMatchObject({
      id: "w1",
      owner_kind: "task",
      owner_id: "t1",
      task_id: "t1",
      agent_id: null,
      dedupe_key: null,
      notify_on_timeout: 1,
      status: "active",
    });
  });

  it("enforces owner/task/agent CHECK constraints and partial unique dedupe index", async () => {
    const db = await database();
    applyMigrations(db, ALL);
    const now = Date.now();
    db.query(
      "INSERT INTO task (id, title, created_at, updated_at) VALUES ('t1', 't1', ?, ?)",
    ).run(now, now);

    // Task watch still rejects second active watch for the same task.
    db.query(
      `INSERT INTO task_watch
         (id, owner_kind, owner_id, task_id, mode, summary, spec_json, current_state,
          next_check_at, expires_at, created_at, updated_at)
       VALUES ('wt1', 'task', 't1', 't1', 'declarative', 'CI', '{}', 'pending', 0, 100, ?, ?)`,
    ).run(now, now);
    expect(() =>
      db
        .query(
          `INSERT INTO task_watch
             (id, owner_kind, owner_id, task_id, mode, summary, spec_json, current_state,
              next_check_at, expires_at, created_at, updated_at)
           VALUES ('wt2', 'task', 't1', 't1', 'declarative', 'CI 2', '{}', 'pending', 0, 100, ?, ?)`,
        )
        .run(now, now),
    ).toThrow(/UNIQUE/);

    // Conversation watch allows task_id=NULL and enforces agent_id NOT NULL.
    expect(() =>
      db
        .query(
          `INSERT INTO task_watch
             (id, owner_kind, owner_id, task_id, agent_id, mode, summary, spec_json, current_state,
              next_check_at, expires_at, created_at, updated_at)
           VALUES ('wc-bad', 'conversation', 'c1', NULL, NULL, 'declarative', 'bad', '{}', 'pending', 0, 100, ?, ?)`,
        )
        .run(now, now),
    ).toThrow(/CHECK/);

    // Conversation watch enforces unique active (owner_kind, owner_id, agent_id, dedupe_key).
    db.query(
      `INSERT INTO task_watch
         (id, owner_kind, owner_id, task_id, agent_id, dedupe_key, notify_on_timeout, mode, summary,
          spec_json, current_state, next_check_at, expires_at, created_at, updated_at)
       VALUES ('wc1', 'conversation', 'c1', NULL, 'a1', 'pr:1', 0, 'declarative', 'PR 1', '{}', 'pending', 0, 100, ?, ?)`,
    ).run(now, now);
    expect(() =>
      db
        .query(
          `INSERT INTO task_watch
             (id, owner_kind, owner_id, task_id, agent_id, dedupe_key, notify_on_timeout, mode, summary,
              spec_json, current_state, next_check_at, expires_at, created_at, updated_at)
           VALUES ('wc2', 'conversation', 'c1', NULL, 'a1', 'pr:1', 0, 'declarative', 'PR 1 dup', '{}', 'pending', 0, 100, ?, ?)`,
        )
        .run(now, now),
    ).toThrow(/UNIQUE/);

    // Another agent in the same conversation can use the same dedupe_key, and multiple watches with NULL dedupe_key coexist.
    db.query(
      `INSERT INTO task_watch
         (id, owner_kind, owner_id, task_id, agent_id, dedupe_key, notify_on_timeout, mode, summary,
          spec_json, current_state, next_check_at, expires_at, created_at, updated_at)
       VALUES ('wc3', 'conversation', 'c1', NULL, 'a2', 'pr:1', 0, 'declarative', 'PR 1 a2', '{}', 'pending', 0, 100, ?, ?)`,
    ).run(now, now);
    db.query(
      `INSERT INTO task_watch
         (id, owner_kind, owner_id, task_id, agent_id, dedupe_key, notify_on_timeout, mode, summary,
          spec_json, current_state, next_check_at, expires_at, created_at, updated_at)
       VALUES ('wc4', 'conversation', 'c1', NULL, 'a1', NULL, 0, 'declarative', 'no key', '{}', 'pending', 0, 100, ?, ?)`,
    ).run(now, now);

    // Due index still serves the scheduler scan.
    const plan = db
      .query<{ detail: string }, []>(
        "EXPLAIN QUERY PLAN SELECT id FROM task_watch WHERE status = 'active' AND next_check_at <= 0",
      )
      .all()
      .map((row) => row.detail)
      .join("\n");
    expect(plan).toMatch(/task_watch_due/);
  });
});
