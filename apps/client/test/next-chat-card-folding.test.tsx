import { expect, open, test } from "nsh/test";

const fixture = "./fixtures/next-chat-card-folding.tsx";

test("NextChatPage folds consecutive same-agent cards into a horizontal tail tray and preserves actions", async () => {
  const app = await open(fixture, {
    width: 1280,
    height: 800,
    locale: "en-US",
  });

  // One header per agent group (Neon has 1 text + 4 card-only rows; Gold has 2 standalone drafts)
  expect(app.count("id:next-agent-msg-header")).toBe(2);

  // Two attachment trays: one at Neon's message tail, one for Gold's standalone drafts
  expect(app.count("id:next-att-tray")).toBe(2);

  // All 6 cards render in the trays
  expect(app.count("id:next-att-tile-draft")).toBe(4);
  expect(app.count("id:next-att-tile-task")).toBe(1);
  expect(app.count("id:next-att-tile-artifact")).toBe(1);

  // Confirm / Discard actions on folded drafts still work
  await app.press("id:next-draft-confirm-btn >> nth=1");
  await app.waitFor("text:confirm:m-neon-draft-2");
  expect(app.shows("text:confirm:m-neon-draft-2")).toBe(true);

  await app.press("id:next-draft-reject-btn >> nth=2");
  await app.waitFor("text:discard:m-gold-draft-1");
  expect(app.shows("text:discard:m-gold-draft-1")).toBe(true);

  // Clicking a folded task card opens it in the docked sidebar
  await app.press("id:next-att-tile-task");
  expect(app.shows("text:Share chat timeline filtering")).toBe(true);

  // Clicking a folded artifact card opens its preview
  await app.press("id:next-att-tile-artifact");
  expect(app.shows("text:Concept v73 Spec")).toBe(true);
});
