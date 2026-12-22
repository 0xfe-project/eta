/**
 * An executor's question goes to the agent that made the task first. That agent answers for the
 * user (and the timeline says what it answered and why), sends the question on, or, if it does
 * neither in time, the user sees it. A task the user made, or one its maker executes, asks the user
 * at once. Every test is a real host with scripted models.
 */
import type { BoardTaskDetail, InteractionView } from "@eta/client-contracts";
import type { Request } from "./support/models";
import type { World } from "./support/world";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const onTask = (request: Request): boolean =>
  request.system.includes("In this task you are");

/** The id the brief or group post gives the maker, read from what it was told. */
const questionIdOf = (request: Request): string | undefined =>
  [...request.last.matchAll(/\(id ([^)]+)\)/g)].at(-1)?.[1];

/**
 * Bea executes and asks which colour; Ada made the task. `maker` is what Ada does when the
 * question reaches her (in her group session when linked to a group, or in a task consult lane
 * when unlinked).
 */
async function room(
  maker: "answer" | "escalate" | "nothing",
  options: {
    askTimeoutMs?: number;
    bySelf?: boolean;
    on?: boolean;
    /** Create the task without a linked group to exercise the consult fallback path. */
    unlinked?: boolean;
    /** Optional earlier user message in the group before the task exists. */
    groupContext?: string;
    questions?: number;
    captain?: boolean;
  } = {},
) {
  const { models, requests } = scriptedModels((request) => {
    if (request.agent === "Ada" || !onTask(request)) {
      if (request.lastRole === "toolResult") return say("done");
      const interactionId = questionIdOf(request);
      if (interactionId === undefined)
        return say(request.agent === "Ada" ? "noted" : "ok");
      if (maker === "nothing") return say("done");
      return maker === "answer"
        ? call("answer_task_question", {
            interactionId,
            text: "teal",
            basis: "The description says teal.",
          })
        : call("escalate_task_question", {
            interactionId,
            reason: "it is the user's taste",
          });
    }
    if (request.lastRole === "toolResult" && options.questions !== undefined) {
      const answered = request.transcript.filter((line) =>
        line.startsWith("toolResult"),
      ).length;
      if (answered < options.questions)
        return call(
          "ask_user",
          { question: `Which colour ${answered + 1}?` },
          `q-${answered + 1}`,
        );
      return call("finish_task", { summary: `Got: ${request.last}` });
    }
    if (request.lastRole === "toolResult")
      return request.transcript.filter((line) => line.startsWith("toolResult"))
        .length > 1
        ? say("done")
        : request.tools.includes("finish_task")
          ? call("finish_task", { summary: `Got: ${request.last}` })
          : say("ok");
    return call("ask_user", { question: "Which colour?" }, "q-1");
  });
  const w = await world({
    models,
    captain: options.captain,
    tasks:
      options.askTimeoutMs === undefined
        ? {}
        : { askTimeoutMs: options.askTimeoutMs },
  });
  w.client.subscribe("inbox");
  // The maker answers only when the user turned it on (`on: false` leaves it as it is made).
  const turn = (autoAnswerAsks: boolean) =>
    w.client.call("tasks", "setSettings", { autoAnswerAsks });
  if (options.on !== false) await turn(true);
  const ada = await w.agent("Ada");
  const bea = await w.agent("Bea");
  const project = await w.project();
  const group = await w.group(project.id, [ada.id, bea.id], "ui");
  await w.watch(group.id);
  if (options.groupContext !== undefined) {
    const sent = await w.send(group.id, options.groupContext, {
      mentions: [ada.id],
    });
    await w.settled(group.id, sent.replies[0]!.id);
  }
  const make = (): BoardTaskDetail => {
    const actor = {
      kind: "agent" as const,
      agentId: options.bySelf === true ? bea.id : ada.id,
    };
    const created = w.host.product.board.create(
      {
        title: "Paint it",
        description: "Paint it teal.",
        status: options.unlinked === true ? "backlog" : "todo",
        conversationId: group.id,
        workspace: "local",
        ...(options.bySelf === true ? {} : { assignee: "Bea" }),
      },
      actor,
    );
    if (options.unlinked === true) {
      w.host.product.board.link(created.id, null, actor);
      return w.host.product.board.update(
        created.id,
        { status: "todo" },
        actor,
        { start: true },
      );
    }
    return created;
  };
  return { w, ada, bea, group, task: make(), make, turn, requests };
}

const rows = (w: World): InteractionView[] =>
  w.client.section<InteractionView[]>("inbox", "list") ?? [];

const timeline = (w: World, taskId: string): string[] =>
  w.host.product.board
    .activity(taskId)
    .filter((entry) => entry.kind === "comment")
    .map((entry) => entry.body ?? "");

const status = (w: World, taskId: string) =>
  w.host.product.board.detail(taskId)?.status;

describe("an executor's question on a task", () => {
  it("goes to the user at once while the setting is off, which is how it starts", async () => {
    const r = await room("answer", { on: false });
    expect(await r.w.client.call("tasks", "setSettings", {})).toEqual({
      settings: {
        archiveAfterDays: 7,
        reactToResults: true,
        captainAcceptance: false,
        autoAnswerAsks: false,
        draftTimeout: { enabled: false, minutes: 10, action: "discard" },
        crossGroupMode: "steward",
        maxAutoWakeLimit: 10,
      },
    });
    await until(() => rows(r.w).some((row) => row.status === "pending"));
    expect(
      r.requests.some((request) => request.agent === "Ada" && onTask(request)),
    ).toBe(false);
    expect(timeline(r.w, r.task.id)).toEqual([]);
  });

  it("follows the setting at the next question, without a restart", async () => {
    const r = await room("answer", { on: false });
    await until(() => rows(r.w).some((row) => row.status === "pending"));
    // The user answers the first, so its run is out of the way of the next.
    await r.w.client.call("inbox", "answer", {
      id: rows(r.w).find((row) => row.status === "pending")!.id,
      response: { kind: "freeform", text: "red" },
    });
    await until(() => status(r.w, r.task.id) === "in_review");
    await r.turn(true);
    const second = r.make();
    await until(() => status(r.w, second.id) === "in_review");
    expect(timeline(r.w, second.id).join("\n")).toContain("Answer: teal");
    // Turning it off again ends the routing at the next question.
    expect(rows(r.w).filter((row) => row.status === "pending")).toHaveLength(0);
    await r.turn(false);
    const third = r.make();
    await until(() => rows(r.w).some((row) => row.status === "pending"));
    expect(timeline(r.w, third.id)).toEqual([]);
  });

  it("refuses a setting that is not a boolean", async () => {
    const r = await room("answer", { on: false });
    await expect(
      r.w.client.call("tasks", "setSettings", { autoAnswerAsks: "yes" }),
    ).rejects.toThrow(/true or false/);
  });

  it("is answered by the agent that made the task, and the timeline keeps question, answer and basis", async () => {
    const r = await room("answer");
    await until(() => status(r.w, r.task.id) === "in_review");
    // The user was never asked.
    expect(rows(r.w).filter((row) => row.status === "pending")).toEqual([]);
    expect(rows(r.w).map((row) => row.status)).toEqual(["answered"]);
    const notes = timeline(r.w, r.task.id).join("\n");
    expect(notes).toContain("Question: Which colour?");
    expect(notes).toContain("Answer: teal");
    expect(notes).toContain("Basis: The description says teal.");
    // The executor was told it, and was not told the user did not answer.
    expect(notes).toContain("Got: teal");
    // For a group-linked task, the maker wakes inside its group session (not an isolated task consult).
    const asked = r.requests.find(
      (request) =>
        request.agent === "Ada" &&
        !onTask(request) &&
        questionIdOf(request) !== undefined,
    )!;
    expect(asked).toBeDefined();
    expect(asked.tools).toEqual(
      expect.arrayContaining([
        "answer_task_question",
        "escalate_task_question",
      ]),
    );
    expect(asked.transcript.join("\n")).toContain("escalate_task_question");
    expect(
      r.requests.some((request) => request.agent === "Ada" && onTask(request)),
    ).toBe(false);
    // The executor does not have the maker question tools.
    const executor = r.requests.find(
      (request) => request.agent === "Bea" && onTask(request),
    )!;
    expect(executor.tools).not.toContain("answer_task_question");
  });

  it("wakes the maker in the linked group with the group's prior conversation context", async () => {
    const r = await room("answer", {
      groupContext: "Brand palette rule: always use teal for headers.",
    });
    await until(() => status(r.w, r.task.id) === "in_review");
    const asked = r.requests.find(
      (request) =>
        request.agent === "Ada" &&
        !onTask(request) &&
        questionIdOf(request) !== undefined,
    )!;
    expect(asked.transcript.join("\n")).toContain(
      "Brand palette rule: always use teal for headers.",
    );
    expect(asked.transcript.join("\n")).toContain("answer_task_question");
  });

  it("sends the fourth consecutive group ask to the user without a consult", async () => {
    const r = await room("answer", { questions: 4, captain: false });
    await until(() =>
      timeline(r.w, r.task.id).some((body) =>
        body.includes("automatic group wake budget"),
      ),
    );
    await until(() => rows(r.w).some((row) => row.status === "pending"));
    expect(rows(r.w).filter((row) => row.status === "answered")).toHaveLength(
      3,
    );
    expect(rows(r.w).filter((row) => row.status === "pending")).toHaveLength(1);
    expect(
      timeline(r.w, r.task.id).filter((body) => body.includes("Answer: teal")),
    ).toHaveLength(3);
    expect(
      r.w.host.product.board
        .detail(r.task.id)
        ?.runs.some((run) => run.agentId === r.ada.id),
    ).toBe(false);
  });

  it("goes to the user's Inbox when the maker sends it on", async () => {
    const r = await room("escalate");
    await until(() =>
      timeline(r.w, r.task.id).some((body) =>
        body.includes("went to the user's Inbox"),
      ),
    );
    await until(() => rows(r.w).some((row) => row.status === "pending"));
    const row = rows(r.w).find((entry) => entry.status === "pending")!;
    expect(row.prompt).toBe("Which colour?");
    await r.w.client.call("inbox", "answer", {
      id: row.id,
      response: { kind: "freeform", text: "red" },
    });
    await until(() => status(r.w, r.task.id) === "in_review");
    expect(timeline(r.w, r.task.id).join("\n")).toContain("Got: red");
  });

  it("goes to the user's Inbox when the maker does not answer in time", async () => {
    const r = await room("nothing", { askTimeoutMs: 200 });
    // Held while the maker has time, and shown once it is up, with a line saying why.
    await until(() => rows(r.w).some((row) => row.status === "pending"));
    expect(
      timeline(r.w, r.task.id).some((body) =>
        body.includes("did not answer in time"),
      ),
    ).toBe(true);
  });

  it("routes a self-created group-linked task's question to the maker's group session", async () => {
    const r = await room("answer", { bySelf: true });
    await until(() => status(r.w, r.task.id) === "in_review");
    expect(rows(r.w).filter((row) => row.status === "pending")).toEqual([]);
    expect(rows(r.w).map((row) => row.status)).toEqual(["answered"]);
    const notes = timeline(r.w, r.task.id).join("\n");
    expect(notes).toContain("Answer: teal");
    const asked = r.requests.find(
      (request) =>
        request.agent === "Bea" &&
        !onTask(request) &&
        questionIdOf(request) !== undefined,
    );
    expect(asked).toBeDefined();
    expect(asked!.last).toContain("Bea (from task session) says:");
    expect(asked!.last).toContain("isolated task session");
    expect(r.w.host.product.board.detail(r.task.id)?.runs).toHaveLength(1);
  });

  it("goes to the user at once when a self-created task has no linked group", async () => {
    const r = await room("answer", { bySelf: true, unlinked: true });
    await until(() => rows(r.w).some((row) => row.status === "pending"));
    expect(
      r.requests.some(
        (request) =>
          request.agent === "Bea" &&
          !onTask(request) &&
          questionIdOf(request) !== undefined,
      ),
    ).toBe(false);
    expect(r.w.host.product.board.detail(r.task.id)?.runs).toHaveLength(1);
  });

  it("completes the maker's consult fallback run without posting trailing prose as a second comment after answer_task_question", async () => {
    const r = await room("answer", { unlinked: true });
    await until(() => status(r.w, r.task.id) === "in_review");
    const makerRun = () =>
      r.w.host.product.board
        .detail(r.task.id)
        ?.runs.find((run) => run.agentId === r.ada.id);
    await until(() => {
      const run = makerRun();
      return (
        run !== undefined &&
        !["queued", "starting", "running"].includes(run.status)
      );
    });
    expect(makerRun()).toMatchObject({
      status: "completed",
      nudged: false,
      error: null,
    });
    const adaComments = r.w.host.product.board
      .activity(r.task.id)
      .filter(
        (entry) => entry.kind === "comment" && entry.actor.agentId === r.ada.id,
      )
      .map((entry) => entry.body ?? "");
    expect(adaComments).toHaveLength(1);
    expect(adaComments[0]).toContain("Answer: teal");
    expect(timeline(r.w, r.task.id)).not.toContain("done");
  });

  it("completes the maker's consult fallback run without posting trailing prose as a second comment after escalate_task_question", async () => {
    const r = await room("escalate", { unlinked: true });
    const makerRun = () =>
      r.w.host.product.board
        .detail(r.task.id)
        ?.runs.find((run) => run.agentId === r.ada.id);
    await until(() => {
      const run = makerRun();
      return (
        run !== undefined &&
        !["queued", "starting", "running"].includes(run.status)
      );
    });
    await until(() => rows(r.w).some((row) => row.status === "pending"));
    expect(makerRun()).toMatchObject({
      status: "completed",
      nudged: false,
      error: null,
    });
    const adaComments = r.w.host.product.board
      .activity(r.task.id)
      .filter(
        (entry) => entry.kind === "comment" && entry.actor.agentId === r.ada.id,
      )
      .map((entry) => entry.body ?? "");
    expect(adaComments).toHaveLength(1);
    expect(adaComments[0]).toContain("went to the user's Inbox");
    expect(timeline(r.w, r.task.id)).not.toContain("done");
    await r.w.client.call("inbox", "answer", {
      id: rows(r.w).find((entry) => entry.status === "pending")!.id,
      response: { kind: "freeform", text: "red" },
    });
    await until(() => status(r.w, r.task.id) === "in_review");
    expect(timeline(r.w, r.task.id)).not.toContain("done");
  });
});
