import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-chat-timeline.tsx";

test("NextChatPage filters hidden system/held messages and renders visible system notices", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // Visible user & agent messages render
  expect(app.shows("text:Hello Neon")).toBe(true);
  expect(app.shows("text:Hi! Ready to help.")).toBe(true);

  // Visible system notices render as centered notice rows, not Agent bubbles
  expect(app.count("id:next-system-notice")).toBe(2);
  expect(app.shows("text:Created by Captain")).toBe(true);
  expect(app.shows("text:Neon is now the steward.")).toBe(true);
  // No fallback "Agent" sender label from rendering system rows in AgentMessageRow
  expect(app.shows("text:Agent")).toBe(false);

  // Hidden captain outcome and task_draft_decided rows are suppressed; held user message shows in NextHeldMessages
  expect(app.shows("text:HIDDEN_CAPTAIN_OUTCOME_CONTEXT")).toBe(false);
  expect(app.shows("text:HIDDEN_TASK_DRAFT_DECIDED_SHOULD_NOT_SHOW")).toBe(
    false,
  );
  expect(app.shows("id:next-held-messages")).toBe(true);
  expect(app.shows("text:HELD_USER_MESSAGE_SHOULD_NOT_SHOW")).toBe(true);
  expect(app.shows("text:HELD_AGENT_REPLY_SHOULD_NOT_SHOW")).toBe(false);

  // Turn-bound task_draft stays attached to Turn 1 (Pending) and never folds onto Turn 2 (Working…)
  expect(app.shows("text:Turn 1 Bound Draft")).toBe(true);
  expect(app.shows("text:Pending")).toBe(true);
  expect(app.shows("text:Working…")).toBe(true);
  expect(app.count("id:next-att-tray")).toBe(1);
  expect(app.count("id:next-process-window")).toBe(1);
});

test("NextChatPage renders visible system notices in reader's locale (zh-CN)", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  expect(app.count("id:next-system-notice")).toBe(2);
  expect(app.shows("text:由 Captain 创建")).toBe(true);
  expect(app.shows("text:Neon 成为主理人。")).toBe(true);
  expect(app.shows("text:Turn 1 Bound Draft")).toBe(true);
  expect(app.shows("text:待确认")).toBe(true);
  expect(app.shows("text:工作中")).toBe(true);
});

test("NextChatPage renders non-approval task card under create_task message and opens task detail", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  expect(app.count("id:next-att-tile-task")).toBe(1);
  expect(app.shows("text:#901")).toBe(true);
  expect(app.shows("text:In progress")).toBe(true);
  expect(app.shows("text:Implement non-approval task cards")).toBe(true);
  expect(app.shows("text:Neon")).toBe(true);

  // Non-approval task card has zero Confirm / Discard buttons (only the 1 draft card has them)
  expect(app.count("id:next-att-tile-draft")).toBe(1);
  expect(app.count("id:next-draft-confirm-btn")).toBe(1);
  expect(app.count("id:next-draft-reject-btn")).toBe(1);

  // Clicking the task card opens it in the docked sidebar
  await app.press("id:next-att-tile-task");
  await app.waitFor("id:next-docked-task-detail");
  expect(app.shows("id:next-docked-task-detail")).toBe(true);
});
