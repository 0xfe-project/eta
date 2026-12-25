import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-modal-backdrop-and-buttons.tsx";

const withinHalfPx = (a: number, b: number) => Math.abs(a - b) < 0.5;

test("dialogPresence and passing initialize animated opacity at 0 (no 1 -> 0 -> 1 flash)", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
    reducedMotion: false,
  });

  await app.press("id:fixture-run-motion-probe");
  await app.waitFor("text:scrimInit:0");
  await app.waitFor("text:panelInit:0");
  await app.waitFor("text:passingInit:0");
});

test("New Group modal backdrop covers viewport, stays steady during interaction, and skips focus", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
    reducedMotion: false,
  });

  await app.press("id:fixture-open-group");
  await app.waitFor("id:next-new-conversation-modal");
  await app.waitFor("id:next-new-conversation-modal-backdrop");

  const initialBackdrop = app.layout(
    "id:next-new-conversation-modal-backdrop",
  )!;
  expect(initialBackdrop.width).toBe(1280);
  expect(initialBackdrop.height).toBe(800);

  // Interact with search input and assert backdrop bounds stay identical
  await app.type("id:next-newconv-search", "eta");
  const afterTypeBackdrop = app.layout(
    "id:next-new-conversation-modal-backdrop",
  )!;
  expect(withinHalfPx(afterTypeBackdrop.width, initialBackdrop.width)).toBe(
    true,
  );
  expect(withinHalfPx(afterTypeBackdrop.height, initialBackdrop.height)).toBe(
    true,
  );
  expect(app.shows("id:next-new-conversation-modal")).toBe(true);

  // Cancel button uses UI-kit control.md (28px) height in both Light and Dark modes
  const cancelLight = app.layout("id:next-new-conversation-cancel")!;
  expect(cancelLight.height).toBe(28);
  await app.press("id:next-new-conversation-cancel");
  await app.waitFor("id:next-new-conversation-modal", { state: "gone" });

  await app.press("id:fixture-toggle-theme");
  await app.waitFor("text:theme:dark");
  await app.press("id:fixture-open-group");
  await app.waitFor("id:next-new-conversation-modal");
  const cancelDark = app.layout("id:next-new-conversation-cancel")!;
  expect(cancelDark.height).toBe(28);

  await app.press("id:next-new-conversation-cancel");
  await app.waitFor("id:next-new-conversation-modal", { state: "gone" });
});

test("New Task modal backdrop and footer/picker controls stay steady with UI-kit dimensions", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
    reducedMotion: true,
  });

  await app.press("id:fixture-open-task");
  await app.waitFor("id:next-tasks-new-modal");
  await app.waitFor("id:next-tasks-new-modal-backdrop");

  const assertInThemeCreateTaskStability = async () => {
    const backdrop = app.layout("id:next-tasks-new-modal-backdrop")!;
    expect(backdrop.width).toBe(1280);
    expect(backdrop.height).toBe(800);

    const cancel = app.layout("id:next-create-cancel")!;
    const submitBefore = app.layout("id:next-create-submit")!;
    const assigneeBefore = app.layout("id:next-create-assignee-btn")!;
    expect(cancel.height).toBe(28);
    expect(submitBefore.height).toBe(28);
    expect(assigneeBefore.height).toBe(28);

    // Empty title keeps submit disabled and cannot create a task
    expect(await app.enabled("id:next-create-submit")).toBe(false);
    expect(app.texts()).toContain("created:0");

    // Disabled -> enabled transition keeps submit dimensions within 0.5px
    await app.type("id:next-create-title", "Verify steady scrim");
    expect(await app.enabled("id:next-create-submit")).toBe(true);
    const submitAfter = app.layout("id:next-create-submit")!;
    expect(withinHalfPx(submitAfter.width, submitBefore.width)).toBe(true);
    expect(withinHalfPx(submitAfter.height, submitBefore.height)).toBe(true);

    // Collapsed -> expanded assignee picker keeps trigger dimensions within 0.5px
    await app.press("id:next-create-assignee-btn");
    await app.waitFor("id:next-create-assignee-list");
    const assigneeExpanded = app.layout("id:next-create-assignee-btn")!;
    expect(withinHalfPx(assigneeExpanded.width, assigneeBefore.width)).toBe(
      true,
    );
    expect(withinHalfPx(assigneeExpanded.height, assigneeBefore.height)).toBe(
      true,
    );
    await app.press("id:next-create-assignee-btn");
    await app.waitFor("id:next-create-assignee-list", { state: "gone" });

    // Toggle SegControl; backdrop stays mounted with unchanged dimensions
    await app.press("id:next-create-workspace-seg >> label:Local");
    const backdropAfter = app.layout("id:next-tasks-new-modal-backdrop")!;
    expect(withinHalfPx(backdropAfter.width, backdrop.width)).toBe(true);
    expect(withinHalfPx(backdropAfter.height, backdrop.height)).toBe(true);
  };

  await assertInThemeCreateTaskStability();

  // Repeat in Dark mode (UI-kit heights + in-theme < 0.5px stability)
  await app.press("id:next-create-cancel");
  await app.waitFor("id:next-tasks-new-modal", { state: "gone" });
  await app.press("id:fixture-toggle-theme");
  await app.waitFor("text:theme:dark");
  await app.press("id:fixture-open-task");
  await app.waitFor("id:next-tasks-new-modal");
  await assertInThemeCreateTaskStability();

  await app.press("id:next-create-cancel");
  await app.waitFor("id:next-tasks-new-modal", { state: "gone" });
});

test("docked task back button uses control.sm height and steward toggle keeps constant box size", async () => {
  const app = await open(fixture, {
    platform: "macos",
    width: 1280,
    height: 800,
    locale: "en-US",
    reducedMotion: true,
  });

  // Check docked task back button height (control.sm = 24)
  await app.press("id:fixture-open-docked");
  await app.waitFor("id:next-docked-task-back");
  const backBox = app.layout("id:next-docked-task-back")!;
  expect(backBox.height).toBe(24);
  await app.press("id:fixture-open-docked");

  // In Dark mode, inactive (cardGhostStyle) -> active (cardStyle) status tab stays < 0.5px
  await app.press("id:fixture-toggle-theme");
  await app.waitFor("text:theme:dark");
  await app.waitFor("id:next-tasks-tab-in_progress");
  const tabInactive = app.layout("id:next-tasks-tab-in_progress")!;
  await app.press("id:next-tasks-tab-in_progress");
  const tabActive = app.layout("id:next-tasks-tab-in_progress")!;
  expect(withinHalfPx(tabActive.height, tabInactive.height)).toBe(true);

  // Open New Group -> Step 2 in Dark mode and toggle Steward to verify zero border-toggle jitter
  await app.press("id:fixture-open-group");
  await app.waitFor("id:next-project-proj-eta");
  await app.press("id:next-project-proj-eta");
  await app.waitFor("id:next-steward-ada");
  const stewardOn = app.layout("id:next-steward-ada")!;
  expect(stewardOn.height).toBe(24);
  await app.press("id:next-steward-ada");
  const stewardOff = app.layout("id:next-steward-ada")!;
  expect(withinHalfPx(stewardOff.height, stewardOn.height)).toBe(true);
  await app.press("id:next-new-conversation-cancel");
  await app.waitFor("id:next-new-conversation-modal", { state: "gone" });
});
