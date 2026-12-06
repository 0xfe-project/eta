import type { TaskRunView } from "@eta/client-contracts";
import { expect, test } from "nsh/test";
import { runElapsed, startedTaskRun } from "../src/pages/tasks/run-log";

const created = 1_000_000;

function run(fields: Partial<TaskRunView>): TaskRunView {
  return {
    id: "run-1",
    agentId: null,
    status: "queued",
    queueReason: "task_busy",
    machineId: null,
    sessionId: null,
    continuesRunId: null,
    workspace: null,
    nudged: false,
    error: null,
    createdAt: created,
    startedAt: null,
    finishedAt: null,
    ...fields,
  };
}

test("a queued run the host has not started has no time, however long it waited", () => {
  const queued = run({});
  expect(runElapsed(queued, created + 90_000)).toBe(undefined);
  expect(startedTaskRun(queued)).toBe(false);
});

test("a running run counts from the host's startedAt, not from when it was queued", () => {
  const started = created + 60_000;
  const running = run({
    status: "running",
    queueReason: null,
    startedAt: started,
  });
  expect(runElapsed(running, started)).toBe("0s");
  expect(runElapsed(running, started + 12_000)).toBe("12s");
  expect(runElapsed(running, started + 252_000)).toBe("4m 12s");
  expect(startedTaskRun(running)).toBe(true);
});

test("an ended run took finishedAt - startedAt, whatever the clock reads", () => {
  const started = created + 60_000;
  const done = run({
    status: "completed",
    queueReason: null,
    startedAt: started,
    finishedAt: started + 75_000,
  });
  expect(runElapsed(done, started + 999_000)).toBe("1m 15s");
  expect(startedTaskRun(done)).toBe(false);
});

test("a run dropped while it was still queued has no time either", () => {
  const dropped = run({ status: "interrupted", finishedAt: created + 30_000 });
  expect(runElapsed(dropped)).toBe(undefined);
});
