import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-task-detail-parity.tsx";

test("NextTaskDetailPane and DockedTaskDetail render all events, live runs, background stop, questions, @mentions, wake preview, drafts, and failed-send recovery", async () => {
  const app = await open(fixture, {
    width: 480,
    height: 1400,
    locale: "en-US",
  });

  // 1. Pane mode: timeline with grouped updates, dependency, artifact, deleted-artifact fallback, run_failed, comment + attachment + quiet badge
  await app.waitFor("id:next-task-detail-pane");
  await app.waitFor("id:next-task-updates-toggle");
  await app.press("id:next-task-updates-toggle");
  await app.waitFor("id:next-task-event-ev-status");
  await app.waitFor("id:next-task-artifact-art-1");
  await app.waitFor("id:next-task-artifact-deleted-ev-art-deleted");
  await app.waitFor(
    "text:This turn failed: The host didn't answer in time. Try again.",
  );
  await app.waitFor("text:Working on it");
  await app.waitFor("id:next-task-quiet-ev-comment-quiet");

  // 2. Compact live-run strip (NO inline step expansion) + Execution log modal + background process stop
  await app.waitFor("id:next-task-live-run-run-1");
  expect(app.shows("id:next-task-run-card-run-1")).toBe(false);
  expect(app.shows("id:next-task-plan-steps-run-1")).toBe(false);
  expect(app.texts()).not.toContain("Write shared helpers");
  await app.press("id:next-task-live-log-run-1");
  await app.waitFor("text:Ada process");
  await app.press("label:Close >> nth=1");
  await app.waitFor("id:next-task-bg-bg-1");
  await app.press("id:next-task-bg-stop-bg-1");

  // 3. Inline task question + answer
  await app.waitFor("id:next-task-questions");
  await app.press("id:next-task-question-opt-Yes");
  await app.press("id:next-task-question-submit-q-1");

  // 4. @mention autocomplete + wake-routing preview + draft persistence + failed-send recovery
  const wakesBoText =
    "text:Wakes Bo (@) · Ada is running: it goes into the current turn";
  await app.type("id:next-task-detail-comment-input", "Ping @B");
  await app.waitFor("id:next-task-mention-menu");
  await app.press("id:next-task-mention-opt-bo");
  await app.waitFor(wakesBoText);

  // Trigger failed send -> draft should be recovered
  await app.press("id:test-fail-next");
  await app.press("id:next-task-detail-send-btn");
  await app.waitFor(wakesBoText);

  // Switch task and back -> draft survives
  await app.press("id:test-select-task-2");
  await app.waitFor("text:Second task.");
  await app.press("id:test-select-task-1");
  await app.waitFor("id:next-task-live-run-run-1");
  await app.waitFor(wakesBoText);

  // 5. Switch to Chat DockedTaskDetail -> shares the exact same components (pinned top bar, scroll, pinned bottom)
  await app.press("id:test-mode-docked");
  await app.waitFor("id:next-docked-task-detail");
  await app.waitFor("id:next-docked-top-bar");
  await app.waitFor("id:next-docked-scroll");
  await app.waitFor("id:next-docked-composer-zone");
  await app.waitFor("id:next-task-live-run-run-1");
  expect(app.shows("id:next-task-run-card-run-1")).toBe(false);
  expect(app.shows("id:next-task-plan-steps-run-1")).toBe(false);
  await app.press("id:next-task-live-log-run-1");
  await app.waitFor("text:Ada process");
  await app.press("label:Close");
  await app.waitFor("id:next-task-bg-bg-1");
  await app.waitFor("id:next-task-questions");
  await app.waitFor("id:next-docked-reply-input");

  const summary = app.texts().find((t) => t.startsWith("calls:")) ?? "";
  expect(summary).toContain("sessions.stopTask");
  expect(summary).toContain("inbox.answer");
  expect(summary).toContain("tasks.commentRoute");
  expect(summary).toContain("tasks.comment");
});
