/**
 * Host tests for unified `draft_routine` / `edit_draft_routine` cards (#1216, Automations PR 6/6):
 * - Group agents default `conversationId` to the current group
 * - Gate 1-3 script verification fails back to the agent with 0 cards for self-repair
 * - Valid script emits `routine_draft` carrying `modeBadge`, `dryRunSteps`, `proposedWrites`
 * - `edit_draft_routine` updates the draft in-place after re-verification
 * - `routines.confirmDraft` retypes in-place to `routine_card` and is concurrency/repeat idempotent
 * - `RoutineCards.sync` updates live `routine_card` rows on `update` and `delete`
 * - `routines.discardDraft` marks `discarded: true` without creating a routine
 * - Captain `propose_routine` aliases to `routine_draft` while keeping `captain_proposal` compat
 * - Group-scoped routines deliver `routine_report` to the group (Captain DM only for global)
 */
import type {
  CaptainOperationView,
  CaptainRoutineProposal,
  MessageView,
  RoutineDraftData,
  RoutineSummary,
} from "@eta/client-contracts";
import type { Answer, Request } from "./support/models";
import { captainProposalOf } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const VALID_SCRIPT = `import { routine } from "eta:routine";
export async function check() {
  return { trigger: true, payload: { items: 2 } };
}
export async function run() {
  await routine.step("Scan items", async () => "ok");
  return routine.report("Two items found", "Summary body");
}`;

const BAD_SCRIPT = `import { exec } from "node:child_process";
export async function run() { return exec("ls"); }`;

const isRun = (request: Request): boolean =>
  (request.transcript[0] ?? "").includes("<routine-run>");

const step = (request: Request): number =>
  request.transcript.filter((line) => line.startsWith("assistant:")).length;

const turnStep = (request: Request): number => {
  let lastUserIdx = -1;
  for (let i = request.transcript.length - 1; i >= 0; i -= 1) {
    if (request.transcript[i]!.startsWith("user:")) {
      lastUserIdx = i;
      break;
    }
  }
  return request.transcript
    .slice(lastUserIdx + 1)
    .filter((line) => line.startsWith("assistant:")).length;
};

async function setup(respond: Parameters<typeof scriptedModels>[0]) {
  const { models, requests } = scriptedModels(respond);
  const w = await world({
    models,
    tasks: { runs: false },
    routines: {
      timer: false,
      now: () => Date.parse("2026-11-20T09:00:00Z"),
    },
  });
  w.client.subscribe("routines");
  const captain = w.host.product.captain;
  const { conversationId: direct } = await captain.direct();
  await w.watch(direct);
  const proj = await w.project({ name: "Eta" });
  const ada = await w.agent("Ada");
  const group = await w.group(proj.id, [ada.id], "Release Ops");
  await w.watch(group.id);
  return { w, requests, captain, direct, group, ada, proj };
}

describe("draft_routine and routine_card lifecycle", () => {
  it("fails invalid script back to group agent with 0 cards, then emits draft on self-repair, supports edit/confirm/sync/discard", async () => {
    const toolErrors: string[] = [];
    const t = await setup((request): Answer => {
      if (isRun(request)) return say("done");
      const lastUser =
        [...request.transcript]
          .reverse()
          .find((line) => line.startsWith("user:")) ?? request.last;
      if (lastUser.includes("create guarded digest")) {
        if (turnStep(request) === 0) {
          return call("draft_routine", {
            name: "Guarded Digest",
            brief: "Check items and summarize.",
            schedule: { kind: "daily", time: "09:30" },
            timezone: "UTC",
            execution: { mode: "script", script: BAD_SCRIPT },
          });
        }
        if (turnStep(request) === 1) {
          toolErrors.push(request.last);
          return call("draft_routine", {
            name: "Guarded Digest",
            brief: "Check items and summarize.",
            schedule: { kind: "daily", time: "09:30" },
            timezone: "UTC",
            execution: { mode: "script", script: VALID_SCRIPT },
          });
        }
        return say("Draft ready.");
      }
      if (lastUser.includes("rename draft")) {
        if (turnStep(request) === 0) {
          return call("edit_draft_routine", {
            name: "Renamed Guarded Digest",
            schedule: { kind: "daily", time: "10:00" },
          });
        }
        return say("Updated draft.");
      }
      if (lastUser.includes("discard me")) {
        if (turnStep(request) === 0) {
          return call("draft_routine", {
            name: "Temp Draft",
            brief: "Never activate.",
            schedule: { kind: "daily", time: "12:00" },
            timezone: "UTC",
          });
        }
        return say("Drafted temp.");
      }
      return say("ok");
    });

    // Gate 2 rejects BAD_SCRIPT with 0 cards, agent self-repairs to VALID_SCRIPT
    await t.w.send(t.group.id, "create guarded digest");
    await until(
      () =>
        t.w.rows(t.group.id).filter((row) => row.kind === "routine_draft")
          .length === 1,
    );
    expect(toolErrors).toHaveLength(1);
    expect(toolErrors[0]).toMatch(/forbidden|child_process|rejected|invalid/i);

    const draftRow = t.w
      .rows(t.group.id)
      .find((row) => row.kind === "routine_draft")!;
    const draftData = draftRow.data as unknown as RoutineDraftData;
    expect(draftData).toMatchObject({
      name: "Guarded Digest",
      conversationId: t.group.id,
      modeBadge: "code",
      scheduleText: "every day at 09:30",
    });
    expect(Array.isArray(draftData.dryRunSteps)).toBe(true);
    expect(Array.isArray(draftData.proposedWrites)).toBe(true);

    // Edit draft in-place (auto-selects single pending draft when draftId omitted)
    await t.w.send(t.group.id, "rename draft");
    await until(() => {
      const updated = t.w.row(t.group.id, draftRow.id);
      return updated?.data.name === "Renamed Guarded Digest";
    });
    expect(t.w.row(t.group.id, draftRow.id)?.data.scheduleText).toBe(
      "every day at 10:00",
    );

    // Confirm concurrently + repeatedly: only 1 routine created, row retypes to routine_card
    const [res1, res2] = (await Promise.all([
      t.w.client.call("routines", "confirmDraft", {
        conversationId: t.group.id,
        messageId: draftRow.id,
        edits: { name: "Final Guarded Digest" },
      }),
      t.w.client.call("routines", "confirmDraft", {
        conversationId: t.group.id,
        messageId: draftRow.id,
      }),
    ])) as Array<{ routine: RoutineSummary; message: MessageView }>;
    expect(res1.routine.id).toBe(res2.routine.id);
    expect(res1.routine.name).toBe("Final Guarded Digest");
    expect(res1.routine.conversationId).toBe(t.group.id);
    expect(t.w.host.product.routines.store.list()).toHaveLength(1);
    await until(
      () => t.w.row(t.group.id, draftRow.id)?.kind === "routine_card",
    );

    // Sync on update & delete
    await t.w.client.call("routines", "update", {
      routineId: res1.routine.id,
      enabled: false,
      name: "Paused Digest",
    });
    await until(
      () =>
        t.w.row(t.group.id, draftRow.id)?.data.enabled === false &&
        t.w.row(t.group.id, draftRow.id)?.data.name === "Paused Digest",
    );
    await t.w.client.call("routines", "delete", {
      routineId: res1.routine.id,
    });
    await until(() => t.w.row(t.group.id, draftRow.id)?.data.deleted === true);

    // Discard path leaves draft marked discarded with 0 routines created
    await t.w.send(t.group.id, "discard me");
    await until(
      () =>
        t.w.rows(t.group.id).filter((row) => row.kind === "routine_draft")
          .length === 1,
    );
    const tempDraft = t.w
      .rows(t.group.id)
      .find((row) => row.kind === "routine_draft")!;
    const discarded = (await t.w.client.call("routines", "discardDraft", {
      conversationId: t.group.id,
      messageId: tempDraft.id,
    })) as { message: MessageView };
    expect(discarded.message.kind).toBe("routine_draft");
    expect(discarded.message.data.discarded).toBe(true);
    expect(t.w.host.product.routines.store.list()).toHaveLength(0);
  });

  it("aliases Captain propose_routine to routine_draft and preserves historical captain_proposal create_routine compat", async () => {
    const t = await setup((request): Answer => {
      if (isRun(request)) return say("done");
      if (request.agent === "Captain" && request.last.includes("propose one")) {
        if (step(request) === 0) {
          return call("propose_routine", {
            name: "Captain Global Brief",
            brief: "Summarize org status.",
            schedule: { kind: "daily", time: "08:00" },
            timezone: "UTC",
          });
        }
        return say("Drafted.");
      }
      return say("ok");
    });

    await t.w.send(t.direct, "propose one");
    await until(
      () =>
        t.w.rows(t.direct).filter((row) => row.kind === "routine_draft")
          .length === 1,
    );
    const draft = t.w
      .rows(t.direct)
      .find((row) => row.kind === "routine_draft")!;
    expect(draft.data).toMatchObject({
      name: "Captain Global Brief",
      conversationId: null,
      modeBadge: "prompt",
    });

    // Historical captain_proposal create_routine rows remain readable and decidable
    const { operation: proposed } = await t.captain.proposals.propose(
      t.captain.propose.routine,
      {
        name: "Legacy Proposed Routine",
        brief: "Old proposal format.",
        schedule: { kind: "daily", time: "07:00" },
        timezone: "UTC",
      },
      t.direct,
    );
    await until(() =>
      t.w
        .rows(t.direct)
        .some(
          (row) =>
            captainProposalOf<CaptainRoutineProposal>(row)?.operationId ===
            proposed.id,
        ),
    );
    const { operation } = (await t.w.client.call("captain", "decideOperation", {
      operationId: proposed.id,
      decision: "approve",
    })) as { operation: CaptainOperationView };
    expect(operation.status).toBe("applied");
    expect(
      t.w.host.product.routines.store
        .list()
        .some((r) => r.name === "Legacy Proposed Routine"),
    ).toBe(true);
  });

  it("routes finished reports of group routines to the group and global routines to Captain DM", async () => {
    const t = await setup((request): Answer => {
      if (isRun(request)) {
        if (step(request) === 0) {
          return call("report", {
            title: "All green",
            body: "No regressions found.",
          });
        }
        return say("Reported.");
      }
      return say("ok");
    });

    const { routine: groupRoutine } = (await t.w.client.call(
      "routines",
      "create",
      {
        name: "Group Monitor",
        brief: "Watch release ops.",
        conversationId: t.group.id,
        schedule: { kind: "daily", time: "09:00" },
        timezone: "UTC",
      },
    )) as { routine: RoutineSummary };

    const { routine: globalRoutine } = (await t.w.client.call(
      "routines",
      "create",
      {
        name: "Global Brief",
        brief: "Global daily brief.",
        conversationId: null,
        schedule: { kind: "daily", time: "09:00" },
        timezone: "UTC",
      },
    )) as { routine: RoutineSummary };

    const groupRun = (await t.w.client.call("routines", "run", {
      routineId: groupRoutine.id,
    })) as { run: { id: string } };
    await until(() =>
      t.w
        .rows(t.group.id)
        .some(
          (row) =>
            row.data.event === "routine_report" &&
            row.data.routineId === groupRoutine.id &&
            row.data.runId === groupRun.run.id,
        ),
    );
    expect(
      t.w
        .rows(t.direct)
        .some(
          (row) =>
            row.data.event === "routine_report" &&
            row.data.routineId === groupRoutine.id,
        ),
    ).toBe(false);

    const globalRun = (await t.w.client.call("routines", "run", {
      routineId: globalRoutine.id,
    })) as { run: { id: string } };
    await until(() =>
      t.w
        .rows(t.direct)
        .some(
          (row) =>
            row.data.event === "routine_report" &&
            row.data.routineId === globalRoutine.id &&
            row.data.runId === globalRun.run.id,
        ),
    );
  });
});
