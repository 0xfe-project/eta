import type { World } from "./support/world";
import { describe, expect, it, vi } from "vitest";
import { Timeline } from "../src/conversations/timeline";
import { TaskRunStore } from "../src/tasks/runs";
import { until } from "./support/client";
import { call, gate, HANG, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

function move(w: World, conversationId: string, replyId: string) {
  return w.client.call("conversations", "moveToTask", {
    conversationId,
    replyId,
  });
}

async function room(respond: Parameters<typeof scriptedModels>[0]) {
  const { models, requests } = scriptedModels(respond);
  const w = await world({ models });
  const ada = await w.agent("Ada");
  const bob = await w.agent("Bob");
  const project = await w.project();
  const group = await w.group(project.id, [ada.id, bob.id]);
  await w.watch(group.id);
  return { w, ada, bob, group, requests };
}

describe("move to task", () => {
  it.each(["before", "after"])(
    "keeps a rollback %s the final receipt across a host restart",
    async (order) => {
      // Control the order of the external model's reply and initial workspace failure.
      const w = await world({ tasks: { runs: false } });
      const ada = await w.agent("Ada");
      const project = await w.project();
      const group = await w.group(project.id, [ada.id]);
      const timeline = new Timeline(w.host.db);
      const reply = timeline.append({
        conversationId: group.id,
        kind: "message",
        author: "agent",
        agentId: ada.id,
        status: "working",
        data: { taskHandoff: "pending" },
      });
      const board = w.host.product.board;
      const task = board.create(
        {
          title: "Check orders",
          workspace: "worktree",
          conversationId: group.id,
          assignee: ada.id,
          handoffReplyId: reply.id,
          origin: { sourceMessageId: reply.id },
        },
        { kind: "agent", agentId: ada.id },
      );
      const run = new TaskRunStore(w.host.db).create(
        task.id,
        project.machineId,
      );
      const rollback = () =>
        board.rollbackInitialCreation(task.id, run.id, {
          failedAdapter: "git-worktree",
          reason: "setup failed",
        });
      if (order === "before") rollback();
      const receipt = `#${task.number}`;
      const finished = timeline.finish(reply.id, {
        status: "done",
        text: receipt,
        data: { runFrom: 0 },
      });
      if (order === "after") {
        expect(finished?.text).toBe(receipt);
        rollback();
      }

      const expected = {
        status: "done",
        text: "",
        data: { taskHandoff: "failed", runFrom: 0 },
      };
      const card = {
        kind: "task_card",
        data: {
          taskId: task.id,
          turnMessageId: reply.id,
          deleted: true,
          handoffRolledBack: true,
        },
      };
      expect(timeline.get(reply.id)).toMatchObject(expected);
      expect(timeline.cardsOf(task.id)).toMatchObject([card]);
      w.client.close();
      await w.host.close();
      const reloaded = await world({ dataDir: w.host.dataDir });
      await reloaded.watch(group.id);
      expect(reloaded.host.product.board.list()).toHaveLength(0);
      expect(reloaded.row(group.id, reply.id)).toMatchObject(expected);
      expect(
        reloaded.rows(group.id).filter((r) => r.kind === "task_card"),
      ).toMatchObject([card]);
    },
  );

  it("steers one reply once, records a live task card and frees that agent before the task ends", async () => {
    const first = gate();
    const task = gate();
    const description =
      "Continue from notes.txt line 7. Check the last two rows.";
    const { w, ada, bob, group, requests } = await room(async (req) => {
      if (req.tools.includes("finish_task")) {
        await task.opened;
        return req.lastRole === "toolResult"
          ? say("done")
          : call("finish_task", { summary: "Checked rows 8 and 9." });
      }
      if (req.last.includes("Move to task"))
        return call("create_task", {
          title: "Complete the audit",
          description,
          handoffReplyId: /handoffReplyId: "([^"]+)"/.exec(req.last)?.[1],
          // A model's choice cannot redirect or defer the handoff.
          assignee: "Bob",
          status: "backlog",
        });
      if (req.index < 2) await first.opened;
      return say(req.agent === "Bob" ? "Independent answer" : "Available");
    });
    const sent = await w.send(group.id, "audit these notes", {
      mentions: [ada.id, bob.id],
    });
    const target = sent.replies.find((r) => r.agentId === ada.id)!;
    const other = sent.replies.find((r) => r.agentId === bob.id)!;
    await until(() => requests.length === 2);
    expect(
      (await w.settled(group.id, target.id, ["working"])).data.taskHandoff,
    ).toBe("available");
    const presses = await Promise.allSettled([
      move(w, group.id, target.id),
      move(w, group.id, target.id),
    ]);
    expect(presses.map((p) => p.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    await until(
      () => w.row(group.id, target.id)?.data.taskHandoff === "pending",
    );
    expect(w.host.db.query("SELECT id FROM task").all()).toHaveLength(0);
    first.open();
    const done = await w.settled(group.id, target.id);
    expect(done).toMatchObject({
      status: "done",
      text: "#1",
      data: { taskHandoff: 1 },
    });
    expect((await w.settled(group.id, other.id)).text).toBe(
      "Independent answer",
    );
    expect(requests.filter((r) => r.agent === "Bob")).toHaveLength(1);
    expect(w.rows(group.id).filter((r) => r.author === "user")).toHaveLength(1);
    const cards = w.rows(group.id).filter((r) => r.kind === "task_card");
    expect(cards).toHaveLength(1);
    expect(cards[0]!.data.turnMessageId).toBe(target.id);
    const taskId = String(cards[0]!.data.taskId);
    expect(w.host.product.board.find(taskId)).toMatchObject({
      conversationId: group.id,
      assigneeAgentId: ada.id,
      description,
    });
    expect(w.host.product.board.source(taskId)).toMatchObject({
      kind: "reply",
      messageId: target.id,
    });
    await until(() => requests.some((r) => r.tools.includes("finish_task")));
    const input = requests.find((r) => r.tools.includes("finish_task"))!;
    expect(input.last).toContain(description);
    expect(input.transcript.join(" ")).not.toContain("audit these notes");
    const again = await w.send(group.id, "new question", {
      mentions: [ada.id],
    });
    expect((await w.settled(group.id, again.replies[0]!.id)).text).toBe(
      "Available",
    );
    expect(w.host.db.query("SELECT status FROM task_run").get()).toEqual({
      status: "running",
    });
    task.open();
    await until(
      () => w.host.product.board.find(taskId)?.status === "in_review",
    );
    expect(w.host.db.query("SELECT id FROM task").all()).toHaveLength(1);
  });

  it("rejects a queued, archived, foreign, stopped or stale target without starting a turn", async () => {
    const { w, ada, group, requests } = await room(() => HANG);
    const [target] = (await w.send(group.id, "first")).replies;
    await until(() => requests.length === 1);
    const [queued] = (await w.send(group.id, "next")).replies;
    await expect(move(w, group.id, queued!.id)).rejects.toThrow();
    const other = await w.group(group.projectId, [ada.id], "Other");
    await expect(move(w, other.id, target!.id)).rejects.toThrow();
    await w.client.call("conversations", "update", {
      conversationId: group.id,
      archived: true,
    });
    await expect(move(w, group.id, target!.id)).rejects.toThrow();
    await w.client.call("conversations", "update", {
      conversationId: group.id,
      archived: false,
    });
    await move(w, group.id, target!.id);
    await w.client.call("conversations", "stop", {
      conversationId: group.id,
      messageId: target!.id,
    });
    await expect(move(w, group.id, target!.id)).rejects.toThrow();
    await w.settled(group.id, target!.id, ["stopped"]);
    await until(() => requests.length === 2);
    expect(requests[1]!.last).toContain("next");
    expect(requests[1]!.transcript.join(" ")).not.toContain("Move to task");
    await expect(move(w, group.id, target!.id)).rejects.toThrow();
    expect(w.rows(group.id)).toHaveLength(4);
    expect(w.host.db.query("SELECT id FROM task").all()).toHaveLength(0);
  });

  it("returns a steer refusal and allows retry without stopping or queueing", async () => {
    const { w, group, requests } = await room(() => HANG);
    const [reply] = (await w.send(group.id, "work")).replies;
    await until(() => requests.length === 1);
    const kernel = w.host.server.sessions.openSessions()[0]!.session.kernel;
    vi.spyOn(kernel, "steer").mockImplementationOnce(() => {
      throw new Error("steer refused");
    });
    await expect(move(w, group.id, reply!.id)).rejects.toThrow("steer refused");
    expect(
      w.host.product.engine.activeReplyMessage(group.id, reply!.agentId!),
    ).toMatchObject({
      status: "working",
      data: { taskHandoff: "available" },
    });
    await move(w, group.id, reply!.id);
    expect(w.rows(group.id)).toHaveLength(2);
    expect(requests).toHaveLength(1);
  });

  it("keeps a creation failure in the reply and rejects its old ID on a later turn", async () => {
    const first = gate();
    let handoffReplyId = "";
    const { w, group, requests } = await room(async (req) => {
      if (req.index === 0) {
        await first.opened;
        return say("checking");
      }
      if (req.lastRole === "toolResult") return say(req.last);
      return call("create_task", {
        handoffReplyId,
        title: req.index === 1 ? " " : "late",
        description: "Continue the audit",
      });
    });
    const [target] = (await w.send(group.id, "check")).replies;
    handoffReplyId = target!.id;
    await until(() => requests.length === 1);
    await move(w, group.id, handoffReplyId);
    first.open();
    expect(await w.settled(group.id, handoffReplyId)).toMatchObject({
      status: "done",
      text: "a task needs a title",
      data: { taskHandoff: "failed" },
    });
    await expect(move(w, group.id, handoffReplyId)).rejects.toThrow();
    const [next] = (await w.send(group.id, "new topic")).replies;
    expect((await w.settled(group.id, next!.id)).text).toContain(
      "no longer pending",
    );
    expect(w.rows(group.id)).toHaveLength(4);
    expect(w.host.db.query("SELECT id FROM task").all()).toHaveLength(0);
  });
});
