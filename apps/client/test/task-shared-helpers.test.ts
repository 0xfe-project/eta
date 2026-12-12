import type {
  AgentView,
  ArtifactView,
  BoardTaskDetail,
  BoardTaskView,
  TaskActivityView,
  TaskRunView,
} from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import {
  activeMentionQuery,
  applyMentionSelection,
  commentRouteLine,
  extractMentionsFromText,
  taskMentionMembers,
} from "../src/shared/comment-route";
import {
  activityTarget,
  resolveActivityTarget,
  sentenceAround,
  taskActivitySentence,
  taskThread,
} from "../src/shared/task-activity";
import {
  activeTaskRun,
  liveRuns,
  questionsOfRuns,
  runDoingText,
  runElapsed,
  startedTaskRun,
} from "../src/shared/task-runs";
import { stepRows } from "../src/shared/task-steps";

const actorUser = { kind: "user" as const, agentId: null };
const actorAda = { kind: "agent" as const, agentId: "ada" };

function ev(
  id: string,
  kind: TaskActivityView["kind"],
  createdAt: number,
  data: Record<string, unknown> = {},
  body: string | null = null,
  runId: string | null = null,
): TaskActivityView {
  return { id, kind, createdAt, data, body, runId, actor: actorAda };
}

test("taskThread groups non-comment updates, hides unlisted kinds & active run_started, and folds consecutive comments", () => {
  const runs: TaskRunView[] = [
    {
      id: "r1",
      agentId: null,
      sessionId: "s1",
      status: "running",
      startedAt: 1000,
      finishedAt: null,
    } as TaskRunView,
  ];
  const entries: TaskActivityView[] = [
    ev("e0", "created", 1000),
    ev("e1", "run_queued", 2000),
    ev("e2", "run_started", 3000, {}, null, "r1"),
    ev("e3", "status", 4000, { from: "todo", to: "in_progress" }),
    ev("e4", "title", 5000, { to: "New title" }),
    ev("e5", "artifact", 6000, { artifactId: "a1", title: "Spec", version: 1 }),
    ev("e6", "comment", 7000, {}, "First"),
    ev("e7", "comment", 8000, {}, "Second within 5m"),
    ev("e8", "comment", 7000 + 6 * 60_000, {}, "Third after 5m"),
  ];

  const thread = taskThread(entries, runs);
  expect(thread).toHaveLength(5);
  expect(thread[0]).toMatchObject({ kind: "updates" });
  expect((thread[0] as { entries: TaskActivityView[] }).entries).toHaveLength(
    2,
  );
  expect(thread[1]).toMatchObject({ kind: "line", entry: { id: "e5" } });
  expect(thread[2]).toMatchObject({
    kind: "message",
    head: true,
    entry: { id: "e6" },
  });
  expect(thread[3]).toMatchObject({
    kind: "message",
    head: false,
    entry: { id: "e7" },
  });
  expect(thread[4]).toMatchObject({
    kind: "message",
    head: true,
    entry: { id: "e8" },
  });
});

test("taskActivitySentence and resolveActivityTarget format all activity kinds and resolve task/artifact targets with deleted fallback", () => {
  const statusEv = ev("1", "status", 1, { from: "todo", to: "done" });
  expect(taskActivitySentence(statusEv)).toContain("To do");
  expect(taskActivitySentence(statusEv)).toContain("Completed");

  const depEv = ev("2", "dependency", 2, {
    action: "added",
    taskId: "t2",
    number: 12,
    title: "Prereq",
  });
  expect(sentenceAround(depEv)?.[1]).toBe("Prereq");

  const parentEv = ev("3", "parent", 3, {
    to: { taskId: "p1", number: 4, title: "Epic" },
  });
  expect(activityTarget(parentEv)).toEqual({
    kind: "task",
    taskId: "p1",
    number: 4,
    title: "Epic",
  });

  const subEv = ev("4", "subtask", 4, {
    action: "added",
    taskId: "s1",
    number: 5,
    title: "Child",
  });
  expect(activityTarget(subEv)).toEqual({
    kind: "task",
    taskId: "s1",
    number: 5,
    title: "Child",
  });

  const titleEv = ev("5", "title", 5, { to: "Renamed" });
  expect(taskActivitySentence(titleEv)).toContain("Renamed");

  const convEv = ev("6", "conversation", 6, { to: "c1" });
  expect(taskActivitySentence(convEv).length).toBeGreaterThan(0);

  const failEv = ev("7", "run_failed", 7, {}, "Rate limit exceeded");
  expect(taskActivitySentence(failEv)).toContain("Rate limit exceeded");

  const intEv = ev("8", "run_interrupted", 8, {}, "Cancelled by user");
  expect(taskActivitySentence(intEv)).toContain("Cancelled by user");

  const artEv = ev("9", "artifact", 9, {
    artifactId: "art-1",
    version: 2,
    title: "Report",
  });
  const artTarget = activityTarget(artEv)!;
  const artifacts: ArtifactView[] = [
    {
      id: "art-1",
      title: "Report",
      versions: [{ number: 1 }, { number: 2 }],
    } as unknown as ArtifactView,
  ];
  expect(resolveActivityTarget(artTarget, { artifacts })).toMatchObject({
    kind: "artifact",
    version: 2,
  });
  expect(resolveActivityTarget(artTarget, { artifacts: [] })).toBe("gone");

  const tasks = [{ id: "t2", number: 12 }] as BoardTaskView[];
  expect(resolveActivityTarget(activityTarget(depEv)!, { tasks })).toEqual({
    kind: "task",
    taskId: "t2",
  });
});

test("liveRuns, runDoingText, runElapsed, stepRows, and questionsOfRuns compute live state", () => {
  const runs: TaskRunView[] = [
    {
      id: "r1",
      agentId: null,
      sessionId: "s1",
      status: "running",
      startedAt: 10_000,
      finishedAt: null,
    } as TaskRunView,
    {
      id: "r2",
      agentId: "bo",
      sessionId: "s2",
      status: "starting",
      startedAt: 20_000,
      finishedAt: null,
    } as TaskRunView,
  ];
  const task = {
    id: "t1",
    status: "in_progress",
    runs,
    pending: { runId: "r1", background: 2, tasks: [] },
  } as unknown as BoardTaskDetail;

  const live = liveRuns(task);
  expect(live).toHaveLength(2);
  expect(live[0]!.doing).toBe("working");
  expect(live[1]!.doing).toBe("starting");
  expect(activeTaskRun(runs[0]!)).toBe(true);
  expect(startedTaskRun(runs[0]!)).toBe(true);
  expect(runDoingText("working", "Ada", task, runs[0])).toContain("2");
  expect(runElapsed(runs[0]!, 75_000)).toBe("1m 5s");

  const rows = stepRows([
    { id: "1", content: "Step 1", status: "completed" },
    { id: "2", content: "Step 2", status: "in_progress" },
  ]);
  expect(rows?.completed).toBe(1);
  expect(rows?.total).toBe(2);
  expect(rows?.rows[1]?.glyph).toBe("in_progress");

  const qs = questionsOfRuns(
    [
      { id: "q1", sessionId: "s2", createdAt: 200 },
      { id: "q2", sessionId: "other", createdAt: 100 },
      { id: "q3", sessionId: "s1", createdAt: 150 },
    ],
    runs,
  );
  expect(qs.map((q) => q.id)).toEqual(["q3", "q1"]);
});

test("commentRouteLine, taskMentionMembers, and @mention helpers format wake preview and parse mentions", () => {
  const names: Record<string, string> = { ada: "Ada", bo: "Bo" };
  expect(
    commentRouteLine(
      {
        reason: "executor",
        recipients: [{ agentId: "ada", kind: "executor" }],
      } as never,
      { running: false, executorName: "Ada", agentName: (id) => names[id] },
    ),
  ).toContain("Ada");

  expect(
    commentRouteLine(
      { reason: "quiet", quiet: "wake_off", recipients: [] } as never,
      { running: false, executorName: "Ada", agentName: (id) => names[id] },
    ).length,
  ).toBeGreaterThan(0);

  const agents: AgentView[] = [
    { id: "a1", name: "Ada" } as AgentView,
    { id: "a2", name: "Ada" } as AgentView,
    { id: "b1", name: "Bo" } as AgentView,
  ];
  const members = taskMentionMembers({
    task: {
      assigneeAgentId: "b1",
      runs: [],
      createdBy: actorUser,
    } as unknown as BoardTaskDetail,
    activity: [],
    agents,
    projects: [],
    conversation: undefined,
  });
  expect(members[0]!.id).toBe("b1");
  expect(members.filter((m) => m.name.startsWith("Ada")).length).toBe(2);
  expect(new Set(members.map((m) => m.name)).size).toBe(3);

  const q = activeMentionQuery("Hello @Ad");
  expect(q).toEqual({ start: 6, query: "Ad" });
  const next = applyMentionSelection("Hello @Ad", 6, "Bo");
  expect(next).toBe("Hello @Bo ");
  expect(extractMentionsFromText(next, members)).toEqual(["b1"]);
});
