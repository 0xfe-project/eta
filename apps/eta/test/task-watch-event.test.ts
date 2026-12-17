/**
 * Waits on eta's own events (#1285 H): `wait_external` with `mode: "event"` — a reply on the task,
 * another task's status, the task's subtasks — on a real host with a scripted executor.
 *
 * Nothing here moves a clock or makes a watch due by hand except the timeout tests (which move
 * `expires_at` into the past) and the restart tests (which change the board while no host runs):
 * an event watch is woken by the comment or status change itself.
 */
import type { BoardTaskDetail } from "@eta/client-contracts";
import type { Request } from "./support/models";
import type { World } from "./support/world";
import { describe, expect, it } from "vitest";
import { databasePath, openDatabase } from "../src/db";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

// ---- The executor -----------------------------------------------------------------------------

const isRun = (request: Request): boolean =>
  request.system.includes("In this task you are");

const WAKE = "Your external wait on task";

type Reply = ReturnType<typeof say>;

/** What Ada does in one task: its first turn, a tool's answer, a wake. */
interface Plan {
  /** The first turn; default: wait on `watch`. */
  first?: (request: Request) => Reply;
  watch?: () => Record<string, unknown>;
  /** A tool answer that is not wait_external's. */
  result?: (request: Request) => Reply;
  onWake?: (request: Request) => Reply;
}

const waitOn = (watch: Record<string, unknown>, summary = "the event") =>
  call("wait_external", { summary, watch });

/**
 * Ada, executing tasks by title (each task's description is `Do <title>.`): what `plans` says for
 * that title, else she reports at once.
 */
function ada(plans: Record<string, Plan>) {
  return (request: Request): Reply => {
    if (!isRun(request)) return say("ok");
    const brief = request.transcript[0] ?? "";
    const title = Object.keys(plans).find((name) =>
      brief.includes(`Do ${name}.`),
    );
    const plan = title === undefined ? undefined : plans[title];
    if (request.lastRole === "toolResult") {
      if (request.last.startsWith("Nothing to wait for"))
        return call("finish_task", { summary: "It had happened already." });
      if (request.last.startsWith("Waiting on")) return say("Parked.");
      if (request.last.includes("The watch was not kept"))
        return say("Could not wait.");
      return plan?.result?.(request) ?? say("ok");
    }
    if (request.last.includes(WAKE))
      return (
        plan?.onWake?.(request) ?? call("finish_task", { summary: "Woken." })
      );
    if (plan === undefined) return call("finish_task", { summary: "Done." });
    return plan.first?.(request) ?? waitOn(plan.watch!());
  };
}

async function room(
  respond: (request: Request) => Reply,
  options: { dataDir?: string } = {},
) {
  const { models, requests } = scriptedModels(respond);
  const w = await world({
    models,
    captain: false,
    ...(options.dataDir === undefined ? {} : { dataDir: options.dataDir }),
  });
  const ada = await w.agent("Ada");
  const bea = await w.agent("Bea");
  const cy = await w.agent("Cy");
  const project = await w.project();
  const group = await w.group(project.id, [ada.id, bea.id, cy.id], "events");
  await w.watch(group.id);
  return { w, ada, bea, cy, project, group, requests };
}
type Room = Awaited<ReturnType<typeof room>>;

const make = (
  r: Pick<Room, "w" | "ada" | "group">,
  title: string,
  extra: { status?: "todo" | "backlog" } = {},
): BoardTaskDetail =>
  r.w.host.product.board.create(
    {
      title,
      description: `Do ${title}.`,
      status: extra.status ?? "todo",
      conversationId: r.group.id,
      workspace: "local",
    },
    { kind: "agent", agentId: r.ada.id },
  );

interface RunRow {
  id: string;
  status: string;
  session_id: string | null;
  continues_run_id: string | null;
}

const runsOf = (w: World, taskId: string): RunRow[] =>
  w.host.db
    .query<RunRow, [string]>(
      "SELECT id, status, session_id, continues_run_id FROM task_run WHERE task_id = ? ORDER BY created_at, rowid",
    )
    .all(taskId);

const statuses = (w: World, taskId: string): string =>
  runsOf(w, taskId)
    .map((run) => run.status)
    .join();

const statusOf = (w: World, taskId: string) =>
  w.host.product.board.detail(taskId)!.status;

const watchesOf = (w: World, taskId: string) =>
  w.host.product.watches.store.ofTask(taskId);

/** The executor's turns that a wait's end woke, in order. */
const wakes = (requests: Request[], title: string): string[] =>
  requests
    .filter(
      (request) =>
        isRun(request) &&
        request.lastRole === "user" &&
        (request.transcript[0] ?? "").includes(`Do ${title}.`) &&
        request.last.includes(WAKE),
    )
    .map((request) => request.last);

/** A task parked: its runs all completed, its watch active. */
async function parked(w: World, taskId: string): Promise<void> {
  await until(
    () =>
      runsOf(w, taskId).length > 0 &&
      runsOf(w, taskId).every((run) => run.status === "completed") &&
      watchesOf(w, taskId).some((watch) => watch.status === "active"),
  );
}

/** Let every active watch's time run out, and the scheduler see it. */
async function expire(w: World): Promise<void> {
  w.host.db.run("UPDATE task_watch SET expires_at = 0 WHERE status = 'active'");
  await w.host.product.watches.scheduler.tick();
}

const toolAnswer = (requests: Request[], prefix: string) =>
  requests.find(
    (request) =>
      request.lastRole === "toolResult" && request.last.startsWith(prefix),
  );

const comment = (
  w: World,
  taskId: string,
  body: string,
  agentId: string,
): void => {
  w.host.product.board.comment(taskId, body, { kind: "agent", agentId });
};

// ---- reply ------------------------------------------------------------------------------------

describe("reply", () => {
  it("parks with no polling, holds another agent's comment, and wakes on the reply it waits for", async () => {
    const r = await room(
      ada({
        Ask: {
          watch: () => ({
            mode: "event",
            condition: { kind: "reply", from: "Bea" },
            handoff: "HANDOFF: use Bea's answer.",
            timeoutMs: 3_600_000,
          }),
        },
      }),
    );
    const task = make(r, "Ask");
    await parked(r.w, task.id);
    const [watch] = watchesOf(r.w, task.id);
    expect(watch).toMatchObject({
      mode: "event",
      currentState: "waiting",
      phaseLabel: "waiting for a reply from Bea",
    });
    // Nothing polls it: its only check is its expiry.
    expect(watch!.nextCheckAt).toBe(watch!.expiresAt);
    expect(
      r.w.host.product.board
        .activity(task.id)
        .some(
          (entry) =>
            entry.kind === "watch" &&
            entry.body === null &&
            entry.data.event === "parked" &&
            entry.data.mode === "event" &&
            entry.data.eventSummary === "a reply from Bea" &&
            typeof entry.data.expiresAt === "number",
        ),
    ).toBe(true);

    // Cy is not who it waits for: the wait goes on and nobody is woken.
    comment(r.w, task.id, "Cy here, FYI.", r.cy.id);
    await r.w.host.product.watches.scheduler.tick();
    expect(watchesOf(r.w, task.id)[0]!.status).toBe("active");
    expect(statuses(r.w, task.id)).toBe("completed");

    comment(r.w, task.id, "Bea: the answer is 42.", r.bea.id);
    expect(watchesOf(r.w, task.id)[0]!.status).toBe("woken");
    await until(() => statuses(r.w, task.id) === "completed,completed");
    const [first, second] = runsOf(r.w, task.id);
    expect(second!.session_id).toBe(first!.session_id);
    const [woke] = wakes(r.requests, "Ask");
    expect(woke).toContain("Bea: the answer is 42.");
    expect(woke).toContain("what you waited for happened (Bea replied)");
    expect(woke).toContain("waiting → met (Bea replied)");
    expect(woke).toContain("HANDOFF: use Bea's answer.");
    // Cy's comment was not lost: the woken run is told it too.
    const turn = r.requests.find((request) => request.last === woke)!;
    expect(turn.transcript.join("\n")).toContain("Cy here, FYI.");
    expect(statusOf(r.w, task.id)).toBe("in_review");
  });

  it("from the user: the user's comment is the reply (woken, not cancelled)", async () => {
    const r = await room(
      ada({
        User: {
          watch: () => ({
            mode: "event",
            condition: { kind: "reply", from: "user" },
            timeoutMs: 600_000,
          }),
        },
      }),
    );
    const task = make(r, "User");
    await parked(r.w, task.id);
    await r.w.client.call("tasks", "comment", {
      taskId: task.id,
      body: "Go with plan B.",
    });
    expect(watchesOf(r.w, task.id)[0]!.status).toBe("woken");
    await until(() => statuses(r.w, task.id) === "completed,completed");
    expect(wakes(r.requests, "User")[0]).toContain("Go with plan B.");
  });

  it("is met already at creation when a reply came since `since`: nothing is kept", async () => {
    let since = "";
    const r = await room(
      ada({
        Early: {
          watch: () => ({
            mode: "event",
            condition: { kind: "reply", from: "Bea", since },
            timeoutMs: 600_000,
          }),
        },
      }),
    );
    // The task is in the backlog while Bea answers; then it starts and asks.
    const task = make(r, "Early", { status: "backlog" });
    since = new Date(Date.now() - 1000).toISOString();
    comment(r.w, task.id, "Bea answered early.", r.bea.id);
    await r.w.client.call("tasks", "update", {
      taskId: task.id,
      status: "todo",
      start: true,
    });
    await until(() => statusOf(r.w, task.id) === "in_review");
    expect(watchesOf(r.w, task.id)).toEqual([]);
    const answer = toolAnswer(r.requests, "Nothing to wait for")!;
    expect(answer.last).toContain("Bea replied");
    expect(answer.last).toContain("Bea answered early.");
  });

  it("times out and wakes the executor", async () => {
    const r = await room(
      ada({
        Silent: {
          watch: () => ({
            mode: "event",
            condition: { kind: "reply" },
            timeoutMs: 600_000,
          }),
        },
      }),
    );
    const task = make(r, "Silent");
    await parked(r.w, task.id);
    await expire(r.w);
    expect(watchesOf(r.w, task.id)[0]!.status).toBe("timed_out");
    await until(() => statuses(r.w, task.id) === "completed,completed");
    expect(wakes(r.requests, "Silent")[0]).toContain("it ran out of time");
  });

  it("refuses an unknown agent for the live run to fix", async () => {
    const r = await room(
      ada({
        Nobody: {
          watch: () => ({
            mode: "event",
            condition: { kind: "reply", from: "Zed" },
            timeoutMs: 600_000,
          }),
        },
      }),
    );
    const task = make(r, "Nobody");
    await until(
      () => toolAnswer(r.requests, "The watch was not kept") !== undefined,
    );
    expect(toolAnswer(r.requests, "The watch was not kept")!.last).toContain(
      'condition.from: no agent is called "Zed"',
    );
    expect(watchesOf(r.w, task.id)).toEqual([]);
  });

  it("across a restart: a reply written while the host was down wakes on start", async () => {
    const dataDir = await tempDir();
    const plans = {
      Restart: {
        watch: () => ({
          mode: "event",
          condition: { kind: "reply", from: "Bea" },
          timeoutMs: 3_600_000,
        }),
      },
    };
    const r = await room(ada(plans), { dataDir });
    const task = make(r, "Restart");
    await parked(r.w, task.id);
    await r.w.host.close();

    // Bea's reply lands in the rows while nothing runs (as a crash between write and wake would).
    const db = openDatabase(databasePath(dataDir));
    db.query(
      `INSERT INTO task_activity (id, task_id, kind, actor, actor_agent, body, created_at)
       VALUES (?, ?, 'comment', 'agent', ?, ?, ?)`,
    ).run(
      crypto.randomUUID(),
      task.id,
      r.bea.id,
      "Bea, while down.",
      Date.now(),
    );
    db.close();

    const { models, requests } = scriptedModels(ada(plans));
    const again = await world({ dataDir, models, captain: false });
    await until(() => statuses(again, task.id) === "completed,completed");
    expect(watchesOf(again, task.id)[0]!.status).toBe("woken");
    const [first, second] = runsOf(again, task.id);
    expect(second!.session_id).toBe(first!.session_id);
    expect(wakes(requests, "Restart")[0]).toContain("Bea, while down.");
  });
});

// ---- shared with #778's watches --------------------------------------------------------------

describe("the self-wake fuse", () => {
  it("blocks the task after three event waits in a row that only timed out", async () => {
    const watch = () => ({
      mode: "event",
      condition: { kind: "reply", from: "Bea" },
      timeoutMs: 600_000,
    });
    const r = await room(
      ada({ Fused: { watch, onWake: () => waitOn(watch()) } }),
    );
    const task = make(r, "Fused");
    for (let round = 1; round <= 3; round++) {
      await until(
        () =>
          watchesOf(r.w, task.id).length === round &&
          watchesOf(r.w, task.id).at(-1)!.status === "active" &&
          runsOf(r.w, task.id).every((run) => run.status === "completed"),
      );
      expect(watchesOf(r.w, task.id).at(-1)!.consecutiveTimeouts).toBe(
        round - 1,
      );
      await expire(r.w);
    }
    await until(
      () => toolAnswer(r.requests, "Not waiting again") !== undefined,
    );
    expect(statusOf(r.w, task.id)).toBe("blocked");
    expect(watchesOf(r.w, task.id)).toHaveLength(3);
  });
});

// ---- task_status ------------------------------------------------------------------------------

describe("task_status", () => {
  const plansFor = (
    other: () => number,
    extra: Record<string, unknown> = {},
  ) => ({
    Waiter: {
      watch: () => ({
        mode: "event",
        condition: { kind: "task_status", task: other(), status: "done" },
        timeoutMs: 3_600_000,
        ...extra,
      }),
    },
    // The other task waits for the user to say so (it stays in progress, parked on a reply).
    Other: {
      watch: () => ({
        mode: "event",
        condition: { kind: "reply", from: "user" },
        timeoutMs: 3_600_000,
      }),
    },
  });

  it("wakes when the other task is done, not before", async () => {
    let other: BoardTaskDetail | undefined;
    const r = await room(ada(plansFor(() => other!.number)));
    other = make(r, "Other");
    await parked(r.w, other.id);
    const waiter = make(r, "Waiter");
    await parked(r.w, waiter.id);
    expect(watchesOf(r.w, waiter.id)[0]!.phaseLabel).toBe(
      `#${other.number} is in_progress`,
    );
    // in_review is not done: the wait goes on.
    await r.w.client.call("tasks", "update", {
      taskId: other.id,
      status: "in_review",
    });
    await r.w.host.product.watches.scheduler.tick();
    expect(watchesOf(r.w, waiter.id)[0]!.status).toBe("active");
    await r.w.client.call("tasks", "update", {
      taskId: other.id,
      status: "done",
    });
    await until(() => watchesOf(r.w, waiter.id)[0]!.status === "woken");
    await until(() => statuses(r.w, waiter.id) === "completed,completed");
    const [woke] = wakes(r.requests, "Waiter");
    expect(woke).toContain(`#${other.number} is done`);
    expect(woke).toContain('"status": "done"');
  });

  it("is met already at creation when the other task is there", async () => {
    let other: BoardTaskDetail | undefined;
    const r = await room(ada(plansFor(() => other!.number)));
    other = make(r, "Done before", { status: "backlog" });
    await r.w.client.call("tasks", "update", {
      taskId: other.id,
      status: "done",
    });
    const waiter = make(r, "Waiter");
    await until(() => statusOf(r.w, waiter.id) === "in_review");
    expect(watchesOf(r.w, waiter.id)).toEqual([]);
    expect(toolAnswer(r.requests, "Nothing to wait for")!.last).toContain(
      `#${other.number} is done`,
    );
  });

  it("a cancelled task wakes the wait (it will never be done); a deleted one fails it", async () => {
    let other: BoardTaskDetail | undefined;
    const r = await room(ada(plansFor(() => other!.number)));
    other = make(r, "Other");
    await parked(r.w, other.id);
    const waiter = make(r, "Waiter");
    await parked(r.w, waiter.id);
    await r.w.client.call("tasks", "update", {
      taskId: other.id,
      status: "cancelled",
    });
    await until(() => watchesOf(r.w, waiter.id)[0]!.status === "woken");
    expect(watchesOf(r.w, waiter.id)[0]!.phaseLabel).toBe(
      `#${other.number} was cancelled, so it will not be done`,
    );

    // A second wait, on a task that is then deleted.
    let gone: BoardTaskDetail | undefined;
    const r2 = await room(ada(plansFor(() => gone!.number)));
    gone = make(r2, "Gone", { status: "backlog" });
    const waiter2 = make(r2, "Waiter");
    await parked(r2.w, waiter2.id);
    r2.w.host.product.board.remove(gone.id);
    await until(() => watchesOf(r2.w, waiter2.id)[0]!.status === "failed");
    expect(watchesOf(r2.w, waiter2.id)[0]!.lastError).toBe(
      `task #${gone.number}, which this wait was on, is gone`,
    );
    await until(() => statuses(r2.w, waiter2.id) === "completed,completed");
    expect(wakes(r2.requests, "Waiter")[0]).toContain("ALERT");
  });

  it("times out, and onTimeout: block blocks the task", async () => {
    let other: BoardTaskDetail | undefined;
    const r = await room(
      ada(plansFor(() => other!.number, { onTimeout: "block" })),
    );
    other = make(r, "Other", { status: "backlog" });
    const waiter = make(r, "Waiter");
    await parked(r.w, waiter.id);
    await expire(r.w);
    expect(watchesOf(r.w, waiter.id)[0]!.status).toBe("timed_out");
    await until(() => statusOf(r.w, waiter.id) === "blocked");
    expect(statuses(r.w, waiter.id)).toBe("completed");
  });

  it("across a restart: the other task done while the host was down wakes on start", async () => {
    const dataDir = await tempDir();
    let other: BoardTaskDetail | undefined;
    const r = await room(ada(plansFor(() => other!.number)), { dataDir });
    other = make(r, "Other", { status: "backlog" });
    const waiter = make(r, "Waiter");
    await parked(r.w, waiter.id);
    await r.w.host.close();
    const db = openDatabase(databasePath(dataDir));
    db.query("UPDATE task SET status = 'done' WHERE id = ?").run(other.id);
    db.close();
    const { models, requests } = scriptedModels(
      ada(plansFor(() => other!.number)),
    );
    const again = await world({ dataDir, models, captain: false });
    await until(() => statuses(again, waiter.id) === "completed,completed");
    expect(watchesOf(again, waiter.id)[0]!.status).toBe("woken");
    expect(wakes(requests, "Waiter")[0]).toContain(`#${other.number} is done`);
  });
});

// ---- subtasks_done ----------------------------------------------------------------------------

describe("subtasks_done", () => {
  /** Ada splits Parent into `count` subtasks, then waits on them. */
  const plansFor = (count: number, extra: Record<string, unknown> = {}) => {
    let made = 0;
    const split = (): Reply =>
      made < count
        ? call("create_subtask", {
            title: `Sub ${++made}`,
            description: `Do Sub ${made}.`,
          })
        : waitOn(
            {
              mode: "event",
              condition: { kind: "subtasks_done" },
              handoff: "HANDOFF: merge the subtasks.",
              timeoutMs: 3_600_000,
              ...extra,
            },
            "the subtasks",
          );
    return {
      Parent: {
        first: split,
        result: (request: Request) =>
          request.last.startsWith("Created subtask") ? split() : say("ok"),
      },
    };
  };

  const subtasksOf = (w: World, parentId: string) =>
    w.host.product.board.graph().childrenOf(parentId);

  it("wakes the parent's executor in its session once every subtask is done or cancelled", async () => {
    const r = await room(ada(plansFor(2)));
    const parent = make(r, "Parent");
    await parked(r.w, parent.id);
    const [one, two] = subtasksOf(r.w, parent.id);
    expect(watchesOf(r.w, parent.id)[0]!.phaseLabel).toMatch(
      /of 2 subtasks open$/,
    );
    await until(
      () =>
        statusOf(r.w, one!.id) === "in_review" &&
        statusOf(r.w, two!.id) === "in_review",
    );
    await r.w.client.call("tasks", "update", {
      taskId: one!.id,
      status: "done",
    });
    await r.w.host.product.watches.scheduler.tick();
    expect(watchesOf(r.w, parent.id)[0]!.status).toBe("active");
    await r.w.client.call("tasks", "update", {
      taskId: two!.id,
      status: "cancelled",
    });
    await until(() => watchesOf(r.w, parent.id)[0]!.status === "woken");
    // The parent is not worked on itself, but its executor asked for this: it is woken, once.
    await until(() => statuses(r.w, parent.id) === "completed,completed");
    const [first, second] = runsOf(r.w, parent.id);
    expect(second!.continues_run_id).toBe(first!.id);
    expect(second!.session_id).toBe(first!.session_id);
    const [woke] = wakes(r.requests, "Parent");
    expect(woke).toContain("every subtask ended");
    expect(woke).toContain("HANDOFF: merge the subtasks.");
    expect(woke).toContain('"status": "cancelled"');
  });

  it("when the last subtask's done makes the parent done, the wait wakes instead of ending with it", async () => {
    const r = await room(ada(plansFor(1)));
    const parent = make(r, "Parent");
    await parked(r.w, parent.id);
    const [sub] = subtasksOf(r.w, parent.id);
    await until(() => statusOf(r.w, sub!.id) === "in_review");
    await r.w.client.call("tasks", "update", {
      taskId: sub!.id,
      status: "done",
    });
    expect(statusOf(r.w, parent.id)).toBe("done");
    expect(watchesOf(r.w, parent.id)[0]!.status).toBe("woken");
    await until(() => statuses(r.w, parent.id) === "completed,completed");
    expect(wakes(r.requests, "Parent")).toHaveLength(1);
    // Its summary is posted; its status stays its subtasks'.
    expect(statusOf(r.w, parent.id)).toBe("done");
  });

  it("is met already at creation when every subtask is cancelled", async () => {
    let made = false;
    let parent: BoardTaskDetail | undefined;
    const r = await room(
      ada({
        Parent: {
          first: () =>
            call("create_subtask", { title: "Sub", description: "Do Sub." }),
          result: () => {
            if (!made) {
              made = true;
              const [sub] = r.w.host.product.board
                .graph()
                .childrenOf(parent!.id);
              r.w.host.product.board.update(
                sub!.id,
                { status: "cancelled" },
                { kind: "user", agentId: null },
              );
            }
            return waitOn(
              {
                mode: "event",
                condition: { kind: "subtasks_done" },
                timeoutMs: 600_000,
              },
              "the subtasks",
            );
          },
        },
      }),
    );
    parent = make(r, "Parent");
    await until(
      () => toolAnswer(r.requests, "Nothing to wait for") !== undefined,
    );
    expect(toolAnswer(r.requests, "Nothing to wait for")!.last).toContain(
      "every subtask ended",
    );
    expect(watchesOf(r.w, parent.id)).toEqual([]);
  });

  it("refuses a task with no subtasks", async () => {
    const r = await room(
      ada({
        Lonely: {
          watch: () => ({
            mode: "event",
            condition: { kind: "subtasks_done" },
            timeoutMs: 600_000,
          }),
        },
      }),
    );
    const task = make(r, "Lonely");
    await until(
      () => toolAnswer(r.requests, "The watch was not kept") !== undefined,
    );
    expect(toolAnswer(r.requests, "The watch was not kept")!.last).toContain(
      "this task has no subtasks",
    );
    expect(watchesOf(r.w, task.id)).toEqual([]);
  });

  it("times out and wakes the parent's executor", async () => {
    const r = await room(ada(plansFor(1)));
    const parent = make(r, "Parent");
    await parked(r.w, parent.id);
    await expire(r.w);
    expect(watchesOf(r.w, parent.id)[0]!.status).toBe("timed_out");
    await until(() => statuses(r.w, parent.id) === "completed,completed");
    expect(wakes(r.requests, "Parent")[0]).toContain("it ran out of time");
  });

  it("across a restart: subtasks that ended while the host was down wake the parent on start", async () => {
    const dataDir = await tempDir();
    const r = await room(ada(plansFor(1)), { dataDir });
    const parent = make(r, "Parent");
    await parked(r.w, parent.id);
    const [sub] = subtasksOf(r.w, parent.id);
    await until(() => statuses(r.w, sub!.id) === "completed");
    await r.w.host.close();
    const db = openDatabase(databasePath(dataDir));
    db.query("UPDATE task SET status = 'done' WHERE id = ?").run(sub!.id);
    db.close();
    const { models, requests } = scriptedModels(ada(plansFor(1)));
    const again = await world({ dataDir, models, captain: false });
    await until(() => statuses(again, parent.id) === "completed,completed");
    expect(watchesOf(again, parent.id)[0]!.status).toBe("woken");
    expect(wakes(requests, "Parent")[0]).toContain("every subtask ended");
  });
});
