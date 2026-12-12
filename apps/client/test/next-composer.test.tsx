import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-composer.tsx";

test("NextComposer supports @mention and #file autocomplete popovers with keyboard navigation", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1. Type @ to open mention popover
  await app.type("id:next-composer-input", "Hello @");
  await app.waitFor("id:next-composer-completion");
  expect(app.shows("id:next-completion-item-neon")).toBe(true);
  expect(app.shows("id:next-completion-item-fable")).toBe(true);
  expect(app.shows("id:next-completion-item-everyone")).toBe(true);

  // Escape dismisses popover
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:next-composer-completion"));

  // Type @fa and press Enter to insert Fable
  await app.type("id:next-composer-input", "fa");
  await app.waitFor("id:next-completion-item-fable");
  await app.keyboard.press("enter");
  await app.waitUntil(() => !app.shows("id:next-composer-completion"));

  // 2. Type #out to open project #file completion popover
  await app.type("id:next-composer-input", "#out");
  await app.waitFor("id:next-completion-item-apps/client/src/shared/outbox.ts");
  await app.keyboard.press("tab");
  await app.waitUntil(() => !app.shows("id:next-composer-completion"));

  // Send message and verify mentions & file path in payload
  await app.press("id:next-composer-send-btn");
  await app.waitUntil(() =>
    app.texts().some((t) => t.includes('"mentions":["fable"]')),
  );
  expect(app.texts()).toContain("@Fable");
  expect(
    app.texts().some((t) => t.includes("apps/client/src/shared/outbox.ts")),
  ).toBe(true);
});

test("NextComposer preserves drafts per conversation when switching chats", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.type("id:next-composer-input", "Draft in Alpha");
  await app.press("id:switch-conv-2");
  await app.waitFor("text:Beta");

  // Conv 2 starts empty
  await app.type("id:next-composer-input", "Draft in Beta");

  // Switch back to Conv 1 -> restores "Draft in Alpha"
  await app.press("id:switch-conv-1");
  await app.waitFor("text:Alpha");
  expect(app.value("id:next-composer-input")).toBe("Draft in Alpha");
});

test("NextComposer folds long pastes into chips and sends blocks", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  await app.paste("id:next-composer-input", {
    text: "line1\nline2\nline3\nline4",
  });
  await app.waitFor("text:4 lines");
  await app.type("id:next-composer-input", "Please review");
  await app.press("id:next-composer-send-btn");
  await app.waitUntil(() =>
    app.texts().some((t) => t.includes('"blocks":[[0,23]]')),
  );
  expect(app.texts().some((t) => t.includes("Please review"))).toBe(true);
});

test("NextHeldMessages supports pull-back to edit and failed send retry", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1. Held message shows in NextHeldMessages with attachment chip
  await app.waitFor("id:next-held-messages");
  expect(app.shows("id:next-held-item-held-1")).toBe(true);
  expect(app.texts()).toContain("Waiting for Fable");
  expect(app.texts()).toContain("notes.md · 512 B");

  // Pull back to edit -> recalls and moves text into composer input
  await app.press("id:next-held-pull-held-1");
  await app.waitUntil(() => !app.shows("id:next-held-item-held-1"));
  expect(app.value("id:next-composer-input")).toBe("Waiting for Fable");

  // 2. Fail send -> shows failed outbox item with Retry, Edit, Discard
  await app.press("id:toggle-fail-send");
  await app.press("id:next-composer-send-btn");
  await app.waitFor("text:Not sent: Simulated send failure");

  // Heal send and click Retry
  await app.press("id:toggle-fail-send");
  await app.press("label:Retry");
  await app.waitUntil(
    () => !app.shows("text:Not sent: Simulated send failure"),
  );
  expect(app.texts()).toContain("Waiting for Fable");
});

test("NextComposer shows blocked banner for archived and empty conversations with one-click action", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // 1. Archived conversation shows archived banner & Unarchive button
  await app.press("id:switch-conv-archived");
  await app.waitFor("id:next-composer-blocked");
  expect(app.texts()).toContain("This conversation is archived.");
  await app.press("id:next-composer-blocked-action");
  await app.waitUntil(() => !app.shows("id:next-composer-blocked"));

  // 2. Empty conversation shows empty banner & Invite Agents button
  await app.press("id:switch-conv-empty");
  await app.waitFor("id:next-composer-blocked");
  expect(app.texts()).toContain("Add a member to send a message.");
  await app.press("id:next-composer-blocked-action");
  await app.waitFor("id:next-invite-agents-modal");
});
