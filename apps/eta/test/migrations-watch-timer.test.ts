/**
 * 0084: allow `mode = 'timer'` on `task_watch` (#1213, Automations PR 5/6) while preserving all
 * existing rows, CHECK constraints, and all 6 indexes.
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

const NEWEST = "0084-watch-timer-mode";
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

describe("0084 watch timer mode", () => {
  it("migrates existing task and conversation watches and enables mode='timer' with all indexes intact", async () => {
    const db = await database();
    applyMigrations(db, BEFORE);
    const now = Date.now();
    db.query(
      "INSERT INTO task (id, title, created_at, updated_at) VALUES ('t1', 't1', ?, ?)",
    ).run(now, now);
    db.query(
      `INSERT INTO task_watch
         (id, owner_kind, owner_id, task_id, agent_id, notify_on_timeout, mode, status,
          summary, handoff, spec_json, current_state, next_check_at, expires_at, created_at, updated_at)
       VALUES ('wt1', 'task', 't1', 't1', NULL, 1, 'declarative', 'active',
               'CI', 'go', '{}', 'pending', 10, 100, ?, ?)`,
    ).run(now, now);
    db.query(
      `INSERT INTO task_watch
         (id, owner_kind, owner_id, task_id, agent_id, dedupe_key, notify_on_timeout, mode, status,
          summary, handoff, spec_json, current_state, next_check_at, expires_at, created_at, updated_at)
       VALUES ('wc1', 'conversation', 'c1', NULL, 'a1', 'pr:1', 0, 'event', 'active',
               'reply', '', '{}', 'waiting', 20, 200, ?, ?)`,
    ).run(now, now);

    expect(applyMigrations(db, ALL)).toEqual([NEWEST]);

    expect(
      db
        .query(
          "SELECT id, mode, owner_kind, status FROM task_watch ORDER BY rowid",
        )
        .all(),
    ).toEqual([
      { id: "wt1", mode: "declarative", owner_kind: "task", status: "active" },
      {
        id: "wc1",
        mode: "event",
        owner_kind: "conversation",
        status: "active",
      },
    ]);

    // Timer mode is accepted for conversation watches.
    db.query(
      `INSERT INTO task_watch
         (id, owner_kind, owner_id, task_id, agent_id, notify_on_timeout, mode, status,
          summary, handoff, spec_json, current_state, next_check_at, expires_at, created_at, updated_at)
       VALUES ('wtimer1', 'conversation', 'c1', NULL, 'a1', 0, 'timer', 'active',
               'check staging', 'ping', '{"mode":"timer"}', 'waiting', 50, 50, ?, ?)`,
    ).run(now, now);

    // Unknown mode is still rejected by CHECK constraint.
    expect(() =>
      db
        .query(
          `INSERT INTO task_watch
             (id, owner_kind, owner_id, task_id, agent_id, notify_on_timeout, mode, status,
              summary, handoff, spec_json, current_state, next_check_at, expires_at, created_at, updated_at)
           VALUES ('wbad', 'conversation', 'c1', NULL, 'a1', 0, 'cron', 'active',
                   'bad', '', '{}', 'waiting', 50, 50, ?, ?)`,
        )
        .run(now, now),
    ).toThrow(/CHECK/);

    const indexes = db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'task_watch' AND name LIKE 'task_watch_%' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
    expect(indexes).toEqual([
      "task_watch_agent_active",
      "task_watch_dedupe_active",
      "task_watch_due",
      "task_watch_one_active",
      "task_watch_owner",
      "task_watch_task",
    ]);

    const plan = db
      .query<{ detail: string }, []>(
        "EXPLAIN QUERY PLAN SELECT id FROM task_watch WHERE status = 'active' AND next_check_at <= 0",
      )
      .all()
      .map((row) => row.detail)
      .join("\n");
    expect(plan).toMatch(/task_watch_due/);

    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
