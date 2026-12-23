import type { OpenOptions } from "nsh/test";
import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-decision-cards.tsx";

const openScenario = (scenario: string, options: OpenOptions = {}) =>
  open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "en-US",
    urlScheme: `eta://fixture/${scenario}`,
    ...options,
  });

test("Group Chat top jump bar surfaces unloaded decisions, hides on-screen cards, resolves ask_user and task_draft via modal, and hides when cleared", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Top jump bar shows only the off-screen unloaded draft (on-screen cards are excluded)
  await app.waitFor("id:next-pending-jump-bar");
  expect(app.shows("id:next-pending-jump-count")).toBe(false);
  expect(app.shows("text:Refactor older draft")).toBe(true);

  // Clicking Jump loads older history via conversations.history and highlights draft-old
  await app.press("id:next-pending-jump-btn");
  await app.waitFor("id:next-jump-highlight-d:draft-old");
  expect(app.shows("text:Historical context message")).toBe(true);

  // Open Edit & Confirm modal from the draft card, switch to preview, edit title + backlog, and confirm
  await app.press("id:next-draft-edit-btn >> nth=0");
  await app.waitFor("id:next-task-draft-modal");
  await app.press("id:next-task-draft-modal >> label:预览");
  await app.waitFor("id:next-draft-modal-preview");
  await app.press("id:next-task-draft-modal >> label:编辑");
  await app.waitFor("id:next-draft-modal-description");
  await app.type("id:next-draft-modal-title", " v2");
  await app.press("id:next-task-draft-modal >> label:待定");
  await app.press("id:next-draft-modal-confirm");

  await app.waitUntil(() => !app.shows("id:next-task-draft-modal"));
  expect(app.shows("text:#901")).toBe(true);
  expect(app.shows("text:待定")).toBe(true);
  expect(app.shows("text:Refactor older draft v2")).toBe(true);

  // Return to latest timeline window -> all remaining cards are on screen so jump bar hides
  await app.press("id:next-pending-back-latest");
  await app.waitFor("id:next-question-card-q-attached");
  await app.waitUntil(() => !app.shows("id:next-pending-jump-bar"));

  // Discard folded draft-recent inline
  await app.press("id:next-draft-reject-btn");
  await app.waitUntil(() => !app.shows("id:next-draft-reject-btn"));

  // Answer multi-select attached ask_user card inline
  await app.press("id:next-question-opt-q-attached-Keep inline");
  await app.press("id:next-question-opt-q-attached-Use modal");
  await app.type("id:next-question-input-q-attached", "Keep cards compact");
  await app.press("id:next-question-submit-q-attached");
  await app.waitFor("text:已回答");

  // Skip unattached tail question (replyId === null) -> tail card disappears & jump bar remains hidden
  await app.press("id:next-question-skip-q-tail");
  expect(app.shows("id:next-question-card-q-tail")).toBe(false);
  expect(app.shows("id:next-pending-jump-bar")).toBe(false);
});

test("Captain Chat renders inline and tail Captain proposal cards without jump bar when on screen and supports Approve/Reject", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Switch to Captain Chat
  await app.press("id:next-captain-card");

  // System proposal row renders as structured NextProposalCard (never empty ghost AgentMessageRow)
  await app.waitFor("id:next-proposal-card-op-1");
  await app.waitFor("id:next-proposal-card-op-2");
  await app.wait(100);
  expect(app.shows("id:next-pending-jump-bar")).toBe(false);
  expect(app.count("id:next-agent-msg-header")).toBe(0);
  expect(app.shows("text:Neon, Gold")).toBe(true);
  expect(app.shows("text:~/Developer/design-review")).toBe(true);

  // Approve op-1 -> attached row stays with 已批准; reject tail op-2 -> disappears & jump bar stays hidden
  await app.press("id:next-proposal-approve-op-1");
  await app.waitFor("text:已批准");

  await app.press("id:next-proposal-reject-op-2");
  expect(app.shows("id:next-proposal-card-op-2")).toBe(false);
  expect(app.shows("id:next-pending-jump-bar")).toBe(false);
});

test("Inbox includes pending task_drafts, supports Draft preview/confirm, and jumps Open to Group & Captain stream cards", async () => {
  const app = await open(fixture, {
    reducedMotion: true,
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Badge on 待处理 includes 2 questions + 2 drafts + 2 proposals = 6
  await app.waitFor("id:next-nav-pending");
  expect(app.shows("text:6")).toBe(true);

  await app.press("id:next-nav-pending");
  await app.waitFor("id:next-inbox-page");

  // Pending task_drafts appear in Inbox and render preview + Confirm/Edit/Discard controls
  await app.press("id:next-inbox-row-d:draft-recent");
  await app.waitFor("id:next-inbox-draft-controls");
  await app.waitFor("id:next-inbox-draft-description");
  expect(app.shows("text:Verify folded draft confirm/discard.")).toBe(true);

  // Clicking 打开 on a Group draft jumps to Group Chat and highlights the draft tile
  await app.press("id:next-inbox-open-btn");
  await app.waitFor("id:next-chat-page");
  await app.waitFor("id:next-jump-highlight-d:draft-recent");

  // Go back to Inbox, select Captain proposal op-1, and click 打开 -> routes to Captain Chat & highlights it
  await app.press("id:next-nav-pending");
  await app.waitFor("id:next-inbox-page");
  await app.press("id:next-inbox-row-p:op-1");
  await app.waitFor("id:next-inbox-proposal-controls");
  await app.press("id:next-inbox-open-btn");
  await app.waitFor("id:next-proposal-card-op-1");
  await app.waitFor("id:next-jump-highlight-p:op-1");

  // Confirm draft directly from Inbox
  await app.press("id:next-nav-pending");
  await app.waitFor("id:next-inbox-page");
  await app.press("id:next-inbox-row-d:draft-recent");
  await app.waitFor("id:next-inbox-draft-confirm");
  await app.press("id:next-inbox-draft-confirm");
  expect(app.shows("id:next-inbox-row-d:draft-recent")).toBe(false);
});

test("on-screen ask_user, task_draft, and Captain proposal cards do not show NextPendingJumpBar", async () => {
  const app = await openScenario("all-on-screen");

  await app.waitFor("id:next-question-card-q-vis");
  expect(app.shows("text:Polish empty state spacing")).toBe(true);
  await app.wait(200);
  expect(app.shows("id:next-pending-jump-bar")).toBe(false);

  await app.press("id:next-captain-card");
  await app.waitFor("id:next-proposal-card-op-vis");
  await app.wait(200);
  expect(app.shows("id:next-pending-jump-bar")).toBe(false);
});

test("NextPendingJumpBar appears when cards scroll off screen and hides when scrolled or jumped back", async () => {
  const app = await openScenario("scroll-end", { clock: {} });

  await app.waitFor("id:next-question-card-q-end");
  expect(app.shows("text:Prepare release notes")).toBe(true);
  await app.wait(200);
  expect(app.shows("id:next-pending-jump-bar")).toBe(false);

  const stream = "id:next-chat-stream";
  const height = app.layout(stream)!.height;

  // Scrolling up takes both q-end and draft-end off screen -> jump bar appears with 1 / 2
  await app.scroll(stream, -height * 2);
  await app.waitFor("id:next-pending-jump-bar");
  expect(app.shows("text:1 / 2")).toBe(true);
  expect(app.shows("text:Confirm release checklist?")).toBe(true);

  // Scrolling back down returns cards into view -> jump bar disappears
  await app.scroll(stream, height * 2);
  await app.waitUntil(() => !app.shows("id:next-pending-jump-bar"));
  expect(app.shows("id:next-question-card-q-end")).toBe(true);

  // Scrolling away again brings jump bar back; pressing Jump scrolls into view & hides bar
  await app.scroll(stream, -height * 2);
  await app.waitFor("id:next-pending-jump-bar");
  await app.press("id:next-pending-jump-btn");
  await app.waitFor("id:next-jump-highlight-q:q-end");
  await app.waitUntil(() => !app.shows("id:next-pending-jump-bar"));
  expect(app.shows("id:next-question-card-q-end")).toBe(true);

  // Switch to Captain Chat -> proposal at stream end hides jump bar until scrolled away
  await app.press("id:next-captain-card");
  await app.waitFor("id:next-proposal-card-op-end");
  await app.wait(200);
  expect(app.shows("id:next-pending-jump-bar")).toBe(false);

  const capHeight = app.layout(stream)!.height;
  await app.scroll(stream, -capHeight * 2);
  await app.waitFor("id:next-pending-jump-bar");
  expect(app.shows("text:Launch nightly audit")).toBe(true);

  await app.press("id:next-pending-jump-btn");
  await app.waitFor("id:next-jump-highlight-p:op-end");
  await app.waitUntil(() => !app.shows("id:next-pending-jump-bar"));
});

test("mixed on-screen and off-screen pending cards show only off-screen count and swap cleanly on Jump", async () => {
  const app = await openScenario("mixed", { clock: {} });

  // Opens at bottom: q-end is on screen, while q-early and draft-early are off screen (1 / 2, not 1 / 3)
  await app.waitFor("id:next-question-card-q-end");
  await app.waitFor("id:next-pending-jump-bar");
  expect(app.shows("text:1 / 2")).toBe(true);
  expect(app.shows("text:1 / 3")).toBe(false);
  expect(app.shows("text:Early question on branch policy?")).toBe(true);

  // Jump to q-early -> q-early & draft-early are now on screen, only q-end remains off screen
  await app.press("id:next-pending-jump-btn");
  await app.waitFor("id:next-jump-highlight-q:q-early");
  await app.waitFor("text:Early draft for API cleanup");
  await app.waitFor("text:Bottom question on release notes?");
  expect(app.shows("id:next-pending-jump-count")).toBe(false);

  // Jump to q-end -> back at bottom with 1 / 2 early cards off screen again
  await app.press("id:next-pending-jump-btn");
  await app.waitFor("id:next-jump-highlight-q:q-end");
  await app.waitFor("text:1 / 2");
  expect(app.shows("text:Early question on branch policy?")).toBe(true);
});

test("detached window with all pending cards on screen keeps Back to latest bar without jump bar", async () => {
  const app = await openScenario("older-only");

  // Unloaded older draft surfaces immediately in the jump bar
  await app.waitFor("id:next-pending-jump-bar");
  expect(app.shows("text:Refactor older draft")).toBe(true);

  // Jump loads older history so draft-old is on screen -> jump bar hides, detached bar remains
  await app.press("id:next-pending-jump-btn");
  await app.waitFor("id:next-jump-highlight-d:draft-old");
  await app.waitUntil(() => !app.shows("id:next-pending-jump-bar"));
  expect(app.shows("id:next-pending-detached-bar")).toBe(true);
  expect(app.shows("id:next-pending-back-latest")).toBe(true);

  // Returning to latest window hides detached bar and surfaces draft-old again in jump bar
  await app.press("id:next-pending-back-latest");
  await app.waitUntil(() => !app.shows("id:next-pending-detached-bar"));
  await app.waitFor("id:next-pending-jump-bar");
  expect(app.shows("text:Refactor older draft")).toBe(true);
});
