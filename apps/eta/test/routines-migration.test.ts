/**
 * 0053: routines are Captain's. The model and the report conversation go, a run can be `skipped`,
 * and whatever a database already held (routines, briefs, runs, feedback) comes through the
 * rebuild with its links intact.
 */
import { describe, expect, it } from "vitest";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";

const all = loadMigrations();
const upTo = (id: string) =>
  all.slice(
    0,
    all.findIndex((m) => m.id === id),
  );
const through = (id: string) =>
  all.slice(0, all.findIndex((m) => m.id === id) + 1);

describe("0053-routines-run-by-captain", () => {
  it("drops model and conversation_id, keeps every row and link, and allows skipped", () => {
    const db = openDatabase(":memory:");
    applyMigrations(db, upTo("0053-routines-run-by-captain"));
    db.exec(
      "INSERT INTO routine (id, name, model, schedule, timezone, enabled, created_at, updated_at) VALUES ('r1', 'Digest', 'p:m', '{\"kind\":\"daily\",\"time\":\"09:00\"}', 'UTC', 1, 1, 2)",
    );
    db.exec(
      "INSERT INTO routine_run (id, routine_id, started_by, status, started_at, finished_at, title, report, handoff) VALUES ('run1', 'r1', 'schedule', 'sent', 3, 4, 'T', '# T', 'note to self')",
    );
    db.exec(
      "INSERT INTO routine_feedback (id, run_id, text, created_at) VALUES ('f1', 'run1', 'shorter', 5)",
    );
    db.exec(
      "INSERT INTO routine_brief (routine_id, version, text, feedback_id, created_at) VALUES ('r1', 1, 'Do it.', NULL, 1), ('r1', 2, 'Do it shorter.', 'f1', 6)",
    );

    applyMigrations(db, upTo("0083-routine-run-steps"));

    const columns = db
      .query<{ name: string }, []>("PRAGMA table_info(routine)")
      .all()
      .map((c) => c.name);
    expect(columns).not.toContain("model");
    expect(columns).not.toContain("conversation_id");
    expect(db.query("SELECT id, name, enabled FROM routine").all()).toEqual([
      { id: "r1", name: "Digest", enabled: 1 },
    ]);
    expect(
      db.query("SELECT id, status, handoff FROM routine_run").all(),
    ).toEqual([{ id: "run1", status: "sent", handoff: "note to self" }]);
    expect(
      db
        .query(
          "SELECT version, feedback_id FROM routine_brief ORDER BY version",
        )
        .all(),
    ).toEqual([
      { version: 1, feedback_id: null },
      { version: 2, feedback_id: "f1" },
    ]);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);

    // A skipped run is a row like any other; the one-running index still holds.
    db.exec(
      "INSERT INTO routine_run (id, routine_id, started_by, status, started_at, finished_at, error) VALUES ('run2', 'r1', 'schedule', 'skipped', 7, 7, 'Captain is off')",
    );
    db.exec(
      "INSERT INTO routine_run (id, routine_id, started_by, status, started_at) VALUES ('run3', 'r1', 'user', 'running', 8)",
    );
    expect(() =>
      db.exec(
        "INSERT INTO routine_run (id, routine_id, started_by, status, started_at) VALUES ('run4', 'r1', 'user', 'running', 9)",
      ),
    ).toThrow();
    expect(() =>
      db.exec(
        "INSERT INTO routine_run (id, routine_id, started_by, status, started_at) VALUES ('run5', 'r1', 'user', 'bogus', 9)",
      ),
    ).toThrow();

    // The references point at the new tables: deleting the routine takes everything with it.
    db.exec("DELETE FROM routine WHERE id = 'r1'");
    for (const table of ["routine_run", "routine_feedback", "routine_brief"])
      expect(db.query(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({
        n: 0,
      });
  });
});

describe("0067-routine-triggers", () => {
  // macOS's system SQLite renames with the legacy behaviour, which leaves other tables'
  // references to the old name as they were: the rebuild has to hold either way.
  it.each(["OFF", "ON"])(
    "allows nullable routine.schedule, started_by='trigger', and cascades trigger/event tables (legacy_alter_table %s)",
    (legacy) => {
      const db = openDatabase(":memory:");
      db.exec(`PRAGMA legacy_alter_table = ${legacy}`);
      applyMigrations(db, upTo("0067-routine-triggers"));

      // Existing scheduled routine and its run/brief/feedback survive rebuild intact.
      db.exec(
        "INSERT INTO routine (id, name, schedule, timezone, enabled, created_at, updated_at) VALUES ('r1', 'Digest', '{\"kind\":\"daily\",\"time\":\"09:00\"}', 'UTC', 1, 1, 2)",
      );
      db.exec(
        "INSERT INTO routine_run (id, routine_id, started_by, status, started_at, finished_at, title, report, handoff) VALUES ('run1', 'r1', 'schedule', 'sent', 3, 4, 'T', '# T', 'note')",
      );
      db.exec(
        "INSERT INTO routine_feedback (id, run_id, text, created_at) VALUES ('f1', 'run1', 'ok', 5)",
      );
      db.exec(
        "INSERT INTO routine_brief (routine_id, version, text, feedback_id, created_at) VALUES ('r1', 1, 'Do it.', NULL, 1)",
      );

      applyMigrations(db, all);

      expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(db.query("SELECT id, name, schedule FROM routine").all()).toEqual([
        {
          id: "r1",
          name: "Digest",
          schedule: '{"kind":"daily","time":"09:00"}',
        },
      ]);
      expect(
        db.query("SELECT id, started_by, status FROM routine_run").all(),
      ).toEqual([{ id: "run1", started_by: "schedule", status: "sent" }]);

      // Trigger-only routine (schedule = NULL) + trigger binding + started_by = 'trigger'.
      db.exec(
        "INSERT INTO routine (id, name, schedule, timezone, enabled, created_at, updated_at) VALUES ('r2', 'Watcher', NULL, 'UTC', 1, 10, 10)",
      );
      db.exec(
        "INSERT INTO routine_brief (routine_id, version, text, feedback_id, created_at) VALUES ('r2', 1, 'Watch.', NULL, 10)",
      );
      db.exec(
        "INSERT INTO routine_trigger (routine_id, provider, source, trigger_slug, account_id, config_json, instance_id, status, created_at, updated_at) VALUES ('r2', 'composio', 'github', 'GITHUB_COMMIT_EVENT', 'ca_1', '{}', 'ti_1', 'active', 10, 10)",
      );
      db.exec(
        "INSERT INTO routine_run (id, routine_id, started_by, status, started_at) VALUES ('run2', 'r2', 'trigger', 'running', 11)",
      );

      // One-at-a-time constraint still holds across started_by = 'trigger'.
      expect(() =>
        db.exec(
          "INSERT INTO routine_run (id, routine_id, started_by, status, started_at) VALUES ('run3', 'r2', 'trigger', 'running', 12)",
        ),
      ).toThrow();

      // Idempotency key UNIQUE(routine_id, event_id) rejects duplicate event for same routine,
      // while allowing the same event_id on another routine.
      db.exec(
        "INSERT INTO routine_trigger_event (id, routine_id, provider, event_id, trigger_slug, occurred_at, received_at, payload_json, state) VALUES ('e1', 'r2', 'composio', 'msg_1', 'GITHUB_COMMIT_EVENT', 11, 11, '{}', 'pending')",
      );
      expect(() =>
        db.exec(
          "INSERT INTO routine_trigger_event (id, routine_id, provider, event_id, trigger_slug, occurred_at, received_at, payload_json, state) VALUES ('e2', 'r2', 'composio', 'msg_1', 'GITHUB_COMMIT_EVENT', 12, 12, '{}', 'pending')",
        ),
      ).toThrow(/UNIQUE/);
      db.exec(
        "INSERT INTO routine_trigger_event (id, routine_id, provider, event_id, trigger_slug, occurred_at, received_at, payload_json, state) VALUES ('e3', 'r1', 'composio', 'msg_1', 'GITHUB_COMMIT_EVENT', 12, 12, '{}', 'pending')",
      );

      // Deleting r2 cascades trigger binding, runs, briefs, and queued events without disturbing r1.
      db.exec("DELETE FROM routine WHERE id = 'r2'");
      expect(
        db
          .query(
            "SELECT COUNT(*) AS n FROM routine_trigger WHERE routine_id = 'r2'",
          )
          .get(),
      ).toEqual({ n: 0 });
      expect(
        db
          .query(
            "SELECT COUNT(*) AS n FROM routine_trigger_event WHERE routine_id = 'r2'",
          )
          .get(),
      ).toEqual({ n: 0 });
      expect(
        db
          .query(
            "SELECT COUNT(*) AS n FROM routine_trigger_event WHERE routine_id = 'r1'",
          )
          .get(),
      ).toEqual({ n: 1 });
    },
  );
});

describe("0080-routine-execution", () => {
  it("adds nullable execution_json column, preserves existing rows, and stores JSON payloads", () => {
    const db = openDatabase(":memory:");
    try {
      applyMigrations(db, upTo("0080-routine-execution"));
      db.exec(
        "INSERT INTO routine (id, name, schedule, timezone, enabled, created_at, updated_at) VALUES ('r1', 'Digest', '{\"kind\":\"daily\",\"time\":\"09:00\"}', 'UTC', 1, 1, 2)",
      );

      applyMigrations(db, all);

      const columns = db
        .query<{ name: string }, []>("PRAGMA table_info(routine)")
        .all()
        .map((c) => c.name);
      expect(columns).toContain("execution_json");
      expect(
        db
          .query("SELECT id, execution_json FROM routine WHERE id = 'r1'")
          .get(),
      ).toEqual({ id: "r1", execution_json: null });

      const scriptJson = JSON.stringify({
        mode: "script",
        script: "export async function run() {}",
        budgets: { maxAiCalls: 5, maxWrites: 10, maxDurationMs: 60000 },
      });
      db.query("UPDATE routine SET execution_json = ? WHERE id = 'r1'").run(
        scriptJson,
      );
      db.query(
        "INSERT INTO routine (id, name, schedule, timezone, enabled, created_at, updated_at, execution_json) VALUES ('r2', 'Scripted', NULL, 'UTC', 1, 3, 3, ?)",
      ).run(scriptJson);

      expect(
        db.query("SELECT id, execution_json FROM routine ORDER BY id").all(),
      ).toEqual([
        { id: "r1", execution_json: scriptJson },
        { id: "r2", execution_json: scriptJson },
      ]);
      expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe("0083-routine-run-steps", () => {
  const seedConversation = (
    db: ReturnType<typeof openDatabase>,
    id = "conv-1",
  ) => {
    db.query(
      "INSERT INTO machine (id, kind, name, created_at) VALUES ('m1', 'primary', 'local', 1)",
    ).run();
    db.query(
      "INSERT INTO project (id, machine_id, path, name, created_at, updated_at) VALUES ('p1', 'm1', '/repo', 'repo', 1, 1)",
    ).run();
    db.query(
      "INSERT INTO conversation (id, project_id, kind, name, created_at, updated_at) VALUES (?, 'p1', 'group', 'Ops', 1, 1)",
    ).run(id);
  };

  it("upgrades an existing 0082 database with null/0 defaults and preserves rows", () => {
    const db = openDatabase(":memory:");
    try {
      applyMigrations(db, upTo("0083-routine-run-steps"));
      db.exec(
        "INSERT INTO routine (id, name, schedule, timezone, enabled, created_at, updated_at) VALUES ('r1', 'Digest', '{\"kind\":\"daily\",\"time\":\"09:00\"}', 'UTC', 1, 1, 2)",
      );
      db.exec(
        "INSERT INTO routine_run (id, routine_id, started_by, status, started_at, finished_at, title, report) VALUES ('run1', 'r1', 'schedule', 'sent', 3, 4, 'T', '# T')",
      );

      expect(applyMigrations(db, through("0083-routine-run-steps"))).toEqual([
        "0083-routine-run-steps",
      ]);

      const routineRow = db
        .query("SELECT id, conversation_id FROM routine WHERE id = 'r1'")
        .get();
      expect(routineRow).toEqual({ id: "r1", conversation_id: null });

      const runRow = db
        .query(
          "SELECT id, gate_reason, token_count FROM routine_run WHERE id = 'run1'",
        )
        .get();
      expect(runRow).toEqual({
        id: "run1",
        gate_reason: null,
        token_count: 0,
      });

      expect(
        db.query("SELECT COUNT(*) AS n FROM routine_run_step").get(),
      ).toEqual({ n: 0 });
      expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("enforces ON DELETE SET NULL on routine.conversation_id, ON DELETE CASCADE on routine_run_step, CHECK constraints, and partial indexes", () => {
    const db = openDatabase(":memory:");
    try {
      applyMigrations(db, all);
      seedConversation(db, "conv-1");

      db.exec(
        "INSERT INTO routine (id, name, conversation_id, schedule, timezone, enabled, created_at, updated_at) VALUES ('r1', 'Scoped', 'conv-1', NULL, 'UTC', 1, 1, 1)",
      );
      db.exec(
        "INSERT INTO routine_run (id, routine_id, started_by, status, started_at) VALUES ('run1', 'r1', 'user', 'running', 10)",
      );
      db.exec(
        "INSERT INTO routine_run (id, routine_id, started_by, status, started_at) VALUES ('run2', 'r1', 'schedule', 'sent', 20)",
      );
      db.exec(
        "INSERT INTO routine_run_step (run_id, step_index, step_id, kind, title, status, started_at, session_id) VALUES ('run1', 0, 's0', 'code', 'Check', 'completed', 10, NULL)",
      );
      db.exec(
        "INSERT INTO routine_run_step (run_id, step_index, step_id, kind, title, status, started_at, session_id) VALUES ('run1', 1, 's1', 'agent', 'Inspect', 'running', 11, 'sess-1')",
      );
      db.exec(
        "INSERT INTO routine_run_step (run_id, step_index, step_id, kind, title, status, started_at, session_id) VALUES ('run2', 0, 's0', 'gate', 'Gate', 'skipped', 20, NULL)",
      );

      // Deleting the referenced conversation sets routine.conversation_id to NULL without deleting routine.
      db.exec("DELETE FROM conversation WHERE id = 'conv-1'");
      expect(
        db
          .query("SELECT id, conversation_id FROM routine WHERE id = 'r1'")
          .get(),
      ).toEqual({ id: "r1", conversation_id: null });

      // Invalid kind or status rejected by CHECK constraints.
      expect(() =>
        db.exec(
          "INSERT INTO routine_run_step (run_id, step_index, step_id, kind, title, status, started_at) VALUES ('run1', 2, 's2', 'invalid', 'Bad', 'completed', 12)",
        ),
      ).toThrow(/CHECK/);
      expect(() =>
        db.exec(
          "INSERT INTO routine_run_step (run_id, step_index, step_id, kind, title, status, started_at) VALUES ('run1', 2, 's2', 'code', 'Bad', 'invalid', 12)",
        ),
      ).toThrow(/CHECK/);

      // Partial indexes exist and serve filtered lookups.
      const indexes = db
        .query<{ name: string; sql: string }, []>(
          "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name IN ('idx_routine_conversation', 'idx_routine_run_step_session') ORDER BY name",
        )
        .all();
      expect(indexes.map((row) => row.name)).toEqual([
        "idx_routine_conversation",
        "idx_routine_run_step_session",
      ]);
      expect(indexes[0]!.sql).toMatch(/WHERE conversation_id IS NOT NULL/i);
      expect(indexes[1]!.sql).toMatch(/WHERE session_id IS NOT NULL/i);

      const sessionPlan = db
        .query<{ detail: string }, []>(
          "EXPLAIN QUERY PLAN SELECT run_id, step_index FROM routine_run_step WHERE session_id = 'sess-1'",
        )
        .all()
        .map((row) => row.detail)
        .join("\n");
      expect(sessionPlan).toMatch(/idx_routine_run_step_session/);

      // Direct delete on routine_run cascades its steps without touching other runs.
      db.exec("DELETE FROM routine_run WHERE id = 'run1'");
      expect(
        db
          .query(
            "SELECT COUNT(*) AS n FROM routine_run_step WHERE run_id = 'run1'",
          )
          .get(),
      ).toEqual({ n: 0 });
      expect(
        db
          .query(
            "SELECT COUNT(*) AS n FROM routine_run_step WHERE run_id = 'run2'",
          )
          .get(),
      ).toEqual({ n: 1 });

      // Deleting parent routine cascades remaining runs and steps.
      db.exec("DELETE FROM routine WHERE id = 'r1'");
      expect(
        db.query("SELECT COUNT(*) AS n FROM routine_run_step").get(),
      ).toEqual({ n: 0 });
      expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      db.close();
    }
  });
});
