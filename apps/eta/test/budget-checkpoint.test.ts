/**
 * Captain-gated linear wake-budget checkpoints (#1250):
 * - Unified `BudgetCheckpoint` service across `conversation_mention` (base 5),
 *   `task_group_wake` (base 3), `task_agent_wake` (base 5), and extensible
 *   `group_coordination` scopes.
 * - Linear `+base` step-up clamped to configurable `maxAutoWakeLimit` (default 10).
 * - Captain adjudication tool `decide_budget_checkpoint({ id, decision, reason })`.
 * - Coalescing, hard-cap stop, Captain-disabled fallback, user-activity reset,
 *   settings persistence/validation, and review retry/fail-closed behavior.
 */
import type {
  CaptainSettingsView,
  MessageView,
  TaskActivityView,
  TaskBoardSettings,
} from "@eta/client-contracts";
import type { BudgetCheckpointRecord } from "../src/captain/budget-checkpoint";
import { describe, expect, it } from "vitest";
import {
  BudgetCheckpoint,
  buildConversationProgressLog,
  buildTaskProgressLog,
  coordinationBudgetScope,
  extractProgressSignals,
  formatCheckpointReviewBody,
} from "../src/captain/budget-checkpoint";
import { until } from "./support/client";
import { tempDir } from "./support/host";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

function makeMsg(overrides: Partial<MessageView> = {}): MessageView {
  return {
    id: crypto.randomUUID(),
    conversationId: "c1",
    seq: 1,
    kind: "message",
    author: "agent",
    agentId: "a1",
    text: "working on fix",
    thinking: "",
    status: "done",
    revision: 1,
    mentions: [],
    rootMessageId: null,
    replyToId: null,
    data: {},
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

function makeActivity(
  overrides: Partial<TaskActivityView> = {},
): TaskActivityView {
  return {
    id: crypto.randomUUID(),
    runId: null,
    kind: "comment",
    actor: { kind: "agent", agentId: "a1" },
    body: "updated",
    data: {},
    createdAt: 100,
    ...overrides,
  };
}

describe("budget checkpoint unit behavior", () => {
  it("steps linearly (+base, clamped at hardCap) for task_group_wake (3 -> 6 -> 9 -> 10)", () => {
    let hardCap = 10;
    let captainAvailable = true;
    const requested: BudgetCheckpointRecord[] = [];
    const settled: BudgetCheckpointRecord[] = [];
    let resumed = 0;

    const bc = new BudgetCheckpoint({
      hardCap: () => hardCap,
      isCaptainAvailable: () => captainAvailable,
      requestAdjudication: (cp) => {
        requested.push(cp);
      },
      onSettled: (cp) => {
        settled.push(cp);
      },
    });

    const scope = {
      kind: "task_group_wake" as const,
      scopeId: "t1:g1",
      base: 3,
      label: 'Task #1 -> group "dev"',
      userEpoch: "g:1:t:0",
      conversationId: "g1",
      taskId: "t1",
    };

    // Free quota: 0, 1, 2 allowed with zero Captain wake.
    for (let spent = 0; spent < 3; spent += 1) {
      expect(
        bc.gate({
          scope,
          spent,
          progressLog: () => [],
          wake: {
            currentSpent: () => spent,
            onResume: () => {
              resumed += 1;
            },
          },
        }),
      ).toMatchObject({
        action: "allow",
        currentLimit: 3,
        hardCap: 10,
      });
    }
    expect(requested).toHaveLength(0);

    // Hit 3 -> checkpoint advances to 6 (not 6 -> 12!).
    let spentNow = 3;
    const hit3 = bc.gate({
      scope,
      spent: spentNow,
      progressLog: () => [
        {
          at: 1,
          actor: "Ada",
          kind: "comment",
          summary: "Commit abc1234 fixed parser; 12 passed",
          signals: ["commit:abc1234", "12 passed"],
        },
      ],
      wake: {
        currentSpent: () => spentNow,
        onResume: () => {
          resumed += 1;
          spentNow += 1;
        },
      },
    });
    expect(hit3).toMatchObject({
      action: "paused",
      currentLimit: 3,
      nextLimit: 6,
      hardCap: 10,
      coalesced: false,
    });
    expect(requested).toHaveLength(1);
    expect(
      bc.decide({
        id: requested[0]!.id,
        decision: "advance",
        reason: "New commit abc1234 with 12 passing tests",
      }),
    ).toMatchObject({
      decision: "advance",
      newLimit: 6,
      resumedCount: 1,
    });
    expect(resumed).toBe(1);
    expect(spentNow).toBe(4);

    // Hit 6 -> advances to 9 (linear +3, NOT ×2 to 12!).
    spentNow = 6;
    bc.gate({
      scope,
      spent: spentNow,
      progressLog: () => [],
      wake: {
        currentSpent: () => spentNow,
        onResume: () => {
          resumed += 1;
          spentNow += 1;
        },
      },
    });
    expect(
      bc.decide({
        id: requested[1]!.id,
        decision: "advance",
        reason: "Published review artifact v1",
      }),
    ).toMatchObject({
      newLimit: 9,
      resumedCount: 1,
    });

    // Hit 9 -> clamped to hardCap 10.
    spentNow = 9;
    bc.gate({
      scope,
      spent: spentNow,
      progressLog: () => [],
      wake: {
        currentSpent: () => spentNow,
        onResume: () => {
          resumed += 1;
          spentNow += 1;
        },
      },
    });
    expect(
      bc.decide({
        id: requested[2]!.id,
        decision: "advance",
        reason: "CI green on final patch",
      }),
    ).toMatchObject({
      newLimit: 10,
      resumedCount: 1,
    });

    // Hit 10 -> hard stop without waking Captain.
    spentNow = 10;
    const hit10 = bc.gate({
      scope,
      spent: spentNow,
      progressLog: () => [],
      wake: {
        currentSpent: () => spentNow,
        onResume: () => {
          resumed += 1;
        },
      },
    });
    expect(hit10).toEqual({
      action: "stopped",
      reason: "hard_cap",
      currentLimit: 10,
      hardCap: 10,
    });
    expect(requested).toHaveLength(3);
    expect(settled.map((s) => s.status)).toEqual([
      "advanced",
      "advanced",
      "advanced",
    ]);

    // Raising hardCap allows further linear steps (+3 -> 13).
    hardCap = 15;
    const hit10Raised = bc.gate({
      scope,
      spent: 10,
      progressLog: () => [],
      wake: {
        currentSpent: () => 10,
        onResume: () => {
          resumed += 1;
        },
      },
    });
    expect(hit10Raised).toMatchObject({
      action: "paused",
      currentLimit: 10,
      nextLimit: 13,
      hardCap: 15,
    });
    expect(requested).toHaveLength(4);

    // User epoch change resets limit back to 3 and supersedes pending checkpoint.
    const nextEpochScope = { ...scope, userEpoch: "g:2:t:0" };
    const afterUser = bc.gate({
      scope: nextEpochScope,
      spent: 0,
      progressLog: () => [],
      wake: {
        currentSpent: () => 0,
        onResume: () => {
          resumed += 1;
        },
      },
    });
    expect(afterUser).toMatchObject({
      action: "allow",
      currentLimit: 3,
      hardCap: 15,
    });
    expect(requested[3]!.status).toBe("superseded");

    // Captain disabled falls back cleanly without waking Captain.
    captainAvailable = false;
    const disabledOutcome = bc.gate({
      scope: nextEpochScope,
      spent: 3,
      progressLog: () => [],
      wake: {
        currentSpent: () => 3,
        onResume: () => {
          resumed += 1;
        },
      },
    });
    expect(disabledOutcome).toEqual({
      action: "stopped",
      reason: "captain_disabled",
      currentLimit: 3,
      hardCap: 15,
    });
    expect(requested).toHaveLength(4);
  });

  it("coalesces concurrent hits into one checkpoint and re-gates overflow beyond newLimit", () => {
    const requested: BudgetCheckpointRecord[] = [];
    const resumedIds: string[] = [];
    const hardStopped: string[] = [];
    const bc = new BudgetCheckpoint({
      hardCap: () => 10,
      isCaptainAvailable: () => true,
      requestAdjudication: (cp) => {
        requested.push(cp);
      },
    });
    const scope = coordinationBudgetScope({
      scopeId: "g1->g2",
      base: 3,
      label: "Coordination g1 -> g2",
      conversationId: "g1",
      userEpoch: "1",
    });

    // Advance once to 9 (3 -> 6 -> 9), then 3 concurrent hits arrive at spent = 9.
    bc.gate({
      scope,
      spent: 3,
      progressLog: () => [],
      wake: { currentSpent: () => 3, onResume: () => {} },
    });
    bc.decide({ id: requested[0]!.id, decision: "advance", reason: "step 1" });
    bc.gate({
      scope,
      spent: 6,
      progressLog: () => [],
      wake: { currentSpent: () => 6, onResume: () => {} },
    });
    bc.decide({ id: requested[1]!.id, decision: "advance", reason: "step 2" });

    let spent = 9;
    const first = bc.gate({
      scope,
      spent,
      progressLog: () => [],
      wake: {
        currentSpent: () => spent,
        onResume: () => {
          resumedIds.push("w1");
          spent += 1;
        },
        onHardStop: () => {
          hardStopped.push("w1");
        },
      },
    });
    const second = bc.gate({
      scope,
      spent,
      progressLog: () => [],
      wake: {
        currentSpent: () => spent,
        onResume: () => {
          resumedIds.push("w2");
          spent += 1;
        },
        onHardStop: () => {
          hardStopped.push("w2");
        },
      },
    });
    const third = bc.gate({
      scope,
      spent,
      progressLog: () => [],
      wake: {
        currentSpent: () => spent,
        onResume: () => {
          resumedIds.push("w3");
          spent += 1;
        },
        onHardStop: () => {
          hardStopped.push("w3");
        },
      },
    });

    expect(first).toMatchObject({ action: "paused", coalesced: false });
    expect(second).toMatchObject({
      action: "paused",
      coalesced: true,
      checkpointId: requested[2]!.id,
    });
    expect(third).toMatchObject({
      action: "paused",
      coalesced: true,
      checkpointId: requested[2]!.id,
    });
    expect(requested).toHaveLength(3);

    const decision = bc.decide({
      id: requested[2]!.id,
      decision: "advance",
      reason: "Final CI delta",
    });
    expect(decision).toMatchObject({ newLimit: 10, resumedCount: 1 });
    expect(resumedIds).toEqual(["w1"]);
    expect(hardStopped).toEqual(["w2", "w3"]);
  });

  it("extracts high-signal progress deltas and clips long entries", () => {
    const longText = `Pushed commit abc1234 to https://github.com/0xfe-project/eta/pull/42 and 18 passed ${"x".repeat(300)}`;
    const signals = extractProgressSignals(longText, [
      "status:in_progress->in_review",
    ]);
    expect(signals).toContain("status:in_progress->in_review");
    expect(signals).toContain("PR #42");
    expect(signals).toContain("commit:abc1234");
    expect(signals).toContain("18 passed");

    const convLog = buildConversationProgressLog(
      [
        makeMsg({
          text: longText,
          data: { artifacts: [{ title: "Review Report" }] },
        }),
        makeMsg({
          text: "held message",
          data: { held: true },
        }),
      ],
      (id) => (id === "a1" ? "Ada" : undefined),
    );
    expect(convLog).toHaveLength(1);
    expect(convLog[0]!.actor).toBe("Ada");
    expect(convLog[0]!.summary.length).toBeLessThanOrEqual(200);
    expect(convLog[0]!.signals).toContain("artifact:Review Report");

    // Half a sentence is shown as such, and is not read as progress.
    const [cut] = buildConversationProgressLog(
      [makeMsg({ text: "Opened PR #7, and then", status: "stopped" })],
      () => "Ada",
    );
    expect(cut!.signals).toEqual(["status:stopped"]);

    const taskLog = buildTaskProgressLog(
      [
        makeActivity({
          kind: "status",
          body: null,
          data: { from: "todo", to: "in_review" },
        }),
        makeActivity({
          kind: "artifact",
          body: null,
          data: { title: "Audit", version: 2 },
        }),
        makeActivity({ kind: "run_failed", body: "timeout" }),
      ],
      (id) => (id === "a1" ? "Bea" : undefined),
    );
    expect(taskLog.map((e) => e.signals[0])).toEqual([
      "status:todo->in_review",
      "artifact:Audit v2",
      "run_failed",
    ]);

    const body = formatCheckpointReviewBody({
      id: "cp-1",
      scopeKey: "task_group_wake:t1:g1",
      scope: {
        kind: "task_group_wake",
        scopeId: "t1:g1",
        base: 3,
        label: "Task #1",
      },
      spent: 3,
      currentLimit: 3,
      nextLimit: 6,
      hardCap: 10,
      progressLog: convLog,
      status: "pending",
      createdAt: 1,
    });
    expect(body).toContain('decide_budget_checkpoint({ id: "cp-1"');
    expect(body).toContain("Ada (message):");
    expect(body).toContain("artifact:Review Report");
  });

  it("posts stop notice once across coalesced wakes and invokes per-wake stop callbacks", () => {
    const requested: BudgetCheckpointRecord[] = [];
    const notices: string[] = [];
    const stops: string[] = [];
    const bc = new BudgetCheckpoint({
      hardCap: () => 10,
      isCaptainAvailable: () => true,
      requestAdjudication: (cp) => {
        requested.push(cp);
      },
    });
    const scope = {
      kind: "task_group_wake" as const,
      scopeId: "t1:g1",
      base: 3,
      label: "Task #1",
    };
    bc.gate({
      scope,
      spent: 3,
      progressLog: () => [],
      wake: {
        currentSpent: () => 3,
        onResume: () => {},
        stopNoticeKey: "t1:g1",
        postStopNotice: (reason) => notices.push(reason),
        onCaptainStop: (reason) => stops.push(`w1:${reason}`),
      },
    });
    bc.gate({
      scope,
      spent: 3,
      progressLog: () => [],
      wake: {
        currentSpent: () => 3,
        onResume: () => {},
        stopNoticeKey: "t1:g1",
        postStopNotice: (reason) => notices.push(reason),
        onCaptainStop: (reason) => stops.push(`w2:${reason}`),
      },
    });
    bc.decide({
      id: requested[0]!.id,
      decision: "stop",
      reason: "Agents repeated acknowledgements without progress",
    });
    expect(notices).toEqual([
      "Agents repeated acknowledgements without progress",
    ]);
    expect(stops).toEqual([
      "w1:Agents repeated acknowledgements without progress",
      "w2:Agents repeated acknowledgements without progress",
    ]);
    expect(
      bc.gate({
        scope,
        spent: 3,
        progressLog: () => [],
        wake: { currentSpent: () => 3, onResume: () => {} },
      }),
    ).toMatchObject({
      action: "stopped",
      reason: "captain_stopped",
      stopReason: "Agents repeated acknowledgements without progress",
    });
  });
});

describe("maxAutoWakeLimit settings persistence & validation", () => {
  it("defaults to 10, rejects invalid values, syncs between tasks and captain, and persists across restart", async () => {
    const dataDir = await tempDir();
    const w = await world({ dataDir, captain: true, tasks: { runs: false } });
    w.client.subscribe("captain");
    await until(
      () =>
        w.client.section<CaptainSettingsView>("captain", "settings") !==
        undefined,
    );

    expect(
      (
        (await w.client.call("tasks", "setSettings", {})) as {
          settings: TaskBoardSettings;
        }
      ).settings.maxAutoWakeLimit,
    ).toBe(10);
    expect(
      w.client.section<CaptainSettingsView>("captain", "settings")
        ?.maxAutoWakeLimit,
    ).toBe(10);

    for (const bad of [9, 0, -1, 101, 12.5, "20"]) {
      await expect(
        w.client.call("tasks", "setSettings", { maxAutoWakeLimit: bad }),
      ).rejects.toThrow(/maxAutoWakeLimit/);
    }

    const updated = (await w.client.call("tasks", "setSettings", {
      maxAutoWakeLimit: 25,
    })) as { settings: TaskBoardSettings };
    expect(updated.settings.maxAutoWakeLimit).toBe(25);
    await until(
      () =>
        w.client.section<CaptainSettingsView>("captain", "settings")
          ?.maxAutoWakeLimit === 25,
    );

    await w.client.call("captain", "setSetting", {
      key: "maxAutoWakeLimit",
      value: 30,
    });
    expect(
      (
        (await w.client.call("tasks", "setSettings", {})) as {
          settings: TaskBoardSettings;
        }
      ).settings.maxAutoWakeLimit,
    ).toBe(30);

    await w.host.close();
    const restarted = await world({
      dataDir,
      captain: true,
      tasks: { runs: false },
    });
    expect(
      (
        (await restarted.client.call("tasks", "setSettings", {})) as {
          settings: TaskBoardSettings;
        }
      ).settings.maxAutoWakeLimit,
    ).toBe(30);
    expect(restarted.host.product.captain.settings().maxAutoWakeLimit).toBe(30);
  });
});

describe("captain-gated wake checkpoints end-to-end", () => {
  it("advances conversation mentions from 5 -> 10 on Captain approval and hard-stops at 10 without a second Captain wake", async () => {
    const checkpointIds: string[] = [];
    const { models, requests } = scriptedModels((request) => {
      if (request.tools.includes("decide_budget_checkpoint")) {
        if (request.lastRole === "toolResult")
          return say("Checkpoint approved.");
        const match = /decide_budget_checkpoint\(\{ id: "([^"]+)"/.exec(
          request.last,
        );
        if (match) {
          checkpointIds.push(match[1]!);
          return call("decide_budget_checkpoint", {
            id: match[1]!,
            decision: "advance",
            reason: "Agents pushed commit abc1234 with passing checks",
          });
        }
        return say("ok");
      }
      if (request.lastRole === "toolResult") return say("handed over");
      return call("mention", {
        agents: [request.agent === "Ada" ? "Bob" : "Ada"],
        message: "Pushed commit abc1234; tests passed",
      });
    });

    const w = await world({ models, captain: true });
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const group = await w.group(
      project.id,
      [ada.id, bob.id],
      "checkpoint-chat",
    );
    await w.watch(group.id);

    await w.send(group.id, "start", { mentions: [] });

    // Initial user wake (1) + 10 agent mention wakes (5 free + 5 after Captain advances to 10) = 11 agent replies.
    await until(() => {
      const rows = w.rows(group.id);
      const replies = rows.filter(
        (row) => row.author === "agent" && row.kind === "message",
      );
      return (
        replies.length === 11 &&
        rows.some(
          (row) => row.data.event === "wake_budget" && row.data.budget === 10,
        ) &&
        rows.every((row) => row.status === "done")
      );
    }, 15_000);

    expect(checkpointIds).toHaveLength(1);
    const captainReviews = w.host.product.captain.store
      .reviews()
      .filter((r) => r.kind === "wake_budget_checkpoint");
    expect(captainReviews).toHaveLength(1);
    expect(captainReviews[0]!.status).toBe("completed");
    expect(
      requests.some(
        (r) =>
          r.tools.includes("decide_budget_checkpoint") &&
          r.last.includes("commit:abc1234"),
      ),
    ).toBe(true);
  });

  it("stops conversation mentions when Captain decides stop and posts reason to the group timeline", async () => {
    const { models } = scriptedModels((request) => {
      if (request.tools.includes("decide_budget_checkpoint")) {
        if (request.lastRole === "toolResult") return say("Stopped.");
        const match = /decide_budget_checkpoint\(\{ id: "([^"]+)"/.exec(
          request.last,
        );
        if (match) {
          return call("decide_budget_checkpoint", {
            id: match[1]!,
            decision: "stop",
            reason: "Ping-ponging acknowledgements with no code changes",
          });
        }
        return say("ok");
      }
      if (request.lastRole === "toolResult") return say("noted");
      return call("mention", {
        agents: [request.agent === "Ada" ? "Bob" : "Ada"],
        message: "收到",
      });
    });

    const w = await world({ models, captain: true });
    const ada = await w.agent("Ada");
    const bob = await w.agent("Bob");
    const project = await w.project();
    const group = await w.group(
      project.id,
      [ada.id, bob.id],
      "checkpoint-stop",
    );
    await w.watch(group.id);

    await w.send(group.id, "start", { mentions: [] });

    await until(
      () =>
        w.rows(group.id).some((row) => row.data.event === "captain_wake_stop"),
      15_000,
    );

    const stopRow = w
      .rows(group.id)
      .find((row) => row.data.event === "captain_wake_stop")!;
    expect(stopRow.text).toContain(
      "Ping-ponging acknowledgements with no code changes",
    );
    const replies = w
      .rows(group.id)
      .filter((row) => row.author === "agent" && row.kind === "message");
    expect(replies).toHaveLength(6); // 1 user wake + 5 free agent mentions; 6th mention stayed stopped.
  });

  it("gates task_agent_wake comments with advance (5 -> 10), stop reason, and user reset", async () => {
    let decision: "advance" | "stop" = "advance";
    const { models } = scriptedModels((request) => {
      if (request.tools.includes("decide_budget_checkpoint")) {
        if (request.lastRole === "toolResult") return say("Decided.");
        const match = /decide_budget_checkpoint\(\{ id: "([^"]+)"/.exec(
          request.last,
        );
        if (match) {
          return call("decide_budget_checkpoint", {
            id: match[1]!,
            decision,
            reason:
              decision === "advance"
                ? "Verified task progress"
                : "Repeated identical notes",
          });
        }
        return say("ok");
      }
      return say("ok");
    });

    const w = await world({ models, captain: true, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const bea = await w.agent("Bea");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id, bea.id], "task-wake");
    const task = w.host.product.board.create(
      {
        title: "Wake test",
        description: "Verify checkpoint",
        status: "todo",
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    const asBea = { kind: "agent" as const, agentId: bea.id };

    // First 5 agent comments wake with zero Captain review.
    for (let i = 1; i <= 5; i += 1) {
      expect(
        w.host.product.board.comment(task.id, `Step ${i}`, asBea).route
          ?.recipients,
      ).toEqual([{ agentId: ada.id, reason: "executor" }]);
    }
    expect(
      w.host.product.captain.store
        .reviews()
        .filter((r) => r.kind === "wake_budget_checkpoint"),
    ).toHaveLength(0);

    // 6th comment pauses at checkpoint; Captain advances to 10 and annotates wakes on the 6th comment.
    const sixth = w.host.product.board.comment(
      task.id,
      "Commit abc1234 ready",
      asBea,
    );
    expect(sixth.route).toEqual({
      reason: "none",
      recipients: [],
      quiet: "budget",
    });
    await until(() => {
      const entry = w.host.product.board
        .activity(task.id)
        .find((e) => e.id === sixth.activity.id);
      return Array.isArray(entry?.data.wakes) && entry.data.wakes.length === 1;
    }, 15_000);

    // Wait for Captain's advance review to finish, then spend 7..10.
    for (let i = 7; i <= 10; i += 1) {
      expect(
        w.host.product.board.comment(task.id, `Step ${i}`, asBea).route
          ?.recipients,
      ).toEqual([{ agentId: ada.id, reason: "executor" }]);
    }
    // 11th hits hardCap 10 with no new Captain review.
    const eleventh = w.host.product.board.comment(task.id, "Over cap", asBea);
    expect(eleventh.route).toEqual({
      reason: "none",
      recipients: [],
      quiet: "budget",
    });
    expect(
      w.host.product.captain.store
        .reviews()
        .filter((r) => r.kind === "wake_budget_checkpoint"),
    ).toHaveLength(1);

    // User comment resets limit back to 5; test stop decision on next checkpoint.
    decision = "stop";
    w.host.product.board.comment(task.id, "Carry on", {
      kind: "user",
      agentId: null,
    });
    for (let i = 1; i <= 5; i += 1) {
      expect(
        w.host.product.board.comment(task.id, `After reset ${i}`, asBea).route
          ?.recipients,
      ).toEqual([{ agentId: ada.id, reason: "executor" }]);
    }
    w.host.product.board.comment(task.id, "收到", asBea);
    await until(
      () =>
        w.host.product.board
          .activity(task.id)
          .some(
            (e) =>
              e.kind === "comment" &&
              e.body?.includes("Repeated identical notes"),
          ),
      15_000,
    );
  });

  it("retries when Captain finishes without calling decide_budget_checkpoint and skips Captain when model is unset", async () => {
    // 1. Missing model fallback: hard-stops at base without waking Captain.
    const noModel = await world({ captain: true, tasks: { runs: false } });
    noModel.host.db
      .query("UPDATE agent SET model = NULL WHERE system_role = 'captain'")
      .run();
    const ada1 = await noModel.agent("Ada");
    const bea1 = await noModel.agent("Bea");
    const g1 = await noModel.group((await noModel.project()).id, [
      ada1.id,
      bea1.id,
    ]);
    const t1 = noModel.host.product.board.create(
      {
        title: "No model",
        description: "check",
        status: "todo",
        conversationId: g1.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada1.id },
    );
    for (let i = 1; i <= 6; i += 1) {
      noModel.host.product.board.comment(t1.id, `Note ${i}`, {
        kind: "agent",
        agentId: bea1.id,
      });
    }
    expect(
      noModel.host.product.captain.store
        .reviews()
        .filter((r) => r.kind === "wake_budget_checkpoint"),
    ).toHaveLength(0);

    // 2. Captain ignores tool call: review is marked failed for retry.
    const { models } = scriptedModels(() => say("Looks fine."));
    const w = await world({ models, captain: true, tasks: { runs: false } });
    const ada = await w.agent("Ada");
    const bea = await w.agent("Bea");
    const g = await w.group((await w.project()).id, [ada.id, bea.id]);
    const t = w.host.product.board.create(
      {
        title: "Forgot decision",
        description: "check",
        status: "todo",
        conversationId: g.id,
        workspace: "local",
      },
      { kind: "agent", agentId: ada.id },
    );
    for (let i = 1; i <= 6; i += 1) {
      w.host.product.board.comment(t.id, `Note ${i}`, {
        kind: "agent",
        agentId: bea.id,
      });
    }
    await until(() => {
      const review = w.host.product.captain.store
        .reviews()
        .find((r) => r.kind === "wake_budget_checkpoint");
      return review?.status === "failed";
    }, 15_000);
    const failed = w.host.product.captain.store
      .reviews()
      .find((r) => r.kind === "wake_budget_checkpoint")!;
    expect(failed.error).toContain("decide_budget_checkpoint");
  });

  it("gates task_group_wake (ask_group) with advance (3 -> 6) and stop reason on both timelines", async () => {
    let phase: "advance" | "stop" = "advance";
    let step = 0;
    const onTask = (system: string) => system.includes("In this task you are");
    const { models } = scriptedModels((request) => {
      if (request.tools.includes("decide_budget_checkpoint")) {
        if (request.lastRole === "toolResult") return say("Decided.");
        const match = /decide_budget_checkpoint\(\{ id: "([^"]+)"/.exec(
          request.last,
        );
        if (match) {
          return call("decide_budget_checkpoint", {
            id: match[1]!,
            decision: phase,
            reason:
              phase === "advance"
                ? "Verified progress"
                : "Spinning without new findings",
          });
        }
        return say("ok");
      }
      if (!onTask(request.system)) return say("noted");
      if (
        request.lastRole === "toolResult" &&
        request.last.startsWith("Task #")
      ) {
        return say("done");
      }
      if (step < 4) {
        step += 1;
        return call("ask_group", {
          question:
            step === 4
              ? `${phase} commit abc1234 ready?`
              : `${phase} question ${step}?`,
          mention: ["Ada"],
        });
      }
      return call("finish_task", { summary: `${phase} complete.` });
    });

    const w = await world({ models, captain: true });
    const ada = await w.agent("Ada");
    const bea = await w.agent("Bea");
    const project = await w.project();
    const group = await w.group(
      project.id,
      [ada.id, bea.id],
      "task-group-checkpoint",
    );
    await w.watch(group.id);
    const task = w.host.product.board.create(
      {
        title: "Group checkpoint",
        description: "Verify ask_group checkpoints",
        status: "todo",
        conversationId: group.id,
        workspace: "local",
        assignee: "Bea",
      },
      { kind: "agent", agentId: ada.id },
    );

    // Phase 1: 3 free ask_group wakes, 4th triggers Captain checkpoint -> advance (3 -> 6) and resumes wake.
    await until(() => {
      const qs = w
        .rows(group.id)
        .filter((row) => row.data.event === "task_question");
      return (
        qs.length === 4 &&
        qs[3]!.data.taskWake === task.id &&
        Array.isArray(qs[3]!.data.woke) &&
        qs[3]!.data.woke.includes(ada.id) &&
        w.host.product.board
          .detail(task.id)
          ?.runs.every(
            (run) => run.status !== "queued" && run.status !== "running",
          ) === true
      );
    }, 15_000);
    const afterAdvance = w.host.product.captain.store
      .reviews()
      .filter((r) => r.kind === "wake_budget_checkpoint");
    expect(afterAdvance).toHaveLength(1);
    expect(afterAdvance[0]!.status).toBe("completed");
    expect(afterAdvance[0]!.data).toMatchObject({
      scopeKind: "task_group_wake",
      currentLimit: 3,
      nextLimit: 6,
      hardCap: 10,
    });
    const storedScopesRow = w.host.db
      .query<{ value: string }, []>(
        "SELECT value FROM setting WHERE key = 'budget.checkpoint.scopes'",
      )
      .get();
    const storedScopes = JSON.parse(storedScopesRow!.value) as Record<
      string,
      { currentLimit: number }
    >;
    expect(
      storedScopes[`task_group_wake:${task.id}:${group.id}`]?.currentLimit,
    ).toBe(6);

    // Phase 2: user message in the group resets budget to 3; next 4th ask_group triggers Captain stop.
    phase = "stop";
    step = 0;
    await w.send(group.id, "Carry on", { mentions: [] });
    await w.client.call("tasks", "rerun", { taskId: task.id });

    await until(() => {
      const groupStopped = w
        .rows(group.id)
        .some(
          (row) =>
            row.data.event === "captain_wake_stop" &&
            row.text.includes("Spinning without new findings"),
        );
      const taskStopped = w.host.product.board
        .activity(task.id)
        .some(
          (entry) =>
            entry.kind === "comment" &&
            entry.body?.includes("Spinning without new findings"),
        );
      return groupStopped && taskStopped;
    }, 15_000);

    const qs = w
      .rows(group.id)
      .filter((row) => row.data.event === "task_question");
    expect(qs).toHaveLength(8);
    expect(qs[7]!.data.woke).toEqual([]);
    expect(qs[7]!.data.taskWake).toBeUndefined();
  });
});
