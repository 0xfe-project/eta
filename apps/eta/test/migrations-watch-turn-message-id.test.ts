/**
 * 0087: add `turn_message_id` column on `task_watch` so conversation-owned external watches
 * bind to the originating agent reply message while keeping historical rows intact (`NULL`).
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

const NEWEST = "0087-watch-turn-message-id";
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

describe("0087 watch turn_message_id", () => {
  it("preserves existing watches with NULL turn_message_id and stores turn_message_id for new watches", async () => {
    const db = await database();
    applyMigrations(db, BEFORE);
    const now = Date.now();
    db.query(
      `INSERT INTO task_watch
         (id, owner_kind, owner_id, task_id, agent_id, notify_on_timeout, mode, status,
          summary, handoff, spec_json, current_state, next_check_at, expires_at, created_at, updated_at)
       VALUES ('wc-legacy', 'conversation', 'c1', NULL, 'a1', 0, 'timer', 'active',
               'legacy timer', '', '{"mode":"timer"}', 'waiting', 50, 50, ?, ?)`,
    ).run(now, now);

    expect(applyMigrations(db, ALL)).toEqual([NEWEST]);

    expect(
      db
        .query("SELECT id, turn_message_id FROM task_watch WHERE id = ?")
        .get("wc-legacy"),
    ).toEqual({ id: "wc-legacy", turn_message_id: null });

    db.query(
      `INSERT INTO task_watch
         (id, owner_kind, owner_id, task_id, agent_id, turn_message_id, notify_on_timeout, mode, status,
          summary, handoff, spec_json, current_state, next_check_at, expires_at, created_at, updated_at)
       VALUES ('wc-bound', 'conversation', 'c1', NULL, 'a1', 'msg-reply-1', 0, 'timer', 'active',
               'bound timer', '', '{"mode":"timer"}', 'waiting', 50, 50, ?, ?)`,
    ).run(now, now);

    expect(
      db
        .query("SELECT id, turn_message_id FROM task_watch WHERE id = ?")
        .get("wc-bound"),
    ).toEqual({ id: "wc-bound", turn_message_id: "msg-reply-1" });

    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
