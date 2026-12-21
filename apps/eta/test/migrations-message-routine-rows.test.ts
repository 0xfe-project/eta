/**
 * 0085: widen `message.kind` CHECK constraint to allow `routine_draft` and `routine_card` (#1216,
 * Automations PR 6/6) while preserving all existing rows, foreign keys, and indexes, and adding
 * the `message_routine_card` partial index.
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

const NEWEST = "0085-message-routine-rows";
const ALL = loadMigrations().filter((migration) => migration.id <= NEWEST);
const BEFORE = ALL.filter((migration) => migration.id < NEWEST);

const open: Database[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

async function database(legacyAlterTable: "OFF" | "ON"): Promise<Database> {
  const db = openDatabase(databasePath(join(await tempDir(), "eta.sqlite")));
  db.exec(`PRAGMA legacy_alter_table = ${legacyAlterTable}`);
  open.push(db);
  return db;
}

describe("0085 message routine rows", () => {
  for (const mode of ["OFF", "ON"] as const) {
    it(`widens message.kind CHECK and preserves rows/indexes with legacy_alter_table = ${mode}`, async () => {
      const db = await database(mode);
      applyMigrations(db, BEFORE);
      const now = Date.now();
      db.query(
        "INSERT INTO machine (id, kind, name, created_at) VALUES ('m1', 'primary', 'here', ?)",
      ).run(now);
      db.query(
        "INSERT INTO project (id, machine_id, path, name, created_at, updated_at) VALUES ('p1', 'm1', '/p1', 'p1', ?, ?)",
      ).run(now, now);
      db.query(
        "INSERT INTO conversation (id, project_id, kind, name, created_at, updated_at) VALUES ('c1', 'p1', 'group', 'Ops', ?, ?)",
      ).run(now, now);
      db.query(
        `INSERT INTO message
           (id, conversation_id, seq, kind, author, status, revision, text, data, created_at, updated_at)
         VALUES
           ('m1', 'c1', 1, 'message', 'user', 'done', 1, 'hello', '{}', ?, ?),
           ('m2', 'c1', 2, 'task_draft', 'agent', 'done', 1, 'Draft', '{"title":"T1"}', ?, ?),
           ('m3', 'c1', 3, 'system', 'system', 'done', 1, 'notice', '{"event":"routine_report"}', ?, ?)`,
      ).run(now, now, now, now, now, now);

      expect(applyMigrations(db, ALL)).toEqual([NEWEST]);

      expect(
        db.query("SELECT id, kind, seq FROM message ORDER BY rowid").all(),
      ).toEqual([
        { id: "m1", kind: "message", seq: 1 },
        { id: "m2", kind: "task_draft", seq: 2 },
        { id: "m3", kind: "system", seq: 3 },
      ]);

      // New kinds accepted
      db.query(
        `INSERT INTO message
           (id, conversation_id, seq, kind, author, status, revision, text, data, created_at, updated_at)
         VALUES
           ('m4', 'c1', 4, 'routine_draft', 'agent', 'done', 1, 'Auto', '{"name":"Digest"}', ?, ?),
           ('m5', 'c1', 5, 'routine_card', 'agent', 'done', 1, 'Auto', '{"routineId":"r1","name":"Digest"}', ?, ?)`,
      ).run(now, now, now, now);

      // Unknown kind rejected by CHECK constraint
      expect(() =>
        db
          .query(
            `INSERT INTO message
               (id, conversation_id, seq, kind, author, status, revision, text, data, created_at, updated_at)
             VALUES ('mbad', 'c1', 6, 'unknown_kind', 'agent', 'done', 1, 'x', '{}', ?, ?)`,
          )
          .run(now, now),
      ).toThrow(/CHECK/);

      const indexes = db
        .query<{ name: string }, []>(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'message' AND name LIKE 'message_%' ORDER BY name",
        )
        .all()
        .map((row) => row.name);
      expect(indexes).toEqual([
        "message_active",
        "message_root",
        "message_routine_card",
        "message_task_card",
      ]);

      const plan = db
        .query<{ detail: string }, []>(
          "EXPLAIN QUERY PLAN SELECT id FROM message WHERE kind = 'routine_card' AND json_extract(data, '$.routineId') = 'r1'",
        )
        .all()
        .map((row) => row.detail)
        .join("\n");
      expect(plan).toMatch(/message_routine_card/);

      expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    });
  }
});
