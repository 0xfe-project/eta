/**
 * A run's events belong to the agent that ran it. A task one agent made and another was assigned
 * fails under the assignee: the run's entries, and the block its failure puts on the task, are
 * written by the assignee, and each run record says who works in it. Nothing of the run is written
 * by the maker, or by whoever commented last.
 */
import type { BoardTaskDetail, TaskActivityView } from "@eta/client-contracts";
import type { Request } from "./support/models";
import type { World } from "./support/world";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const isRun = (request: Request): boolean =>
  request.system.includes("In this task you are");

/** An executor that stops without reporting: reminded once, then its run fails and blocks the task. */
const forgets = (request: Request) =>
  say(isRun(request) ? "I think I am done" : "ok");

async function room(respond: (request: Request) => ReturnType<typeof say>) {
  const { models } = scriptedModels(respond);
  const w = await world({ models });
  const maker = await w.agent("Maker");
  const runner = await w.agent("Runner");
  const project = await w.project();
  const group = await w.group(project.id, [maker.id, runner.id], "work");
  return { w, maker, runner, group };
}

const detailOf = (w: World, id: string): BoardTaskDetail =>
  w.host.product.board.detail(id)!;

const activityOf = (w: World, id: string): TaskActivityView[] =>
  w.host.product.board.activity(id);

const runEntries = (entries: TaskActivityView[]): TaskActivityView[] =>
  entries.filter((entry) => entry.kind.startsWith("run_"));

const blockedEntries = (entries: TaskActivityView[]): TaskActivityView[] =>
  entries.filter(
    (entry) => entry.kind === "status" && entry.data.to === "blocked",
  );

describe("who a run's events are by", () => {
  it("writes a failed run's entries, and the block it puts on the task, as the assignee's", async () => {
    const r = await room(forgets);
    const task = r.w.host.product.board.create(
      {
        title: "Ship it",
        description: "Do the thing",
        status: "todo",
        conversationId: r.group.id,
        workspace: "local",
        assignee: r.runner.id,
      },
      { kind: "agent", agentId: r.maker.id },
    );
    await until(() => detailOf(r.w, task.id).status === "blocked");

    const detail = detailOf(r.w, task.id);
    expect(detail.createdBy).toEqual({ kind: "agent", agentId: r.maker.id });
    expect(detail.assigneeAgentId).toBe(r.runner.id);
    expect(detail.runs).toHaveLength(1);
    expect(detail.runs[0]!.status).toBe("failed");
    // The run record says who works in it, so no reader has to work it out.
    expect(detail.runs[0]!.workingAgentId).toBe(r.runner.id);

    const entries = activityOf(r.w, task.id);
    const runs = runEntries(entries);
    expect(runs.map((entry) => entry.kind)).toEqual(
      expect.arrayContaining(["run_queued", "run_started", "run_failed"]),
    );
    for (const entry of runs)
      expect(entry.actor).toEqual({ kind: "agent", agentId: r.runner.id });

    const blocked = blockedEntries(entries);
    expect(blocked).toHaveLength(1);
    expect(blocked[0]!.data.reason).toBe("run_failed");
    expect(blocked[0]!.actor).toEqual({
      kind: "agent",
      agentId: r.runner.id,
    });

    // The maker's own entry stays the maker's, and nothing of the run is the maker's.
    expect(entries.find((entry) => entry.kind === "created")!.actor).toEqual({
      kind: "agent",
      agentId: r.maker.id,
    });
    expect(
      [...runs, ...blocked].some((entry) => entry.actor.agentId === r.maker.id),
    ).toBe(false);
  });

  it("writes the run as the maker's own when the maker executes the task itself", async () => {
    const r = await room(forgets);
    const task = r.w.host.product.board.create(
      {
        title: "Do it myself",
        status: "todo",
        conversationId: r.group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: r.maker.id },
    );
    await until(() => detailOf(r.w, task.id).status === "blocked");

    const detail = detailOf(r.w, task.id);
    expect(detail.assigneeAgentId).toBeNull();
    expect(detail.runs[0]!.workingAgentId).toBe(r.maker.id);
    const entries = activityOf(r.w, task.id);
    for (const entry of [...runEntries(entries), ...blockedEntries(entries)])
      expect(entry.actor).toEqual({ kind: "agent", agentId: r.maker.id });
  });

  it("says whose a queued run is, though it never starts", async () => {
    const r = await room(forgets);
    const first = r.w.host.product.board.create(
      {
        title: "First",
        status: "backlog",
        conversationId: r.group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: r.maker.id },
    );
    const task = r.w.host.product.board.create(
      {
        title: "Waits for the first",
        status: "todo",
        conversationId: r.group.id,
        workspace: "local",
        assignee: r.runner.id,
        dependsOn: [{ task: first.id }],
      },
      { kind: "agent", agentId: r.maker.id },
    );
    await until(() => detailOf(r.w, task.id).runs.length > 0);

    const detail = detailOf(r.w, task.id);
    expect(detail.runs[0]!.status).toBe("queued");
    expect(detail.runs[0]!.workingAgentId).toBe(r.runner.id);
    const entries = activityOf(r.w, task.id);
    expect(entries.some((entry) => entry.kind === "run_started")).toBe(false);
    expect(entries.find((entry) => entry.kind === "run_queued")!.actor).toEqual(
      { kind: "agent", agentId: r.runner.id },
    );
  });
});
