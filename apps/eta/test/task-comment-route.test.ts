/**
 * Comments are speech: whom a comment on a task wakes is one rule for the user and for agents
 * (`board.routeComment`). Without @ it goes to the executor; with @ only to the agents named; an
 * agent's own comment never wakes itself; `wake: false` wakes nobody; agents' comments wake agents
 * a bounded number of times between two of the user's. `tasks.commentRoute` is that answer for a
 * draft comment. The runner is off: these are the board's answers and what it records.
 */
import type { TaskActor, TaskCommentRoute } from "@eta/client-contracts";
import { TASK_AGENT_WAKES } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { say, scriptedModels } from "./support/models";
import { world } from "./support/world";

async function board() {
  const { models } = scriptedModels(() => say("ok"));
  const w = await world({ models, captain: false, tasks: { runs: false } });
  const ada = await w.agent("Ada");
  const bea = await w.agent("Bea");
  const project = await w.project();
  const group = await w.group(project.id, [ada.id, bea.id], "ui");
  const task = w.host.product.board.create(
    {
      title: "Dark mode",
      description: "Do dark mode",
      status: "todo",
      conversationId: group.id,
      workspace: "local",
    },
    { kind: "agent", agentId: ada.id },
  );
  const as = (agentId: string): TaskActor => ({ kind: "agent", agentId });
  const preview = async (mentions?: string[]) =>
    (
      (await w.client.call("tasks", "commentRoute", {
        taskId: task.id,
        ...(mentions === undefined ? {} : { mentions }),
      })) as { route: TaskCommentRoute }
    ).route;
  return { w, ada, bea, group, task, as, preview, b: w.host.product.board };
}

describe("whom a comment wakes", () => {
  it("previews a draft comment for the user: executor, @mention, or none with the reason", async () => {
    const { ada, bea, task, preview, b } = await board();
    const before = b.activity(task.id).length;

    expect(await preview()).toEqual({
      reason: "executor",
      recipients: [{ agentId: ada.id, reason: "executor" }],
    });
    // An @ goes only to whom it names: the executor is not woken by a comment for Bea.
    expect(await preview([bea.id])).toEqual({
      reason: "mention",
      recipients: [{ agentId: bea.id, reason: "mention" }],
    });
    expect(await preview([ada.id, bea.id])).toEqual({
      reason: "mention",
      recipients: [
        { agentId: ada.id, reason: "mention" },
        { agentId: bea.id, reason: "mention" },
      ],
    });
    // Nothing is recorded by asking.
    expect(b.activity(task.id)).toHaveLength(before);

    // A task nobody works any more: the executor is not woken, a mentioned agent still answers.
    b.update(task.id, { status: "done" }, { kind: "user", agentId: null });
    expect(await preview()).toEqual({
      reason: "none",
      recipients: [],
      quiet: "not_worked",
    });
    expect((await preview([bea.id])).recipients).toEqual([
      { agentId: bea.id, reason: "mention" },
    ]);
  });

  it("never wakes an agent with its own comment from the same task session (or default omitted fromTaskId), by @ or without", async () => {
    const { ada, bea, task, as, b } = await board();
    // Default (omitted fromTaskId) preserves same-task self-wake suppression for direct callers.
    expect(b.routeComment(task.id, as(ada.id))).toEqual({
      reason: "none",
      recipients: [],
      quiet: "own_comment",
    });
    expect(b.routeComment(task.id, as(bea.id), { mentions: [bea.id] })).toEqual(
      {
        reason: "none",
        recipients: [],
        quiet: "own_comment",
      },
    );
    // Explicit same-task origin (fromTaskId === task.id) also suppresses self-wake.
    expect(
      b.routeComment(task.id, as(ada.id), { fromTaskId: task.id }),
    ).toEqual({
      reason: "none",
      recipients: [],
      quiet: "own_comment",
    });
    expect(
      b.routeComment(task.id, as(bea.id), {
        mentions: [bea.id],
        fromTaskId: task.id,
      }),
    ).toEqual({
      reason: "none",
      recipients: [],
      quiet: "own_comment",
    });
    // Naming itself and another inside the same task wakes only the other.
    expect(
      b.routeComment(task.id, as(bea.id), {
        mentions: [bea.id, ada.id],
        fromTaskId: task.id,
      }).recipients,
    ).toEqual([{ agentId: ada.id, reason: "mention" }]);
    const { activity, route } = b.comment(task.id, "Progress.", as(ada.id), {
      fromTaskId: task.id,
    });
    expect(route?.quiet).toBe("own_comment");
    expect(activity.data.wakes).toBeUndefined();
    const omitted = b.comment(task.id, "Default note.", as(ada.id));
    expect(omitted.route?.quiet).toBe("own_comment");
    expect(omitted.activity.data.wakes).toBeUndefined();
  });

  it("wakes the same agent's executor when commenting across scopes, while respecting wake: false, not_worked, and budget", async () => {
    const { ada, group, task, as, b } = await board();
    // Conversation scope (fromTaskId: null) wakes Ada's executor with or without @Ada.
    expect(b.routeComment(task.id, as(ada.id), { fromTaskId: null })).toEqual({
      reason: "executor",
      recipients: [{ agentId: ada.id, reason: "executor" }],
    });
    expect(
      b.routeComment(task.id, as(ada.id), {
        mentions: [ada.id],
        fromTaskId: null,
      }),
    ).toEqual({
      reason: "mention",
      recipients: [{ agentId: ada.id, reason: "mention" }],
    });
    // Another task's scope also wakes Ada's executor.
    expect(
      b.routeComment(task.id, as(ada.id), { fromTaskId: "other-task" }),
    ).toEqual({
      reason: "executor",
      recipients: [{ agentId: ada.id, reason: "executor" }],
    });
    const plain = b.comment(task.id, "Follow up from chat.", as(ada.id), {
      fromTaskId: null,
    });
    expect(plain.route).toEqual({
      reason: "executor",
      recipients: [{ agentId: ada.id, reason: "executor" }],
    });
    expect(plain.activity.data).toMatchObject({ wakes: [ada.id] });
    const mentioned = b.comment(task.id, "@Ada check this.", as(ada.id), {
      mentions: [ada.id],
      fromTaskId: null,
    });
    expect(mentioned.route).toEqual({
      reason: "mention",
      recipients: [{ agentId: ada.id, reason: "mention" }],
    });
    expect(mentioned.activity.data).toMatchObject({
      mentions: [ada.id],
      wakes: [ada.id],
    });

    // wake: false still suppresses the wake cross-scope.
    const quiet = b.comment(task.id, "FYI only.", as(ada.id), {
      wake: false,
      fromTaskId: null,
    });
    expect(quiet.route).toEqual({
      reason: "none",
      recipients: [],
      quiet: "wake_off",
    });
    expect(quiet.activity.data.wakes).toBeUndefined();

    // Respects TASK_AGENT_WAKES (2 already spent above).
    for (let i = 2; i < TASK_AGENT_WAKES; i++) {
      expect(
        b.comment(task.id, `Cross-scope ${i}`, as(ada.id), { fromTaskId: null })
          .route?.recipients,
      ).toEqual([{ agentId: ada.id, reason: "executor" }]);
    }
    expect(
      b.comment(task.id, "Over budget", as(ada.id), { fromTaskId: null }).route,
    ).toEqual({
      reason: "none",
      recipients: [],
      quiet: "budget",
    });
    // User comment resets the budget.
    b.comment(task.id, "Reset budget", { kind: "user", agentId: null });
    expect(
      b.comment(task.id, "After reset", as(ada.id), { fromTaskId: null }).route
        ?.recipients,
    ).toEqual([{ agentId: ada.id, reason: "executor" }]);

    // Respects not_worked (done, backlog, cancelled, and parent tasks with subtasks).
    for (const status of ["backlog", "done", "cancelled"] as const) {
      b.update(task.id, { status }, { kind: "user", agentId: null });
      expect(b.routeComment(task.id, as(ada.id), { fromTaskId: null })).toEqual(
        {
          reason: "none",
          recipients: [],
          quiet: "not_worked",
        },
      );
      expect(
        b.routeComment(task.id, as(ada.id), {
          mentions: [ada.id],
          fromTaskId: null,
        }),
      ).toEqual({
        reason: "none",
        recipients: [],
        quiet: "not_worked",
      });
    }
    b.update(task.id, { status: "todo" }, { kind: "user", agentId: null });
    b.create(
      {
        title: "Subtask",
        status: "backlog",
        conversationId: group.id,
        parent: task.id,
        workspace: "local",
      },
      as(ada.id),
    );
    expect(b.routeComment(task.id, as(ada.id), { fromTaskId: null })).toEqual({
      reason: "none",
      recipients: [],
      quiet: "not_worked",
    });
  });

  it("routes an agent's comment as the user's: to the executor, or to whom it @mentions", async () => {
    const { ada, bea, task, as, b } = await board();
    const plain = b.comment(task.id, "Redo the border.", as(bea.id));
    expect(plain.route).toEqual({
      reason: "executor",
      recipients: [{ agentId: ada.id, reason: "executor" }],
    });
    expect(plain.activity.data).toMatchObject({ wakes: [ada.id] });
    const asked = b.comment(task.id, "@Bea is this right?", as(ada.id), {
      mentions: [bea.id],
    });
    expect(asked.route?.recipients).toEqual([
      { agentId: bea.id, reason: "mention" },
    ]);
    expect(asked.activity.data).toMatchObject({
      mentions: [bea.id],
      wakes: [bea.id],
    });
  });

  it("wake: false records the comment and wakes nobody", async () => {
    const { bea, task, as, b } = await board();
    const { activity, route } = b.comment(task.id, "Approved.", as(bea.id), {
      wake: false,
    });
    expect(route).toEqual({
      reason: "none",
      recipients: [],
      quiet: "wake_off",
    });
    expect(activity.body).toBe("Approved.");
    expect(activity.data.wakes).toBeUndefined();
  });

  it("takes the user's note (wake: false) over the wire, previewed and sent", async () => {
    const { w, task } = await board();
    const quiet = { reason: "none", recipients: [], quiet: "wake_off" };
    expect(
      (
        (await w.client.call("tasks", "commentRoute", {
          taskId: task.id,
          wake: false,
        })) as { route: TaskCommentRoute }
      ).route,
    ).toEqual(quiet);
    const sent = (await w.client.call("tasks", "comment", {
      taskId: task.id,
      body: "Just a note.",
      wake: false,
    })) as { route: TaskCommentRoute; activity: { data: { wakes?: unknown } } };
    expect(sent.route).toEqual(quiet);
    expect(sent.activity.data.wakes).toBeUndefined();
  });

  it("lets agents' comments wake agents a bounded number of times until the user speaks", async () => {
    const { ada, bea, task, as, b } = await board();
    for (let i = 0; i < TASK_AGENT_WAKES; i++) {
      expect(
        b.comment(task.id, `Again ${i}`, as(bea.id)).route?.recipients,
      ).toEqual([{ agentId: ada.id, reason: "executor" }]);
      // Comments that wake nobody do not count.
      b.comment(task.id, `Noted ${i}`, as(ada.id), { fromTaskId: task.id });
    }
    expect(b.comment(task.id, "Once more", as(bea.id)).route).toEqual({
      reason: "none",
      recipients: [],
      quiet: "budget",
    });
    // The user's own comments are never held back, and they start the count again.
    expect(
      b.comment(task.id, "Go on", { kind: "user", agentId: null }).route
        ?.recipients,
    ).toEqual([{ agentId: ada.id, reason: "executor" }]);
    expect(b.comment(task.id, "Thanks", as(bea.id)).route?.recipients).toEqual([
      { agentId: ada.id, reason: "executor" },
    ]);
  });
});
