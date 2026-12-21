/**
 * `ask_group` (#1079): an executor asks the task's linked group mid-task, then either keeps
 * working or parks on `wait_external` (`reply`) until someone replies in the group or comments on
 * the task.
 *
 * Every test is a real host with scripted models: Bea executes, Ada and Cy are members of the
 * linked group, Dee is an agent outside the group.
 */
import type { BoardTaskDetail, MessageView } from "@eta/client-contracts";
import type { Request } from "./support/models";
import { describe, expect, it } from "vitest";
import { GROUP_WAKE_BUDGET } from "../src/tasks/group-wake";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const onTask = (request: Request): boolean =>
  request.system.includes("In this task you are");

const WAKE = "Your external wait on task";

const quiet = () => new Promise((resolve) => setTimeout(resolve, 350));

async function room(
  respond: (
    request: Request,
  ) => ReturnType<typeof say> | Promise<ReturnType<typeof say>>,
  options: { linked?: boolean } = {},
) {
  const { models, requests } = scriptedModels(respond);
  const w = await world({ models, captain: false });
  const ada = await w.agent("Ada");
  const bea = await w.agent("Bea");
  const cy = await w.agent("Cy");
  const dee = await w.agent("Dee");
  const project = await w.project();
  const group = await w.group(project.id, [ada.id, bea.id, cy.id], "ui");
  await w.watch(group.id);
  const task = w.host.product.board.create(
    {
      title: "Paint it",
      description: "Paint it.",
      status: options.linked === false ? "backlog" : "todo",
      conversationId: group.id,
      workspace: "local",
      assignee: "Bea",
    },
    { kind: "agent", agentId: ada.id },
  );
  if (options.linked === false) {
    w.host.product.board.link(task.id, null, { kind: "user", agentId: null });
    w.host.product.board.update(
      task.id,
      { status: "todo" },
      { kind: "user", agentId: null },
      { start: true },
    );
  }
  return {
    w,
    ids: { ada: ada.id, bea: bea.id, cy: cy.id, dee: dee.id },
    group,
    task,
    requests,
  };
}

type Room = Awaited<ReturnType<typeof room>>;

const settled = async (r: Room, task: BoardTaskDetail = r.task) => {
  await until(() => {
    const detail = r.w.host.product.board.detail(task.id);
    return (
      detail !== undefined &&
      detail.status !== "todo" &&
      detail.status !== "in_progress" &&
      detail.runs.every(
        (run) => run.status !== "queued" && run.status !== "running",
      )
    );
  });
  await quiet();
  await until(() =>
    r.w
      .rows(r.group.id)
      .every((row) => !["queued", "working"].includes(row.status)),
  );
};

const questions = (r: Room): MessageView[] =>
  r.w.rows(r.group.id).filter((row) => row.data.event === "task_question");

describe("ask_group", () => {
  it("asks the group, parks on wait_external, and wakes with the group reply in the same session", async () => {
    let releaseReply!: () => void;
    const parkedReady = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });
    const r = await room((request) => {
      if (!onTask(request)) {
        if (request.agent === "Ada")
          return parkedReady.then(() => say("Use coral."));
        return say("noted");
      }
      if (request.lastRole === "toolResult") {
        if (request.last.startsWith("Posted your question")) {
          return call("wait_external", {
            summary: "group answer on color",
            watch: {
              mode: "event",
              condition: { kind: "reply" },
              handoff: "Use the chosen color.",
              timeoutMs: 60_000,
              onTimeout: "wake",
            },
          });
        }
        if (request.last.startsWith("Waiting on")) return say("Parked.");
        if (request.last.startsWith("Nothing to wait for"))
          return call("finish_task", { summary: "Answered already." });
        return say("ok");
      }
      if (request.last.includes(WAKE)) {
        return call("finish_task", { summary: "Painted it coral." });
      }
      return call("ask_group", {
        question: "Teal or coral?",
        mention: ["Ada"],
      });
    });

    await until(() => {
      const detail = r.w.host.product.board.detail(r.task.id);
      return (
        detail !== undefined &&
        detail.runs.length === 1 &&
        detail.runs[0]!.status === "completed" &&
        r.w.host.product.watches.store.activeOf(r.task.id) !== undefined
      );
    });
    releaseReply();
    await settled(r);

    const asked = questions(r);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.text).toContain(`#${r.task.number} ${r.task.title}`);
    expect(asked[0]!.text).toContain("Teal or coral?");
    // Mentions Ada, never the executor itself (Bea).
    expect(asked[0]!.text).toContain("@Ada");
    expect(asked[0]!.text).not.toContain("@Bea");
    expect(asked[0]!.data).toMatchObject({
      event: "task_question",
      taskId: r.task.id,
      woke: [r.ids.ada],
      taskWake: r.task.id,
    });

    // Ada woke in the group conversation (not on the task).
    expect(r.requests.some((req) => req.agent === "Ada" && !onTask(req))).toBe(
      true,
    );
    expect(r.requests.some((req) => req.agent === "Ada" && onTask(req))).toBe(
      false,
    );

    // Bea was woken in the same session with Ada's group reply in the wake message.
    const beaTaskWakes = r.requests.filter(
      (req) =>
        req.agent === "Bea" &&
        onTask(req) &&
        req.lastRole === "user" &&
        req.last.includes(WAKE),
    );
    expect(beaTaskWakes).toHaveLength(1);
    expect(beaTaskWakes[0]!.last).toContain("Use coral.");

    const detail = r.w.host.product.board.detail(r.task.id)!;
    expect(detail.status).toBe("in_review");
    expect(detail.runs).toHaveLength(2);
    expect(detail.runs[1]!.sessionId).toBe(detail.runs[0]!.sessionId);
  });

  it("wakes the executor's own group session on ask_group and resumes on its group reply", async () => {
    let releaseReply!: () => void;
    const parkedReady = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });
    const r = await room((request) => {
      if (!onTask(request)) {
        if (request.agent === "Bea")
          return parkedReady.then(() => say("Use coral."));
        return say("noted");
      }
      if (request.lastRole === "toolResult") {
        if (request.last.startsWith("Posted your question")) {
          return call("wait_external", {
            summary: "own group answer on color",
            watch: {
              mode: "event",
              condition: { kind: "reply" },
              handoff: "Use the chosen color.",
              timeoutMs: 60_000,
              onTimeout: "wake",
            },
          });
        }
        if (request.last.startsWith("Waiting on")) return say("Parked.");
        if (request.last.startsWith("Nothing to wait for"))
          return call("finish_task", { summary: "Answered already." });
        return say("ok");
      }
      if (request.last.includes(WAKE)) {
        return call("finish_task", { summary: "Painted it coral." });
      }
      return call("ask_group", {
        question: "Teal or coral?",
        mention: ["Bea"],
      });
    });

    await until(() => {
      const detail = r.w.host.product.board.detail(r.task.id);
      return (
        detail !== undefined &&
        detail.runs.length === 1 &&
        detail.runs[0]!.status === "completed" &&
        r.w.host.product.watches.store.activeOf(r.task.id) !== undefined
      );
    });
    releaseReply();
    await settled(r);

    const asked = questions(r);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.text).toContain("@Bea");
    expect(asked[0]!.data).toMatchObject({
      event: "task_question",
      taskId: r.task.id,
      woke: [r.ids.bea],
      taskWake: r.task.id,
    });

    const beaGroupReq = r.requests.find(
      (req) => req.agent === "Bea" && !onTask(req),
    );
    expect(beaGroupReq).toBeDefined();
    expect(beaGroupReq!.last).toContain("Bea (from task session) says:");
    expect(beaGroupReq!.last).toContain("isolated task session");

    const beaTaskWakes = r.requests.filter(
      (req) =>
        req.agent === "Bea" &&
        onTask(req) &&
        req.lastRole === "user" &&
        req.last.includes(WAKE),
    );
    expect(beaTaskWakes).toHaveLength(1);
    expect(beaTaskWakes[0]!.last).toContain("Use coral.");

    const detail = r.w.host.product.board.detail(r.task.id)!;
    expect(detail.status).toBe("in_review");
    expect(detail.runs).toHaveLength(2);
    expect(detail.runs[1]!.sessionId).toBe(detail.runs[0]!.sessionId);
  });

  it("wakes a parked executor when a group member answers via comment_task instead of the group", async () => {
    let parked = false;
    let releaseReply!: () => void;
    const parkedReady = new Promise<void>((resolve) => {
      releaseReply = resolve;
    });
    const r = await room((request) => {
      if (!onTask(request)) {
        if (request.agent === "Cy") {
          if (request.lastRole === "toolResult") return say("Commented.");
          return parkedReady.then(() =>
            call("comment_task", {
              task: `#${r.task.number}`,
              body: "Go with option B.",
            }),
          );
        }
        return say("noted");
      }
      if (request.lastRole === "toolResult") {
        if (request.last.startsWith("Posted your question")) {
          return call("wait_external", {
            summary: "Cy's decision",
            watch: {
              mode: "event",
              condition: { kind: "reply" },
              handoff: "Follow Cy's decision.",
              timeoutMs: 60_000,
              onTimeout: "wake",
            },
          });
        }
        if (request.last.startsWith("Waiting on")) {
          parked = true;
          return say("Parked.");
        }
        return say("ok");
      }
      if (request.last.includes(WAKE)) {
        return call("finish_task", { summary: "Went with option B." });
      }
      return call("ask_group", {
        question: "Option A or B?",
        mention: ["Cy"],
      });
    });

    await until(() => {
      const detail = r.w.host.product.board.detail(r.task.id);
      return (
        detail !== undefined &&
        detail.runs.length === 1 &&
        detail.runs[0]!.status === "completed" &&
        r.w.host.product.watches.store.activeOf(r.task.id) !== undefined
      );
    });
    releaseReply();
    await settled(r);
    expect(parked).toBe(true);

    const beaTaskWakes = r.requests.filter(
      (req) =>
        req.agent === "Bea" &&
        onTask(req) &&
        req.lastRole === "user" &&
        req.last.includes(WAKE),
    );
    expect(beaTaskWakes).toHaveLength(1);
    expect(beaTaskWakes[0]!.last).toContain("Go with option B.");

    const detail = r.w.host.product.board.detail(r.task.id)!;
    expect(detail.status).toBe("in_review");
  });

  it("respects the group wake budget across ask_group and resets when the user writes", async () => {
    let step = 0;
    const r = await room((request) => {
      if (!onTask(request)) return say("noted");
      if (request.lastRole === "toolResult") {
        if (request.last.startsWith("Task #")) return say("ok");
        step += 1;
        if (step <= GROUP_WAKE_BUDGET) {
          return call("ask_group", {
            question: `Question ${step + 1}?`,
            mention: ["Ada"],
          });
        }
        return call("finish_task", { summary: "Finished after budget." });
      }
      if (request.last.includes("Carry on")) {
        return call("ask_group", {
          question: "One more after user wrote?",
          mention: ["Ada"],
        });
      }
      return call("ask_group", {
        question: "Question 1?",
        mention: ["Ada"],
      });
    });

    await settled(r);

    const asked = questions(r);
    expect(asked).toHaveLength(GROUP_WAKE_BUDGET + 1);
    for (let i = 0; i < GROUP_WAKE_BUDGET; i++) {
      expect(asked[i]!.data.taskWake).toBe(r.task.id);
      expect(asked[i]!.data.woke).toEqual([r.ids.ada]);
    }
    const over = asked[GROUP_WAKE_BUDGET]!;
    expect(over.text).toContain("@Ada");
    expect(over.data.woke).toEqual([]);
    expect(over.data.taskWake).toBeUndefined();

    const notices = r.w
      .rows(r.group.id)
      .filter((row) => row.data.event === "task_wake_budget");
    expect(notices).toHaveLength(2);
    expect(notices[0]!.text).toContain("its question is posted");
    expect(notices[1]!.text).toContain("its result is posted");

    // User writes in the group -> resets the budget for the next ask_group.
    await r.w.send(r.group.id, "Carry on.");
    await quiet();
    r.w.host.product.board.comment(r.task.id, "Carry on", {
      kind: "user",
      agentId: null,
    });
    await settled(r);

    const askedAfterUser = questions(r);
    expect(askedAfterUser).toHaveLength(GROUP_WAKE_BUDGET + 2);
    expect(askedAfterUser.at(-1)!.data.taskWake).toBe(r.task.id);
    expect(askedAfterUser.at(-1)!.data.woke).toEqual([r.ids.ada]);
  });

  it("refuses ask_group when the task has no linked group or names a non-member", async () => {
    const errors: string[] = [];
    const unlinked = await room(
      (request) => {
        if (!onTask(request)) return say("ok");
        if (request.lastRole === "toolResult") {
          if (request.last.startsWith("Task #")) return say("ok");
          errors.push(request.last);
          return call("finish_task", { summary: "Handled refusal." });
        }
        return call("ask_group", {
          question: "Anyone there?",
          mention: ["Ada"],
        });
      },
      { linked: false },
    );

    await settled(unlinked);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("not linked to a group");
    expect(questions(unlinked)).toHaveLength(0);

    const nonMemberErrors: string[] = [];
    const linked = await room((request) => {
      if (!onTask(request)) return say("ok");
      if (request.lastRole === "toolResult") {
        if (request.last.startsWith("Task #")) return say("ok");
        nonMemberErrors.push(request.last);
        return call("finish_task", { summary: "Handled non-member." });
      }
      return call("ask_group", {
        question: "Hey Dee?",
        mention: ["Dee"],
      });
    });

    await settled(linked);
    expect(nonMemberErrors).toHaveLength(1);
    expect(nonMemberErrors[0]).toContain("Dee is not a member of the group");
    expect(questions(linked)).toHaveLength(0);
  });
});
