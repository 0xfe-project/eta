/**
 * `TaskRunner.workingRunOf` prefers runs that are actually live in `this.#live` over any orphaned
 * DB rows (even if an orphaned row has an earlier `created_at` or the live run's DB status was
 * overwritten by another process).
 */
import type { TaskRunView } from "@eta/client-contracts";
import type { Request } from "./support/models";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { call, gate, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const isRun = (request: Request): boolean =>
  request.system.includes("In this task you are");

describe("taskRunner.workingRunOf", () => {
  it("prefers the live run over an orphaned running DB row and survives stale status overwrite", async () => {
    const hold = gate();
    let finish = false;
    const { models } = scriptedModels(async (request) => {
      if (!isRun(request)) return say("ok");
      if (request.lastRole === "toolResult") return say("done");
      if (!finish) {
        await hold.opened;
        finish = true;
      }
      return call("finish_task", { summary: "Finished live run." });
    });

    const w = await world({ models });
    try {
      const ada = await w.agent("Ada");
      const project = await w.project();
      const group = await w.group(project.id, [ada.id], "work");
      await w.watch(group.id);

      const created = w.host.product.board.create(
        {
          title: "Prefer live run",
          description: "Verify workingRunOf prefers #live.",
          status: "todo",
          conversationId: group.id,
          workspace: "local",
        },
        { kind: "agent", agentId: ada.id },
      );
      const taskId = created.id;

      // Wait until Run 1 is running and live.
      let run1: { id: string; createdAt: number } | undefined;
      await until(() => {
        const row = w.host.db
          .query<
            { id: string; status: TaskRunView["status"]; created_at: number },
            [string]
          >("SELECT id, status, created_at FROM task_run WHERE task_id = ?")
          .all(taskId)
          .find((run) => run.status === "running");
        if (row === undefined) return false;
        run1 = { id: row.id, createdAt: row.created_at };
        return true;
      });
      expect(run1).toBeDefined();

      // Insert an orphaned "running" DB row (Run 2) with an earlier created_at so openOf() returns it first.
      w.host.db
        .query(
          `INSERT INTO task_run (id, task_id, agent_id, status, created_at, started_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          "orphaned-run-2",
          taskId,
          null,
          "running",
          run1!.createdAt - 1000,
          run1!.createdAt - 1000,
        );

      // Even if Run 1's DB status was overwritten to 'failed' while still live, finish_task (which
      // resolves the run via TaskRunner.workingRunOf) must still find Run 1 in #live rather than
      // picking the orphaned Run 2 and failing with "this run is not going".
      w.host.db
        .query(`UPDATE task_run SET status = 'failed', error = ? WHERE id = ?`)
        .run("The server restarted before this run finished.", run1!.id);

      // Release the gate so Run 1 calls finish_task -> workingRunOf -> runner.submit().
      hold.open();
      await until(
        () => w.host.product.board.detail(taskId)?.status === "in_review",
      );
    } finally {
      hold.open();
      await w.host.close();
    }
  }, 30_000);
});
