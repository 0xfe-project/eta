import type {
  BoardTaskStatus,
  BoardTaskView,
  InteractionView,
  TaskCommentRoute,
  TaskMoveAnswer,
} from "@eta/client-contracts";
import { describe, expect, it } from "vitest";
import {
  actionKey,
  commentArgs,
  itemActions,
  liveFacts,
  needsAsking,
  wakeSummary,
} from "../../src/ext/pending/rules";

const question = (options: string[]): InteractionView => ({
  id: "q",
  sessionId: "s",
  questionId: "c",
  agentId: "a",
  conversationId: null,
  replyId: null,
  prompt: "?",
  options,
  multi: false,
  status: "pending",
  answer: null,
  revision: 1,
  createdAt: 1,
  updatedAt: 1,
});

const task = (status: BoardTaskStatus, extra: Partial<BoardTaskView> = {}) =>
  ({ id: "t", number: 1, status, archivedAt: null, ...extra }) as BoardTaskView;

const keys = (
  facts: Parameters<typeof itemActions>[0],
  mode: "pending" | "read" = "pending",
  asking?: Parameters<typeof itemActions>[2],
) => itemActions(facts, mode, asking).map(actionKey);

const asTask = (status: BoardTaskStatus, extra?: Partial<BoardTaskView>) =>
  ({ kind: "task", task: task(status, extra) }) as const;

describe("what can be done with a waiting item", () => {
  it("is each choice of a question and then declining it", () => {
    expect(
      keys({ kind: "question", interaction: question(["x", "y"]) }),
    ).toEqual(["option:0", "option:1", "decline"]);
  });

  it("is a text answer and declining when a question has no choices", () => {
    expect(keys({ kind: "question", interaction: question([]) })).toEqual([
      "text:freeform",
      "decline",
    ]);
  });

  it("starts with accepting for a task in review, and never offers moving it", () => {
    expect(keys(asTask("in_review"))).toEqual([
      "accept",
      "text:comment",
      "text:note",
    ]);
  });

  it("is replying or noting for a blocked task", () => {
    expect(keys(asTask("blocked"))).toEqual(["text:comment", "text:note"]);
  });

  it("adds moving for a task read rather than waited on, unless it has subtasks", () => {
    expect(keys(asTask("in_review"), "read")).toEqual([
      "text:comment",
      "text:note",
      "move",
    ]);
    expect(
      keys(asTask("todo", { subtasks: { done: 0, total: 1 } }), "read"),
    ).toEqual(["text:comment", "text:note"]);
  });

  it("offers every status but the current one, then back, while picking one", () => {
    expect(keys(asTask("todo"), "read", { kind: "status" })).toEqual([
      "status:backlog",
      "status:in_progress",
      "status:in_review",
      "status:blocked",
      "status:done",
      "status:cancelled",
      "back",
    ]);
  });
});

const answer = (extra: Partial<TaskMoveAnswer>): TaskMoveAnswer => ({
  ambiguous: false,
  stopsRuns: false,
  causes: [],
  choices: [],
  ...extra,
});

const choiceKeys = (move: TaskMoveAnswer) =>
  keys(asTask("todo"), "read", {
    kind: "confirm",
    status: "done",
    answer: move,
  });

describe("moving a task", () => {
  it("asks only when the host says the move is not plain", () => {
    expect(needsAsking(answer({}))).toBe(false);
    expect(needsAsking(answer({ ambiguous: true }))).toBe(true);
    expect(needsAsking(answer({ stopsRuns: true }))).toBe(true);
  });

  it("offers starting or continuing a run beside changing the status only", () => {
    expect(
      choiceKeys(answer({ choices: ["start"], causes: ["run_would_start"] })),
    ).toEqual(["choice:startRun", "choice:onlyStatus", "back"]);
    expect(
      choiceKeys(
        answer({ choices: ["start"], causes: ["run_would_continue"] }),
      ),
    ).toEqual(["choice:continueRun", "choice:onlyStatus", "back"]);
  });

  it("offers letting a run finish or stopping it", () => {
    expect(choiceKeys(answer({ choices: ["stopRun"] }))).toEqual([
      "choice:keepRun",
      "choice:stopRun",
      "back",
    ]);
  });

  it("offers only moving and stopping when the host gives no choice", () => {
    expect(choiceKeys(answer({ stopsRuns: true }))).toEqual([
      "choice:moveAndStop",
      "back",
    ]);
  });
});

describe("a comment", () => {
  it("wakes nobody when it is a note, and leaves the host to decide otherwise", () => {
    expect(commentArgs("t", "body", "note")).toEqual({
      taskId: "t",
      body: "body",
      wake: false,
    });
    expect(commentArgs("t", "body", "comment")).toEqual({
      taskId: "t",
      body: "body",
    });
  });

  const route = (extra: Partial<TaskCommentRoute>): TaskCommentRoute => ({
    reason: "none",
    recipients: [],
    ...extra,
  });

  it("names the executor it wakes, and says nothing of waking one already running", () => {
    const executor = route({
      reason: "executor",
      recipients: [{ agentId: "a" }] as TaskCommentRoute["recipients"],
    });
    expect(wakeSummary(executor, false)).toEqual({
      wakes: { kind: "executor", agentId: "a" },
      intoTurn: false,
    });
    expect(wakeSummary(executor, true)).toEqual({
      wakes: undefined,
      intoTurn: true,
    });
  });

  it("names everyone it mentions", () => {
    const mentioned = route({
      reason: "mention",
      recipients: [
        { agentId: "a" },
        { agentId: "b" },
      ] as TaskCommentRoute["recipients"],
    });
    expect(wakeSummary(mentioned, false).wakes).toEqual({
      kind: "mention",
      agentIds: ["a", "b"],
    });
  });

  it.each([
    ["wake_off", "quietNote"],
    ["not_worked", "quietNotWorked"],
    ["no_executor", "quietNoExecutor"],
    [undefined, "wakesNobody"],
  ] as const)("says why a quiet one (%s) wakes nobody", (quiet, key) => {
    expect(wakeSummary(route({ quiet }), false).wakes).toEqual({
      kind: "quiet",
      message: key,
    });
  });
});

describe("whether an item still waits", () => {
  const state = (inbox: InteractionView[], tasks: BoardTaskView[]) => ({
    targets: {
      inbox: { sections: { list: inbox }, revisions: {}, version: 1 },
      tasks: { sections: { list: tasks }, revisions: {}, version: 1 },
    },
  });

  it("is so for a pending question only", () => {
    const ref = { kind: "question", id: "q" } as const;
    expect(liveFacts(state([question([])], []), ref, "pending")).toBeDefined();
    expect(
      liveFacts(
        state([{ ...question([]), status: "answered" }], []),
        ref,
        "pending",
      ),
    ).toBeUndefined();
  });

  it("is so for any listed task when it is only read", () => {
    const ref = { kind: "task", id: "t" } as const;
    const listed = state([], [task("todo")]);
    expect(liveFacts(listed, ref, "read")).toBeDefined();
    expect(liveFacts(listed, ref, "pending")).toBeUndefined();
    expect(liveFacts(state([], []), ref, "read")).toBeUndefined();
  });
});
