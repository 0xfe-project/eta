/**
 * Mentions on a task. The user's comment can call another agent into the task's thread: it is
 * woken in a run of its own on the task, in a session of its own that it carries on the next time,
 * and answers with `comment_task` without taking the work over. A task that came from a group can
 * only call in that group's members. Every test is a real host with scripted models.
 */
import type { BoardTaskDetail } from "@eta/client-contracts";
import type { Answer, Request } from "./support/models";
import type { World } from "./support/world";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

/** A request of a session on a task (the executor's or a mentioned agent's). */
const onTask = (request: Request): boolean =>
  request.system.includes("In this task you are");

interface RunRow {
  id: string;
  agent_id: string | null;
  status: string;
  session_id: string | null;
  continues_run_id: string | null;
}

const runsOf = (w: World, taskId: string): RunRow[] =>
  w.host.db
    .query<RunRow, [string]>(
      "SELECT * FROM task_run WHERE task_id = ? ORDER BY created_at, rowid",
    )
    .all(taskId);

const ended = (w: World, taskId: string): boolean =>
  runsOf(w, taskId).every(
    (run) => !["queued", "starting", "running"].includes(run.status),
  );

const comments = (w: World, taskId: string) =>
  w.host.product.board
    .activity(taskId)
    .filter((entry) => entry.kind === "comment")
    .map((entry) => ({ by: entry.actor.agentId, body: entry.body }));

/**
 * Ada executes and reports at once; Bea, mentioned, answers with `comment_task` (or, with
 * `silent`, only says it). By default her answer is for the user and wakes nobody (`wake: false`);
 * `answer` changes what she passes. Dan is a third member of the group; Cy is an agent outside it.
 * `ada` scripts the executor's turns before the default ones.
 */
async function room(
  options: {
    silent?: boolean;
    answer?: Record<string, unknown>;
    ada?: (request: Request) => Answer | undefined;
  } = {},
) {
  const { models, requests } = scriptedModels((request) => {
    if (!onTask(request)) return say("ok");
    if (request.agent === "Bea") {
      if (options.silent === true || request.lastRole === "toolResult")
        return say("Use the border variable.");
      return call("comment_task", {
        body: "Use the border variable.",
        wake: false,
        ...options.answer,
      });
    }
    if (request.agent === "Dan")
      return request.lastRole === "toolResult"
        ? say("checked")
        : call("comment_task", { body: "Checked it.", wake: false });
    const scripted = options.ada?.(request);
    if (scripted !== undefined) return scripted;
    return request.lastRole === "toolResult"
      ? say("finished")
      : call("finish_task", { summary: "Done." });
  });
  const w = await world({ models });
  const ada = await w.agent("Ada");
  const bea = await w.agent("Bea");
  const cy = await w.agent("Cy");
  const dan = await w.agent("Dan");
  const project = await w.project();
  const group = await w.group(project.id, [ada.id, bea.id, dan.id], "ui");
  await w.watch(group.id);
  const task: BoardTaskDetail = w.host.product.board.create(
    {
      title: "Dark mode",
      description: "Do dark mode",
      status: "todo",
      conversationId: group.id,
      workspace: "local",
    },
    { kind: "agent", agentId: ada.id },
  );
  await until(
    () =>
      runsOf(w, task.id).length === 1 &&
      ended(w, task.id) &&
      w.host.product.board.detail(task.id)?.status === "in_review",
  );
  return { w, ada, bea, cy, dan, task, requests };
}

/** The comment with this body, as the board keeps it. */
const entry = (w: World, taskId: string, body: string) =>
  w.host.product.board
    .activity(taskId)
    .find((item) => item.kind === "comment" && item.body === body);

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("a mention on a task", () => {
  it("wakes the mentioned agent in a run of its own, which answers in the thread and leaves the task alone", async () => {
    const r = await room();
    await r.w.client.call("tasks", "comment", {
      taskId: r.task.id,
      body: "@Bea how should dark mode look?",
      mentions: [r.bea.id],
    });
    await until(
      () => runsOf(r.w, r.task.id).length === 2 && ended(r.w, r.task.id),
    );

    const [executor, mentioned] = runsOf(r.w, r.task.id);
    expect(executor!.agent_id).toBeNull();
    expect(mentioned).toMatchObject({
      agent_id: r.bea.id,
      status: "completed",
    });
    // A session of its own, not the executor's.
    expect(mentioned!.session_id).not.toBe(executor!.session_id);
    // Her answer is in the thread in her name, and the comment remembers whom it called.
    expect(comments(r.w, r.task.id)).toContainEqual({
      by: r.bea.id,
      body: "Use the border variable.",
    });
    expect(
      r.w.host.product.board
        .activity(r.task.id)
        .find((entry) => entry.body === "@Bea how should dark mode look?")
        ?.data,
    ).toMatchObject({ mentions: [r.bea.id] });
    // She answers; she does not execute. The task stays where the executor left it, and the board
    // says how the executor's run went, not hers.
    const asked = r.requests.find((request) => request.agent === "Bea")!;
    expect(asked.tools).toEqual(
      expect.arrayContaining(["comment_task", "get_task"]),
    );
    expect(asked.tools).not.toContain("finish_task");
    expect(asked.tools).not.toContain("update_task");
    expect(asked.transcript[0]).toContain("you were mentioned on task #1");
    expect(asked.transcript[0]).toContain("@Bea how should dark mode look?");
    expect(asked.transcript[0]).toContain("every provable issue in one pass");
    expect(asked.transcript[0]).toContain("a GAP never counts as PASS");
    expect(asked.transcript[0]).toContain(
      "without pasting raw command or log dumps",
    );
    const detail = r.w.host.product.board.detail(r.task.id)!;
    expect(detail.status).toBe("in_review");
    expect(detail.runs.map((run) => run.agentId)).toEqual([null, r.bea.id]);
    // The board's card times the executor's run, not her answer.
    expect(detail.runStatus).toBe("completed");
    expect(detail.runStartedAt).toBe(detail.runs[0]!.startedAt);
    // The comment was for Bea: the executor was not woken by it, nor by her answer.
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(runsOf(r.w, r.task.id)).toHaveLength(2);
  });

  it("carries on in the mentioned agent's own session the next time it is mentioned", async () => {
    const r = await room();
    for (const body of ["@Bea first?", "@Bea second?"]) {
      await r.w.client.call("tasks", "comment", {
        taskId: r.task.id,
        body,
        mentions: [r.bea.id],
      });
      await until(() => ended(r.w, r.task.id));
    }
    await until(() => runsOf(r.w, r.task.id).length === 3);
    await until(() => ended(r.w, r.task.id));
    const [, first, second] = runsOf(r.w, r.task.id);
    expect(second!.agent_id).toBe(r.bea.id);
    expect(second!.continues_run_id).toBe(first!.id);
    expect(second!.session_id).toBe(first!.session_id);
  });

  it("wakes the executor too when the comment mentions it", async () => {
    const r = await room();
    await r.w.client.call("tasks", "comment", {
      taskId: r.task.id,
      body: "@Ada @Bea both of you",
      mentions: [r.ada.id, r.bea.id],
    });
    await until(
      () => runsOf(r.w, r.task.id).length === 3 && ended(r.w, r.task.id),
    );
    // Two runs are the executor's (the claim and the mention), one is Bea's: Ada is not woken
    // as a mentioned agent besides.
    const agents = runsOf(r.w, r.task.id).map((run) => run.agent_id);
    expect(agents.filter((agent) => agent === null)).toHaveLength(2);
    expect(agents.filter((agent) => agent !== null)).toEqual([r.bea.id]);
  });

  it("posts what the mentioned agent said last when it stops without comment_task", async () => {
    const r = await room({ silent: true });
    await r.w.client.call("tasks", "comment", {
      taskId: r.task.id,
      body: "@Bea thoughts?",
      mentions: [r.bea.id],
    });
    await until(
      () => runsOf(r.w, r.task.id).length === 2 && ended(r.w, r.task.id),
    );
    expect(comments(r.w, r.task.id)).toContainEqual({
      by: r.bea.id,
      body: "Use the border variable.",
    });
  });

  it("can only call in members of the group the task came from", async () => {
    const r = await room();
    await expect(
      r.w.client.call("tasks", "comment", {
        taskId: r.task.id,
        body: "@Cy have a look",
        mentions: [r.cy.id],
      }),
    ).rejects.toThrow(/only members of the group/);
    expect(comments(r.w, r.task.id)).not.toContainEqual(
      expect.objectContaining({ body: "@Cy have a look" }),
    );
    expect(runsOf(r.w, r.task.id)).toHaveLength(1);
  });
});

describe("comments as speech", () => {
  it("an agent's @ wakes the mentioned agent, and not the executor", async () => {
    // Bea, called in by the user, asks Dan with an @ in her answer.
    const r = await room({
      answer: { body: "@Dan can you check the contrast?", wake: undefined },
    });
    await r.w.client.call("tasks", "comment", {
      taskId: r.task.id,
      body: "@Bea how should dark mode look?",
      mentions: [r.bea.id],
    });
    await until(
      () => runsOf(r.w, r.task.id).length === 3 && ended(r.w, r.task.id),
    );
    await settle();
    expect(runsOf(r.w, r.task.id).map((run) => run.agent_id)).toEqual([
      null,
      r.bea.id,
      r.dan.id,
    ]);
    expect(
      entry(r.w, r.task.id, "@Dan can you check the contrast?")?.data,
    ).toMatchObject({ mentions: [r.dan.id], wakes: [r.dan.id] });
    const asked = r.requests.find((request) => request.agent === "Dan")!;
    expect(asked.transcript[0]).toContain("A comment from Bea on task #1");
    // Dan's answer is said with wake: false: the executor is woken by none of it.
    expect(comments(r.w, r.task.id)).toContainEqual({
      by: r.dan.id,
      body: "Checked it.",
    });
  });

  it("the executor's @ calls an agent in, and its own comment wakes nobody", async () => {
    const r = await room({
      ada: (request) => {
        if (request.lastRole === "user" && request.last.includes("ask Bea"))
          return call("comment_task", { body: "@Bea is the border right?" });
        if (request.lastRole === "toolResult" && request.last.includes("Bea"))
          return call("comment_task", { body: "Still on it." });
        if (
          request.lastRole === "toolResult" &&
          request.last.startsWith("Commented on #1.")
        )
          return call("finish_task", { summary: "Asked Bea." });
        return undefined;
      },
    });
    await r.w.client.call("tasks", "comment", {
      taskId: r.task.id,
      body: "ask Bea about the border",
    });
    await until(
      () => runsOf(r.w, r.task.id).length === 3 && ended(r.w, r.task.id),
    );
    await settle();
    const told = r.requests
      .filter((request) => request.agent === "Ada")
      .map((request) => request.last);
    expect(told).toContain("Commented on #1. It goes to Bea.");
    expect(told).toContain("Commented on #1.");
    // The user's comment woke Ada; hers woke Bea; "Still on it." woke nobody, Ada included.
    expect(runsOf(r.w, r.task.id).map((run) => run.agent_id)).toEqual([
      null,
      null,
      r.bea.id,
    ]);
    expect(entry(r.w, r.task.id, "Still on it.")?.data.wakes).toBeUndefined();
    expect(
      entry(r.w, r.task.id, "@Bea is the border right?")?.data,
    ).toMatchObject({ mentions: [r.bea.id], wakes: [r.bea.id] });
  });

  it("an answer without @ goes to the executor: rework wakes it", async () => {
    const r = await room({
      answer: { body: "Redo the border.", wake: undefined },
    });
    await r.w.client.call("tasks", "comment", {
      taskId: r.task.id,
      body: "@Bea review this",
      mentions: [r.bea.id],
    });
    await until(
      () => runsOf(r.w, r.task.id).length === 3 && ended(r.w, r.task.id),
    );
    expect(runsOf(r.w, r.task.id).map((run) => run.agent_id)).toEqual([
      null,
      r.bea.id,
      null,
    ]);
    expect(entry(r.w, r.task.id, "Redo the border.")?.data.wakes).toEqual([
      r.ada.id,
    ]);
    expect(
      r.requests.some(
        (request) =>
          request.agent === "Ada" &&
          request.transcript.some((line) =>
            line.includes("A comment from Bea on task #1:\n\nRedo the border."),
          ),
      ),
    ).toBe(true);
  });

  it("wake: false records the comment and wakes nobody", async () => {
    const r = await room();
    await r.w.client.call("tasks", "comment", {
      taskId: r.task.id,
      body: "@Bea looks fine?",
      mentions: [r.bea.id],
    });
    await until(
      () => runsOf(r.w, r.task.id).length === 2 && ended(r.w, r.task.id),
    );
    await settle();
    expect(runsOf(r.w, r.task.id)).toHaveLength(2);
    const answer = entry(r.w, r.task.id, "Use the border variable.")!;
    expect(answer.actor.agentId).toBe(r.bea.id);
    expect(answer.data.wakes).toBeUndefined();
    const result = r.requests.find(
      (request) => request.agent === "Bea" && request.lastRole === "toolResult",
    )!;
    expect(result.last).toBe(
      "Your answer is in the thread of #1. It wakes nobody: you passed wake: false.",
    );
  });
});
