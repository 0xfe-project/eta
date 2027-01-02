/**
 * Integrated end-to-end host test for M1 Supervised Workers (#1907).
 *
 * Boots a full host via `world()` with real SQLite migrations (`0089-supervised-workers.sql`),
 * `TaskBoard`, `WorkerSupervisor`, `tasksPlugin` (`tasks.listWorkers`, `tasks.stopWorker`, lazy
 * `tasks.workers.*` push), and `sessionHooks` (`workerSessionTools` + read-only tool middleware)
 * to prove zero runtime, SQL, or contract mismatch across all 3 M1 layers.
 */
import type {
  BoardTaskView,
  TaskResults,
  WorkerStopReceipt,
  WorkerSummaryView,
} from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { taskKey } from "../src/session-owner";
import { until } from "./support/client";
import { say, scriptedModels } from "./support/models";
import { world } from "./support/world";

async function setupHost(options?: { runs?: boolean; replyText?: string }) {
  const replyText = options?.replyText ?? "ok";
  const { models } = scriptedModels(() => say(replyText));
  const w = await world({
    models,
    ...(options?.runs === false ? { tasks: { runs: false } } : {}),
  });
  const ada = await w.agent("Ada");
  const project = await w.project();
  const group = await w.group(project.id, [ada.id], "investigate");
  return { w, ada, project, group };
}

describe("supervised workers M1 end-to-end host integration", () => {
  it("wires WorkerSupervisor, real migration 0089, tasks.listWorkers, tasks.stopWorker, and live push", async () => {
    const { w, ada, group } = await setupHost({ runs: false });
    const { board, workerSupervisor } = w.host.product;

    // Create a normal board task to verify isolation alongside supervised workers.
    const boardTask = board.create(
      {
        title: "Board task",
        status: "backlog",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );

    // Subscribe to the lazy aggregate worker target before spawning.
    w.client.subscribe("tasks.workers");
    await until(() => w.client.section("tasks.workers", "list") !== undefined);
    expect(w.client.section("tasks.workers", "list")).toEqual([]);

    // Spawn a read-only worker via the real host WorkerSupervisor (writing to migration 0089 tables).
    const spawned = workerSupervisor.spawnWorker(
      {
        kind: "conversation",
        conversationId: group.id,
        agentId: ada.id,
        originMessageId: "msg-e2e-1",
      },
      {
        title: "Trace wire subscriptions",
        spec: "Inspect lazy worker wire targets in read-only mode.",
        mode: "read",
        role: "investigator",
        requestId: "req-e2e-1",
      },
    );

    expect(spawned.mode).toBe("read");
    expect(spawned.phase).toBe("queued");
    expect(spawned.generation).toBe(1);
    expect(spawned.replayed).toBe(false);

    // Wait for `onWorkerChange` push to update `tasks.workers`, then subscribe to `tasks.workers.conv.<id>`.
    await until(() => {
      const section = w.client.section("tasks.workers", "list") as
        | WorkerSummaryView[]
        | undefined;
      return (
        section?.some((item) => item.workerId === spawned.workerId) ?? false
      );
    });
    const convTarget = `tasks.workers.conv.${group.id}`;
    w.client.subscribe(convTarget);
    await until(() => {
      const section = w.client.section(convTarget, "list") as
        | WorkerSummaryView[]
        | undefined;
      return (
        section?.some((item) => item.workerId === spawned.workerId) ?? false
      );
    });

    // `tasks.list` still excludes the ephemeral worker.
    const boardList = (await w.client.call("tasks", "list", {})) as {
      tasks: BoardTaskView[];
    };
    expect(boardList.tasks.map((t) => t.id)).toEqual([boardTask.id]);

    // `tasks.listWorkers` returns the worker with real `worker_round` + `worker_workspace` fields.
    const listed = (await w.client.call("tasks", "listWorkers", {
      originConversationId: group.id,
    })) as TaskResults["listWorkers"];
    expect(listed.totalCount).toBe(1);
    expect(listed.activeCount).toBe(1);
    expect(listed.workers[0]).toMatchObject({
      workerId: spawned.workerId,
      number: spawned.number,
      title: "Trace wire subscriptions",
      visibility: "ephemeral",
      mode: "read",
      role: "investigator",
      depth: 1,
      originAgentId: ada.id,
      originConversationId: group.id,
      originMessageId: "msg-e2e-1",
      executorAgentId: ada.id,
      generation: 1,
      phase: "queued",
      cleanupState: "absent",
    });

    // Stop the worker through the wire `tasks.stopWorker` handler (mapped to WorkerStopReceipt).
    const stopRes = (await w.client.call("tasks", "stopWorker", {
      workerId: spawned.workerId,
      generation: 1,
      reason: "User cancelled E2E check",
    })) as { receipt: WorkerStopReceipt };

    expect(stopRes.receipt).toEqual({
      workerId: spawned.workerId,
      accepted: true,
      phase: "stopped",
      affectedIds: [spawned.workerId],
      items: [
        {
          workerId: spawned.workerId,
          generation: 1,
          phase: "stopped",
          accepted: true,
          alreadySettled: false,
          cleanupState: "absent",
        },
      ],
    });

    // Re-stopping an already-settled worker is idempotent.
    const secondStop = (await w.client.call("tasks", "stopWorker", {
      workerId: spawned.workerId,
    })) as { receipt: WorkerStopReceipt };
    expect(secondStop.receipt.accepted).toBe(false);
    expect(secondStop.receipt.phase).toBe("stopped");
    expect(secondStop.receipt.items[0]?.alreadySettled).toBe(true);

    // Live push reflects the settled phase on the lazy target.
    await until(() => {
      const section = w.client.section(convTarget, "list") as
        | WorkerSummaryView[]
        | undefined;
      return (
        section?.find((item) => item.workerId === spawned.workerId)?.phase ===
        "stopped"
      );
    });

    // Startup reconciliation is idempotent on an already-reconciled host.
    const reconcile = await workerSupervisor.reconcileOnStartup();
    expect(reconcile.timedOut).toEqual([]);
    expect(reconcile.failedOnRestart).toEqual([]);
  });

  it("registers workerSessionTools on conversation sessions and enforces read-only tool middleware on worker sessions", async () => {
    const { w, ada, group } = await setupHost();
    const { sessionHooks, workerSupervisor } = w.host.product;

    // Ordinary agent conversation session receives all 4 worker tools.
    const convTools = sessionHooks.sessionTools({
      meta: {
        id: "sess-conv-1",
        agentId: ada.id,
        conversationId: group.id,
      },
    } as Parameters<typeof sessionHooks.sessionTools>[0]);
    const convToolNames = convTools.map((t) => t.name);
    expect(convToolNames).toEqual(
      expect.arrayContaining([
        "spawn_worker",
        "read_worker",
        "list_workers",
        "stop_worker",
      ]),
    );

    // Spawn a read-only worker and verify read-only tool middleware enforces the allowlist.
    const spawned = workerSupervisor.spawnWorker(
      {
        kind: "conversation",
        conversationId: group.id,
        agentId: ada.id,
      },
      {
        title: "Read-only middleware check",
        spec: "Verify write/shell tools are blocked.",
        mode: "read",
      },
    );

    const middlewares = sessionHooks.toolMiddleware({
      meta: {
        id: "sess-worker-1",
        agentId: ada.id,
        conversationId: taskKey(spawned.workerId),
      },
    } as Parameters<typeof sessionHooks.toolMiddleware>[0]);

    const readOnlyMw = middlewares.find((m) => m.name === "read-only-worker");
    expect(readOnlyMw).toBeDefined();
    expect(readOnlyMw?.before).toBeDefined();

    const blockedBash = await readOnlyMw!.before!("bash", { command: "ls" }, {
      toolCallId: "tc-1",
    } as never);
    expect(blockedBash.ok).toBe(false);

    const blockedWrite = await readOnlyMw!.before!(
      "write_file",
      { path: "a.txt", content: "x" },
      { toolCallId: "tc-2" } as never,
    );
    expect(blockedWrite.ok).toBe(false);

    const allowedRead = await readOnlyMw!.before!(
      "read_file",
      { path: "README.md" },
      { toolCallId: "tc-3" } as never,
    );
    expect(allowedRead).toEqual({ ok: true, args: { path: "README.md" } });

    // Deny-by-default: esmrun, esmrunandkeep, memory_write, publish_artifact, and arbitrary plugins are blocked.
    for (const forbidden of [
      "esmrun",
      "esmrunandkeep",
      "memory_write",
      "memory_archive",
      "publish_artifact",
      "mcp__github__create_issue",
      "custom_plugin_tool",
    ]) {
      const res = await readOnlyMw!.before!(forbidden, {}, {
        toolCallId: `tc-${forbidden}`,
      } as never);
      expect(res.ok).toBe(false);
    }
  });

  it("executes a spawned worker end-to-end through TaskRunner, settles done, and delivers worker_callback to the conversation owner", async () => {
    const { w, ada, group } = await setupHost({
      replyText: "Root cause verified in worker-supervisor.ts.",
    });
    const { workerSupervisor } = w.host.product;

    // Spawn without manually driving markStarting / markRunning / settleRound.
    const spawned = workerSupervisor.spawnWorker(
      {
        kind: "conversation",
        conversationId: group.id,
        agentId: ada.id,
        originMessageId: "msg-user-root-1",
      },
      {
        title: "Verify live worker execution",
        spec: "Investigate and return a concise summary.",
        mode: "read",
        role: "investigator",
        requestId: "req-live-exec-1",
      },
    );

    // Wait for TaskRunner to pick up the queued task_run, execute the fresh session, and settle `done`.
    await until(() => {
      const detail = workerSupervisor.readWorker(
        { kind: "user" },
        { workerId: spawned.workerId },
      );
      return detail.round.phase === "done";
    }, 10_000);

    const detail = workerSupervisor.readWorker(
      { kind: "user" },
      { workerId: spawned.workerId },
    );
    expect(detail.round.phase).toBe("done");
    expect(detail.round.outcome).toBe("done");
    expect(detail.round.currentRunId).not.toBeNull();
    expect(detail.round.summary).toContain(
      "Root cause verified in worker-supervisor.ts.",
    );
    expect(detail.round.settledAt).not.toBeNull();

    // Wait for the settlement delivery to wake the conversation owner via internal `worker_callback`.
    await until(() => {
      const latest = workerSupervisor.readWorker(
        { kind: "user" },
        { workerId: spawned.workerId },
      );
      return latest.deliveries.some((d) => d.state === "delivered");
    }, 10_000);

    const rows = w.host.db
      .query<{ id: string; text: string; data: string }, [string]>(
        "SELECT id, text, data FROM message WHERE conversation_id = ?",
      )
      .all(group.id);
    const cbMsg = rows.find((m) => {
      const parsed = JSON.parse(m.data) as {
        event?: string;
        workerCallback?: { workerId?: string };
      };
      return (
        parsed.event === "worker_callback" &&
        parsed.workerCallback?.workerId === spawned.workerId
      );
    });
    expect(cbMsg).toBeDefined();
    expect(cbMsg?.text).toContain(
      "Root cause verified in worker-supervisor.ts.",
    );
  });

  it("reconciles stale spawn_worker activeToolNames pins on sessionAttach after revocation and strips non-allowlisted tools on read-only worker sessions", async () => {
    const { w, ada, group } = await setupHost({ runs: false });
    const { sessionHooks, workerSupervisor } = w.host.product;

    // Simulate a conversation session with a persisted stale `spawn_worker` pin when `spawn_worker` is no longer registered.
    let convActive = ["read_file", "spawn_worker", "read_worker"];
    const convToolMap = new Map<string, { name: string }>([
      ["read_file", { name: "read_file" }],
      ["read_worker", { name: "read_worker" }],
    ]);
    await sessionHooks.sessionAttach({
      meta: { id: "sess-revoked", agentId: ada.id, conversationId: group.id },
      session: {
        kernel: {
          ctx: { on: () => () => {} },
          tools: {
            get: (name: string) => convToolMap.get(name),
            list: () => [...convToolMap.values()],
            unregister: (name: string) => convToolMap.delete(name),
          },
          config: {
            read: () => convActive,
            update: (patch: { activeToolNames?: string[] }) => {
              if (patch.activeToolNames) convActive = patch.activeToolNames;
            },
          },
        },
      },
    } as never);
    expect(convActive).toEqual(["read_file", "read_worker"]);

    // Simulate a read-only worker session attach: disallowed tools must be unregistered and dropped from activeToolNames.
    const spawned = workerSupervisor.spawnWorker(
      { kind: "conversation", conversationId: group.id, agentId: ada.id },
      { title: "Tool strip check", spec: "Inspect.", mode: "read" },
    );
    let workerActive = [
      "read_file",
      "grep",
      "memory_read",
      "memory_write",
      "esmrun",
      "esmrunandkeep",
      "publish_artifact",
      "mcp__custom__tool",
    ];
    const workerToolMap = new Map(workerActive.map((name) => [name, { name }]));
    await sessionHooks.sessionAttach({
      meta: {
        id: "sess-ro-worker",
        agentId: ada.id,
        conversationId: taskKey(spawned.workerId),
      },
      session: {
        kernel: {
          ctx: { on: () => () => {} },
          tools: {
            get: (name: string) => workerToolMap.get(name),
            list: () => [...workerToolMap.values()],
            unregister: (name: string) => workerToolMap.delete(name),
          },
          config: {
            read: () => workerActive,
            update: (patch: { activeToolNames?: string[] }) => {
              if (patch.activeToolNames) workerActive = patch.activeToolNames;
            },
          },
        },
      },
    } as never);
    expect(workerActive).toEqual(["read_file", "grep", "memory_read"]);
    expect([...workerToolMap.keys()]).toEqual([
      "read_file",
      "grep",
      "memory_read",
    ]);
  });
});
