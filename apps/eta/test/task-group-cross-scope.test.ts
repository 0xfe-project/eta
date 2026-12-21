/**
 * Cross-scope task-to-group handoff & wake-ups when the task creator, `notify` target,
 * `ask_group` mention target, or `TaskAsks` maker shares the same agent identity as the executor.
 *
 * Task sessions (`task:<id>`) and group sessions (`<conversationId>:<agentId>`) have separate
 * histories, so task -> group posts via `Engine.postFrom` may wake the same agent's group session
 * while preserving `GROUP_WAKE_BUDGET` (3), linked-group membership checks, `reactToResults` /
 * `autoAnswerAsks` flags, `isCaptain` exclusions, and same-conversation `mention` self-suppression.
 */
import type {
  BoardTaskDetail,
  InteractionView,
  MessageView,
} from "@eta/client-contracts";
import type { Request } from "./support/models";
import type { World } from "./support/world";
import { describe, expect, it } from "vitest";
import { GROUP_WAKE_BUDGET } from "../src/tasks/group-wake";
import { until } from "./support/client";
import { call, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const onTask = (request: Request): boolean =>
  request.system.includes("In this task you are");

const questionIdOf = (request: Request): string | undefined =>
  [...request.last.matchAll(/\(id ([^)]+)\)/g)].at(-1)?.[1];

const quiet = () => new Promise((resolve) => setTimeout(resolve, 350));

const settled = async (w: World, groupId: string, taskId: string) => {
  await until(() => {
    const detail = w.host.product.board.detail(taskId);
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
    w.rows(groupId).every((row) => !["queued", "working"].includes(row.status)),
  );
};

const rowsOfEvent = (w: World, groupId: string, event: string): MessageView[] =>
  w.rows(groupId).filter((row) => row.data.event === event);

const inboxRows = (w: World): InteractionView[] =>
  w.client.section<InteractionView[]>("inbox", "list") ?? [];

const timelineComments = (w: World, taskId: string): string[] =>
  w.host.product.board
    .activity(taskId)
    .filter((entry) => entry.kind === "comment")
    .map((entry) => entry.body ?? "");

const createSelfTask = (
  w: World,
  groupId: string,
  agentId: string,
  options: { status?: "backlog" | "todo"; title?: string } = {},
): BoardTaskDetail =>
  w.host.product.board.create(
    {
      title: options.title ?? "Self task",
      description: "Complete this self-created task.",
      status: options.status ?? "todo",
      conversationId: groupId,
      workspace: "local",
    },
    { kind: "agent", agentId },
  );

describe("cross-scope task-to-group handoff for the same agent", () => {
  it("wakes the creator's group session on finish_task with cross-scope framing and preserves guards", async () => {
    const { models, requests } = scriptedModels((request) => {
      if (!onTask(request)) return say(`${request.agent ?? "agent"}: reviewed`);
      if (request.lastRole === "toolResult") return say("done");
      return call("finish_task", { summary: "Self-task finished." });
    });

    const w = await world({ models, captain: true });
    const ada = await w.agent("Ada");
    const bea = await w.agent("Bea");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id, bea.id], "handoff");
    await w.watch(group.id);
    await w.client.call("tasks", "setSettings", { reactToResults: true });

    // Seed prior group context that Ada's isolated task session does not see.
    const prior = await w.send(
      group.id,
      "Context decision: verify header contrast.",
      { mentions: [bea.id] },
    );
    await w.settled(group.id, prior.replies[0]!.id);

    // 1. Self-created task wakes Ada's distinct group session once with cross-scope framing.
    const task = createSelfTask(w, group.id, ada.id);
    await settled(w, group.id, task.id);

    const [result] = rowsOfEvent(w, group.id, "task_result");
    expect(result).toMatchObject({
      author: "agent",
      agentId: ada.id,
      mentions: [ada.id],
      data: { taskId: task.id, woke: [ada.id], taskWake: task.id },
    });
    expect(result!.text).toMatch(/@Ada$/);

    const adaGroup = requests.filter(
      (request) => request.agent === "Ada" && !onTask(request),
    );
    expect(adaGroup).toHaveLength(1);
    expect(adaGroup[0]!.last).toContain("[conversation: handoff]");
    expect(adaGroup[0]!.last).toContain(
      "Context decision: verify header contrast.",
    );
    expect(adaGroup[0]!.last).toContain("Ada (from task session) says:");
    expect(adaGroup[0]!.last).toContain("isolated task session");
    expect(adaGroup[0]!.last).toContain("Self-task finished.");
    expect(adaGroup[0]!.last).toContain("Do not rubber-stamp");

    const members = w.client.section<
      { agentId: string; sessionId: string | null }[]
    >(`conversations.${group.id}`, "members")!;
    const groupSessionId = members.find((m) => m.agentId === ada.id)?.sessionId;
    const detail = w.host.product.board.detail(task.id)!;
    expect(detail.runs).toHaveLength(1);
    expect(detail.runs[0]!.sessionId).not.toBe(groupSessionId);

    // 2. Guard: reactToResults = false suppresses auto-wake.
    await w.client.call("tasks", "setSettings", { reactToResults: false });
    const quietTask = createSelfTask(w, group.id, ada.id, { title: "Quiet" });
    await settled(w, group.id, quietTask.id);
    const quietResult = rowsOfEvent(w, group.id, "task_result").find(
      (row) => row.data.taskId === quietTask.id,
    )!;
    expect(quietResult.mentions).toEqual([]);
    expect(quietResult.data.woke).toEqual([]);
    expect(
      requests.filter((request) => request.agent === "Ada" && !onTask(request)),
    ).toHaveLength(1);

    await w.client.call("tasks", "setSettings", { reactToResults: true });

    // 3. Guard: unlinked task does not wake the group.
    const unlinked = createSelfTask(w, group.id, ada.id, {
      status: "backlog",
      title: "Unlinked",
    });
    w.host.product.board.link(unlinked.id, null, {
      kind: "user",
      agentId: null,
    });
    w.host.product.board.update(
      unlinked.id,
      { status: "todo" },
      { kind: "user", agentId: null },
      { start: true },
    );
    await settled(w, group.id, unlinked.id);
    const unlinkedResult = rowsOfEvent(w, group.id, "task_result").find(
      (row) => row.data.taskId === unlinked.id,
    )!;
    expect(unlinkedResult.mentions).toEqual([]);
    expect(unlinkedResult.data.woke).toEqual([]);
    expect(
      requests.filter((request) => request.agent === "Ada" && !onTask(request)),
    ).toHaveLength(1);

    // 4. Guard: Captain-created task never wakes Captain as maker.
    const dispatched = await w.host.product.captain.dispatchTask({
      conversationId: group.id,
      title: "Captain task",
      description: "Run as Ada.",
      assignee: ada.id,
      workspace: "local",
    });
    await settled(w, group.id, dispatched.task.id);
    const captainResult = rowsOfEvent(w, group.id, "task_result").find(
      (row) => row.data.taskId === dispatched.task.id,
    )!;
    expect(captainResult.mentions).toEqual([]);
    expect(captainResult.data.woke).toEqual([]);

    // 5. Guard: creator removed from the linked group is not woken.
    await w.client.call("conversations", "remove", {
      conversationId: group.id,
      agentId: ada.id,
    });
    const afterRemoval = createSelfTask(w, group.id, ada.id, {
      title: "After removal",
    });
    await settled(w, group.id, afterRemoval.id);
    const removedResult = rowsOfEvent(w, group.id, "task_result").find(
      (row) => row.data.taskId === afterRemoval.id,
    )!;
    expect(removedResult.mentions).toEqual([]);
    expect(removedResult.data.woke).toEqual([]);
    expect(
      requests.filter((request) => request.agent === "Ada" && !onTask(request)),
    ).toHaveLength(1);
  });

  it("supports finish_task notify targeting self with reactToResults off, on user tasks, and deduplicates with maker wake", async () => {
    const notifyRef: { current: string[] } = { current: ["Ada"] };
    const { models, requests } = scriptedModels((request) => {
      if (!onTask(request)) return say("noted");
      if (request.lastRole === "toolResult") return say("done");
      return call("finish_task", {
        summary: "Notified self.",
        notify: notifyRef.current,
      });
    });

    const w = await world({ models, captain: false });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "notify-self");
    await w.watch(group.id);

    // reactToResults off + explicit notify: ["Ada"] still wakes Ada's group session.
    await w.client.call("tasks", "setSettings", { reactToResults: false });
    const selfTask = createSelfTask(w, group.id, ada.id, {
      title: "Notify self",
    });
    await settled(w, group.id, selfTask.id);
    expect(rowsOfEvent(w, group.id, "task_result")[0]).toMatchObject({
      mentions: [ada.id],
      data: { taskId: selfTask.id, woke: [ada.id], taskWake: selfTask.id },
    });
    expect(
      requests.filter((request) => request.agent === "Ada" && !onTask(request)),
    ).toHaveLength(1);

    // User-created task assigned to Ada + notify: ["Ada"] wakes Ada in the group.
    const [userTask] = w.host.product.board.make(
      {
        tasks: [
          { title: "User task", description: "Run as Ada.", assignee: "Ada" },
        ],
        conversationId: group.id,
        workspace: "local",
      },
      { kind: "user", agentId: null },
    );
    await settled(w, group.id, userTask!.id);
    const userResult = rowsOfEvent(w, group.id, "task_result").find(
      (row) => row.data.taskId === userTask!.id,
    )!;
    expect(userResult).toMatchObject({
      mentions: [ada.id],
      data: { taskId: userTask!.id, woke: [ada.id], taskWake: userTask!.id },
    });
    expect(
      requests.filter((request) => request.agent === "Ada" && !onTask(request)),
    ).toHaveLength(2);

    // reactToResults on + notify: ["@Ada"] deduplicates to a single mention and wake.
    await w.client.call("tasks", "setSettings", { reactToResults: true });
    notifyRef.current = ["@Ada"];
    const dedupTask = createSelfTask(w, group.id, ada.id, {
      title: "Deduplicated",
    });
    await settled(w, group.id, dedupTask.id);
    const dedupResult = rowsOfEvent(w, group.id, "task_result").find(
      (row) => row.data.taskId === dedupTask.id,
    )!;
    expect(dedupResult).toMatchObject({
      mentions: [ada.id],
      data: { taskId: dedupTask.id, woke: [ada.id], taskWake: dedupTask.id },
    });
    expect(
      requests.filter((request) => request.agent === "Ada" && !onTask(request)),
    ).toHaveLength(3);
  });

  it("wakes the same agent on ask_group while keeping same-conversation mention self-suppression intact", async () => {
    const groupToolResults: string[] = [];
    const { models, requests } = scriptedModels((request) => {
      if (!onTask(request)) {
        if (request.lastRole === "toolResult") {
          groupToolResults.push(request.last);
          return say("Self-mention refused.");
        }
        if (request.last.includes("try self-mention")) {
          return call("mention", {
            agents: ["Ada"],
            message: "Ping myself in same room.",
          });
        }
        return say("Answered from group.");
      }
      if (request.lastRole === "toolResult") {
        if (request.last.startsWith("Task #")) return say("done");
        return call("finish_task", { summary: "Asked self in group." });
      }
      return call("ask_group", {
        question: "Confirm color token?",
        mention: ["Ada"],
      });
    });

    const w = await world({ models, captain: false });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "mention-rules");
    await w.watch(group.id);
    await w.client.call("tasks", "setSettings", { reactToResults: false });

    const task = createSelfTask(w, group.id, ada.id, {
      title: "Ask own group",
    });
    await settled(w, group.id, task.id);

    const [asked] = rowsOfEvent(w, group.id, "task_question");
    expect(asked).toMatchObject({
      author: "agent",
      agentId: ada.id,
      mentions: [ada.id],
      data: { taskId: task.id, woke: [ada.id], taskWake: task.id },
    });
    const adaGroupWake = requests.find(
      (request) => request.agent === "Ada" && !onTask(request),
    )!;
    expect(adaGroupWake.last).toContain("Ada (from task session) says:");
    expect(adaGroupWake.last).toContain("isolated task session");
    expect(adaGroupWake.last).toContain("mid-task question");

    // Same-conversation `mention` targeting self is still refused.
    const sent = await w.send(group.id, "try self-mention");
    await w.settled(group.id, sent.replies[0]!.id);
    expect(groupToolResults).toHaveLength(1);
    expect(groupToolResults[0]).toContain("Nobody was woken");
  });

  it("routes TaskAsks on self-created group-linked tasks to the same agent's group session for answer and escalate", async () => {
    let mode: "answer" | "escalate" = "answer";
    const { models, requests } = scriptedModels((request) => {
      if (!onTask(request)) {
        if (request.lastRole === "toolResult") return say("handled");
        const interactionId = questionIdOf(request);
        if (interactionId === undefined) return say("noted");
        return mode === "answer"
          ? call("answer_task_question", {
              interactionId,
              text: "emerald",
              basis: "Group decided emerald.",
            })
          : call("escalate_task_question", {
              interactionId,
              reason: "needs user approval",
            });
      }
      if (request.lastRole === "toolResult") {
        if (request.last.startsWith("Task #")) return say("done");
        return call("finish_task", { summary: `Resolved: ${request.last}` });
      }
      return call("ask_user", { question: "Which accent color?" });
    });

    const w = await world({ models, captain: false });
    w.client.subscribe("inbox");
    await w.client.call("tasks", "setSettings", {
      autoAnswerAsks: true,
      reactToResults: false,
    });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "asks-self");
    await w.watch(group.id);

    const prior = await w.send(group.id, "Decision: accent color is emerald.");
    await w.settled(group.id, prior.replies[0]!.id);

    // 1. answer_task_question path.
    const answeredTask = createSelfTask(w, group.id, ada.id, {
      title: "Self ask answer",
    });
    await settled(w, group.id, answeredTask.id);
    expect(inboxRows(w).filter((row) => row.status === "pending")).toEqual([]);
    expect(timelineComments(w, answeredTask.id).join("\n")).toContain(
      "Answer: emerald",
    );
    const askPost = rowsOfEvent(w, group.id, "task_ask")[0]!;
    expect(askPost).toMatchObject({
      author: "agent",
      agentId: ada.id,
      mentions: [ada.id],
      data: {
        event: "task_ask",
        taskId: answeredTask.id,
        woke: [ada.id],
        taskWake: answeredTask.id,
      },
    });
    const askPrompt = requests.find(
      (request) =>
        request.agent === "Ada" &&
        !onTask(request) &&
        questionIdOf(request) !== undefined,
    )!;
    expect(askPrompt.last).toContain("Ada (from task session) says:");
    expect(askPrompt.last).toContain("isolated task session");
    expect(askPrompt.transcript.join("\n")).toContain(
      "Decision: accent color is emerald.",
    );
    expect(w.host.product.board.detail(answeredTask.id)?.runs).toHaveLength(1);

    // 2. escalate_task_question path.
    mode = "escalate";
    const escalatedTask = createSelfTask(w, group.id, ada.id, {
      title: "Self ask escalate",
    });
    await until(() =>
      timelineComments(w, escalatedTask.id).some((body) =>
        body.includes("went to the user's Inbox (needs user approval)"),
      ),
    );
    await until(() => inboxRows(w).some((row) => row.status === "pending"));
    const pending = inboxRows(w).find((row) => row.status === "pending")!;
    await w.client.call("inbox", "answer", {
      id: pending.id,
      response: { kind: "freeform", text: "amber" },
    });
    await settled(w, group.id, escalatedTask.id);
    expect(timelineComments(w, escalatedTask.id).join("\n")).toContain(
      "Resolved: amber",
    );
  });

  it("enforces GROUP_WAKE_BUDGET across mixed same-agent ask_group, task_ask, and finish_task wakes and resets on user input", async () => {
    let phase: "mixed" | "over" | "after_group_user" | "after_task_user" =
      "mixed";
    const { models } = scriptedModels((request) => {
      if (!onTask(request)) {
        if (request.lastRole === "toolResult") return say("answered");
        const interactionId = questionIdOf(request);
        if (interactionId !== undefined) {
          return call("answer_task_question", {
            interactionId,
            text: "blue",
            basis: "Policy says blue.",
          });
        }
        return say("group noted");
      }
      if (request.lastRole === "toolResult") {
        if (request.last.startsWith("Posted your question")) {
          return call("ask_user", { question: "Need color?" });
        }
        if (request.last.startsWith("Task #")) return say("done");
        return call("finish_task", { summary: `Done in ${phase}.` });
      }
      if (phase === "mixed" || phase === "over") {
        return call("ask_group", {
          question: `Question in ${phase}?`,
          mention: ["Ada"],
        });
      }
      return call("finish_task", { summary: `Done in ${phase}.` });
    });

    const w = await world({ models, captain: false });
    w.client.subscribe("inbox");
    await w.client.call("tasks", "setSettings", {
      autoAnswerAsks: true,
      reactToResults: true,
    });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "budget-mixed");
    await w.watch(group.id);

    // Run 1 spends all 3 budget slots: ask_group (1) + task_ask (2) + finish_task (3).
    const task = createSelfTask(w, group.id, ada.id, { title: "Mixed budget" });
    await settled(w, group.id, task.id);

    const spentRows = w
      .rows(group.id)
      .filter((row) => row.data.taskWake === task.id);
    expect(spentRows.map((row) => row.data.event)).toEqual([
      "task_question",
      "task_ask",
      "task_result",
    ]);
    expect(GROUP_WAKE_BUDGET).toBe(3);
    expect(rowsOfEvent(w, group.id, "task_wake_budget")).toHaveLength(0);

    // Run 2 hits budget cap on ask_group, task_ask (escalates directly to Inbox), and finish_task.
    phase = "over";
    await w.client.call("tasks", "rerun", { taskId: task.id });
    await until(() =>
      timelineComments(w, task.id).some((body) =>
        body.includes("automatic group wake budget"),
      ),
    );
    await until(() => inboxRows(w).some((row) => row.status === "pending"));
    const pending = inboxRows(w).find((row) => row.status === "pending")!;
    await w.client.call("inbox", "answer", {
      id: pending.id,
      response: { kind: "freeform", text: "green" },
    });
    await settled(w, group.id, task.id);

    const overQuestion = rowsOfEvent(w, group.id, "task_question").at(-1)!;
    expect(overQuestion.data.woke).toEqual([]);
    expect(overQuestion.data.taskWake).toBeUndefined();
    const overResult = rowsOfEvent(w, group.id, "task_result").at(-1)!;
    expect(overResult.data.woke).toEqual([]);
    expect(overResult.data.taskWake).toBeUndefined();
    expect(rowsOfEvent(w, group.id, "task_wake_budget")).toHaveLength(2);

    // A user message in the group resets the budget.
    const userGroup = await w.send(group.id, "Reset budget from group.");
    await w.settled(group.id, userGroup.replies[0]!.id);
    const resultsBeforeGroupReset = rowsOfEvent(
      w,
      group.id,
      "task_result",
    ).length;
    phase = "after_group_user";
    await w.client.call("tasks", "rerun", { taskId: task.id });
    await until(
      () =>
        rowsOfEvent(w, group.id, "task_result").length ===
        resultsBeforeGroupReset + 1,
    );
    await settled(w, group.id, task.id);
    expect(rowsOfEvent(w, group.id, "task_result").at(-1)!.data).toMatchObject({
      woke: [ada.id],
      taskWake: task.id,
    });

    // Exhaust remaining two slots with ask_group + task_ask, then confirm finish_task hits the cap.
    const resultsBeforeExhaust = rowsOfEvent(w, group.id, "task_result").length;
    phase = "mixed";
    await w.client.call("tasks", "rerun", { taskId: task.id });
    await until(
      () =>
        rowsOfEvent(w, group.id, "task_result").length ===
        resultsBeforeExhaust + 1,
    );
    await settled(w, group.id, task.id);
    expect(rowsOfEvent(w, group.id, "task_result").at(-1)!.data.woke).toEqual(
      [],
    );
    expect(rowsOfEvent(w, group.id, "task_wake_budget")).toHaveLength(3);

    // A user comment on the task resets the budget again.
    w.host.product.board.comment(
      task.id,
      "Reset budget from task.",
      { kind: "user", agentId: null },
      { wake: false },
    );
    const resultsBeforeTaskReset = rowsOfEvent(
      w,
      group.id,
      "task_result",
    ).length;
    phase = "after_task_user";
    await w.client.call("tasks", "rerun", { taskId: task.id });
    await until(
      () =>
        rowsOfEvent(w, group.id, "task_result").length ===
        resultsBeforeTaskReset + 1,
    );
    await settled(w, group.id, task.id);
    expect(rowsOfEvent(w, group.id, "task_result").at(-1)!.data).toMatchObject({
      woke: [ada.id],
      taskWake: task.id,
    });
  });
});
