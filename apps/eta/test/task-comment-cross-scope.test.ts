/**
 * Cross-scope `comment_task`: when an agent in a group conversation calls `comment_task` on a task
 * whose executor is the same agent (isolated `task:<id>` session), it wakes or steers the task's
 * executor session instead of being suppressed as `own_comment`. Same-task self-comments stay
 * suppressed, `wake: false` stays silent, and `TASK_AGENT_WAKES` still caps repeated wakes.
 */
import type { BoardTaskDetail } from "@eta/client-contracts";
import type { Request } from "./support/models";
import type { World } from "./support/world";
import { TASK_AGENT_WAKES } from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import { until } from "./support/client";
import { call, gate, say, scriptedModels } from "./support/models";
import { world } from "./support/world";

const isRun = (request: Request): boolean =>
  request.system.includes("In this task you are");
const isGroup = (request: Request): boolean =>
  request.system.includes("In this conversation you are");

interface RunRow {
  id: string;
  agent_id: string | null;
  status: string;
  session_id: string | null;
  continues_run_id: string | null;
}

const runsOf = (w: World, taskId: string): RunRow[] =>
  w.host.db
    .query<RunRow, [string]>(
      "SELECT id, agent_id, status, session_id, continues_run_id FROM task_run WHERE task_id = ? ORDER BY created_at, rowid",
    )
    .all(taskId);

const statuses = (w: World, taskId: string): string =>
  runsOf(w, taskId)
    .map((run) => run.status)
    .join();

const comments = (w: World, taskId: string) =>
  w.host.product.board
    .activity(taskId)
    .filter((entry) => entry.kind === "comment");

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

const createTask = (
  w: World,
  groupId: string,
  agentId: string,
  title: string,
  status: "backlog" | "todo" = "todo",
): BoardTaskDetail =>
  w.host.product.board.create(
    {
      title,
      description: `Do ${title}.`,
      status,
      conversationId: groupId,
      workspace: "local",
    },
    { kind: "agent", agentId },
  );

describe("cross-scope group comment_task to same-agent task executor", () => {
  it("wakes an idle in_review task executor (plain and @Ada) and reuses its isolated task session", async () => {
    const convResults: string[] = [];
    let convCall: {
      task: string;
      body: string;
      mentions?: string[];
      wake?: boolean;
    } | null = null;
    const { models, requests } = scriptedModels((request) => {
      if (!isRun(request)) {
        if (!isGroup(request)) return say("ok");
        if (request.lastRole === "toolResult") {
          convResults.push(request.last);
          return say("Comment sent.");
        }
        if (convCall !== null) {
          const next = convCall;
          convCall = null;
          return call("comment_task", next);
        }
        return say("ok");
      }
      if (request.lastRole === "toolResult") return say("finished");
      const transcript = request.transcript.join("\n");
      if (transcript.includes("second cross-scope note"))
        return call("finish_task", { summary: "Handled @Ada follow-up." });
      if (transcript.includes("first cross-scope note"))
        return call("finish_task", { summary: "Handled plain follow-up." });
      return call("finish_task", { summary: "Initial pass." });
    });

    const w = await world({ models, captain: false });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "same-agent");
    await w.watch(group.id);

    const task = createTask(w, group.id, ada.id, "Self wake");
    await until(
      () =>
        statuses(w, task.id) === "completed" &&
        w.host.product.board.detail(task.id)?.status === "in_review",
    );

    // 1. Plain comment_task from Ada in the group wakes Ada's task executor.
    convCall = { task: `#${task.number}`, body: "first cross-scope note" };
    const sent1 = await w.send(group.id, "follow up plainly");
    await w.settled(group.id, sent1.replies[0]!.id);
    await until(() => statuses(w, task.id) === "completed,completed");

    // 2. Explicit @Ada comment_task from Ada in the group also wakes Ada's task executor.
    convCall = {
      task: `#${task.number}`,
      body: "@Ada second cross-scope note",
    };
    const sent2 = await w.send(group.id, "follow up with mention");
    await w.settled(group.id, sent2.replies[0]!.id);
    await until(() => statuses(w, task.id) === "completed,completed,completed");

    const [first, second, third] = runsOf(w, task.id);
    expect(first!.agent_id).toBeNull();
    expect(second!.agent_id).toBeNull();
    expect(third!.agent_id).toBeNull();
    expect(second!.continues_run_id).toBe(first!.id);
    expect(third!.continues_run_id).toBe(second!.id);
    expect(second!.session_id).toBe(first!.session_id);
    expect(third!.session_id).toBe(first!.session_id);

    const members = w.client.section<
      { agentId: string; sessionId: string | null }[]
    >(`conversations.${group.id}`, "members")!;
    const groupSessionId = members.find((p) => p.agentId === ada.id)?.sessionId;
    expect(groupSessionId).not.toBeNull();
    expect(first!.session_id).not.toBe(groupSessionId);

    expect(convResults).toEqual([
      "Commented on #1. It goes to Ada (the executor).",
      "Commented on #1. It goes to Ada (the executor).",
    ]);

    const taskPrompts = requests.filter(isRun);
    expect(
      taskPrompts.some((r) =>
        r.last.includes(
          "A comment from Ada on task #1:\n\nfirst cross-scope note",
        ),
      ),
    ).toBe(true);
    expect(
      taskPrompts.some((r) =>
        r.last.includes(
          "A comment from Ada on task #1:\n\n@Ada second cross-scope note",
        ),
      ),
    ).toBe(true);

    const plainEntry = comments(w, task.id).find(
      (entry) => entry.body === "first cross-scope note",
    )!;
    expect(plainEntry.data.wakes).toEqual([ada.id]);
    const mentionEntry = comments(w, task.id).find(
      (entry) => entry.body === "@Ada second cross-scope note",
    )!;
    expect(mentionEntry.data).toMatchObject({
      mentions: [ada.id],
      wakes: [ada.id],
    });
  });

  it("wakes an idle todo task that has not started yet when the same agent comments from a group", async () => {
    const convResults: string[] = [];
    let pendingComment = true;
    const { models, requests } = scriptedModels((request) => {
      if (!isRun(request)) {
        if (!isGroup(request)) return say("ok");
        if (request.lastRole === "toolResult") {
          convResults.push(request.last);
          return say("Comment sent.");
        }
        if (pendingComment) {
          pendingComment = false;
          return call("comment_task", {
            task: "#1",
            body: "start from this note",
          });
        }
        return say("ok");
      }
      if (request.lastRole === "toolResult") return say("finished");
      return call("finish_task", { summary: "Started and finished." });
    });

    const w = await world({ models, captain: false });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "idle-todo");
    await w.watch(group.id);

    const task = createTask(w, group.id, ada.id, "Idle todo", "backlog");
    // Move backlog -> todo without `start: true`, leaving the task workable with zero runs.
    w.host.product.board.update(
      task.id,
      { status: "todo" },
      { kind: "user", agentId: null },
    );
    expect(runsOf(w, task.id)).toHaveLength(0);

    const sent = await w.send(group.id, "kick it off");
    await w.settled(group.id, sent.replies[0]!.id);
    await until(
      () =>
        statuses(w, task.id) === "completed" &&
        w.host.product.board.detail(task.id)?.status === "in_review",
    );

    expect(convResults).toEqual([
      "Commented on #1. It goes to Ada (the executor).",
    ]);
    const taskPrompt = requests.find(isRun)!;
    expect(taskPrompt.transcript.join("\n")).toContain(
      "A comment from Ada on task #1:\n\nstart from this note",
    );
  });

  it("steers a live in_progress task run when the same agent comments from a group", async () => {
    const hold = gate();
    let pendingSteer = true;
    const { models, requests } = scriptedModels(async (request) => {
      if (!isRun(request)) {
        if (!isGroup(request)) return say("ok");
        if (request.lastRole === "toolResult") return say("steered");
        if (pendingSteer) {
          pendingSteer = false;
          return call("comment_task", {
            task: "#1",
            body: "switch to the new endpoint",
          });
        }
        return say("ok");
      }
      if (request.lastRole === "toolResult") return say("finished");
      if (request.transcript.join("\n").includes("switch to the new endpoint"))
        return call("finish_task", { summary: "Switched endpoint." });
      await hold.opened;
      return call("bash", { command: "echo working" });
    });

    const w = await world({ models, captain: false });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "live-steer");
    await w.watch(group.id);

    const task = createTask(w, group.id, ada.id, "Active run");
    await until(() => statuses(w, task.id) === "running");

    const sent = await w.send(group.id, "steer the running task");
    await w.settled(group.id, sent.replies[0]!.id);
    await settle();
    // Steered into the active run without queueing a second run.
    expect(runsOf(w, task.id)).toHaveLength(1);

    hold.open();
    await until(
      () =>
        statuses(w, task.id) === "completed" &&
        w.host.product.board.detail(task.id)?.status === "in_review",
    );

    const runRequests = requests.filter(isRun);
    expect(
      runRequests.some((r) =>
        r.transcript
          .join("\n")
          .includes(
            "A comment from Ada on task #1:\n\nswitch to the new endpoint",
          ),
      ),
    ).toBe(true);
    const entry = comments(w, task.id).find(
      (c) => c.body === "switch to the new endpoint",
    )!;
    expect(entry.data.wakes).toEqual([ada.id]);
  });

  it("wakes nobody when the same agent comments from a group with wake: false", async () => {
    const convResults: string[] = [];
    let pendingComment = true;
    const { models } = scriptedModels((request) => {
      if (!isRun(request)) {
        if (!isGroup(request)) return say("ok");
        if (request.lastRole === "toolResult") {
          convResults.push(request.last);
          return say("noted");
        }
        if (pendingComment) {
          pendingComment = false;
          return call("comment_task", {
            task: "#1",
            body: "just acknowledging",
            wake: false,
          });
        }
        return say("ok");
      }
      if (request.lastRole === "toolResult") return say("finished");
      return call("finish_task", { summary: "Done." });
    });

    const w = await world({ models, captain: false });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "wake-off");
    await w.watch(group.id);

    const task = createTask(w, group.id, ada.id, "Quiet note");
    await until(() => statuses(w, task.id) === "completed");

    const sent = await w.send(group.id, "ack silently");
    await w.settled(group.id, sent.replies[0]!.id);
    await settle();

    expect(runsOf(w, task.id)).toHaveLength(1);
    expect(convResults).toEqual([
      "Commented on #1. It wakes nobody: you passed wake: false.",
    ]);
    const entry = comments(w, task.id).find(
      (c) => c.body === "just acknowledging",
    )!;
    expect(entry.data.wakes).toBeUndefined();
  });

  it("still suppresses self-wake and self-steer when commenting from inside the task's own session", async () => {
    const runToolResults: string[] = [];
    let commented = false;
    const { models, requests } = scriptedModels((request) => {
      if (!isRun(request)) return say("ok");
      if (request.lastRole === "toolResult") {
        runToolResults.push(request.last);
        if (request.last.startsWith("Commented on #1."))
          return call("finish_task", { summary: "Done after progress note." });
        return say("finished");
      }
      if (!commented) {
        commented = true;
        return call("comment_task", { body: "internal progress note" });
      }
      return call("finish_task", { summary: "Done." });
    });

    const w = await world({ models, captain: false });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "same-task");
    await w.watch(group.id);

    const task = createTask(w, group.id, ada.id, "Own session");
    await until(
      () =>
        statuses(w, task.id) === "completed" &&
        w.host.product.board.detail(task.id)?.status === "in_review",
    );
    await settle();

    expect(runsOf(w, task.id)).toHaveLength(1);
    expect(runToolResults[0]).toBe("Commented on #1.");
    const entry = comments(w, task.id).find(
      (c) => c.body === "internal progress note",
    )!;
    expect(entry.data.wakes).toBeUndefined();
    expect(
      requests
        .filter(isRun)
        .some((r) =>
          r.transcript.some(
            (line) =>
              line.startsWith("A comment from Ada") &&
              line.includes("internal progress note"),
          ),
        ),
    ).toBe(false);
  });

  it("caps repeated cross-scope same-agent wakes at TASK_AGENT_WAKES until the user comments", async () => {
    const convResults: string[] = [];
    let nextBody: string | null = null;
    const { models } = scriptedModels((request) => {
      if (!isRun(request)) {
        if (!isGroup(request)) return say("ok");
        if (request.lastRole === "toolResult") {
          convResults.push(request.last);
          return say("ok");
        }
        if (nextBody !== null) {
          const body = nextBody;
          nextBody = null;
          return call("comment_task", { task: "#1", body });
        }
        return say("ok");
      }
      if (request.lastRole === "toolResult") return say("finished");
      return call("finish_task", { summary: "Round done." });
    });

    const w = await world({ models, captain: false });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "budget-cap");
    await w.watch(group.id);

    const task = createTask(w, group.id, ada.id, "Budget task");
    await until(() => runsOf(w, task.id).length === 1);
    await until(() =>
      runsOf(w, task.id).every((run) => run.status === "completed"),
    );

    for (let i = 1; i <= TASK_AGENT_WAKES; i++) {
      nextBody = `wake ${i}`;
      const sent = await w.send(group.id, `trigger ${i}`);
      await w.settled(group.id, sent.replies[0]!.id);
      await until(() => runsOf(w, task.id).length === i + 1);
      await until(() =>
        runsOf(w, task.id).every((run) => run.status === "completed"),
      );
      expect(convResults.at(-1)).toBe(
        "Commented on #1. It goes to Ada (the executor).",
      );
    }

    // The next cross-scope wake hits TASK_AGENT_WAKES and stays quiet.
    nextBody = "wake over budget";
    const over = await w.send(group.id, "trigger over budget");
    await w.settled(group.id, over.replies[0]!.id);
    await settle();
    expect(runsOf(w, task.id)).toHaveLength(TASK_AGENT_WAKES + 1);
    expect(convResults.at(-1)).toContain("It wakes nobody:");
    expect(convResults.at(-1)).toContain(String(TASK_AGENT_WAKES));
    expect(
      comments(w, task.id).find((c) => c.body === "wake over budget")?.data
        .wakes,
    ).toBeUndefined();

    // A user comment resets the budget and wakes the executor again.
    await w.client.call("tasks", "comment", {
      taskId: task.id,
      body: "user reset",
    });
    await until(() => runsOf(w, task.id).length === TASK_AGENT_WAKES + 2);
    await until(() =>
      runsOf(w, task.id).every((run) => run.status === "completed"),
    );

    nextBody = "wake after reset";
    const afterReset = await w.send(group.id, "trigger after reset");
    await w.settled(group.id, afterReset.replies[0]!.id);
    await until(() => runsOf(w, task.id).length === TASK_AGENT_WAKES + 3);
    await until(() =>
      runsOf(w, task.id).every((run) => run.status === "completed"),
    );
    expect(convResults.at(-1)).toBe(
      "Commented on #1. It goes to Ada (the executor).",
    );
  });

  it("wakes a task parked on a reply event watch when the same agent comments from a group", async () => {
    let pendingReply = true;
    const { models, requests } = scriptedModels((request) => {
      if (!isRun(request)) {
        if (!isGroup(request)) return say("ok");
        if (request.lastRole === "toolResult") return say("replied");
        if (pendingReply) {
          pendingReply = false;
          return call("comment_task", {
            task: "#1",
            body: "proceed with option B",
          });
        }
        return say("ok");
      }
      if (request.lastRole === "toolResult") {
        if (request.last.startsWith("Waiting on")) return say("Parked.");
        return say("finished");
      }
      if (request.last.includes("Your external wait on task"))
        return call("finish_task", { summary: "Got option B." });
      return call("wait_external", {
        summary: "wait for a reply",
        watch: {
          mode: "event",
          condition: { kind: "reply" },
          handoff: "Use the reply.",
          timeoutMs: 3_600_000,
        },
      });
    });

    const w = await world({ models, captain: false });
    const ada = await w.agent("Ada");
    const project = await w.project();
    const group = await w.group(project.id, [ada.id], "reply-watch");
    await w.watch(group.id);

    const task = createTask(w, group.id, ada.id, "Parked watch");
    await until(
      () =>
        statuses(w, task.id) === "completed" &&
        w.host.product.watches.store
          .ofTask(task.id)
          .some((watch) => watch.status === "active"),
    );

    const sent = await w.send(group.id, "answer from group");
    await w.settled(group.id, sent.replies[0]!.id);
    await until(
      () =>
        statuses(w, task.id) === "completed,completed" &&
        w.host.product.board.detail(task.id)?.status === "in_review",
    );

    const [watch] = w.host.product.watches.store.ofTask(task.id);
    expect(watch?.status).toBe("woken");
    const wakeRequest = requests.find(
      (r) => isRun(r) && r.last.includes("Your external wait on task"),
    )!;
    expect(wakeRequest.last).toContain("proceed with option B");
    expect(wakeRequest.last).toContain("what you waited for happened");
  });
});
