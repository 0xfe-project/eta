import type { BoardTaskStatus, TaskActivityView } from "@eta/client-contracts";
/**
 * Event watches on their own (#1285 H): the static check and what it resolves, one check of each
 * condition against a board the test holds, the group-reply reader on the real table, the
 * scheduler's event mode (no polling, woken by `ingestEvent`, re-checked on `start`, its expiry and
 * a target that is gone), and migration 0075.
 */
import type { Database } from "bun:sqlite";
import type { EventWatchReader } from "../src/tasks/watch-event";
import type { WatchEnding } from "../src/tasks/watch-scheduler";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyMigrations,
  databasePath,
  loadMigrations,
  openDatabase,
} from "../src/db";
import {
  checkEventWatch,
  eventWatchOf,
  groupRepliesReader,
  validateEventWatch,
} from "../src/tasks/watch-event";
import { WatchScheduler } from "../src/tasks/watch-scheduler";
import { TaskWatchStore } from "../src/tasks/watch-store";
import { tempDir } from "./support/host";

const open: Database[] = [];
const schedulers: WatchScheduler[] = [];
afterEach(async () => {
  await Promise.all(schedulers.splice(0).map((s) => s.stop()));
  for (const db of open.splice(0)) db.close();
});

async function database(upTo?: string): Promise<Database> {
  const db = openDatabase(databasePath(join(await tempDir(), "eta.sqlite")));
  open.push(db);
  applyMigrations(
    db,
    loadMigrations().filter((m) => upTo === undefined || m.id <= upTo),
  );
  return db;
}

// ---- A board the test holds -------------------------------------------------------------------

interface FakeTask {
  id: string;
  number: number;
  title: string;
  status: BoardTaskStatus;
  parentId: string | null;
  executor: string | null;
}

function board() {
  const tasks = new Map<string, FakeTask>();
  const activity = new Map<string, TaskActivityView[]>();
  const agents = new Map([
    ["a-ada", "Ada"],
    ["a-bea", "Bea"],
  ]);
  const add = (task: Partial<FakeTask> & { id: string; number: number }) =>
    tasks.set(task.id, {
      title: task.id,
      status: "in_progress",
      parentId: null,
      executor: "a-ada",
      ...task,
    });
  const say = (
    taskId: string,
    actor: TaskActivityView["actor"],
    body: string,
    at: number,
  ) =>
    activity.set(taskId, [
      ...(activity.get(taskId) ?? []),
      {
        id: crypto.randomUUID(),
        kind: "comment",
        runId: null,
        actor,
        body,
        data: {},
        createdAt: at,
      },
    ]);
  const reader: EventWatchReader = {
    task: (id) => tasks.get(id),
    subtasks: (id) => [...tasks.values()].filter((t) => t.parentId === id),
    activity: (id) => activity.get(id) ?? [],
    agentName: (id) => agents.get(id),
    executor: (id) => tasks.get(id)?.executor ?? null,
  };
  const resolver = (taskId: string) => ({
    taskId,
    agent: (name: string) => {
      const found = [...agents].find(
        ([id, agent]) =>
          id === name || agent.toLowerCase() === name.toLowerCase(),
      );
      return found === undefined ? undefined : { id: found[0], name: found[1] };
    },
    task: (ref: string) =>
      [...tasks.values()].find((t) => String(t.number) === ref || t.id === ref),
    subtasks: (id: string) => reader.subtasks(id).length,
  });
  return { tasks, add, say, reader, resolver };
}

const valid = (
  input: unknown,
  b: ReturnType<typeof board>,
  taskId = "t1",
  internal = false,
) => {
  const checked = validateEventWatch(input, b.resolver(taskId), { internal });
  if (!checked.ok) throw new Error(JSON.stringify(checked.errors));
  return checked.watch;
};

// ---- Validation -------------------------------------------------------------------------------

describe("validateEventWatch", () => {
  it("resolves names to ids and fills the defaults", () => {
    const b = board();
    b.add({ id: "t1", number: 1 });
    b.add({ id: "t2", number: 2 });
    expect(
      valid(
        {
          mode: "event",
          condition: { kind: "reply", from: "@bea" },
          timeoutMs: 60_000,
        },
        b,
      ),
    ).toEqual({
      mode: "event",
      condition: {
        kind: "reply",
        from: { kind: "agent", agentId: "a-bea", name: "Bea" },
        since: null,
        group: null,
      },
      handoff: "",
      timeoutMs: 60_000,
      onTimeout: "wake",
    });
    expect(
      valid(
        {
          mode: "event",
          condition: { kind: "task_status", task: "#2", status: "in_review" },
          timeoutMs: 60_000,
          onTimeout: "block",
        },
        b,
      ).condition,
    ).toEqual({
      kind: "task_status",
      taskId: "t2",
      number: 2,
      status: "in_review",
    });
    expect(
      valid(
        {
          mode: "event",
          condition: {
            kind: "reply",
            from: "User",
            since: "2026-12-09T10:00:00Z",
          },
          timeoutMs: 1,
        },
        b,
      ).condition,
    ).toMatchObject({
      from: { kind: "user" },
      since: Date.parse("2026-12-09T10:00:00Z"),
    });
  });

  it("says every mistake, with where it is", () => {
    const b = board();
    b.add({ id: "t1", number: 1 });
    const errors = (input: unknown, taskId = "t1") => {
      const checked = validateEventWatch(input, b.resolver(taskId));
      return checked.ok
        ? []
        : checked.errors.map((e) => `${e.path}: ${e.message}`);
    };
    expect(
      errors({
        mode: "event",
        condition: { kind: "reply", from: "Zed", since: "never", extra: 1 },
        timeoutMs: 25 * 3_600_000,
        onTimeout: "sleep",
        probe: {},
      }),
    ).toEqual([
      'probe: unknown field "probe"; expected one of mode, condition, handoff, timeoutMs, onTimeout',
      "timeoutMs: 90000000 ms is over 24 hours (86400000 ms)",
      'onTimeout: must be "wake" or "block"',
      'condition.extra: unknown field "extra"; expected one of kind, from, since',
      'condition.from: no agent is called "Zed"',
      "condition.since: must be a time (ISO 8601)",
    ]);
    expect(
      errors({
        mode: "event",
        condition: { kind: "task_status", task: 1, status: "done" },
        timeoutMs: 1,
      }),
    ).toEqual([
      "condition.task: a task cannot wait on its own status; finish it instead",
    ]);
    expect(
      errors({
        mode: "event",
        condition: { kind: "task_status", task: 9, status: "todo" },
        timeoutMs: 1,
      }),
    ).toEqual([
      "condition.status: must be one of done, in_review, blocked, ended",
      "condition.task: there is no task 9",
    ]);
    expect(
      errors({
        mode: "event",
        condition: { kind: "subtasks_done" },
        timeoutMs: 1,
      }),
    ).toEqual([
      "condition: this task has no subtasks to wait for; make them first (create_subtask)",
    ]);
    expect(errors({ mode: "event", condition: { kind: "rain" } })).toEqual([
      "timeoutMs: must be a whole number of milliseconds",
      'condition.kind: must be "reply", "task_status" or "subtasks_done"',
    ]);
  });

  it("takes a group only from the host itself (ask_group)", () => {
    const b = board();
    b.add({ id: "t1", number: 1 });
    const input = {
      mode: "event",
      condition: { kind: "reply", group: { conversationId: "g1" } },
      timeoutMs: 1,
    };
    expect(validateEventWatch(input, b.resolver("t1")).ok).toBe(false);
    expect(valid(input, b, "t1", true).condition).toMatchObject({
      group: { conversationId: "g1" },
    });
  });
});

// ---- One check --------------------------------------------------------------------------------

describe("checkEventWatch", () => {
  it("reply: counts the comment it waits for since the wait began, never the executor's own or the system's", () => {
    const b = board();
    b.add({ id: "t1", number: 1 });
    const any = valid(
      { mode: "event", condition: { kind: "reply" }, timeoutMs: 1 },
      b,
    );
    const fromBea = valid(
      {
        mode: "event",
        condition: { kind: "reply", from: "Bea" },
        timeoutMs: 1,
      },
      b,
    );
    const where = { taskId: "t1", createdAt: 1000 };
    b.say("t1", { kind: "user", agentId: null }, "before the wait", 999);
    b.say("t1", { kind: "agent", agentId: "a-ada" }, "my own note", 1001);
    b.say("t1", { kind: "system", agentId: null }, "Waiting for…", 1001);
    expect(checkEventWatch(any, where, b.reader)).toMatchObject({
      holds: false,
      label: "waiting for a reply from anyone",
    });
    b.say("t1", { kind: "user", agentId: null }, "the user", 1002);
    expect(checkEventWatch(any, where, b.reader)).toMatchObject({
      holds: true,
      label: "the user replied",
    });
    expect(
      checkEventWatch(fromBea, where, b.reader).kind === "checked" &&
        checkEventWatch(fromBea, where, b.reader),
    ).toMatchObject({ holds: false });
    b.say("t1", { kind: "agent", agentId: "a-bea" }, "Bea here", 1003);
    expect(checkEventWatch(fromBea, where, b.reader)).toMatchObject({
      holds: true,
      label: "Bea replied",
      seen: { replies: [{ from: "Bea", text: "Bea here" }] },
    });
    // Already met at creation: `since` reaches back before the wait.
    const early = valid(
      { mode: "event", condition: { kind: "reply", since: 0 }, timeoutMs: 1 },
      b,
    );
    expect(
      checkEventWatch(early, { taskId: "t1", createdAt: 5000 }, b.reader),
    ).toMatchObject({ holds: true, label: "the user replied" });
  });

  it("reply in a group reads the group's replies", () => {
    const b = board();
    b.add({ id: "t1", number: 1 });
    const watch = valid(
      {
        mode: "event",
        condition: {
          kind: "reply",
          from: "user",
          group: { conversationId: "g" },
        },
        timeoutMs: 1,
      },
      b,
      "t1",
      true,
    );
    const asked: [string, number][] = [];
    const reader: EventWatchReader = {
      ...b.reader,
      groupReplies: (conversationId, since) => {
        asked.push([conversationId, since]);
        return [
          {
            author: { kind: "user" },
            name: "the user",
            at: since,
            text: "yes",
          },
        ];
      },
    };
    expect(
      checkEventWatch(watch, { taskId: "t1", createdAt: 7 }, reader),
    ).toMatchObject({
      holds: true,
      seen: { replies: [{ text: "yes" }] },
    });
    expect(asked).toEqual([["g", 7]]);
  });

  it("task_status: in_review is met by done, ended by done or cancelled; a cancelled task meets any; a gone one cannot", () => {
    const b = board();
    b.add({ id: "t1", number: 1 });
    b.add({ id: "t2", number: 2, status: "in_progress" });
    const on = (status: string) =>
      valid(
        {
          mode: "event",
          condition: { kind: "task_status", task: 2, status },
          timeoutMs: 1,
        },
        b,
      );
    const where = { taskId: "t1", createdAt: 0 };
    const holds = (status: string) => {
      const check = checkEventWatch(on(status), where, b.reader);
      return check.kind === "checked" && check.holds;
    };
    const table = (to: BoardTaskStatus) => {
      b.tasks.get("t2")!.status = to;
      return ["done", "in_review", "blocked", "ended"].filter(holds);
    };
    expect(table("in_progress")).toEqual([]);
    expect(table("in_review")).toEqual(["in_review"]);
    expect(table("blocked")).toEqual(["blocked"]);
    expect(table("done")).toEqual(["done", "in_review", "ended"]);
    expect(table("cancelled")).toEqual([
      "done",
      "in_review",
      "blocked",
      "ended",
    ]);
    b.tasks.delete("t2");
    b.add({ id: "t2", number: 2 });
    const watch = on("done");
    b.tasks.delete("t2");
    expect(checkEventWatch(watch, where, b.reader)).toEqual({
      kind: "gone",
      error: "task #2, which this wait was on, is gone",
    });
  });

  it("subtasks_done: met once every subtask is done or cancelled", () => {
    const b = board();
    b.add({ id: "p", number: 1 });
    b.add({ id: "s1", number: 2, parentId: "p", status: "in_review" });
    b.add({ id: "s2", number: 3, parentId: "p", status: "done" });
    const watch = valid(
      { mode: "event", condition: { kind: "subtasks_done" }, timeoutMs: 1 },
      b,
      "p",
    );
    const where = { taskId: "p", createdAt: 0 };
    expect(checkEventWatch(watch, where, b.reader)).toMatchObject({
      holds: false,
      label: "1 of 2 subtasks open",
    });
    b.tasks.get("s1")!.status = "cancelled";
    expect(checkEventWatch(watch, where, b.reader)).toMatchObject({
      holds: true,
      label: "every subtask ended",
      seen: {
        subtasks: [
          { number: 2, title: "s1", status: "cancelled" },
          { number: 3, title: "s2", status: "done" },
        ],
      },
    });
  });
});

describe("groupRepliesReader", () => {
  it("reads a group's finished messages from people and agents, from `since` on", async () => {
    const db = await database();
    db.exec("PRAGMA foreign_keys = OFF");
    db.query(
      "INSERT INTO conversation (id, project_id, kind, name, created_at, updated_at) VALUES ('g', 'p', 'group', 'g', 1, 1)",
    ).run();
    const message = (
      seq: number,
      author: string,
      agent: string | null,
      text: string,
      at: number,
      extra: { kind?: string; status?: string } = {},
    ) =>
      db
        .query(
          `INSERT INTO message (id, conversation_id, seq, kind, author, agent_id, text, status, created_at, updated_at)
           VALUES (?, 'g', ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          `m${seq}`,
          seq,
          extra.kind ?? "message",
          author,
          agent,
          text,
          extra.status ?? "done",
          at,
          at,
        );
    message(1, "user", null, "too early", 5);
    message(2, "agent", "a-bea", "Bea's answer", 10);
    message(3, "agent", "a-bea", "still typing", 11, { status: "working" });
    message(4, "system", null, "joined", 12, { kind: "system" });
    message(5, "user", null, "the user's", 13);
    const read = groupRepliesReader(db, (id) =>
      id === "a-bea" ? "Bea" : undefined,
    );
    expect(read("g", 10)).toEqual([
      {
        author: { kind: "agent", agentId: "a-bea" },
        name: "Bea",
        at: 10,
        text: "Bea's answer",
      },
      {
        author: { kind: "user" },
        name: "the user",
        at: 13,
        text: "the user's",
      },
    ]);
    expect(read("other", 0)).toEqual([]);
  });
});

// ---- The scheduler's event mode ---------------------------------------------------------------

async function scheduled(b: ReturnType<typeof board>, checkEvent = true) {
  const db = await database();
  const store = new TaskWatchStore(db);
  const now = Date.now();
  for (const task of b.tasks.values())
    db.query(
      "INSERT INTO task (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
    ).run(task.id, task.title, now, now);
  const ended: WatchEnding[] = [];
  let probes = 0;
  const scheduler = new WatchScheduler({
    store,
    probe: () => {
      probes++;
      throw new Error("an event watch is never probed");
    },
    ended: (ending) => ended.push(ending),
    warn: () => {},
    ...(checkEvent
      ? {
          checkEvent: (watch) =>
            checkEventWatch(eventWatchOf(watch.spec), watch, b.reader),
        }
      : {}),
  });
  schedulers.push(scheduler);
  const keep = (taskId: string, input: unknown, internal = false) => {
    const spec = valid(input, b, taskId, internal);
    return store.create({
      taskId,
      mode: "event",
      summary: "s",
      spec,
      initialState: "waiting",
      nextCheckAt: now + spec.timeoutMs,
      expiresAt: now + spec.timeoutMs,
    });
  };
  return { db, store, scheduler, ended, keep, probes: () => probes };
}

describe("the scheduler's event mode", () => {
  it("never checks an event watch on a timer; an event about its task wakes it", async () => {
    const b = board();
    b.add({ id: "t1", number: 1 });
    b.add({ id: "t2", number: 2 });
    const s = await scheduled(b);
    const watch = s.keep("t1", {
      mode: "event",
      condition: { kind: "task_status", task: 2, status: "done" },
      timeoutMs: 3_600_000,
    });
    s.scheduler.start();
    await s.scheduler.tick();
    // `start` checked it once (a restart reads the board again); not met, it sleeps until expiry.
    expect(s.store.get(watch.id)).toMatchObject({
      status: "active",
      phaseLabel: "#2 is in_progress",
      nextCheckAt: watch.expiresAt,
    });
    b.tasks.get("t2")!.status = "done";
    // An event about another task concerns nobody.
    expect(
      s.scheduler.ingestEvent({ kind: "task", taskId: "t9", parentId: null }),
    ).toBe(0);
    expect(
      s.scheduler.ingestEvent({ kind: "task", taskId: "t2", parentId: null }),
    ).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await s.scheduler.tick();
    expect(s.store.get(watch.id)).toMatchObject({
      status: "woken",
      currentState: "met",
      phaseLabel: "#2 is done",
      history: [expect.objectContaining({ from: "waiting", to: "met" })],
      lastResult: {
        data: {
          task: { number: 2, title: "t2", status: "done" },
          waitedFor: "done",
        },
      },
    });
    expect(s.ended.map((e) => e.end)).toEqual(["woken"]);
    expect(s.probes()).toBe(0);
  });

  it("a subtask's event reaches the parent's wait; a group message reaches the group's", async () => {
    const b = board();
    b.add({ id: "p", number: 1 });
    b.add({ id: "s1", number: 2, parentId: "p" });
    b.add({ id: "q", number: 3 });
    const s = await scheduled(b);
    s.keep("p", {
      mode: "event",
      condition: { kind: "subtasks_done" },
      timeoutMs: 60_000,
    });
    s.keep(
      "q",
      {
        mode: "event",
        condition: { kind: "reply", group: { conversationId: "g" } },
        timeoutMs: 60_000,
      },
      true,
    );
    expect(
      s.scheduler.ingestEvent({ kind: "task", taskId: "s1", parentId: "p" }),
    ).toBe(1);
    expect(
      s.scheduler.ingestEvent({ kind: "group_message", conversationId: "g" }),
    ).toBe(1);
    expect(
      s.scheduler.ingestEvent({ kind: "group_message", conversationId: "h" }),
    ).toBe(0);
  });

  it("re-checks every event watch on start: one already met wakes", async () => {
    const b = board();
    b.add({ id: "t1", number: 1 });
    b.add({ id: "t2", number: 2, status: "done" });
    const s = await scheduled(b);
    const watch = s.keep("t1", {
      mode: "event",
      condition: { kind: "task_status", task: 2, status: "ended" },
      timeoutMs: 3_600_000,
    });
    expect(s.scheduler.start()).toBe(1);
    await s.scheduler.tick();
    expect(s.store.get(watch.id)!.status).toBe("woken");
    expect(s.ended).toHaveLength(1);
  });

  it("ends timed_out at its expiry, without checking", async () => {
    const b = board();
    b.add({ id: "t1", number: 1 });
    const s = await scheduled(b);
    const watch = s.keep("t1", {
      mode: "event",
      condition: { kind: "reply" },
      timeoutMs: 60_000,
    });
    s.db.run("UPDATE task_watch SET expires_at = 0");
    s.scheduler.start();
    await s.scheduler.tick();
    expect(s.store.get(watch.id)!.status).toBe("timed_out");
    expect(s.ended.map((e) => e.end)).toEqual(["timed_out"]);
  });

  it("fails a wait whose task is gone, and one on a host that keeps no event watches", async () => {
    const b = board();
    b.add({ id: "t1", number: 1 });
    b.add({ id: "t2", number: 2 });
    const s = await scheduled(b);
    const watch = s.keep("t1", {
      mode: "event",
      condition: { kind: "task_status", task: 2, status: "done" },
      timeoutMs: 60_000,
    });
    b.tasks.delete("t2");
    s.scheduler.start();
    await s.scheduler.tick();
    expect(s.store.get(watch.id)).toMatchObject({
      status: "failed",
      lastError: "task #2, which this wait was on, is gone",
    });

    const b2 = board();
    b2.add({ id: "t1", number: 1 });
    const s2 = await scheduled(b2, false);
    const other = s2.keep("t1", {
      mode: "event",
      condition: { kind: "reply" },
      timeoutMs: 60_000,
    });
    s2.scheduler.start();
    await s2.scheduler.tick();
    expect(s2.store.get(other.id)).toMatchObject({
      status: "failed",
      lastError: "this host does not keep event watches",
    });
  });
});

// ---- Migration 0075 ---------------------------------------------------------------------------

describe("0075 task watch event", () => {
  const NEWEST = "0075-task-watch-event";

  it("keeps the watches there were, and lets a watch be an event one", async () => {
    const db = await database("0074-task-watch-wake");
    const now = Date.now();
    db.query(
      "INSERT INTO task (id, title, created_at, updated_at) VALUES ('t', 't', ?, ?)",
    ).run(now, now);
    db.query(
      `INSERT INTO task_watch (id, task_id, mode, status, summary, spec_json, current_state,
         next_check_at, expires_at, created_at, updated_at, finished_at, last_result_json, head_commit)
       VALUES ('w1', 't', 'declarative', 'woken', 'CI', '{"a":1}', 'green', 1, 2, 3, 4, 5, '{"data":1}', 'abc')`,
    ).run();
    expect(
      applyMigrations(
        db,
        loadMigrations().filter((m) => m.id <= NEWEST),
      ),
    ).toEqual([NEWEST]);
    expect(db.query("SELECT * FROM task_watch").get()).toMatchObject({
      id: "w1",
      mode: "declarative",
      status: "woken",
      spec_json: '{"a":1}',
      last_result_json: '{"data":1}',
      head_commit: "abc",
      finished_at: 5,
    });
    const insert = (id: string, mode: string) =>
      db
        .query(
          `INSERT INTO task_watch (id, task_id, mode, summary, spec_json, current_state,
             next_check_at, expires_at, created_at, updated_at)
           VALUES (?, 't', ?, 's', '{}', 'waiting', 0, 0, 0, 0)`,
        )
        .run(id, mode);
    insert("w2", "event");
    expect(() => insert("w3", "shell")).toThrow(/CHECK/);
    // Still one active watch per task, and still scanned by the due index.
    expect(() => insert("w4", "event")).toThrow(/UNIQUE/);
    const plan = db
      .query<{ detail: string }, []>(
        "EXPLAIN QUERY PLAN SELECT id FROM task_watch WHERE status = 'active' AND next_check_at <= 0",
      )
      .all()
      .map((row) => row.detail)
      .join("\n");
    expect(plan).toMatch(/task_watch_due/);
    // And still goes with its task.
    db.query("DELETE FROM task WHERE id = 't'").run();
    expect(db.query("SELECT COUNT(*) AS n FROM task_watch").get()).toEqual({
      n: 0,
    });
  });
});
