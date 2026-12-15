import type { TaskRunView } from "@eta/client-contracts";
import { expect, open, test } from "nsh/test";
import { motion } from "../src/shared/motion";
import { nextTaskRunAt } from "../src/shared/task-runs";

const fixture = "./fixtures/next-task-run-log.tsx";

test("nextTaskRunAt returns the next started run timestamp in the same session", () => {
  const makeRun = (
    id: string,
    sessionId: string | null,
    startedAt: number | null,
  ): TaskRunView => ({
    id,
    agentId: null,
    status: startedAt ? "completed" : "queued",
    queueReason: null,
    machineId: null,
    sessionId,
    continuesRunId: null,
    workspace: null,
    nudged: false,
    error: null,
    createdAt: 1000,
    startedAt,
    finishedAt: null,
  });

  const r1 = makeRun("r1", "sess-a", 1000);
  const rOther = makeRun("r-other", "sess-b", 1500);
  const rQueued = makeRun("r-queued", "sess-a", null);
  const r2 = makeRun("r2", "sess-a", 2000);
  const rNoSess = makeRun("r-none", null, 3000);
  const runs = [r1, rOther, rQueued, r2, rNoSess];

  expect(nextTaskRunAt(runs, r1)).toBe(2000);
  expect(nextTaskRunAt(runs, rOther)).toBeUndefined();
  expect(nextTaskRunAt(runs, r2)).toBeUndefined();
  expect(nextTaskRunAt(runs, rNoSess)).toBeUndefined();
  expect(
    nextTaskRunAt(runs, makeRun("missing", "sess-a", 500)),
  ).toBeUndefined();
});

test("Next UI task execution log renders sliced completed runs, live streaming, loading, queued transition, and failed runs", async () => {
  const app = await open(fixture, {
    width: 1200,
    height: 900,
    locale: "en-US",
    clock: {},
  });

  const closeModal = async () => {
    await app.press("id:next-process-modal >> label:Close");
    await app.clock!.runFor(motion.dialogOut.window + 50);
    expect(app.shows("id:next-process-modal")).toBe(false);
  };

  // 1. Pane mode: multi-run shared session slices strictly to [startedAt, nextRunAt)
  await app.waitFor("id:next-task-detail-pane");
  await app.waitFor("id:next-task-updates-toggle");
  await app.press("id:next-task-updates-toggle");
  await app.waitFor("id:next-task-event-ev-run-1");

  // Open run-1: should render run-1 thinking, read_file tool, timing bar, output, and NOT run-2
  await app.press("id:next-task-event-ev-run-1 >> label:Execution log");
  await app.waitFor("id:next-process-modal");
  await app.waitFor("id:next-process-timing");
  expect(app.texts()).toContain("Checking run 1 files.");
  expect(app.texts()).toContain("read_file");
  expect(app.texts()).toContain("Run 1 final answer");
  expect(app.texts()).not.toContain("Run 2 final answer");
  expect(app.texts()).not.toContain("bash");

  await app.press(
    `id:next-modal-thinking-at${Date.UTC(2026, 10, 21, 9, 0) + 10_500}:0`,
  );
  await app.waitFor("text:Plan run 1");
  await app.press("id:next-modal-tool-tool-r1");
  await app.waitFor("text:run-1-result");
  await closeModal();

  // Open run-2: should render run-2 bash tool and output, and NOT run-1
  await app.press("id:next-task-event-ev-run-2 >> label:Execution log");
  await app.waitFor("id:next-process-modal");
  await app.waitFor("id:next-process-timing");
  expect(app.texts()).toContain("Running run 2 command.");
  expect(app.texts()).toContain("bash");
  expect(app.texts()).toContain("Run 2 final answer");
  expect(app.texts()).not.toContain("Run 1 final answer");
  expect(app.texts()).not.toContain("read_file");
  await closeModal();

  // 2. Loading transcript state -> populated transcript
  await app.press("id:next-task-event-ev-run-loading >> label:Execution log");
  await app.waitFor("id:next-process-modal");
  await app.clock!.runFor(motion.reveal + 50);
  expect(app.shows("label:Loading transcript…")).toBe(true);
  await app.press("id:test-finish-loading");
  await app.clock!.runFor(motion.minShown + 50);
  await app.waitFor("text:Loaded late transcript");
  await closeModal();

  // 3. Failed run without session renders failure message
  await app.press("id:next-task-event-ev-run-failed >> label:Execution log");
  await app.waitFor("id:next-process-modal");
  await app.waitFor("text:Build command failed");
  await closeModal();

  // 4. DockedTaskDetail mode also slices run-1 strictly
  await app.press("id:test-mode-docked");
  await app.waitFor("id:next-docked-task-detail");
  await app.press("id:next-task-updates-toggle");
  await app.press("id:next-task-event-ev-run-1 >> label:Execution log");
  await app.waitFor("id:next-process-modal");
  await app.waitFor("text:Run 1 final answer");
  expect(app.texts()).not.toContain("Run 2 final answer");
  await closeModal();

  // 5. Active running task run from NextTaskLiveRunStrip streams live updates
  await app.press("id:test-mode-pane");
  await app.press("id:test-task-live");
  await app.waitFor("id:next-task-live-log-run-live");
  await app.press("id:next-task-live-log-run-live");
  await app.waitFor("id:next-process-modal");
  await app.waitFor("text:grep");
  await app.waitFor("text:Streaming live output");
  await app.press("id:test-append-stream");
  await app.waitFor("text:Streaming live output — step 2");
  await closeModal();

  // 6. Queued run shows awaitingTaskSession, then reactively resolves session when promoted
  await app.press("id:test-task-queued");
  await app.waitFor("id:next-task-live-log-run-queued");
  await app.press("id:next-task-live-log-run-queued");
  await app.waitFor("id:next-process-modal");
  await app.waitFor("text:Waiting for the task to start.");
  await app.press("id:test-promote-queued");
  await app.waitFor("text:Streaming live output — step 2");
  await closeModal();
});
