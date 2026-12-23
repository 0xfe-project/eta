import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-insert-message.tsx";

test("NextMessageStream renders Insert buttons on active anchors, hides on idle, folds additions, and sends steer with idempotent clientId", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1024,
    height: 800,
    locale: "en-US",
  });

  // Hidden task_draft_decided row is not shown.
  expect(app.shows("text:HIDDEN_DECIDED_ROW")).toBe(false);

  // Folded data.into addition is rendered under the anchor rather than as a standalone row.
  expect(app.count("id:next-inserted-addition-u-folded")).toBe(1);
  expect(app.count("id:next-inserted-additions")).toBe(5);
  expect(app.shows("text:Check Windows logs too")).toBe(true);
  expect(app.shows("text:/Inserted · /")).toBe(true);

  // Insert button is shown on active anchors (user prompt + Captain Review) and hidden on idle prompt.
  expect(app.count("id:next-insert-btn-u-active")).toBe(1);
  expect(app.count("id:next-insert-btn-rev-active")).toBe(1);
  expect(app.count("id:next-insert-btn-u-idle")).toBe(0);

  // Open Insert popover on u-active, verify target agent name, type draft, close & reopen to verify draft preserved.
  await app.press("id:next-insert-btn-u-active");
  await app.waitFor("id:next-insert-popover");
  expect(app.shows("text:/Ada/")).toBe(true);

  await app.type("id:next-insert-input", "Focus on macOS runner");
  // Close popover by pressing trigger again, then reopen and verify draft is preserved.
  await app.press("id:next-insert-btn-u-active");
  expect(app.count("id:next-insert-popover")).toBe(0);

  await app.press("id:next-insert-btn-u-active");
  await app.waitFor("id:next-insert-popover");
  expect(app.shows("text:Focus on macOS runner")).toBe(true);

  // Trigger simulated failure on first send, verify error shown and popover stays open.
  await app.host.send("fail-next");
  await app.press("id:next-insert-submit-btn");
  await app.waitFor("id:next-insert-error");
  expect(app.shows("text:/Simulated steer failure/")).toBe(true);
  expect(app.shows("text:CALLS:1")).toBe(true);

  // Retry same text: succeeds, reuses idempotent clientId, closes popover, and folds new addition under u-active.
  await app.press("id:next-insert-submit-btn");
  await app.waitFor("text:CALLS:2");
  expect(app.count("id:next-insert-popover")).toBe(0);
  expect(app.shows("text:LAST_MODE:steer")).toBe(true);
  expect(app.shows("text:LAST_INTO:u-active")).toBe(true);
  expect(app.shows("text:LAST_MENTIONS:ada")).toBe(true);
  expect(app.shows("text:SAME_CLIENT_ID:true")).toBe(true);
  expect(app.shows("text:Focus on macOS runner")).toBe(true);

  // When active reply finishes, Insert button disappears.
  await app.press("id:sim-finish-active");
  expect(app.count("id:next-insert-btn-u-active")).toBe(0);
});

test("NextInsertPopover folds long pastes into chips, sends blocks, and renders folded chip in NextInsertedAdditions", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1024,
    height: 800,
    locale: "en-US",
  });

  await app.press("id:next-insert-btn-u-active");
  await app.waitFor("id:next-insert-popover");
  await app.paste("id:next-insert-input", {
    text: "step1\nstep2\nstep3\nstep4",
  });
  await app.waitFor("label:Unfold pasted text (4 lines)");

  await app.press("id:next-insert-submit-btn");
  await app.waitFor("text:CALLS:1");
  expect(app.count("id:next-insert-popover")).toBe(0);
  expect(app.shows("text:LAST_BLOCKS:[[0,23]]")).toBe(true);

  // NextInsertedAdditions renders folded paste chip instead of exploding raw text.
  await app.waitFor("id:next-paste-chip");
  expect(app.shows("label:Unfold pasted text (4 lines)")).toBe(true);
  expect(app.texts().join("\n")).not.toContain("step2");

  // Clicking folded chip unfolds lines in place.
  await app.press("id:next-paste-chip");
  await app.waitFor("text:/step2/");
  expect(app.count("id:next-paste-chip")).toBe(0);
});
