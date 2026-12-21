/**
 * The routines' rows over a real (in-memory) database with the shipped migrations: the rules that
 * live in the schema and the statements, with no clock, no session and no socket in the way.
 */
import type { Database } from "bun:sqlite";
import { Buffer } from "node:buffer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyMigrations, loadMigrations, openDatabase } from "../src/db";
import {
  MAX_STEP_COMMAND_LINE_CHARS,
  MAX_STEP_COMMAND_LINES,
  MAX_STEP_COMMANDS_BYTES,
  MAX_STEP_ERROR_BYTES,
  MAX_STEP_PREVIEW_BYTES,
  MAX_STEP_SKIP_REASON_BYTES,
  MAX_STEP_TITLE_BYTES,
  MAX_STEPS_PER_RUN,
  RoutineStore,
  titleOf,
} from "../src/routines/store";

const open: Database[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

/** A store whose clock is a counter, so times are distinct and in the order things happened. */
function setup() {
  const db = openDatabase(":memory:");
  open.push(db);
  applyMigrations(db, loadMigrations());
  let clock = 1_000;
  const store = new RoutineStore(db, () => clock++);
  const routine = (name = "Digest") =>
    store.create({
      name,
      brief: "Summarise the news.",
      schedule: { kind: "daily", time: "07:30" },
      timezone: "UTC",
      enabled: true,
    });
  return { db, store, routine, tick: (by = 1) => (clock += by) };
}

describe("a routine and its brief", () => {
  it("is made with its first brief, and listed in the order they were made", () => {
    const { store, routine } = setup();
    const first = routine("First");
    const second = routine("Second");
    expect(store.list().map((r) => r.name)).toEqual(["First", "Second"]);
    expect(store.briefs(first.id)).toMatchObject([
      { version: 1, text: "Summarise the news.", feedbackId: null },
    ]);
    expect(first).toMatchObject({
      enabled: true,
      schedule: { kind: "daily", time: "07:30" },
    });
    expect(store.enabled().map((r) => r.id)).toEqual([first.id, second.id]);
  });

  it("changes what was sent and leaves the rest", () => {
    const { store, routine } = setup();
    const made = routine();
    const paused = store.update(made.id, { enabled: false })!;
    expect(paused).toMatchObject({ enabled: false, name: "Digest" });
    expect(store.enabled()).toEqual([]);
    expect(store.update("missing", { name: "x" })).toBeUndefined();
  });

  it("an edit is the next version, unless it says what is already in force", () => {
    const { store, routine } = setup();
    const { id } = routine();
    expect(store.editBrief(id, "Summarise the news.")).toBeUndefined();
    const v2 = store.editBrief(id, "Summarise the sport.")!;
    expect(v2.version).toBe(2);
    expect(store.brief(id)!.text).toBe("Summarise the sport.");
    expect(store.briefs(id).map((b) => b.version)).toEqual([2, 1]);
  });

  it("restoring writes the old text as the newest version and keeps the history", () => {
    const { store, routine } = setup();
    const { id } = routine();
    store.editBrief(id, "Second text");
    const restored = store.restoreBrief(id, 1)!;
    expect(restored).toMatchObject({
      version: 3,
      text: "Summarise the news.",
      feedbackId: null,
    });
    expect(store.briefs(id).map((b) => b.text)).toEqual([
      "Summarise the news.",
      "Second text",
      "Summarise the news.",
    ]);
    expect(store.restoreBrief(id, 9)).toBeUndefined();
  });

  it("removing it takes its briefs, runs and feedback", () => {
    const { db, store, routine } = setup();
    const { id } = routine();
    const run = store.startRun(id, "user")!;
    store.finishRun(run.id, { status: "sent", report: "# R" });
    store.addFeedback(run.id, "shorter");
    expect(store.remove(id)).toBe(true);
    for (const table of ["routine_brief", "routine_run", "routine_feedback"]) {
      expect(
        db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM ${table}`).get()!
          .n,
      ).toBe(0);
    }
    expect(store.remove(id)).toBe(false);
  });
});

describe("runs", () => {
  it("a routine runs once at a time, and the schema is what says so", () => {
    const { db, store, routine } = setup();
    const { id } = routine();
    const first = store.startRun(id, "schedule")!;
    expect(first).toMatchObject({ status: "running", startedBy: "schedule" });
    expect(store.startRun(id, "user")).toBeUndefined();
    // Not just the method: a second running row is refused by the table.
    expect(() =>
      db
        .query(
          "INSERT INTO routine_run (id, routine_id, started_by, status, started_at) VALUES ('x', ?, 'user', 'running', 1)",
        )
        .run(id),
    ).toThrow(/UNIQUE/);
    // Another routine is unaffected, and so is the same one once the run has ended.
    const other = routine("Other");
    expect(store.startRun(other.id, "user")).toBeDefined();
    store.finishRun(first.id, { status: "no_news" });
    expect(store.startRun(id, "user")).toBeDefined();
  });

  it("ends as sent, no_news or failed, and only the first ending counts", () => {
    const { store, routine } = setup();
    const { id } = routine();

    const sent = store.startRun(id, "user")!;
    const ended = store.finishRun(sent.id, {
      status: "sent",
      report: "  # Big day\n\nBody  ",
      handoff: " Remember the budget. ",
    })!;
    expect(ended).toMatchObject({
      status: "sent",
      report: "# Big day\n\nBody",
      title: "Big day",
      handoff: "Remember the budget.",
      error: null,
    });
    expect(ended.finishedAt).toBeGreaterThan(ended.startedAt);
    // A timeout arriving after the run's own ending changes nothing.
    expect(
      store.finishRun(sent.id, { status: "failed", error: "late" }),
    ).toBeUndefined();
    expect(store.run(sent.id)!.status).toBe("sent");

    const quiet = store.startRun(id, "user")!;
    expect(store.finishRun(quiet.id, { status: "no_news" })).toMatchObject({
      status: "no_news",
      report: null,
      title: null,
      handoff: null,
    });

    const broke = store.startRun(id, "user")!;
    expect(
      store.finishRun(broke.id, {
        status: "failed",
        error: "model_unavailable",
      }),
    ).toMatchObject({
      status: "failed",
      error: "model_unavailable",
      report: null,
    });
  });

  it("a report of nothing but space is no report; a title can be given, or is the first heading or line", () => {
    const { store, routine } = setup();
    const { id } = routine();
    const blank = store.startRun(id, "user")!;
    expect(
      store.finishRun(blank.id, { status: "sent", report: "  \n " }),
    ).toMatchObject({ status: "no_news", report: null });
    const titled = store.startRun(id, "user")!;
    expect(
      store.finishRun(titled.id, {
        status: "sent",
        report: "# From the heading",
        title: "Given title",
      })!.title,
    ).toBe("Given title");
    expect(titleOf("\n\n## Second level  \ntext")).toBe("Second level");
    expect(titleOf("No heading, just words\nmore")).toBe(
      "No heading, just words",
    );
    expect(titleOf("   ")).toBeNull();
    expect(titleOf(`### ${"x".repeat(300)}`)).toHaveLength(200);
  });

  it("lists newest first, and remembers the session that did the work", () => {
    const { store, routine, tick } = setup();
    const { id } = routine();
    const one = store.startRun(id, "user")!;
    store.finishRun(one.id, { status: "no_news" });
    tick();
    const two = store.startRun(id, "schedule")!;
    store.setRunSession(two.id, "eta-abc");
    expect(store.runs(id, 10).map((r) => r.id)).toEqual([two.id, one.id]);
    expect(store.runs(id, 1).map((r) => r.id)).toEqual([two.id]);
    expect(store.runningBySession("eta-abc")!.id).toBe(two.id);
    store.finishRun(two.id, { status: "no_news" });
    expect(store.runningBySession("eta-abc")).toBeUndefined();
  });

  it("the handoff is the newest one anybody wrote, and a run without one leaves it standing", () => {
    const { store, routine, tick } = setup();
    const { id } = routine();
    expect(store.handoff(id)).toBeUndefined();
    const one = store.startRun(id, "user")!;
    store.finishRun(one.id, { status: "no_news", handoff: "first note" });
    tick();
    const two = store.startRun(id, "user")!;
    store.finishRun(two.id, {
      status: "sent",
      report: "# R",
      handoff: "second note",
    });
    tick();
    const three = store.startRun(id, "user")!;
    store.finishRun(three.id, { status: "failed", error: "nope" });
    tick();
    // A skipped time leaves nothing for the next run either.
    store.skipRun(id, "schedule", "Captain is off");
    tick();
    const four = store.startRun(id, "user")!;
    store.finishRun(four.id, { status: "no_news" });
    expect(store.handoff(id)).toMatchObject({
      text: "second note",
      runId: two.id,
    });
  });

  it("a skipped time is a finished run that says why, takes no slot, and waits for nobody", () => {
    const { store, routine } = setup();
    const { id } = routine();
    const going = store.startRun(id, "user")!;
    const skipped = store.skipRun(id, "schedule", "Captain is off");
    expect(skipped).toMatchObject({
      status: "skipped",
      startedBy: "schedule",
      error: "Captain is off",
      report: null,
      handoff: null,
    });
    expect(skipped.finishedAt).toBe(skipped.startedAt);
    expect(store.runningRun(id)!.id).toBe(going.id);
    expect(store.unseen(id)).toEqual({ reports: 0, failures: 0 });
  });

  it("settles what a dead process left running, and only that", () => {
    const { store, routine } = setup();
    const a = routine("A");
    const b = routine("B");
    const c = routine("C");
    const running = store.startRun(a.id, "schedule")!;
    const done = store.startRun(b.id, "user")!;
    store.finishRun(done.id, { status: "sent", report: "# Done" });
    store.startRun(c.id, "user");

    expect(store.recover("restarted").sort()).toEqual([a.id, c.id].sort());
    expect(store.run(running.id)).toMatchObject({
      status: "failed",
      error: "restarted",
    });
    expect(store.run(running.id)!.finishedAt).not.toBeNull();
    expect(store.run(done.id)!.status).toBe("sent");
    // Nothing is running, so nothing blocks the next run, and a second recovery has nothing to do.
    expect(store.recover("again")).toEqual([]);
    expect(store.startRun(a.id, "schedule")).toBeDefined();
  });

  it("seen: marks finished runs only, once, and the counts follow", () => {
    const { store, routine, tick } = setup();
    const { id } = routine();
    const sent = store.startRun(id, "user")!;
    store.finishRun(sent.id, { status: "sent", report: "# R" });
    tick();
    const quiet = store.startRun(id, "user")!;
    store.finishRun(quiet.id, { status: "no_news" });
    tick();
    const failed = store.startRun(id, "user")!;
    store.finishRun(failed.id, { status: "failed", error: "x" });
    tick();
    const going = store.startRun(id, "user")!;

    expect(store.unseen(id)).toEqual({ reports: 1, failures: 1 });
    expect(store.markSeen(id)).toBe(3);
    expect(store.unseen(id)).toEqual({ reports: 0, failures: 0 });
    expect(store.markSeen(id)).toBe(0);
    // The run still going was not looked at, and when it ends it waits like any other.
    expect(store.run(going.id)!.seenAt).toBeNull();
    store.finishRun(going.id, { status: "sent", report: "# Later" });
    expect(store.unseen(id)).toEqual({ reports: 1, failures: 0 });
  });

  it("searches reports, titles and feedback, literally, among finished runs, and never a handoff", () => {
    const { store, routine, tick } = setup();
    const { id } = routine();
    const other = routine("Other");
    const a = store.startRun(id, "user")!;
    store.finishRun(a.id, { status: "sent", report: "# Rates\n\nup 5% today" });
    tick();
    const b = store.startRun(id, "user")!;
    store.finishRun(b.id, { status: "no_news", handoff: "watch the_budget" });
    tick();
    const b2 = store.startRun(id, "user")!;
    store.finishRun(b2.id, {
      status: "sent",
      report: "# Budget\n\nthe_budget moved",
    });
    tick();
    const c = store.startRun(id, "user")!;
    store.finishRun(c.id, { status: "sent", report: "# Weather\n\nrain" });
    store.addFeedback(c.id, "too much about umbrellas");
    tick();
    // Still going: never found, though its feedback would match.
    const going = store.startRun(id, "user")!;
    store.addFeedback(going.id, "rates and umbrellas");
    const elsewhere = store.startRun(other.id, "user")!;
    store.finishRun(elsewhere.id, {
      status: "sent",
      report: "# Rates elsewhere",
    });

    const ids = (text: string) =>
      store.searchRuns(id, text, 10).map((run) => run.id);
    expect(ids("rates")).toEqual([a.id]);
    expect(ids("umbrellas")).toEqual([c.id]);
    expect(ids("5%")).toEqual([a.id]);
    // `_` and `%` are not wildcards.
    // Found by its report, not by the other run's handoff: a handoff is no search's to read.
    expect(ids("the_budget")).toEqual([b2.id]);
    expect(ids("watch")).toEqual([]);
    expect(ids("the?budget")).toEqual([]);
    expect(ids("%")).toEqual([a.id]);
    void b;
    expect(store.searchRuns(id, "e", 2)).toHaveLength(2);
  });
});

describe("feedback and the revisions it leads to", () => {
  it("is pending until a brief version names it or its revision is recorded as failed", () => {
    const { store, routine } = setup();
    const { id } = routine();
    const run = store.startRun(id, "user")!;
    store.finishRun(run.id, { status: "sent", report: "# R" });
    const one = store.addFeedback(run.id, "shorter please");
    const two = store.addFeedback(run.id, "and in French");
    expect(one).toMatchObject({
      routineId: id,
      runId: run.id,
      briefVersion: null,
      revisionFailed: false,
    });
    expect(store.pendingFeedback(id).map((f) => f.id)).toEqual([
      one.id,
      two.id,
    ]);
    expect(store.pendingFeedback().map((f) => f.id)).toEqual([one.id, two.id]);

    const revised = store.reviseBrief({
      routineId: id,
      feedbackId: one.id,
      text: "Summarise the news, briefly.",
      basedOn: 1,
    })!;
    expect(revised).toMatchObject({ version: 2, feedbackId: one.id });
    expect(store.feedback(one.id)!.briefVersion).toBe(2);
    store.failRevision(two.id);
    expect(store.feedback(two.id)).toMatchObject({
      revisionFailed: true,
      briefVersion: null,
    });
    expect(store.pendingFeedback(id)).toEqual([]);
    expect(store.feedbackOn(run.id).map((f) => f.text)).toEqual([
      "shorter please",
      "and in French",
    ]);
  });

  it("a revision made from a brief that has since moved is refused, whoever moved it", () => {
    const { store, routine } = setup();
    const { id } = routine();
    const run = store.startRun(id, "user")!;
    store.finishRun(run.id, { status: "sent", report: "# R" });
    const feedback = store.addFeedback(run.id, "shorter");
    store.editBrief(id, "A person rewrote it.");
    expect(
      store.reviseBrief({
        routineId: id,
        feedbackId: feedback.id,
        text: "stale",
        basedOn: 1,
      }),
    ).toBeUndefined();
    expect(store.brief(id)!.text).toBe("A person rewrote it.");
    // From the newer version it goes through.
    expect(
      store.reviseBrief({
        routineId: id,
        feedbackId: feedback.id,
        text: "fresh",
        basedOn: 2,
      }),
    ).toMatchObject({ version: 3 });
  });

  it("one piece of feedback leads to one version, even if two passes race", () => {
    const { store, routine } = setup();
    const { id } = routine();
    const run = store.startRun(id, "user")!;
    store.finishRun(run.id, { status: "sent", report: "# R" });
    const feedback = store.addFeedback(run.id, "x");
    store.reviseBrief({
      routineId: id,
      feedbackId: feedback.id,
      text: "a",
      basedOn: 1,
    });
    expect(() =>
      store.reviseBrief({
        routineId: id,
        feedbackId: feedback.id,
        text: "b",
        basedOn: 2,
      }),
    ).toThrow(/UNIQUE/);
    expect(store.briefs(id)).toHaveLength(2);
  });
});

describe("external triggers and coalescing event queue", () => {
  it("stores nullable schedule + trigger bindings, deduplicates events, enforces TTL & cap, and claims batches", () => {
    const db = openDatabase(":memory:");
    open.push(db);
    applyMigrations(db, loadMigrations());
    let now = 1_000_000;
    const store = new RoutineStore(db, () => now);

    const routine = store.create({
      name: "PR Watcher",
      brief: "Inspect new commits.",
      schedule: null,
      trigger: {
        provider: "composio",
        source: "github",
        trigger: "GITHUB_COMMIT_EVENT",
        accountId: "ca_1",
        config: { owner: "acme", repo: "app" },
        mode: "webhook",
      },
      timezone: "UTC",
      enabled: true,
    });
    expect(routine.schedule).toBeNull();
    expect(store.triggerView(routine.id)).toMatchObject({
      provider: "composio",
      source: "github",
      trigger: "GITHUB_COMMIT_EVENT",
      accountId: "ca_1",
      config: { owner: "acme", repo: "app" },
      mode: "webhook",
      status: "disabled",
    });

    store.updateTriggerState(routine.id, {
      instanceId: "ti_1",
      accountId: "ca_1",
      effectiveMode: "webhook",
      status: "active",
      lastError: null,
    });
    expect(
      store.findTriggerRoutines({ provider: "composio", instanceId: "ti_1" }),
    ).toHaveLength(1);

    // Enqueue 4 events with cap 3 -> 1st oldest is dropped; duplicate eventId is ignored.
    const ttl = 24 * 60 * 60_000;
    expect(
      store.enqueueTriggerEvent({
        routineId: routine.id,
        provider: "composio",
        eventId: "msg_1",
        instanceId: "ti_1",
        triggerSlug: "GITHUB_COMMIT_EVENT",
        occurredAt: now,
        payloadJson: JSON.stringify({ seq: 1 }),
        ttlMs: ttl,
        maxPending: 3,
      }),
    ).toEqual({ inserted: true, expired: 0, dropped: 0 });
    expect(
      store.enqueueTriggerEvent({
        routineId: routine.id,
        provider: "composio",
        eventId: "msg_1",
        instanceId: "ti_1",
        triggerSlug: "GITHUB_COMMIT_EVENT",
        occurredAt: now + 1,
        payloadJson: JSON.stringify({ seq: 1 }),
        ttlMs: ttl,
        maxPending: 3,
      }),
    ).toEqual({ inserted: false, expired: 0, dropped: 0 });
    for (const seq of [2, 3, 4]) {
      now += 10;
      store.enqueueTriggerEvent({
        routineId: routine.id,
        provider: "composio",
        eventId: `msg_${seq}`,
        instanceId: "ti_1",
        triggerSlug: "GITHUB_COMMIT_EVENT",
        occurredAt: now,
        payloadJson: JSON.stringify({ seq }),
        ttlMs: ttl,
        maxPending: 3,
      });
    }

    const statesBefore = store
      .triggerEventsOfRoutine(routine.id)
      .map((e) => [e.eventId, e.state]);
    expect(statesBefore).toContainEqual(["msg_1", "dropped"]);

    const batch = store.claimTriggerBatch({
      routineId: routine.id,
      ttlMs: ttl,
      maxBatch: 10,
    });
    expect(batch).toBeDefined();
    expect(batch!.run.startedBy).toBe("trigger");
    expect(batch!.droppedCount).toBe(1);
    expect(batch!.events.map((e) => e.eventId)).toEqual([
      "msg_2",
      "msg_3",
      "msg_4",
    ]);

    // Interrupted run reclaims still-fresh dispatched events back to pending; expired events expire.
    store.finishRun(
      batch!.run.id,
      { status: "failed", error: "interrupted" },
      { keepTriggerEventsPending: true, eventTtlMs: ttl },
    );
    expect(
      store
        .triggerEventsOfRoutine(routine.id)
        .filter((e) => e.state === "pending")
        .map((e) => e.eventId),
    ).toEqual(["msg_2", "msg_3", "msg_4"]);

    // Advance past 24h TTL and recover another interrupted run -> expired instead of pending.
    const batch2 = store.claimTriggerBatch({
      routineId: routine.id,
      ttlMs: ttl,
      maxBatch: 10,
    })!;
    now += ttl + 5_000;
    const recovered = store.recover("restarted", ttl);
    expect(recovered).toEqual([routine.id]);
    expect(
      store
        .triggerEventsOfRoutine(routine.id)
        .filter((e) => e.eventId.startsWith("msg_") && e.eventId !== "msg_1")
        .every((e) => e.state === "expired"),
    ).toBe(true);
    expect(store.pendingTriggerRoutines(ttl)).toEqual([]);
    void batch2;
  });
});

describe("conversationId, run summary, and step persistence", () => {
  const seedConversation = (db: Database, id = "conv-ops") => {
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

  it("persists optional conversationId, clears to null, and survives ON DELETE SET NULL", () => {
    const { db, store, routine } = setup();
    seedConversation(db, "conv-ops");

    const global = routine("Global");
    expect(global.conversationId).toBeNull();

    const scoped = store.create({
      name: "Scoped",
      brief: "Post to Ops.",
      conversationId: "conv-ops",
      schedule: { kind: "daily", time: "08:00" },
      timezone: "UTC",
      enabled: true,
    });
    expect(scoped.conversationId).toBe("conv-ops");
    expect(store.get(scoped.id)?.conversationId).toBe("conv-ops");

    // Undefined preserves, explicit null clears.
    expect(store.update(scoped.id, { name: "Scoped 2" })?.conversationId).toBe(
      "conv-ops",
    );
    expect(
      store.update(scoped.id, { conversationId: null })?.conversationId,
    ).toBe(null);

    // Re-attach then delete conversation -> ON DELETE SET NULL.
    expect(
      store.update(scoped.id, { conversationId: "conv-ops" })?.conversationId,
    ).toBe("conv-ops");
    db.exec("DELETE FROM conversation WHERE id = 'conv-ops'");
    expect(store.get(scoped.id)?.conversationId).toBeNull();
  });

  it("upserts steps idempotently and merges partial updates across running -> completed", () => {
    const { store, routine } = setup();
    const { id } = routine();
    const run = store.startRun(id, "user")!;

    const started = store.upsertRunStep({
      runId: run.id,
      index: 0,
      stepId: "scan",
      kind: "code",
      title: "Scan PRs",
      status: "running",
      startedAt: 100,
    });
    expect(started).toEqual({
      id: "scan",
      index: 0,
      kind: "code",
      title: "Scan PRs",
      status: "running",
      startedAt: 100,
      finishedAt: null,
      durationMs: null,
      preview: null,
      commands: [],
      error: null,
      skipReason: null,
      agentId: null,
      sessionId: null,
      tokenCount: 0,
    });

    // Mid-step command update keeps stepId, title, startedAt, status intact.
    const progress = store.upsertRunStep({
      runId: run.id,
      index: 0,
      commands: ["$ gh pr list --state open", "$ gh pr checks 123"],
    });
    expect(progress).toMatchObject({
      id: "scan",
      title: "Scan PRs",
      status: "running",
      startedAt: 100,
      commands: ["$ gh pr list --state open", "$ gh pr checks 123"],
    });

    const completedInput = {
      runId: run.id,
      index: 0,
      status: "completed" as const,
      finishedAt: 164,
      preview: '{"open":2}',
      tokenCount: 42,
    };
    const done1 = store.upsertRunStep(completedInput);
    const done2 = store.upsertRunStep(completedInput);
    expect(done2).toEqual(done1);
    expect(done1).toMatchObject({
      id: "scan",
      status: "completed",
      startedAt: 100,
      finishedAt: 164,
      durationMs: 64,
      preview: '{"open":2}',
      commands: ["$ gh pr list --state open", "$ gh pr checks 123"],
      tokenCount: 42,
    });

    expect(() =>
      store.upsertRunStep({ runId: run.id, index: -1, title: "Bad" }),
    ).toThrow(RangeError);
  });

  it("loads steps for 30 runs in one batched query ordered by step_index ASC (0 queries for empty input)", () => {
    const { db, store, routine, tick } = setup();
    const { id } = routine();
    const runIds: string[] = [];
    for (let i = 0; i < 30; i += 1) {
      const run = store.startRun(id, "schedule")!;
      runIds.push(run.id);
      // Insert out of order to verify ORDER BY step_index ASC.
      store.upsertRunStep({
        runId: run.id,
        index: 2,
        stepId: `r${i}-s2`,
        kind: "agent",
        title: "Summarize",
        status: "completed",
      });
      store.upsertRunStep({
        runId: run.id,
        index: 0,
        stepId: `r${i}-s0`,
        kind: "gate",
        title: "Check",
        status: "completed",
      });
      store.upsertRunStep({
        runId: run.id,
        index: 1,
        stepId: `r${i}-s1`,
        kind: "code",
        title: "Fetch",
        status: "completed",
      });
      store.finishRun(run.id, { status: "no_news" });
      tick();
    }

    const spy = vi.spyOn(db, "query");
    expect(store.stepsOf([])).toEqual(new Map());
    expect(spy).toHaveBeenCalledTimes(0);

    const batched = store.stepsOf(runIds);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]?.[0]).toMatch(/WHERE run_id IN \(/);
    expect(batched.size).toBe(30);
    for (let i = 0; i < 30; i += 1) {
      expect(batched.get(runIds[i]!)?.map((s) => s.index)).toEqual([0, 1, 2]);
      expect(batched.get(runIds[i]!)?.map((s) => s.id)).toEqual([
        `r${i}-s0`,
        `r${i}-s1`,
        `r${i}-s2`,
      ]);
    }
    spy.mockRestore();
  });

  it("scrubs secrets (including across byte boundaries), truncates multi-byte UTF-8 safely, and caps steps at 50", () => {
    const db = openDatabase(":memory:");
    open.push(db);
    applyMigrations(db, loadMigrations());
    const customSecret = "super_custom_host_secret_value_987654";
    const store = new RoutineStore(db, () => 5_000, {
      secrets: () => [customSecret],
    });
    const r = store.create({
      name: "Scrubbed",
      brief: "Test caps.",
      schedule: { kind: "daily", time: "09:00" },
      timezone: "UTC",
      enabled: true,
    });
    const run = store.startRun(r.id, "user")!;

    const bigCjkTitle = "检查任务🚀".repeat(80);
    const bigPreview = `Authorization: Bearer abcdefgh12345678
token=ghp_1234567890abcdefghij
openai=sk-1234567890abcdefghij
hook=/hooks/${"a".repeat(40)}
custom=${customSecret}
${"日志输出🎯".repeat(500)}`;
    const boundaryPreview = `${"x".repeat(MAX_STEP_PREVIEW_BYTES - 20)}${customSecret}tail`;
    const manyCommands = Array.from(
      { length: 40 },
      (_, idx) => `$ run-${idx} ${"命令🔥".repeat(80)} token=${customSecret}`,
    );
    const bigError = `Err sk-abcdefghijklmno12345 ${"错误".repeat(1200)}`;
    const bigSkip = `Skip ${customSecret} ${"跳过".repeat(400)}`;

    const step = store.upsertRunStep({
      runId: run.id,
      index: 0,
      kind: "code",
      title: bigCjkTitle,
      status: "failed",
      preview: bigPreview,
      commands: manyCommands,
      error: bigError,
      skipReason: bigSkip,
    });

    expect(Buffer.byteLength(step.title, "utf8")).toBeLessThanOrEqual(
      MAX_STEP_TITLE_BYTES,
    );
    expect(Buffer.byteLength(step.preview!, "utf8")).toBeLessThanOrEqual(
      MAX_STEP_PREVIEW_BYTES,
    );
    expect(Buffer.byteLength(step.error!, "utf8")).toBeLessThanOrEqual(
      MAX_STEP_ERROR_BYTES,
    );
    expect(Buffer.byteLength(step.skipReason!, "utf8")).toBeLessThanOrEqual(
      MAX_STEP_SKIP_REASON_BYTES,
    );
    expect(step.title).not.toContain("\uFFFD");
    expect(step.preview).not.toContain("\uFFFD");
    expect(step.error).not.toContain("\uFFFD");
    expect(step.skipReason).not.toContain("\uFFFD");

    // Secrets scrubbed before storage.
    expect(step.preview).not.toContain("abcdefgh12345678");
    expect(step.preview).not.toContain("ghp_1234567890abcdefghij");
    expect(step.preview).not.toContain("sk-1234567890abcdefghij");
    expect(step.preview).not.toContain("a".repeat(40));
    expect(step.preview).not.toContain(customSecret);
    expect(step.preview).toContain("[redacted]");
    expect(step.error).not.toContain("sk-abcdefghijklmno12345");
    expect(step.skipReason).not.toContain(customSecret);

    // Commands capped by line count, char count, and total UTF-8 JSON bytes.
    expect(step.commands.length).toBeLessThanOrEqual(MAX_STEP_COMMAND_LINES);
    expect(
      Buffer.byteLength(JSON.stringify(step.commands), "utf8"),
    ).toBeLessThanOrEqual(MAX_STEP_COMMANDS_BYTES);
    for (const line of step.commands) {
      expect(Array.from(line).length).toBeLessThanOrEqual(
        MAX_STEP_COMMAND_LINE_CHARS,
      );
      expect(line).not.toContain("\uFFFD");
      expect(line).not.toContain(customSecret);
    }

    // Secret straddling the preview byte cap is scrubbed intact (never leaves partial prefix).
    const boundaryStep = store.upsertRunStep({
      runId: run.id,
      index: 1,
      title: "Boundary",
      status: "completed",
      preview: boundaryPreview,
    });
    expect(
      Buffer.byteLength(boundaryStep.preview!, "utf8"),
    ).toBeLessThanOrEqual(MAX_STEP_PREVIEW_BYTES);
    expect(boundaryStep.preview).not.toContain(customSecret.slice(0, 12));
    expect(boundaryStep.preview).toContain("[redacted]");

    // gateReason on run summary is scrubbed and capped to 512 bytes.
    const updatedRun = store.updateRunSummary(run.id, {
      gateReason: bigSkip,
      tokenCount: 1234.9,
    })!;
    expect(
      Buffer.byteLength(updatedRun.gateReason!, "utf8"),
    ).toBeLessThanOrEqual(MAX_STEP_SKIP_REASON_BYTES);
    expect(updatedRun.gateReason).not.toContain(customSecret);
    expect(updatedRun.gateReason).not.toContain("\uFFFD");
    expect(updatedRun.tokenCount).toBe(1234);

    // Summary metadata survives finishRun.
    const finished = store.finishRun(run.id, { status: "no_news" })!;
    expect(finished.gateReason).toBe(updatedRun.gateReason);
    expect(finished.tokenCount).toBe(1234);

    // Coalesce step indices >= 50 into slot 49 so COUNT(*) never exceeds 50.
    for (let idx = 2; idx < MAX_STEPS_PER_RUN + 5; idx += 1) {
      store.upsertRunStep({
        runId: run.id,
        index: idx,
        title: `Step ${idx}`,
        status: "completed",
        preview: `output-${idx}`,
      });
    }
    const allSteps = store.stepsOf([run.id]).get(run.id)!;
    expect(allSteps).toHaveLength(MAX_STEPS_PER_RUN);
    expect(allSteps.at(-1)?.index).toBe(MAX_STEPS_PER_RUN - 1);
    expect(allSteps.at(-1)?.preview).toContain(
      "[truncated: max 50 steps per run]",
    );
    expect(
      Buffer.byteLength(allSteps.at(-1)!.preview!, "utf8"),
    ).toBeLessThanOrEqual(MAX_STEP_PREVIEW_BYTES);
  });

  it("fails orphaned running steps both per run and globally via recover(), keeping finished steps untouched", () => {
    const { store, routine } = setup();
    const a = routine("A");
    const b = routine("B");
    const runA = store.startRun(a.id, "schedule")!;
    const runB = store.startRun(b.id, "user")!;

    store.upsertRunStep({
      runId: runA.id,
      index: 0,
      title: "Done step",
      status: "completed",
      startedAt: 100,
      finishedAt: 120,
    });
    store.upsertRunStep({
      runId: runA.id,
      index: 1,
      title: "Stuck A",
      status: "running",
      startedAt: 121,
    });
    store.upsertRunStep({
      runId: runB.id,
      index: 0,
      title: "Skipped B",
      status: "skipped",
      startedAt: 100,
      skipReason: "guard false",
    });
    store.upsertRunStep({
      runId: runB.id,
      index: 1,
      title: "Stuck B",
      status: "running",
      startedAt: 105,
    });

    // Scoped recovery only fails runA's running step.
    expect(
      store.failOrphanedRunningSteps("Cancelled", { runId: runA.id }),
    ).toBe(1);
    expect(
      store
        .stepsOf([runA.id])
        .get(runA.id)
        ?.map((s) => s.status),
    ).toEqual(["completed", "failed"]);
    expect(store.stepsOf([runA.id]).get(runA.id)?.[1]).toMatchObject({
      error: "Cancelled",
      status: "failed",
    });
    expect(
      store.stepsOf([runA.id]).get(runA.id)?.[1]?.finishedAt,
    ).not.toBeNull();
    expect(store.stepsOf([runB.id]).get(runB.id)?.[1]?.status).toBe("running");

    // Global recover() fails remaining orphaned running steps while leaving skipped untouched.
    const recoveredRoutines = store.recover("Host restarted");
    expect(recoveredRoutines.sort()).toEqual([a.id, b.id].sort());
    const stepsB = store.stepsOf([runB.id]).get(runB.id)!;
    expect(stepsB.map((s) => s.status)).toEqual(["skipped", "failed"]);
    expect(stepsB[1]?.error).toBe("Host restarted");
    expect(stepsB[1]?.finishedAt).not.toBeNull();
  });
});
