/**
 * Wire views and live push for external waits (`wait_external`, #1285 stage 4):
 * - `BoardTaskView.activeWatch` on `tasks` and `BoardTaskDetail.watchDetail` on `tasks.<id>`
 * - Live push when a watch is created, transitions on a probe, and ends
 * - `tasks.cancelWatch` cancels the watch and wakes the executor in its session
 */
import type { BoardTaskDetail, BoardTaskView } from "@eta/client-contracts";
import type { Server } from "node:http";
import type { Request } from "./support/models";
import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

async function outsideWorld(body = "PENDING") {
  const state = { body };
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/plain" });
    response.end(state.body);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}/status`,
    set: (next: string) => {
      state.body = next;
    },
  };
}

const machineFor = (url: string) => ({
  mode: "declarative",
  probe: { adapter: "http", url },
  initial: "pending",
  states: {
    pending: {
      label: "Deploy queued",
      intervalMs: 15_000,
      on: [
        { when: { contains: [{ path: "data.body" }, "READY"] }, to: "ready" },
        {
          when: { contains: [{ path: "data.body" }, "BUILDING"] },
          to: "building",
        },
      ],
    },
    building: {
      label: "Deploy building",
      intervalMs: 15_000,
      on: [
        { when: { contains: [{ path: "data.body" }, "READY"] }, to: "ready" },
      ],
    },
    ready: { label: "Deploy ready", wake: true },
  },
  handoff: "HANDOFF: verify the deploy once ready.",
  timeoutMs: 3_600_000,
  onTimeout: "wake",
  maxProbeFailures: 2,
});

describe("external wait wire views, live push, and cancelWatch", () => {
  it("assembles activeWatch and watchDetail, pushes transitions live, and wakes on cancelWatch", async () => {
    const outside = await outsideWorld("PENDING");
    const { models, requests } = scriptedModels((request: Request) => {
      if (request.lastRole === "toolResult")
        return say("Parked on deploy #42.");
      if (request.last.includes("Your external wait on task"))
        return call("finish_task", {
          status: "in_review",
          summary: "Handled cancel.",
        });
      return call("wait_external", {
        summary: "Deploy #42",
        watch: machineFor(outside.url),
      });
    });

    const w = await world({ models, captain: false });
    const agent = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [agent.id]);
    await w.watch(group.id);
    w.client.subscribe("tasks");

    const task = w.host.product.board.create(
      {
        title: "Ship deploy #42",
        description: "Wait for deploy and verify",
        status: "todo",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: agent.id },
    );
    w.client.subscribe(`tasks.${task.id}`);

    const boardRow = () =>
      w.client
        .section<BoardTaskView[]>("tasks", "list")
        ?.find((entry) => entry.id === task.id);
    const detail = () =>
      w.client.section<BoardTaskDetail>(`tasks.${task.id}`, "task");

    await until(
      () =>
        boardRow()?.activeWatch?.currentState === "pending" &&
        boardRow()?.runStatus === "completed",
    );
    await until(() => detail()?.watchDetail?.status === "active");

    expect(boardRow()!.status).toBe("in_progress");
    expect(boardRow()!.runStatus).toBe("completed");
    expect(boardRow()!.activeWatch).toMatchObject({
      summary: "Deploy #42",
      currentState: "pending",
      phaseLabel: "Deploy queued",
      consecutiveFailures: 0,
      lastError: null,
    });
    expect(detail()!.watchDetail).toMatchObject({
      mode: "declarative",
      status: "active",
      summary: "Deploy #42",
      handoff: "HANDOFF: verify the deploy once ready.",
      currentState: "pending",
      phaseLabel: "Deploy queued",
    });

    // Transition via scheduler pass and verify live push updates both views.
    outside.set("BUILDING");
    const watchId = boardRow()!.activeWatch!.id;
    w.host.db
      .query("UPDATE task_watch SET next_check_at = 0 WHERE id = ?")
      .run(watchId);
    await w.host.product.watches.scheduler.tick();

    await until(() => boardRow()?.activeWatch?.currentState === "building");
    await until(() => detail()?.watchDetail?.currentState === "building");
    expect(boardRow()!.activeWatch!.phaseLabel).toBe("Deploy building");
    expect(detail()!.watchDetail!.history).toHaveLength(1);
    expect(detail()!.watchDetail!.history[0]).toMatchObject({
      from: "pending",
      to: "building",
    });
    expect(detail()!.watchDetail!.lastProbeSummary).toContain("HTTP 200");

    // Cancel via tasks.cancelWatch: clears activeWatch, marks watchDetail cancelled, wakes executor.
    const cancelRes = (await w.client.call("tasks", "cancelWatch", {
      taskId: task.id,
    })) as { task: BoardTaskDetail };
    expect(cancelRes.task.activeWatch).toBeUndefined();
    expect(cancelRes.task.watchDetail?.status).toBe("cancelled");

    await until(() => boardRow()?.activeWatch === undefined);
    await until(() => detail()?.status === "in_review");
    expect(
      requests.some((r) => r.last.includes("the user cancelled the wait")),
    ).toBe(true);
    expect(
      requests.some((r) =>
        r.last.includes("HANDOFF: verify the deploy once ready."),
      ),
    ).toBe(true);
    expect(
      w.host.product.board
        .activity(task.id)
        .some(
          (entry) =>
            entry.kind === "watch" &&
            entry.body === null &&
            entry.data.event === "cancelled" &&
            entry.data.summary === "Deploy #42" &&
            entry.data.wokeExecutor === true,
        ),
    ).toBe(true);
  });
});
