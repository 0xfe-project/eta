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
  commentRouteLine,
  taskMentionMembers,
} from "../src/shared/comment-route";
import {
  activityDotTone,
  activityTarget,
  lineActor,
  resolveActivityTarget,
  segmentTaskThread,
  sentenceAround,
  taskActivitySentence,
  taskThread,
} from "../src/shared/task-activity";
import {
  eligibleTaskExecutors,
  failedRunAgentId,
  reachableStatuses,
  taskRunTag,
} from "../src/shared/task-facts";
import {
  activeTaskRun,
  liveRuns,
  questionsOfRuns,
  runDoingText,
  runElapsed,
  startedTaskRun,
  tasksRunningUnder,
} from "../src/shared/task-runs";
import { stepRows } from "../src/shared/task-steps";

const actorUser = { kind: "user" as const, agentId: null };
const actorAda = { kind: "agent" as const, agentId: "ada" };
const actorSystem = { kind: "system" as const, agentId: null };
const actorBo = { kind: "agent" as const, agentId: "bo" };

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
});

test("segmentTaskThread groups consecutive activity runs between comments and activityDotTone maps semantic colors", () => {
  const entries: TaskActivityView[] = [
    ev("u1", "status", 1000, { from: "todo", to: "in_progress" }),
    ev("u2", "title", 2000, { to: "Renamed" }),
    ev("a1", "artifact", 3000, {
      artifactId: "art",
      title: "Spec",
      version: 1,
    }),
    ev("w1", "watch", 4000, {
      event: "parked",
      summary: "CI checks",
      state: "ci",
    }),
    ev("w2", "watch", 5000, {
      event: "woken",
      summary: "CI checks",
      state: "red",
    }),
    ev("c1", "comment", 6000, {}, "First user note"),
    ev("c2", "comment", 7000, {}, "Follow-up note"),
    ev("n1", "run_nudged", 8000),
    ev("u3", "run_completed", 9000),
    ev("c3", "comment", 10_000, {}, "Looks good"),
    ev("f1", "run_failed", 11_000, {}, "timeout"),
  ];

  const segments = segmentTaskThread(taskThread(entries, []));
  expect(segments.map((s) => s.kind)).toEqual([
    "stepper",
    "message",
    "message",
    "stepper",
    "message",
    "stepper",
  ]);
  expect(segments[0]).toMatchObject({ kind: "stepper", id: "u-u1" });
  expect(
    (segments[0] as { steps: unknown[] }).steps.map(
      (s) => (s as { kind: string }).kind,
    ),
  ).toEqual(["updates", "line", "line", "line"]);
  expect(segments[3]).toMatchObject({ kind: "stepper", id: "u-n1" });
  expect((segments[3] as { steps: unknown[] }).steps).toHaveLength(1);
  expect(segments[5]).toMatchObject({ kind: "stepper", id: "f1" });
  expect((segments[5] as { steps: unknown[] }).steps).toHaveLength(1);

  expect(activityDotTone(ev("d-fail", "run_failed", 1))).toBe("red");
  expect(activityDotTone(ev("d-done", "run_completed", 1))).toBe("green");
  expect(activityDotTone(ev("d-nudge", "run_nudged", 1))).toBe("green");
  expect(activityDotTone(ev("d-start", "run_started", 1))).toBe("blue");
  expect(activityDotTone(ev("d-art", "artifact", 1))).toBe("blue");
  expect(activityDotTone(ev("d-int", "run_interrupted", 1))).toBe("warning");
  expect(
    activityDotTone(
      ev("d-wp", "watch", 1, { event: "parked", summary: "CI", state: "ci" }),
    ),
  ).toBe("warning");
  expect(
    activityDotTone(
      ev("d-wt", "watch", 1, { event: "timed_out", summary: "CI", state: "" }),
    ),
  ).toBe("warning");
  expect(
    activityDotTone(
      ev("d-wb", "watch", 1, { event: "blocked", summary: "CI", state: "red" }),
    ),
  ).toBe("red");
  expect(
    activityDotTone(
      ev("d-wf", "watch", 1, { event: "failed", summary: "CI", state: "" }),
    ),
  ).toBe("red");
  expect(
    activityDotTone(
      ev("d-wg", "watch", 1, { event: "woken", summary: "CI", state: "green" }),
    ),
  ).toBe("green");
  expect(
    activityDotTone(
      ev("d-wr", "watch", 1, { event: "woken", summary: "CI", state: "red" }),
    ),
  ).toBe("red");
  expect(
    activityDotTone(
      ev("d-wc", "watch", 1, {
        event: "woken",
        summary: "CI",
        state: "closed",
      }),
    ),
  ).toBe("warning");
  expect(
    activityDotTone(
      ev("d-wx", "watch", 1, { event: "cancelled", summary: "CI", state: "" }),
    ),
  ).toBe("faint");
  expect(
    activityDotTone(
      ev("d-sp", "status", 1, { from: "todo", to: "in_progress" }),
    ),
  ).toBe("blue");
  expect(
    activityDotTone(
      ev("d-sr", "status", 1, { from: "in_progress", to: "in_review" }),
    ),
  ).toBe("warning");
  expect(
    activityDotTone(ev("d-sd", "status", 1, { from: "in_review", to: "done" })),
  ).toBe("green");
  expect(
    activityDotTone(
      ev("d-sb", "status", 1, { from: "in_progress", to: "blocked" }),
    ),
  ).toBe("red");
  expect(
    activityDotTone(ev("d-st", "status", 1, { from: "backlog", to: "todo" })),
  ).toBe("faint");
  expect(
    activityDotTone(
      ev("d-db", "dependency", 1, {
        action: "blocked",
        number: 1,
        title: "Dep",
      }),
    ),
  ).toBe("red");
  expect(
    activityDotTone(ev("d-du", "dependency", 1, { action: "unblocked" })),
  ).toBe("green");
  expect(
    activityDotTone(
      ev("d-da", "dependency", 1, { action: "added", number: 1, title: "Dep" }),
    ),
  ).toBe("faint");
  expect(activityDotTone(ev("d-title", "title", 1, { to: "X" }))).toBe("faint");
});

test("a run's events read as the agent that ran it, never as the maker or the last commenter", () => {
  // Ada made the task and commented last; Bo was assigned it and ran it.
  const run = {
    id: "r1",
    agentId: null,
    workingAgentId: "bo",
    status: "failed",
    sessionId: "s1",
    startedAt: 1000,
    finishedAt: 2000,
  } as TaskRunView;
  const attribution = { runs: [run], executorAgentId: "bo" };

  // What a host of today writes: the executor itself, on every kind of a run's life.
  for (const kind of [
    "run_queued",
    "run_started",
    "run_failed",
    "run_interrupted",
    "run_completed",
    "run_nudged",
  ] as const) {
    expect(
      lineActor(
        { ...ev("e", kind, 1, {}, null, "r1"), actor: actorBo },
        attribution,
      ),
    ).toEqual(actorBo);
  }
  // The block a failed run puts on the task is the executor's too.
  expect(
    lineActor(
      {
        ...ev("blocked", "status", 1, {
          from: "in_progress",
          to: "blocked",
          reason: "run_failed",
          runId: "r1",
        }),
        actor: actorBo,
      },
      attribution,
    ),
  ).toEqual(actorBo);

  // An entry from before the host named the executor still reads as the run's agent, taken from
  // the run record: the executor, not the maker.
  expect(
    lineActor(
      { ...ev("old", "run_failed", 1, {}, "quota", "r1"), actor: actorSystem },
      { runs: [{ ...run, workingAgentId: undefined }], executorAgentId: "bo" },
    ),
  ).toEqual(actorBo);
  // A host that says nothing at all of who works in a run: the task's executor, still not its maker.
  expect(
    lineActor(
      {
        ...ev("older", "run_failed", 1, {}, "quota", null),
        actor: actorSystem,
      },
      { executorAgentId: "bo" },
    ),
  ).toEqual(actorBo);

  // A mentioned agent's run is its own.
  expect(
    lineActor(
      {
        ...ev("mention", "run_started", 1, {}, null, "r2"),
        actor: actorSystem,
      },
      {
        runs: [{ id: "r2", agentId: "cy", status: "running" } as TaskRunView],
        executorAgentId: "bo",
      },
    ),
  ).toEqual({ kind: "agent", agentId: "cy" });

  // What people did stays theirs: a comment, and a status someone moved by hand.
  expect(
    lineActor(
      { ...ev("c", "comment", 1, {}, "hi"), actor: actorAda },
      attribution,
    ),
  ).toEqual(actorAda);
  expect(
    lineActor(
      {
        ...ev("s", "status", 1, { from: "todo", to: "in_progress" }),
        actor: actorUser,
      },
      attribution,
    ),
  ).toEqual(actorUser);
  // A status the system wrote for another reason is not a run's.
  expect(
    lineActor(
      {
        ...ev("dep", "status", 1, {
          from: "in_progress",
          to: "blocked",
          reason: "dependency_cancelled",
        }),
        actor: actorSystem,
      },
      attribution,
    ),
  ).toEqual(actorSystem);

  // Maker and executor the same agent: no change.
  expect(
    lineActor(
      { ...ev("same", "run_failed", 1, {}, "quota", "r1"), actor: actorSystem },
      { runs: [run], executorAgentId: "ada" },
    ),
  ).toEqual(actorBo);

  // A task no agent executes: the system's, as written.
  expect(
    lineActor(
      { ...ev("note", "run_failed", 1, {}, "quota", "r1"), actor: actorSystem },
      {
        runs: [{ ...run, workingAgentId: null }],
        executorAgentId: null,
      },
    ),
  ).toEqual(actorSystem);
});

test("a failed run's chip and block name the agent that ran it", () => {
  const task = {
    id: "t1",
    number: 7,
    status: "blocked",
    createdBy: actorAda,
    assigneeAgentId: "bo",
    runStatus: "failed",
    runStartedAt: 1000,
    updatedAt: 2000,
  } as unknown as BoardTaskView;
  const detail = {
    ...task,
    runs: [
      {
        id: "r1",
        agentId: null,
        workingAgentId: "bo",
        status: "failed",
        error: "quota",
      } as TaskRunView,
    ],
  } as unknown as BoardTaskDetail;

  expect(failedRunAgentId(task, detail)).toBe("bo");
  expect(taskRunTag(task, 2000, "Bo")).toMatchObject({ tone: "err" });
  expect(taskRunTag(task, 2000, "Bo")?.label).toContain("Bo");
  expect(taskRunTag(task, 2000)?.label).not.toContain("Bo");

  // A run that is queued and never started: nothing failed, so nobody is named.
  const queued = {
    ...detail,
    runs: [{ ...detail.runs[0]!, status: "queued" }],
  } as unknown as BoardTaskDetail;
  expect(failedRunAgentId(task, queued)).toBeNull();
  expect(
    taskRunTag({ ...task, runStatus: "queued" } as BoardTaskView, 2000),
  ).toMatchObject({ tone: "wait" });

  // A host that does not say who works in the run: the task's executor.
  const older = {
    ...detail,
    runs: [{ ...detail.runs[0]!, workingAgentId: undefined }],
  } as unknown as BoardTaskDetail;
  expect(failedRunAgentId(task, older)).toBe("bo");
});

const team = [
  { id: "captain", name: "Captain", systemRole: "captain" },
  { id: "ada", name: "Ada" },
  { id: "bo", name: "Bo" },
] as unknown as AgentView[];
const groupOf = (...ids: string[]) => ({
  kind: "group",
  participants: ids.map((agentId) => ({ agentId })),
});
const everywhere = () => true;

test("a group's task goes to its members only, and never to Captain", () => {
  const ids = (list: AgentView[]) => list.map((agent) => agent.id);
  const pick = (conversation: Parameters<typeof eligibleTaskExecutors>[1]) =>
    ids(eligibleTaskExecutors(team, conversation, undefined, everywhere));
  expect(pick(groupOf("captain", "bo"))).toEqual(["bo"]);
  expect(pick(groupOf("captain"))).toEqual([]);
  expect(pick({ kind: "agent", participants: [] })).toEqual(["ada", "bo"]);
});

test("a comment on a group's task can only name the group's members", () => {
  const members = taskMentionMembers({
    task: { assigneeAgentId: "ada", runs: [] } as unknown as BoardTaskDetail,
    activity: [],
    agents: team,
    projects: [],
    conversation: groupOf("bo"),
  });
  expect(members.map((member) => member.id)).toEqual(["bo"]);
});

test("a task with subtasks can only be cancelled", () => {
  const parent = { status: "in_review", subtasks: { total: 2, done: 1 } };
  expect(
    reachableStatuses(parent as Parameters<typeof reachableStatuses>[0]),
  ).toEqual(["in_review", "cancelled"]);
});

test("the runs an archive stops are the task's own and those under it", () => {
  const board = [
    { id: "t1", runStatus: null },
    { id: "t2", parentId: "t1", runStatus: "running" },
    { id: "t3", parentId: "t2", runStatus: "queued" },
    { id: "t4", runStatus: "running" },
  ] as unknown as Parameters<typeof tasksRunningUnder>[0];
  expect(tasksRunningUnder(board, "t1").map((task) => task.id)).toEqual([
    "t2",
    "t3",
  ]);
});
