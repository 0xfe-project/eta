import { expect, open, test } from "nsh/test";
import { nextElevation, palette } from "../src/shared/theme";

const fixture = "./fixtures/next-task-detail-parity.tsx";

test("an adapter unknown to the client can offer file review and a unified diff", async () => {
  const app = await open(fixture, {
    width: 480,
    height: 1400,
    locale: "en-US",
  });
  await app.waitFor("id:task-view-changes");
  expect(app.texts().join(" ")).not.toContain("tasks.changes");
  await app.press("id:task-view-changes");
  await app.waitFor("id:task-change-M-index.ts");
  expect(app.texts().join(" ")).toContain("123456789abc");
  expect(app.shows("id:task-changes-diff")).toBe(false);
  await app.press("id:task-change-M-index.ts");
  await app.waitFor("id:task-changes-diff");
  await app.press("id:task-changes-back");
  await app.waitFor("id:task-change-M-index.ts");
});

test("review requires both the task capability and the host RPC", async () => {
  const app = await open(fixture, {
    width: 480,
    height: 1400,
    locale: "en-US",
  });
  await app.waitFor("id:task-view-changes");
  await app.press("id:test-without-review-flag");
  await app.press("id:test-select-task-2");
  await app.waitFor("text:Second task.");
  expect(app.shows("id:task-view-changes")).toBe(false);
  await app.press("id:test-select-task-1");
  await app.waitFor("id:task-view-changes");
  await app.press("id:test-without-review-rpc");
  expect(app.shows("id:task-view-changes")).toBe(false);
  expect(app.texts().join(" ")).not.toContain("tasks.changes");
});

test("shared task changes label the workspace and show a clean tree", async () => {
  const app = await open(fixture, {
    width: 480,
    height: 1400,
    locale: "en-US",
  });
  await app.press("id:test-select-task-2");
  await app.waitFor("text:Second task.");
  await app.press("id:task-view-changes");
  await app.waitFor("text:Workspace changes");
  await app.waitFor("text:No changes in this comparison.");
  expect(app.texts().join(" ")).toContain("other agents");
});

test("switching tasks closes the review and discards its file selection", async () => {
  const app = await open(fixture, {
    width: 480,
    height: 1400,
    locale: "en-US",
  });
  await app.waitFor("id:task-view-changes");
  await app.press("id:task-view-changes");
  await app.waitFor("id:task-change-M-index.ts");
  await app.press("id:task-change-M-index.ts");
  await app.waitFor("id:task-changes-diff");
  await app.press("id:task-changes-refresh");
  await app.waitFor("text:Second task.");
  expect(app.shows("id:task-changes-dialog")).toBe(false);
  await app.press("id:task-view-changes");
  await app.waitFor("text:Workspace changes");
  await app.waitFor("text:No changes in this comparison.");
  expect(app.shows("id:task-changes-back")).toBe(false);
  expect(app.texts().join(" ")).not.toContain("stale-path");
});

test("nested repositories are labeled and invalid text is not rendered as a diff", async () => {
  const app = await open(fixture, {
    width: 480,
    height: 1400,
    locale: "en-US",
  });
  await app.waitFor("id:task-view-changes");
  await app.press("id:task-view-changes");
  await app.waitFor("id:task-change-M-legacy.txt");
  expect(app.texts().join(" ")).toContain("nested/ (nested repository)");
  expect(app.shows("id:task-change-?-nested/")).toBe(false);
  await app.press("id:task-change-M-legacy.txt");
  await app.waitFor(
    "text:This diff contains non-UTF-8 text. Open the file in your editor to review it.",
  );
  expect(app.shows("id:task-changes-diff")).toBe(false);
});

const rgbaHex = (hex: string) =>
  hex.length === 7 ? `${hex.toLowerCase()}ff` : hex.toLowerCase();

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
    "text:Ada This turn failed: The host didn't answer in time. Try again.",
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
  await app.press("id:next-process-close-btn");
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
  await app.waitFor("role:listbox");
  await app.press("label:Mention Bo");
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
  await app.press("id:next-process-close-btn");
  await app.waitFor("id:next-task-bg-bg-1");
  await app.waitFor("id:next-task-questions");
  await app.waitFor("id:next-docked-reply-input");

  const summary = app.texts().find((t) => t.startsWith("calls:")) ?? "";
  expect(summary).toContain("sessions.stopTask");
  expect(summary).toContain("inbox.answer");
  expect(summary).toContain("tasks.commentRoute");
  expect(summary).toContain("tasks.comment");
});

test("NextTaskDetailPane keeps surfaceStyle while DockedTaskDetail elevates user comment bubble, background list, and question card in Light and Dark themes", async () => {
  const app = await open(fixture, {
    width: 480,
    height: 1400,
    locale: "en-US",
    colorScheme: "light",
  });

  const bubble = "id:next-task-comment-bubble-ev-comment-quiet";
  const bgList = "id:next-task-background-list";
  const question = "id:next-task-question-q-1";
  const optionYes = "id:next-task-question-opt-Yes";

  await app.waitFor("id:next-task-detail-pane");
  await app.waitFor(bubble);
  await app.waitFor(bgList);
  await app.waitFor(question);

  // Pane mode (on canvas): light then dark keep default surfaceStyle (recessed).
  for (const scheme of ["light", "dark"] as const) {
    if (scheme === "dark") {
      await app.setColorScheme("dark");
      await app.waitUntil(
        () =>
          app.viewStyle(bubble)?.backgroundColor ===
          rgbaHex(nextElevation(palette("dark")).recessed),
      );
    }
    const el = nextElevation(palette(scheme));
    expect(app.viewStyle(bubble)?.backgroundColor).toBe(rgbaHex(el.recessed));
    expect(app.viewStyle(bgList)?.backgroundColor).toBe(rgbaHex(el.recessed));
    expect(app.viewStyle(question)?.backgroundColor).toBe(rgbaHex(el.recessed));
  }

  // Docked mode (on recessed right-sidebar rail): dark then light use elevated cardStyle matching Goal card.
  await app.press("id:test-mode-docked");
  await app.waitFor("id:next-docked-task-detail");
  await app.waitFor("id:test-docked-rail");
  await app.waitFor("id:next-docked-goal");
  await app.waitFor(bubble);
  await app.waitFor(bgList);
  await app.waitFor(question);
  await app.waitFor(optionYes);

  for (const scheme of ["dark", "light"] as const) {
    if (scheme === "light") {
      await app.setColorScheme("light");
      await app.waitUntil(
        () =>
          app.viewStyle(bubble)?.backgroundColor ===
          rgbaHex(nextElevation(palette("light")).card),
      );
    }
    const el = nextElevation(palette(scheme));
    const railBg = app.viewStyle("id:test-docked-rail")?.backgroundColor;
    const goalBg = app.viewStyle("id:next-docked-goal")?.backgroundColor;
    expect(railBg).toBe(rgbaHex(el.recessed));
    expect(goalBg).toBe(rgbaHex(el.card));

    for (const sel of [bubble, bgList, question]) {
      const bg = app.viewStyle(sel)?.backgroundColor;
      expect(bg).toBe(rgbaHex(el.card));
      expect(bg).toBe(goalBg);
      expect(bg).not.toBe(railBg);
    }
    expect(app.viewStyle(optionYes)?.backgroundColor).toBe(
      rgbaHex(el.recessed),
    );
    expect(app.viewStyle(optionYes)?.backgroundColor).not.toBe(
      rgbaHex(el.card),
    );
  }
});
