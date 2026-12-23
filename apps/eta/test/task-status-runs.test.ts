/**
 * A task's status and its runs are apart (#786). A status move changes the status and nothing else
 * (`done` and `cancelled` aside, which stop the runs); `start` and `stopRun` say outright what
 * happens to the runs, and the host answers when a move leaves that to choose (`moveAnswer`). A run
 * that fails is the runner's to deal with: an infrastructure failure is tried once more, anything
 * else (or a second one) blocks the task with the failure named. Captain retries nothing.
 *
 * Every test is a real host with scripted models; the executor is the scripted agent.
 */
import type {
  BoardTaskDetail,
  MachineView,
  TaskActivityView,
} from "@eta/client-contracts";
import type { Request } from "./support/models";
import type { World } from "./support/world";
import { assistantMessage } from "@eta/core/testing";
import { describe, expect, it } from "vitest";
import { connect, until } from "./support/client";
import { tempDir, testHost } from "./support/host";
import { call, HANG, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const isRun = (request: Request): boolean =>
  request.system.includes("In this task you are");

/** An executor that reports at once, and a conversation member that has nothing to say. */
const finishes = (request: Request) =>
  !isRun(request)
    ? say("ok")
    : request.lastRole === "toolResult"
      ? say("finished")
      : call("finish_task", { summary: "All done." });

async function room(respond: Parameters<typeof scriptedModels>[0]) {
  const { models, requests } = scriptedModels(respond);
  const w = await world({ models });
  const ada = await w.agent("Ada");
  const project = await w.project();
  const group = await w.group(project.id, [ada.id], "status");
  await w.watch(group.id);
  return { w, ada, project, group, requests };
}
type Room = Awaited<ReturnType<typeof room>>;

const make = (
  r: Room,
  title: string,
  status: "todo" | "backlog" = "todo",
): BoardTaskDetail =>
  r.w.host.product.board.create(
    {
      title,
      description: `Do ${title}`,
      status,
      conversationId: r.group.id,
      workspace: "local",
    },
    { kind: "agent", agentId: r.ada.id },
  );

interface RunRow {
  id: string;
  status: string;
  continues_run_id: string | null;
  session_id: string | null;
  error: string | null;
  error_code: string | null;
}

const runsOf = (
  w: { host: Pick<World["host"], "db"> },
  taskId: string,
): RunRow[] =>
  w.host.db
    .query<RunRow, [string]>(
      `SELECT id, status, continues_run_id, session_id, error, error_code
         FROM task_run WHERE task_id = ? AND agent_id IS NULL ORDER BY created_at, rowid`,
    )
    .all(taskId);

const statuses = (w: World, taskId: string): string[] =>
  runsOf(w, taskId).map((run) => run.status);

const taskOf = (w: World, id: string): BoardTaskDetail =>
  w.host.product.board.detail(id)!;

const ended = (w: World, id: string): boolean =>
  runsOf(w, id).every(
    (run) => !["queued", "starting", "running"].includes(run.status),
  );

const lastStatusEntry = (w: World, id: string): TaskActivityView | undefined =>
  w.host.product.board
    .activity(id)
    .filter((entry) => entry.kind === "status")
    .at(-1);

const primaryOf = (w: World): MachineView =>
  w.client
    .section<MachineView[]>("machines", "list")!
    .find((machine) => machine.kind === "primary")!;

/** A little while for anything that would happen on its own to happen. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

describe("a status move", () => {
  it("starts nothing by itself: a task out of the backlog that never ran stays without a run", async () => {
    const r = await room(finishes);
    const task = make(r, "Parked", "backlog");
    await r.w.client.call("tasks", "update", {
      taskId: task.id,
      status: "todo",
    });
    await settle();
    expect(taskOf(r.w, task.id).status).toBe("todo");
    expect(runsOf(r.w, task.id)).toEqual([]);
  });

  it("still starts a task created in todo, and still stops runs on done", async () => {
    const r = await room((request) => (isRun(request) ? HANG : say("ok")));
    const task = make(r, "Made");
    await until(() => statuses(r.w, task.id)[0] === "running");
    await r.w.client.call("tasks", "update", {
      taskId: task.id,
      status: "done",
    });
    await until(() => statuses(r.w, task.id)[0] === "interrupted");
  });

  it("leaves a run that is going alone when nothing is chosen", async () => {
    const r = await room((request) => (isRun(request) ? HANG : say("ok")));
    const task = make(r, "Busy");
    await until(() => statuses(r.w, task.id)[0] === "running");
    await r.w.client.call("tasks", "update", {
      taskId: task.id,
      status: "backlog",
    });
    await settle();
    expect(taskOf(r.w, task.id).status).toBe("backlog");
    expect(statuses(r.w, task.id)).toEqual(["running"]);
  });
});

describe("the explicit choices", () => {
  it("start: starts the first run of a task that never ran", async () => {
    const r = await room(finishes);
    const task = make(r, "Go", "backlog");
    await r.w.client.call("tasks", "update", {
      taskId: task.id,
      status: "todo",
      start: true,
    });
    await until(() => taskOf(r.w, task.id).status === "in_review");
    await until(() => ended(r.w, task.id));
    expect(runsOf(r.w, task.id)).toEqual([
      expect.objectContaining({ status: "completed", continues_run_id: null }),
    ]);
  });

  it("start: carries on in the session of a task that ran before", async () => {
    const r = await room(finishes);
    const task = make(r, "Again");
    await until(
      () => taskOf(r.w, task.id).status === "in_review" && ended(r.w, task.id),
    );
    // Without the choice, moving it back does nothing to its runs.
    await r.w.client.call("tasks", "update", {
      taskId: task.id,
      status: "todo",
    });
    await settle();
    expect(statuses(r.w, task.id)).toEqual(["completed"]);
    await r.w.client.call("tasks", "update", {
      taskId: task.id,
      status: "in_progress",
      start: true,
    });
    await until(() => statuses(r.w, task.id).join() === "completed,completed");
    const [first, second] = runsOf(r.w, task.id);
    expect(second!.continues_run_id).toBe(first!.id);
    expect(second!.session_id).toBe(first!.session_id);
  });

  it("start: leaves a run that is going as it is", async () => {
    const r = await room((request) => (isRun(request) ? HANG : say("ok")));
    const task = make(r, "Once");
    await until(() => statuses(r.w, task.id)[0] === "running");
    await r.w.client.call("tasks", "update", {
      taskId: task.id,
      status: "in_progress",
      start: true,
    });
    await settle();
    expect(statuses(r.w, task.id)).toEqual(["running"]);
  });

  it("stopRun: stops a run that is going, and the status is what was asked", async () => {
    const r = await room((request) => (isRun(request) ? HANG : say("ok")));
    const task = make(r, "Halt");
    await until(() => statuses(r.w, task.id)[0] === "running");
    await r.w.client.call("tasks", "update", {
      taskId: task.id,
      status: "blocked",
      stopRun: true,
    });
    await until(() => statuses(r.w, task.id)[0] === "interrupted");
    expect(taskOf(r.w, task.id).status).toBe("blocked");
  });

  it("stopRun: stops a run that waits in the queue, so it never starts", async () => {
    const r = await room((request) => (isRun(request) ? HANG : say("ok")));
    await r.w.client.call("machines", "setMaxActiveRuns", {
      machineId: primaryOf(r.w).id,
      maxActiveRuns: 1,
    });
    const a = make(r, "First");
    await until(() => statuses(r.w, a.id)[0] === "running");
    const b = make(r, "Second");
    await until(() => statuses(r.w, b.id)[0] === "queued");
    await r.w.client.call("tasks", "update", {
      taskId: b.id,
      status: "backlog",
      stopRun: true,
    });
    expect(statuses(r.w, b.id)).toEqual(["interrupted"]);
    expect(runsOf(r.w, b.id)[0]!.session_id).toBeNull();
  });

  it("refuses both at once, and start where nothing runs", async () => {
    const r = await room(finishes);
    const task = make(r, "Odd", "backlog");
    await expect(
      r.w.client.call("tasks", "update", {
        taskId: task.id,
        status: "todo",
        start: true,
        stopRun: true,
      }),
    ).rejects.toThrow(/cannot both/);
    await expect(
      r.w.client.call("tasks", "update", { taskId: task.id, start: true }),
    ).rejects.toThrow(/backlog is not worked on/);
    expect(runsOf(r.w, task.id)).toEqual([]);
  });

  it("is the agents' too: update_task takes start", async () => {
    const r = await room(finishes);
    const task = make(r, "Tool", "backlog");
    const tools = r.w.host.product.board;
    // The tool goes through the same board call; the wire is not the only way in.
    tools.update(
      task.id,
      { status: "todo" },
      {
        kind: "agent",
        agentId: r.ada.id,
      },
      { start: true },
    );
    await until(() => taskOf(r.w, task.id).status === "in_review");
  });
});

describe("the question a move asks", () => {
  const answer = (w: World, taskId: string, status: string) =>
    w.client.call("tasks", "moveAnswer", { taskId, status }) as Promise<{
      answer: unknown;
    }>;

  it("offers start when a run would start, and when one would carry on", async () => {
    const r = await room(finishes);
    const fresh = make(r, "Fresh", "backlog");
    expect((await answer(r.w, fresh.id, "todo")).answer).toEqual({
      ambiguous: true,
      choices: ["start"],
      causes: ["run_would_start"],
      stopsRuns: false,
    });
    const ran = make(r, "Ran");
    await until(
      () => taskOf(r.w, ran.id).status === "in_review" && ended(r.w, ran.id),
    );
    expect((await answer(r.w, ran.id, "in_progress")).answer).toEqual({
      ambiguous: true,
      choices: ["start"],
      causes: ["run_would_continue"],
      stopsRuns: false,
    });
  });

  it("offers stopRun when a run is going", async () => {
    const r = await room((request) => (isRun(request) ? HANG : say("ok")));
    const task = make(r, "Going");
    await until(() => statuses(r.w, task.id)[0] === "running");
    expect((await answer(r.w, task.id, "in_review")).answer).toEqual({
      ambiguous: true,
      choices: ["stopRun"],
      causes: ["run_going"],
      stopsRuns: false,
    });
  });

  it("offers stopRun when a run is queued, and when comments wait to wake it", async () => {
    const r = await room((request) => (isRun(request) ? HANG : say("ok")));
    await r.w.client.call("machines", "setMaxActiveRuns", {
      machineId: primaryOf(r.w).id,
      maxActiveRuns: 1,
    });
    const a = make(r, "First");
    await until(() => statuses(r.w, a.id)[0] === "running");
    const b = make(r, "Second");
    await until(() => statuses(r.w, b.id)[0] === "queued");
    expect((await answer(r.w, b.id, "backlog")).answer).toEqual({
      ambiguous: true,
      choices: ["stopRun"],
      causes: ["run_queued"],
      stopsRuns: false,
    });
    await r.w.client.call("tasks", "comment", {
      taskId: b.id,
      body: "and the docs",
    });
    expect((await answer(r.w, b.id, "backlog")).answer).toEqual({
      ambiguous: true,
      choices: ["stopRun"],
      causes: ["run_queued", "waiting"],
      stopsRuns: false,
    });
  });

  it("asks nothing where the answer is plain", async () => {
    const r = await room((request) => (isRun(request) ? HANG : say("ok")));
    const idle = make(r, "Idle", "backlog");
    const plain = {
      ambiguous: false,
      choices: [],
      causes: [],
      stopsRuns: false,
    };
    // Where it already is; to review or blocked with nothing going; to done with nothing going.
    expect((await answer(r.w, idle.id, "backlog")).answer).toEqual(plain);
    expect((await answer(r.w, idle.id, "in_review")).answer).toEqual(plain);
    expect((await answer(r.w, idle.id, "blocked")).answer).toEqual(plain);
    expect((await answer(r.w, idle.id, "done")).answer).toEqual(plain);
    // Done and cancelled stop a run by themselves: said, not asked.
    const going = make(r, "Going");
    await until(() => statuses(r.w, going.id)[0] === "running");
    expect((await answer(r.w, going.id, "cancelled")).answer).toEqual({
      ...plain,
      causes: ["run_going"],
      stopsRuns: true,
    });
    await expect(answer(r.w, going.id, "sideways")).rejects.toThrow();
  });
});

describe("a run that fails", () => {
  it("blocks the task at once on a model error, naming it, and Captain does not retry", async () => {
    const r = await room((request) =>
      isRun(request)
        ? assistantMessage({
            stopReason: "error",
            errorMessage: '401: {"error":"invalid api key"}',
          })
        : say("ok"),
    );
    const task = make(r, "Doomed");
    await until(() => taskOf(r.w, task.id).status === "blocked");
    expect(statuses(r.w, task.id)).toEqual(["failed"]);
    const entry = lastStatusEntry(r.w, task.id)!;
    // The block is the runner's doing: it reads as the agent that ran the failed run.
    expect(entry.actor).toEqual({ kind: "agent", agentId: r.ada.id });
    expect(entry.data).toMatchObject({
      from: "in_progress",
      to: "blocked",
      reason: "run_failed",
      runId: runsOf(r.w, task.id)[0]!.id,
      error: expect.stringContaining("invalid api key"),
    });
    expect(entry.data.retried).toBeUndefined();
    // Captain looks, and runs nothing: the blocked task is raised for review instead.
    r.w.host.product.captainSupervisor.tick();
    await settle();
    expect(statuses(r.w, task.id)).toEqual(["failed"]);
    expect(
      r.w.host.product.captain.store
        .reviews()
        .filter((review) => review.taskId === task.id)
        .map((review) => review.kind),
    ).toEqual(["task_blocked"]);
  });

  it("blocks the task when the run stops without reporting", async () => {
    const r = await room((request) => say(isRun(request) ? "done?" : "ok"));
    const task = make(r, "Quiet");
    await until(() => taskOf(r.w, task.id).status === "blocked");
    expect(statuses(r.w, task.id)).toEqual(["failed"]);
    expect(lastStatusEntry(r.w, task.id)!.data).toMatchObject({
      reason: "run_failed",
      error: expect.stringContaining("finish_task"),
    });
  });

  it("tries an infrastructure failure once more, in the same session, and blocks when that fails too", async () => {
    const dataDir = await tempDir();
    const hanging = () =>
      scriptedModels((request) => (isRun(request) ? HANG : say("ok"))).models;
    const first = await world({ dataDir, models: hanging(), captain: false });
    const ada = await first.agent("Ada");
    const project = await first.project();
    const group = await first.group(project.id, [ada.id]);
    const task = first.host.product.board.create(
      {
        title: "Cut off",
        conversationId: group.id,
        workspace: "local",
        status: "todo",
      },
      { kind: "agent", agentId: ada.id },
    );
    await until(() => runsOf(first, task.id)[0]?.status === "running");
    // The host restarts under the run: an infrastructure failure, tried once more.
    await first.host.close();

    const second = await testHost({
      dataDir,
      models: hanging(),
      captain: false,
    });
    const client = await connect(`ws://127.0.0.1:${second.port}/ws`);
    await client.hello();
    await until(
      () => runsOf({ host: second }, task.id)[1]?.status === "running",
    );
    const [cut, retry] = runsOf({ host: second }, task.id);
    expect(cut).toMatchObject({
      status: "failed",
      error_code: "restart",
      error: "The server restarted before this run finished.",
    });
    expect(retry!.continues_run_id).toBe(cut!.id);
    expect(retry!.session_id).toBe(cut!.session_id);
    const status = () =>
      second.db
        .query<{ status: string }, [string]>(
          "SELECT status FROM task WHERE id = ?",
        )
        .get(task.id)!.status;
    expect(status()).toBe("in_progress");
    client.close();
    // It is cut off again: tried once already, so the task is blocked and nothing runs again.
    await second.close();

    const third = await testHost({
      dataDir,
      models: hanging(),
      captain: false,
    });
    const rows = runsOf({ host: third }, task.id);
    expect(rows.map((run) => run.status)).toEqual(["failed", "failed"]);
    const entry = third.db
      .query<{ data: string }, [string]>(
        `SELECT data FROM task_activity WHERE task_id = ? AND kind = 'status'
          ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(task.id)!;
    expect(JSON.parse(entry.data)).toMatchObject({
      to: "blocked",
      reason: "run_failed",
      runId: rows[1]!.id,
      retried: true,
    });
    await settle();
    expect(runsOf({ host: third }, task.id)).toHaveLength(2);
  });
});
