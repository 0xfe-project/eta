import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-decision-cards.tsx";

test("Group Chat top jump bar pages history, highlights cards, resolves ask_user and task_draft via modal, and hides when cleared", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Top jump bar appears in Group Chat with 4 pending items (draft-old, q-attached, draft-recent, q-tail)
  await app.waitFor("id:next-pending-jump-bar");
  expect(app.shows("id:next-pending-jump-count")).toBe(true);
  expect(app.shows("text:1 / 4")).toBe(true);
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

  await app.waitFor("text:1 / 3");
  expect(app.shows("id:next-task-draft-modal")).toBe(false);
  expect(app.shows("text:#901")).toBe(true);
  expect(app.shows("text:待定")).toBe(true);
  expect(app.shows("text:Refactor older draft v2")).toBe(true);

  // Return to latest timeline window
  await app.press("id:next-pending-back-latest");
  await app.waitFor("id:next-question-card-q-attached");

  // Cycle jump bar to folded draft-recent and discard it inline
  await app.press("id:next-pending-jump-next");
  await app.waitFor("id:next-jump-highlight-d:draft-recent");
  await app.press("id:next-draft-reject-btn");
  await app.waitFor("text:1 / 2");

  // Answer multi-select attached ask_user card inline
  await app.press("id:next-question-opt-q-attached-Keep inline");
  await app.press("id:next-question-opt-q-attached-Use modal");
  await app.type("id:next-question-input-q-attached", "Keep cards compact");
  await app.press("id:next-question-submit-q-attached");
  await app.waitFor("text:已回答");

  // Jump to unattached tail question (replyId === null) and skip it -> tail card & Jump Bar disappear
  await app.press("id:next-pending-jump-btn");
  await app.waitFor("id:next-jump-highlight-q:q-tail");
  await app.press("id:next-question-skip-q-tail");
  expect(app.shows("id:next-question-card-q-tail")).toBe(false);
  expect(app.shows("id:next-pending-jump-bar")).toBe(false);
});

test("Captain Chat renders inline and tail Captain proposal cards with Jump Bar and Approve/Reject actions", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "zh-CN",
  });

  // Switch to Captain Chat
  await app.press("id:next-captain-card");
  await app.waitFor("id:next-pending-jump-bar");
  expect(app.shows("text:1 / 2")).toBe(true);

  // System proposal row renders as structured NextProposalCard (never empty ghost AgentMessageRow)
  await app.waitFor("id:next-proposal-card-op-1");
  await app.waitFor("id:next-proposal-card-op-2");
  expect(app.count("id:next-agent-msg-header")).toBe(0);
  expect(app.shows("text:Neon, Gold")).toBe(true);
  expect(app.shows("text:~/Developer/design-review")).toBe(true);

  // Jump highlights op-1, approve it -> attached row stays with 已批准; reject tail op-2 -> disappears & jump bar disappears
  await app.press("id:next-pending-jump-btn");
  await app.waitFor("id:next-jump-highlight-p:op-1");
  await app.press("id:next-proposal-approve-op-1");
  await app.waitFor("text:已批准");

  await app.press("id:next-proposal-reject-op-2");
  expect(app.shows("id:next-proposal-card-op-2")).toBe(false);
  expect(app.shows("id:next-pending-jump-bar")).toBe(false);
});

test("Inbox includes pending task_drafts, supports Draft preview/confirm, and jumps Open to Group & Captain stream cards", async () => {
  const app = await open(fixture, {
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
