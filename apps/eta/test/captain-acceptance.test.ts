import { expect, it } from "vitest";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { call, gate, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const options = { captain: true, tasks: { runs: false } } as const;
const user = { kind: "user", agentId: null } as const;

it("persists mutually exclusive reviewers across restart and rejects ambiguous settings", async () => {
  const dataDir = await tempDir();
  const w = await world({ ...options, dataDir });
  const save = (patch: Record<string, unknown>) =>
    w.client.call("tasks", "setSettings", patch);
  expect(await save({})).toMatchObject({
    settings: { reactToResults: false, captainAcceptance: false },
  });
  await save({ reactToResults: true });
  expect(await save({ captainAcceptance: true })).toMatchObject({
    settings: { reactToResults: false, captainAcceptance: true },
  });
  await expect(
    save({ captainAcceptance: true, reactToResults: true }),
  ).rejects.toThrow(/mutually exclusive/);
  await expect(save({ captainAcceptance: "yes" })).rejects.toThrow(
    /captainAcceptance/,
  );
  await w.host.close();
  const restarted = await world({ ...options, dataDir });
  expect(await restarted.client.call("tasks", "setSettings", {})).toMatchObject(
    { settings: { reactToResults: false, captainAcceptance: true } },
  );
  expect(
    await restarted.client.call("tasks", "setSettings", {
      reactToResults: true,
    }),
  ).toMatchObject({
    settings: { reactToResults: true, captainAcceptance: false },
  });
});

it("reviews each blocked or submitted episode once without reacting to ordinary group traffic", async () => {
  const { models } = scriptedModels(() => say("OK"));
  const w = await world({ ...options, models });
  const { captain: c, board, captainSupervisor: s } = w.host.product;
  const a = await w.agent("Ada");
  const b = await w.agent("Ben");
  const g = (await w.group((await w.project()).id, [a.id, b.id])).id;
  await w.watch(g);
  const chat = await c.assign({
    conversationId: g,
    text: "Inspect",
    agentIds: [a.id],
  });
  await w.settled(g, chat.replyIds[0]!);
  s.tick();
  await w.client.call("conversations", "setSteward", {
    conversationId: g,
    agentId: b.id,
  });
  const sent = await w.send(g, "Tea?");
  await w.settled(g, sent.replies[0]!.id);
  const { task } = await c.dispatchTask({
    conversationId: g,
    title: "Verify",
    description: "check",
    workspace: "local",
  });
  const move = (status: "blocked" | "in_review" | "done" | "in_progress") => {
    board.update(task.id, { status }, user);
    s.tick();
  };
  move("blocked");
  move("in_progress");
  move("in_review");
  board.update(task.id, { description: "edited" }, user);
  s.tick();
  move("done");
  move("in_review");
  move("done");
  expect(
    c.store
      .reviews()
      .map((r) => r.kind)
      .sort(),
  ).toEqual([
    "assignment_settled",
    "task_blocked",
    "task_in_review",
    "task_in_review",
  ]);
});

for (const mode of [
  "enabled",
  "disabled",
  "unread",
  "switched off",
  "resubmitted",
] as const)
  it(`checks the submission before automatic acceptance (${mode})`, async () => {
    const wait = gate();
    let taskId = "";
    let read = false;
    let attempted = false;
    const { models, requests } = scriptedModels(async (req) => {
      if (req.tools.includes("finish_task"))
        return req.lastRole === "toolResult"
          ? say("Done")
          : call("finish_task", { summary: "All tests passed" });
      if (!req.tools.includes("captain_read_task")) return say("OK");
      if (!read && mode !== "unread") {
        read = true;
        return call("captain_read_task", { taskId });
      }
      if (!attempted) {
        attempted = true;
        await wait.opened;
        return call("update_task_fields", { taskId, status: "done" });
      }
      return say("Checked");
    });
    const w = await world({ captain: true, models });
    const { captain: c, board, captainSupervisor: s } = w.host.product;
    const a = await w.agent("Ada");
    const g = await w.group((await w.project()).id, [a.id]);
    const d = (await c.direct()).conversationId;
    await w.watch(d);
    if (mode !== "disabled")
      await w.client.call("tasks", "setSettings", { captainAcceptance: true });
    const task = board.create(
      {
        title: "Verify",
        description: "run tests",
        status: "backlog",
        conversationId: g.id,
        workspace: "local",
      },
      { kind: "agent", agentId: a.id },
    );
    taskId = task.id;
    board.update(taskId, { status: "in_progress" }, user, { start: true });
    try {
      await until(() => attempted);
      expect(board.find(taskId)?.status).toBe("in_review");
      if (mode === "switched off")
        await w.client.call("tasks", "setSettings", {
          captainAcceptance: false,
        });
      if (mode === "resubmitted") {
        board.update(taskId, { status: "in_progress" }, user);
        board.update(taskId, { status: "in_review" }, user);
      }
    } finally {
      wait.open();
    }
    const review = c.store.reviews().find((r) => r.kind === "task_in_review")!;
    await w.settled(d, review.replyId!);
    expect(
      requests.some((r) =>
        r.last.includes(
          mode === "disabled" ? "observe only" : "Only if verified",
        ),
      ),
    ).toBe(true);
    expect(board.find(taskId)?.status).toBe(
      mode === "enabled" ? "done" : "in_review",
    );
    if (mode === "enabled") {
      expect(board.lastStatusEntry(taskId)?.actor).toMatchObject({
        kind: "agent",
        agentId: c.identity()!.agentId,
      });
      s.tick();
      await c.observeReviews();
      expect(c.store.reviews()).toHaveLength(1);
    }
  });

it("skips an obsolete submission if the user finishes while Captain is busy", async () => {
  const hold = gate();
  const { models } = scriptedModels(async () => {
    await hold.opened;
    return say("OK");
  });
  const w = await world({ ...options, models });
  const { captain: c, board, captainSupervisor: s } = w.host.product;
  const a = await w.agent("Ada");
  const g = await w.group((await w.project()).id, [a.id]);
  const d = (await c.direct()).conversationId;
  await w.watch(d);
  const sent = await w.send(d, "Wait");
  try {
    await until(() => w.row(d, sent.replies[0]!.id)?.status === "working");
    const task = board.create(
      {
        title: "Submitted",
        conversationId: g.id,
        workspace: "local",
        status: "in_review",
      },
      { kind: "agent", agentId: a.id },
    );
    s.tick();
    expect(c.store.reviews()[0]).toMatchObject({
      kind: "task_in_review",
      status: "pending",
    });
    board.update(task.id, { status: "done" }, user);
  } finally {
    hold.open();
  }
  await w.settled(d, sent.replies[0]!.id);
  await c.observeReviews();
  expect(c.store.reviews()).toMatchObject([
    { status: "completed", messageId: null, attempts: 0 },
  ]);
  expect(w.rows(d).filter((row) => row.data.captainReview)).toHaveLength(0);
});

it("wakes once for a blocker and once for the result, with no third turn after acceptance", async () => {
  let taskId = "";
  const { models } = scriptedModels((req) => {
    if (req.tools.includes("finish_task"))
      return req.lastRole === "toolResult"
        ? say("Done")
        : call("finish_task", { summary: "Tests now pass" });
    if (!req.tools.includes("captain_read_task")) return say("OK");
    if (req.last.includes("[task_blocked]"))
      return call("control_task", {
        taskId,
        action: "continue",
        text: "Retry with the corrected input.",
      });
    if (req.last.includes("[task_in_review]"))
      return call("captain_read_task", { taskId });
    if (req.lastRole === "toolResult" && req.last.includes("Tests now pass"))
      return call("update_task_fields", { taskId, status: "done" });
    return say("Checked");
  });
  const w = await world({ captain: true, models });
  const { captain, board, captainSupervisor } = w.host.product;
  const ada = await w.agent("Ada");
  const group = await w.group((await w.project()).id, [ada.id]);
  const direct = (await captain.direct()).conversationId;
  await w.watch(direct);
  await w.client.call("tasks", "setSettings", { captainAcceptance: true });
  const dispatched = await captain.dispatchTask({
    conversationId: group.id,
    title: "Retest",
    description: "Tests must pass",
    status: "backlog",
    workspace: "local",
  });
  taskId = dispatched.task.id;
  board.update(taskId, { status: "blocked" }, user);
  captainSupervisor.tick();
  await until(() => board.find(taskId)?.status === "done");
  const review = captain.store
    .reviews()
    .find((r) => r.kind === "task_in_review")!;
  await w.settled(direct, review.replyId!);
  captainSupervisor.tick();
  await captain.observeReviews();
  expect(captain.store.reviews().map((r) => r.kind)).toEqual([
    "task_in_review",
    "task_blocked",
  ]);
  expect(w.rows(direct).filter((row) => row.data.captainReview)).toHaveLength(
    2,
  );
});
